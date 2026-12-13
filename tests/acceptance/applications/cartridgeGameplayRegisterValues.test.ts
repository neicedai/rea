import { assertSourceReferences } from "../../support/cartridgeGameplayDraftAssertions.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";
import { parseEvidence } from "../../../src/domain/evidence.js";
import { gameplayRuleReadingText } from "../../../src/domain/gameplay/gameplayRuleReadingText.js";
import { cartridgeGameplayReportSchema } from "../../../src/domain/gameplay/cartridgeGameplay.js";
import {
  gameplayRegisterValueGame,
  nesGameplayRegisterValueCartridge,
  snesGameplayRegisterValueCartridge,
  type GameplayRegisterValueCartridge,
} from "../../fixtures/cartridgeGameplayRegisterValueCartridges.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest, type TestCli } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
  invokeMcpEvidence,
} from "../../support/cliMcpDelivery.js";

type Report = ReturnType<typeof cartridgeGameplayReportSchema.parse>;
type Context = {
  cli: TestCli;
  client: Awaited<ReturnType<typeof connectTestMcp>>;
  delivery: Awaited<ReturnType<typeof createToolDelivery>>;
  workspace: string;
};

async function runScenario(
  { cli, client, delivery, workspace }: Context,
  fixture: GameplayRegisterValueCartridge,
) {
  const name = `${fixture.platform}-${fixture.kind}`,
    path = join(
      workspace,
      `${name}.${fixture.platform === "nes" ? "nes" : "sfc"}`,
    ),
    digest = createHash("sha256").update(fixture.bytes).digest("hex");
  await writeFile(path, fixture.bytes);
  const parent =
    fixture.platform === "nes"
      ? await delivery.invoke("trace-nes-code", {
          path,
          ...fixture.request,
        })
      : await delivery.invoke("discover-snes-code", {
          path,
          ...fixture.request,
        });
  expect(
    createHash("sha256")
      .update(await readFile(path))
      .digest("hex"),
  ).toBe(digest);
  const original = JSON.stringify(parent),
    plain = await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
      source: parent,
    }),
    initial = cartridgeGameplayReportSchema.parse(plain.normalized_result),
    game = gameplayRegisterValueGame(initial, fixture, name),
    rule = initial.conditional_rules.find(
      (rule) => rule.edge_ref === game.outcomes[0]!.edge_ref,
    )!,
    scoped = structuredClone(game);
  expect(initial.source.artifact.sha256).toBe(digest);
  scoped.id = "terminal-only";
  scoped.title = "Caller scope begins at the threshold";
  scoped.entry_point_ids = [rule.branch.id];
  scoped.controls = [];
  scoped.variables = [];
  const games = [game, scoped],
    input = { source: parent, games },
    wire = delivery.contract("analyze_cartridge_gameplay"),
    workflow = join(workspace, `${name}.json`);
  expect(wire.input(input), JSON.stringify(wire.input.errors)).toBe(true);
  await unlink(path);
  await writeFile(workflow, JSON.stringify(input));
  const run = await cli.run({
    arguments: ["analyze-cartridge-gameplay", workflow, "--json"],
  });
  expect(run.exitCode, run.stderr).toBe(0);
  expect(wire.output(run.json), JSON.stringify(wire.output.errors)).toBe(true);
  const evidence = parseEvidence(run.json);
  assert.deepEqual(
    await invokeMcpEvidence(client, "analyze_cartridge_gameplay", input),
    evidence,
  );
  assert.deepEqual(
    await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
      source: {
        kind: "retained-evidence",
        evidence_id: parent.evidence_id,
      },
      games,
    }),
    evidence,
  );
  expect(evidence.subject).toEqual(parent.subject);
  expect(evidence.evidence_links).toEqual([parent.evidence_id]);
  expect(evidence.parameters.games).toEqual(games);
  expect(evidence.confidence).toBe("inferred");
  expect(JSON.stringify(parent)).toBe(original);
  assertScenario(
    cartridgeGameplayReportSchema.parse(evidence.normalized_result),
    { fixture, game, name, parent },
  );
}

function assertScenario(
  report: Report,
  {
    fixture,
    game,
    name,
    parent,
  }: {
    fixture: GameplayRegisterValueCartridge;
    game: ReturnType<typeof gameplayRegisterValueGame>;
    name: string;
    parent: ReturnType<typeof parseEvidence>;
  },
) {
  const provenance = report.value_provenance!,
    draft = report.game_drafts[0]!,
    summaries = draft.rule_summaries.filter(
      (summary) => summary.condition_ref === game.outcomes[0]!.edge_ref,
    ),
    chain = summaries.find(
      (summary) => summary.relation === "state-update-chain",
    );
  const rulesText = gameplayRuleReadingText(
      draft.rule_summaries,
      draft.statements,
    ),
    readingStart = draft.draft_text.indexOf(rulesText),
    guide = draft.draft_text.slice(0, readingStart);
  expect(readingStart).toBeGreaterThan(0);
  expect(guide).toContain("玩法导读");
  expect(guide).toContain(`${name}Action`);
  expect(guide).toContain("待验证");
  expect(draft.draft_text).toContain(rulesText);
  expect(provenance.qualification).toBe(
    fixture.platform === "nes"
      ? "conditional-trace-register-value"
      : "local-discovery-register-value",
  );
  for (const node of provenance.nodes)
    assertSourceReferences(parent.normalized_result, node.source_refs);
  for (const binding of provenance.stores)
    assertSourceReferences(parent.normalized_result, binding.source_refs);
  for (const condition of provenance.conditions ?? [])
    assertSourceReferences(parent.normalized_result, condition.source_refs);
  for (const comparison of provenance.comparisons ?? []) {
    assertSourceReferences(parent.normalized_result, comparison.source_refs);
    assertSourceReferences(
      parent.normalized_result,
      Object.values(comparison.flags_after).map((fact) => fact.source_ref),
    );
  }
  for (const node of provenance.nodes)
    if ("flags_after" in node && node.flags_after !== undefined)
      assertSourceReferences(
        parent.normalized_result,
        Object.values(node.flags_after).map((fact) => fact.source_ref),
      );
  const store = report.state_changes.find(
    (change) => change.point.address === fixture.addresses.store,
  );
  if (
    fixture.flag_test === undefined &&
    fixture.result_flag_test === undefined &&
    fixture.comparison_test === undefined
  ) {
    expect(store).toMatchObject({ operation: "store", operand_reads: null });
    expect(store!.write_facts.every((fact) => fact.phase === "store")).toBe(
      true,
    );
  }
  if (fixture.result_flag_test !== undefined) {
    assertResultFlagScenario(
      report,
      fixture,
      chain!,
      game.outcomes[0]!.edge_ref,
    );
    expect(
      chain!.inputs_and_guards.map((part) => part.text).join(" "),
    ).toContain(`${name}Action`);
  } else if (fixture.comparison_test !== undefined) {
    assertComparisonScenario(
      report,
      fixture,
      chain!,
      game.outcomes[0]!.edge_ref,
    );
    expect(
      chain!.inputs_and_guards.map((part) => part.text).join(" "),
    ).toContain(`${name}Action`);
  } else if (fixture.flag_test !== undefined) {
    expect(
      chain!.inputs_and_guards.map((part) => part.text).join(" "),
    ).toContain(`${name}Action`);
    assertFlagScenario(report, fixture, chain!, game.outcomes[0]!.edge_ref);
  } else if (
    fixture.kind === "same-value-clobber" ||
    fixture.kind === "unary-clobber"
  ) {
    expect(chain).toBeUndefined();
    expect(provenance.nodes.some((node) => node.kind === "unary")).toBe(false);
    expect(provenance.nodes.some((node) => node.kind === "arithmetic")).toBe(
      false,
    );
  } else {
    expect(chain).toBeDefined();
    expect(
      chain!.inputs_and_guards.map((part) => part.text).join(" "),
    ).toContain(`${name}Action`);
    expect(chain!.candidate_results).toContainEqual(
      expect.objectContaining({
        annotation_ids: ["candidate"],
        verification: "unverified-meaning",
      }),
    );
    assertOperation(report, fixture, chain!, store!);
  }
  const after = report.game_drafts[1]!;
  expect(after.draft_text).not.toContain(`${name}Action`);
  expect(
    after.rule_summaries.some(
      (summary) => summary.relation === "state-update-chain",
    ),
  ).toBe(false);
  assertCanonical(report, parent.normalized_result);
}

function assertResultFlagScenario(
  report: Report,
  fixture: GameplayRegisterValueCartridge,
  chain: Report["game_drafts"][number]["rule_summaries"][number],
  edge: string,
) {
  const spec = fixture.result_flag_test!,
    rule = report.conditional_rules.find((rule) => rule.edge_ref === edge)!,
    root = report.value_provenance!.conditions!.find(
      (root) => root.point_id === rule.branch.id && root.flag === spec.flag,
    )!,
    operation = report.value_provenance!.nodes.find(
      (node) => "operation_id" in root && node.id === root.operation_id,
    )!;
  expect(operation).toMatchObject({
    kind: spec.kind,
    operator: spec.operator,
    width_bits: 8,
    before: [{ value: spec.seed + 1 }],
    result: [{ value: spec.expected }],
    flags_after: { [spec.flag]: { value: spec.is_set } },
  });
  expect(rule.condition).toMatchObject({ flag: spec.flag, value: spec.is_set });
  if (spec.flag === "c")
    expect(rule.condition.predicate).toEqual({
      kind: "shift-carry",
      width_bits: 8,
      operator: spec.operator,
      is_set: spec.is_set,
    });
  else
    expect(rule.condition.predicate?.kind).toBe(
      spec.flag === "z" ? "zero-test" : "bit-test",
    );
  expect(chain).toBeDefined();
  const state = chain.state_changes.map((part) => part.text).join(" ");
  expect(state).toContain(spec.operator);
  expect(state).toContain("递增");
  expect(state).toContain("本分支直接测试原");
  expect(chain.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  expect(fixture.addresses.store).toBeUndefined();
  expect(
    report.state_changes.some(
      (change) => change.point.id === operation.point_id,
    ),
  ).toBe(false);
  expect(report.mechanic_graph.links).toContainEqual(
    expect.objectContaining({
      kind: "value-condition",
      from: `value:${operation.id}`,
      to: `condition:${edge}`,
      flag: spec.flag,
      byte_position: null,
      mask: null,
    }),
  );
  expect(report.game_drafts[0]!.draft_text).toContain(spec.operator);
}

function assertComparisonScenario(
  report: Report,
  fixture: GameplayRegisterValueCartridge,
  chain: Report["game_drafts"][number]["rule_summaries"][number],
  edge: string,
) {
  const rule = report.conditional_rules.find((rule) => rule.edge_ref === edge)!,
    root = report.value_provenance!.conditions!.find(
      (root) =>
        root.point_id === rule.branch.id && root.flag === rule.condition.flag,
    )!,
    comparison = report.value_provenance!.comparisons!.find(
      (comparison) =>
        "comparison_id" in root && comparison.id === root.comparison_id,
    )!,
    spec = fixture.comparison_test!;
  expect(comparison).toMatchObject({
    operator: spec.operator,
    register: spec.register,
    width_bits: 8,
    before: [{ value: spec.expected }],
    operand: [{ value: spec.expected }],
    flags_after: { c: { value: true } },
  });
  expect(comparison).not.toHaveProperty("result");
  expect(rule.condition).toMatchObject({
    subjects: [],
    predicate: {
      kind: "comparison",
      operator: "unsigned-ge",
      operand: { origin: "immediate", value: spec.expected },
    },
  });
  expect(fixture.addresses.store).toBeUndefined();
  expect(fixture.addresses.read).toBeUndefined();
  expect(
    report.state_changes.some(
      (change) => change.point.id === comparison.point_id,
    ),
  ).toBe(false);
  expect(chain.state_changes.map((part) => part.text).join(" ")).toContain(
    "递增",
  );
  expect(chain.state_changes.map((part) => part.text).join(" ")).toContain(
    `比较（${spec.operator}）`,
  );
  expect(chain.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  expect(
    report.mechanic_graph.links.filter(
      (link) =>
        link.kind === "comparison-operand" &&
        link.to === `comparison:${comparison.id}`,
    ),
  ).toHaveLength(2);
  expect(report.mechanic_graph.links).toContainEqual(
    expect.objectContaining({
      kind: "value-condition",
      from: `comparison:${comparison.id}`,
      to: `condition:${edge}`,
      flag: "c",
      byte_position: null,
      mask: null,
    }),
  );
}

function assertFlagScenario(
  report: Report,
  fixture: GameplayRegisterValueCartridge,
  chain: Report["game_drafts"][number]["rule_summaries"][number],
  edge: string,
) {
  const rule = report.conditional_rules.find(
      (candidate) => candidate.edge_ref === edge,
    )!,
    root = report.value_provenance!.conditions!.find(
      (condition) =>
        condition.point_id === rule.branch.id &&
        condition.flag === rule.condition.flag,
    )!,
    operation = report.value_provenance!.nodes.find(
      (node) => "operation_id" in root && node.id === root.operation_id,
    )!;
  expect(operation).toMatchObject({
    kind: "arithmetic",
    operator:
      fixture.kind === "flag-overflow" || fixture.kind === "flag-zero"
        ? "SBC"
        : "ADC",
    width_bits: 8,
    result: [{ value: fixture.expected }],
  });
  expect(chain).toBeDefined();
  expect(chain.state_changes.map((part) => part.text).join(" ")).toContain(
    "递增",
  );
  expect(chain.state_changes.map((part) => part.text).join(" ")).toContain(
    "本分支直接测试原",
  );
  expect(chain.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  expect(rule.condition.subjects).toEqual([]);
  expect(fixture.addresses.store).toBeUndefined();
  expect(
    report.state_changes.some(
      (change) => change.point.id === operation.point_id,
    ),
  ).toBe(false);
  expect(report.mechanic_graph.links).toContainEqual(
    expect.objectContaining({
      kind: "value-condition",
      from: `value:${operation.id}`,
      to: `condition:${edge}`,
      flag: root.flag,
      byte_position: null,
      mask: null,
    }),
  );
  expect(
    report.game_drafts[0]!.state_summaries.some(
      (state) =>
        state.address === fixture.counter &&
        state.related_rules.some((related) =>
          related.roles.includes("value-source"),
        ),
    ),
  ).toBe(true);
}

function assertOperation(
  report: Report,
  fixture: GameplayRegisterValueCartridge,
  chain: Report["game_drafts"][number]["rule_summaries"][number],
  store: Report["state_changes"][number],
) {
  const provenance = report.value_provenance!;
  if (fixture.addresses.unary !== undefined)
    assertUnary(report, fixture, chain);
  if (fixture.kind === "copy") {
    expect(chain!.state_changes.map((part) => part.text).join(" ")).toContain(
      "递增",
    );
    expect(provenance.nodes.some((node) => node.kind === "arithmetic")).toBe(
      false,
    );
  } else {
    const operation = provenance.nodes.find(
      (node) => node.kind === "arithmetic",
    )!;
    expect(operation).toMatchObject({
      width_bits: 8,
      operator: fixture.kind === "subtract" ? "SBC" : "ADC",
      carry_in: fixture.kind === "subtract",
      decimal_mode: false,
      before: [
        {
          value:
            fixture.addresses.unary === undefined ? 2 : fixture.expected - 1,
        },
      ],
      operand: [{ value: 1 }],
      result: [{ value: fixture.expected }],
    });
    expect(report.mechanic_graph.nodes).toContainEqual(
      expect.objectContaining({
        kind: "value",
        point_id: operation.point_id,
      }),
    );
    expect(
      report.mechanic_graph.links.some(
        (link) =>
          link.kind === "value-write" && link.at_point_id === store.point.id,
      ),
    ).toBe(true);
    expect(chain!.state_changes.map((part) => part.text).join(" ")).toContain(
      fixture.kind === "subtract" ? "SBC" : "ADC",
    );
  }
}

function assertCanonical(report: Report, raw: unknown) {
  for (const current of report.game_drafts) {
    assertReading(current);
    expect(current.meaning_verification).toBe("unverified");
    expect(current.whole_game_rules_complete).toBe(false);
    expect(
      current.state_summaries.every((state) => state.semantic_role === null),
    ).toBe(true);
    for (const statement of current.statements) {
      assertSourceReferences(raw, statement.source_refs);
      if (
        statement.basis === "caller-interpretation" ||
        statement.basis === "hardware-layout-hypothesis"
      )
        expect(statement.verification).toBe("unverified-meaning");
    }
    for (const summary of current.rule_summaries)
      for (const part of [
        summary.condition,
        ...summary.inputs_and_guards,
        ...summary.state_changes,
        ...summary.candidate_results,
      ])
        for (const index of part.statement_indices)
          expect(current.statements[index]!.source_refs).toEqual(
            expect.arrayContaining(part.source_refs),
          );
  }
}

function assertReading(draft: Report["game_drafts"][number]) {
  expect(
    draft.draft_text.match(/^判断 \d+(?:[（：]|\n|$)/gmu) ?? [],
  ).toHaveLength(
    new Set(draft.rule_summaries.map((summary) => summary.condition_ref)).size,
  );
  for (const [index] of draft.rule_summaries.entries())
    expect(
      draft.draft_text.split(`关联视图 ${index + 1}（`).length - 1,
    ).toBeGreaterThanOrEqual(1);
  for (const [index] of draft.statements.entries())
    expect(draft.draft_text.split(`原始说明 ${index + 1}【`).length - 1).toBe(
      1,
    );
}

function assertUnary(
  report: Report,
  fixture: GameplayRegisterValueCartridge,
  chain: Report["game_drafts"][number]["rule_summaries"][number],
) {
  const unary = report.value_provenance!.nodes.find(
    (node) => node.kind === "unary",
  );
  expect(unary).toMatchObject({
    operator:
      fixture.kind === "rotate"
        ? "ROL"
        : fixture.kind === "index"
          ? "INX"
          : "ASL",
    register: fixture.kind === "index" ? "x" : "a",
    width_bits: 8,
    carry_in: fixture.kind === "rotate" ? false : null,
    before: [{ value: 3 }],
    result: [{ value: fixture.expected - 1 }],
  });
  expect(chain.state_changes.map((part) => part.text).join(" ")).toContain(
    "递增",
  );
  expect(report.mechanic_graph.links).toContainEqual(
    expect.objectContaining({
      kind: "value-operand",
      to: `value:${unary!.id}`,
      value_mapping: { source_byte_position: 0, target_byte_position: 0 },
    }),
  );
}
async function runScenarios(
  cli: TestCli,
  fixtures: GameplayRegisterValueCartridge[],
) {
  const workspace = await createTestTempDirectory(
      "rea-gameplay-register-values-",
    ),
    client = await connectTestMcp("gameplay-register-values"),
    delivery = await createToolDelivery(client, cli, workspace),
    context = { cli, client, delivery, workspace };
  for (const fixture of fixtures) await runScenario(context, fixture);
}
cliTest(
  "connects FC/SFC register arithmetic and RAM copies to per-game rule drafts through CLI and default SDK with retained source Evidence",
  ({ cli }) =>
    runScenarios(cli, [
      nesGameplayRegisterValueCartridge("add"),
      snesGameplayRegisterValueCartridge("subtract"),
      snesGameplayRegisterValueCartridge("copy"),
      nesGameplayRegisterValueCartridge("same-value-clobber"),
    ]),
);
cliTest(
  "retains original unary register values through FC/SFC gameplay thresholds and retained Evidence after ROM removal",
  ({ cli }) =>
    runScenarios(cli, [
      nesGameplayRegisterValueCartridge("shift"),
      snesGameplayRegisterValueCartridge("rotate"),
      snesGameplayRegisterValueCartridge("index"),
      nesGameplayRegisterValueCartridge("unary-clobber"),
    ]),
);
cliTest(
  "connects input guards, RAM updates and direct arithmetic flag outcomes to FC/SFC rule drafts without result stores",
  ({ cli }) =>
    runScenarios(cli, [
      nesGameplayRegisterValueCartridge("flag-carry"),
      snesGameplayRegisterValueCartridge("flag-overflow"),
      nesGameplayRegisterValueCartridge("flag-zero"),
      snesGameplayRegisterValueCartridge("flag-negative"),
    ]),
);
cliTest(
  "follows computed FC/SFC register values into CMP/CPX/CPY thresholds and retained per-game drafts without result stores",
  ({ cli }) =>
    runScenarios(cli, [
      nesGameplayRegisterValueCartridge("compare-add"),
      snesGameplayRegisterValueCartridge("compare-shift"),
      nesGameplayRegisterValueCartridge("compare-x"),
      snesGameplayRegisterValueCartridge("compare-y"),
    ]),
);
cliTest(
  "connects FC/SFC register decrements and logical zero flags to input guards, real RAM updates and candidate outcomes without result stores",
  ({ cli }) =>
    runScenarios(cli, [
      nesGameplayRegisterValueCartridge("unary-flag-zero"),
      snesGameplayRegisterValueCartridge("unary-flag-zero"),
      nesGameplayRegisterValueCartridge("logical-flag-zero"),
      snesGameplayRegisterValueCartridge("logical-flag-zero"),
    ]),
);
cliTest(
  "retains original FC/SFC shift carry and logical sign flags through per-game explanations and retained evidence after ROM removal",
  ({ cli }) =>
    runScenarios(cli, [
      nesGameplayRegisterValueCartridge("unary-flag-carry"),
      snesGameplayRegisterValueCartridge("unary-flag-carry"),
      nesGameplayRegisterValueCartridge("logical-flag-negative"),
      snesGameplayRegisterValueCartridge("logical-flag-negative"),
    ]),
);
