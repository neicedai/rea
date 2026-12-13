import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";
import { parseEvidence, type Evidence } from "../../../src/domain/evidence.js";
import { nesCodeTraceReportSchema } from "../../../src/domain/nesCodeTrace.js";
import {
  cartridgeGameplayReportSchema,
  type CartridgeGameplayReport,
} from "../../../src/domain/gameplay/cartridgeGameplay.js";
import { gameplayEffectId } from "../../../src/domain/gameplay/gameplayMechanicGraph.js";
import {
  gameplayBitZeroGame,
  nesGameplayBitZeroCartridge,
  type GameplayBitZeroCartridge,
  type GameplayBitZeroKind,
} from "../../fixtures/cartridgeGameplayBitZeroCartridges.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest, type TestCli } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
  invokeMcpEvidence,
} from "../../support/cliMcpDelivery.js";
import { assertSourceReferences } from "../../support/cartridgeGameplayDraftAssertions.js";
import { stateUpdateChainStatement } from "../../support/cartridgeGameplayChainAssertions.js";

function assertCondition(
  report: CartridgeGameplayReport,
  fixture: GameplayBitZeroCartridge,
  parent: Evidence,
) {
  const at = (name: string) =>
      report.points.find((p) => p.address === fixture.addresses[name])!,
    rule = report.conditional_rules.find(
      (r) => r.branch.id === at("threshold").id && r.admission === "followed",
    )!,
    raw = nesCodeTraceReportSchema.parse(parent.normalized_result).code_trace;
  if (raw.status !== "derived")
    throw new Error("Missing original conditional trace");
  const bit = raw.instructions.find(
    (i) => i.address === fixture.addresses.bit,
  )!;
  expect(bit.cpu_after.z).toBe(
    fixture.kind === "joint" ? null : fixture.kind === "zero",
  );
  expect(rule.condition).toMatchObject({
    flag: "z",
    value: fixture.kind === "zero",
    outcome_basis:
      fixture.kind === "joint" ? "caller-branch-choice" : "source-condition",
  });
  expect(rule.condition.predicate).toEqual({
    kind: "zero-test",
    width_bits: 8,
    operation_width_bits: 8,
    expression:
      fixture.kind === "mask-a" || fixture.kind === "zero"
        ? "masked-operand"
        : fixture.kind === "mask-operand"
          ? "masked-value"
          : "retained-expression",
    mask: fixture.kind === "zero" ? 0 : fixture.kind === "joint" ? null : 1,
    equals_zero: fixture.kind === "zero",
  });
  expect(rule.condition.producer_refs).toContain(at("bit").instruction_ref);
  expect(rule.condition.predicate_refs).toContain(
    `${at("bit").analysis_ref}/cpu_after/z`,
  );
  expect(rule.condition.memory_result).toBeUndefined();
  expect(report.state_changes.some((c) => c.point.id === at("bit").id)).toBe(
    false,
  );
  expect(
    report.value_provenance?.nodes.some((n) => n.point_id === at("bit").id) ??
      false,
  ).toBe(false);
  expect(
    report.value_provenance?.conditions?.some(
      (c) => c.point_id === at("threshold").id,
    ) ?? false,
  ).toBe(false);
  const read = `${at("bit").analysis_ref}/data_reads/0`,
    flow = report.memory_flows.find((f) => f.read_ref === read)!;
  expect(flow).toMatchObject({
    read_point_id: at("bit").id,
    write_point_id: at(fixture.kind === "mask-operand" ? "seed" : "update").id,
  });
  expect(rule.condition.predicate_refs).toContain(read);
  if (fixture.kind === "zero") expect(rule.condition.subjects).toEqual([]);
  else {
    if (fixture.kind !== "mask-operand")
      expect(rule.condition.subjects).toContainEqual(
        expect.objectContaining({
          kind: "state-variable",
          role: "bit-operand",
          relation: "actual-read",
          at_point_id: at("bit").id,
          access_ref: read,
          address: fixture.counter,
          mask: 1,
        }),
      );
    else
      expect(
        rule.condition.subjects.some((s) => s.role === "bit-operand"),
      ).toBe(false);
    if (fixture.kind === "joint" || fixture.kind === "mask-operand")
      expect(rule.condition.subjects).toContainEqual(
        expect.objectContaining({
          kind: "state-variable",
          role: "bit-input",
          relation: "actual-read",
          at_point_id: at("aRead").id,
          address: 0x600,
          mask: 1,
        }),
      );
  }
  assertSourceReferences(parent.normalized_result, [
    ...rule.condition.producer_refs,
    ...rule.condition.predicate_refs,
    ...rule.condition.subjects.flatMap((s) => s.source_refs),
  ]);
  return { at, rule };
}
function assertDraft(
  report: CartridgeGameplayReport,
  fixture: GameplayBitZeroCartridge,
  parent: Evidence,
) {
  const { at, rule } = assertCondition(report, fixture, parent),
    draft = report.game_drafts[0]!,
    chains = draft.rule_summaries.filter(
      (s) =>
        s.condition_ref === rule.edge_ref &&
        s.relation === "state-update-chain",
    );
  if (fixture.kind === "mask-a" || fixture.kind === "joint") {
    const { summary, statement } = stateUpdateChainStatement(
      draft,
      rule.edge_ref,
    );
    expect(statement.text).toContain("包含 1 次更新");
    expect(statement.text).toContain("CallerUpdate");
    expect(statement.text).not.toContain("CallerLaterWrite");
    expect(summary.state_changes.flatMap((p) => p.mechanic_node_ids)).toContain(
      gameplayEffectId(at("update").id),
    );
    expect(
      summary.state_changes.flatMap((p) => p.mechanic_node_ids),
    ).not.toContain(gameplayEffectId(at("later").id));
    expect(summary.inputs_and_guards.map((p) => p.text).join(" ")).toContain(
      "CallerFirst",
    );
    if (fixture.kind === "joint")
      expect(summary.inputs_and_guards.map((p) => p.text).join(" ")).toContain(
        "CallerSecond",
      );
    expect(summary.candidate_results).toContainEqual(
      expect.objectContaining({
        annotation_ids: ["candidate"],
        verification: "unverified-meaning",
      }),
    );
  } else expect(chains).toEqual([]);
  if (fixture.kind === "mask-a")
    expect(draft.draft_text).toContain("原操作数中按掩码 $1 提取的位不为零");
  if (fixture.kind === "mask-operand")
    expect(
      draft.rule_summaries.some(
        (s) =>
          s.condition_ref === rule.edge_ref && s.relation === "memory-flow",
      ),
    ).toBe(true);
  for (const task of draft.verification_tasks.filter(
    (t) => t.target.type === "control-meaning",
  )) {
    if (task.target.type !== "control-meaning")
      throw new Error("Missing control meaning task");
    if (task.target.annotation_id.endsWith("-whole") || fixture.kind === "zero")
      expect(task.rule_summary_indices).toEqual([]);
  }
  if (fixture.kind === "zero") {
    expect(
      draft.rule_summaries.some(
        (s) =>
          s.condition_ref === rule.edge_ref &&
          s.inputs_and_guards.some((p) => p.text.includes("CallerSecond")),
      ),
    ).toBe(false);
  }
  const late = report.game_drafts[1]!;
  expect(late.draft_text).not.toMatch(/CallerFirst|CallerSecond|CallerUpdate/u);
  expect(
    late.rule_summaries.some((s) => s.relation === "state-update-chain"),
  ).toBe(false);
  for (const current of report.game_drafts) {
    expect(current.meaning_verification).toBe("unverified");
    expect(current.whole_game_rules_complete).toBe(false);
    for (const statement of current.statements)
      assertSourceReferences(parent.normalized_result, statement.source_refs);
  }
}
async function runScenarios(cli: TestCli, kinds: GameplayBitZeroKind[]) {
  const workspace = await createTestTempDirectory("rea-bit-zero-"),
    client = await connectTestMcp("cartridge-bit-zero"),
    delivery = await createToolDelivery(client, cli, workspace);
  for (const kind of kinds) {
    const fixture = nesGameplayBitZeroCartridge(kind),
      path = join(workspace, `${kind}.nes`),
      digest = createHash("sha256").update(fixture.bytes).digest("hex");
    await writeFile(path, fixture.bytes);
    const parent = await delivery.invoke("trace-nes-code", {
        path,
        ...fixture.request,
      }),
      snapshot = JSON.stringify(parent);
    expect(
      createHash("sha256")
        .update(await readFile(path))
        .digest("hex"),
    ).toBe(digest);
    const plain = await invokeMcpEvidence(
        client,
        "analyze_cartridge_gameplay",
        { source: parent },
      ),
      report = cartridgeGameplayReportSchema.parse(plain.normalized_result),
      game = gameplayBitZeroGame(report, fixture),
      rule = report.conditional_rules.find(
        (r) => r.edge_ref === game.outcomes[0]!.edge_ref,
      )!,
      late = {
        ...structuredClone(game),
        id: "late",
        entry_point_ids: [rule.branch.id],
        controls: [],
        variables: [],
      },
      games = [game, late],
      input = { source: parent, games },
      wire = delivery.contract("analyze_cartridge_gameplay"),
      workflow = join(workspace, `${kind}.json`);
    expect(wire.input(input), JSON.stringify(wire.input.errors)).toBe(true);
    await unlink(path);
    await writeFile(workflow, JSON.stringify(input));
    const run = await cli.run({
      arguments: ["analyze-cartridge-gameplay", workflow, "--json"],
    });
    expect(run.exitCode, run.stderr).toBe(0);
    expect(wire.output(run.json), JSON.stringify(wire.output.errors)).toBe(
      true,
    );
    const evidence = parseEvidence(run.json);
    assert.deepEqual(
      await invokeMcpEvidence(client, "analyze_cartridge_gameplay", input),
      evidence,
    );
    assert.deepEqual(
      await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
        source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
        games,
      }),
      evidence,
    );
    expect(evidence.subject).toEqual(parent.subject);
    expect(evidence.evidence_links).toEqual([parent.evidence_id]);
    expect(evidence.parameters.games).toEqual(games);
    expect(JSON.stringify(parent)).toBe(snapshot);
    assertDraft(
      cartridgeGameplayReportSchema.parse(evidence.normalized_result),
      fixture,
      parent,
    );
  }
}
cliTest(
  "explains original FC BIT masks and jointly retained known RAM operands through CLI/default SDK after ROM removal",
  ({ cli }) => runScenarios(cli, ["mask-a", "mask-operand"]),
);
cliTest(
  "retains two unknown FC BIT inputs and a structural constant-zero condition without inventing an independent button rule",
  ({ cli }) => runScenarios(cli, ["joint", "zero"]),
);
