import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";
import { parseEvidence, type Evidence } from "../../../src/domain/evidence.js";
import {
  cartridgeGameplayReportSchema,
  type CartridgeGameplayReport,
} from "../../../src/domain/gameplay/cartridgeGameplay.js";
import { gameplayEffectId } from "../../../src/domain/gameplay/gameplayMechanicGraph.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import {
  snesGameplayStoredGateConnectionCartridge,
  gameplayStoredGateConnectionGames,
} from "../../fixtures/cartridgeGameplayStoredGateConnectionCartridges.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest, type TestCli } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
  invokeMcpEvidence,
} from "../../support/cliMcpDelivery.js";
import {
  assertGameplayDraftSections,
  assertSourceReferences,
} from "../../support/cartridgeGameplayDraftAssertions.js";

type Fixture = ReturnType<typeof snesGameplayStoredGateConnectionCartridge>;

function originalFacts(
  parent: Evidence,
  report: CartridgeGameplayReport,
  fixture: Fixture,
) {
  const discovery = snesCodeDiscoveryReportSchema.parse(
    parent.normalized_result,
  ).discovery;
  if (discovery.status !== "derived")
    throw new Error("Missing original discovery");
  const at = (label: string) =>
      report.points.find(
        (point) => point.address === fixture.addresses[label],
      )!,
    output = at("output"),
    seed = at("seed"),
    compare = at("compare"),
    native = discovery.states.find(
      (state) => state.address === fixture.addresses.compare,
    )!,
    outputState = discovery.states.find(
      (state) => state.address === fixture.addresses.output,
    )!,
    effect = report.state_changes.find((item) => item.point.id === output.id)!,
    comparison = report.value_provenance!.comparisons!.find(
      (item) => item.point_id === compare.id,
    )!;
  if (native.status !== "decoded") throw new Error("Missing original CMP");
  expect(native.context.m).toBe(true);
  expect(native.data_reads).toEqual([]);
  expect(native.facts.a_low).toBe(fixture.kind === "and0" ? 0 : null);
  expect(native.facts_after.condition_flags.zero).toBe(
    fixture.kind === "and0" ? true : null,
  );
  expect(comparison.before).toMatchObject([
    { value: fixture.kind === "and0" ? 0 : null },
  ]);
  expect(comparison.flags_after.z.value).toBe(
    fixture.kind === "and0" ? true : null,
  );
  expect(
    discovery.ram_writes.filter(
      (write) => write.state_index === outputState.index,
    ),
  ).toMatchObject([{ byte_index: 0, ram_offset: fixture.cell, value: null }]);
  expect(effect.operation).toBe("store");
  expect(effect.writes).toMatchObject([{ address: fixture.cell, value: null }]);
  expect(effect.write_facts).toMatchObject([
    { phase: "store", certainty: "definite", byte_position: 0 },
  ]);
  expect(seed.id).not.toBe(output.id);
  expect(
    report.state_changes.find((item) => item.point.id === seed.id)!.writes,
  ).toMatchObject([{ address: fixture.cell }]);
  return { at, output, seed, compare, effect, comparison };
}

function assertAssociations(
  parent: Evidence,
  report: CartridgeGameplayReport,
  fixture: Fixture,
) {
  const facts = originalFacts(parent, report, fixture),
    records = report.comparison_stored_dependencies!.filter(
      (record) => record.comparison_id === facts.comparison.id,
    ),
    gates = report.guard_effect_controls!.filter(
      (packet) => packet.effect_point_id === facts.output.id,
    );
  expect(records).toHaveLength(1);
  expect(records[0]).toMatchObject({
    effect_point_id: facts.output.id,
    role: "lhs",
    operand_byte_position: 0,
    write_byte_position: 0,
    order_qualification: "local-discovery-path-order",
  });
  expect(records[0]!.history.point_ids[0]).toBe(facts.output.id);
  expect(records[0]!.history.point_ids.at(-1)).toBe(facts.compare.id);
  expect(gates).toHaveLength(2);
  expect(
    new Set(
      gates.map(
        (packet) =>
          report.conditional_rules.find(
            (rule) => rule.edge_ref === packet.guard_edge_ref,
          )!.branch.id,
      ),
    ),
  ).toEqual(new Set([facts.at("outer").id, facts.at("modeGuard").id]));
  expect(
    report.guard_effect_controls!.some(
      (packet) => packet.effect_point_id === facts.seed.id,
    ),
  ).toBe(false);
  for (const packet of gates) {
    const guard = report.conditional_rules.find(
        (rule) => rule.edge_ref === packet.guard_edge_ref,
      )!,
      opposite = report.conditional_rules.find(
        (rule) => rule.edge_ref === packet.opposite_edge_ref,
      )!;
    expect(guard.admission).toBe("followed");
    expect(opposite.admission).toBe("followed");
    expect(guard.branch.id).toBe(opposite.branch.id);
    expect(packet.witness_point_ids.at(-1)).toBe(facts.output.id);
    assertSourceReferences(parent.normalized_result, packet.source_refs);
  }
  const outer = report.conditional_rules.find(
    (rule) =>
      rule.branch.id === facts.at("outer").id && rule.admission === "followed",
  )!;
  expect(outer.condition.subjects).toContainEqual(
    expect.objectContaining({ kind: "input-read", mask: 0x80 }),
  );
  const post = report.value_provenance!.nodes.find(
    (node) => node.kind === "logical" && node.point_id === facts.at("post").id,
  )!;
  expect(post).toMatchObject({
    operator: "AND",
    width_bits: 8,
    operand: [{ value: fixture.kind === "and0" ? 0 : 15 }],
    result: [{ value: fixture.kind === "and0" ? 0 : null }],
  });
  assertSourceReferences(parent.normalized_result, records[0]!.source_refs);
  return { ...facts, gates };
}

function assertDraft(
  parent: Evidence,
  report: CartridgeGameplayReport,
  fixture: Fixture,
  caller: boolean,
) {
  const { output, seed, gates } = assertAssociations(parent, report, fixture);
  assertGameplayDraftSections(report, parent.normalized_result);
  const draft = report.game_drafts[0]!,
    lines = draft.draft_text.split("\n"),
    bridges = lines.filter((line) => line.startsWith("已存结果门控关联：")),
    recipes = lines.filter(
      (line) =>
        line.startsWith("已存结果条件：") &&
        line.includes(`原写入 ${output.id}；`),
    );
  expect(bridges.length).toBeGreaterThan(0);
  expect(bridges).toHaveLength(recipes.length);
  for (const bridge of bridges) {
    expect(bridge).toContain(`原写入 ${output.id} 的独立局部 ROM 门控`);
    expect(bridge).not.toContain(`原写入 ${seed.id} `);
    expect(bridge).toContain("各门控分别保留原资格");
    expect(bridge).toContain("首次共享 ROM 代码边界");
    expect(bridge).toContain("仍可能受后续条件限制");
    expect(bridge).toContain("不表示这些门控同时必要或保证执行");
    expect(bridge).toContain("不证明按键的充分或必要作用、输入影响或胜负");
    expect(bridge).toContain("AND #0 的结构性消费也不证明输入影响");
    expect(bridge).not.toContain("pack16");
    expect(lines[lines.indexOf(bridge) - 1]).toMatch(/^已存结果条件：/u);
    for (const gate of gates) {
      const positions = draft.rule_summaries.flatMap((summary, position) =>
        summary.inputs_and_guards.some(
          (part) =>
            part.effect_control?.guard_edge_ref === gate.guard_edge_ref &&
            part.effect_control.effect_point_id === output.id &&
            part.effect_control.qualification === gate.qualification,
        )
          ? [position]
          : [],
      );
      expect(positions.length).toBeGreaterThan(0);
      for (const position of positions)
        expect(bridge).toContain(`见关联视图 ${position + 1} /`);
    }
  }
  const plainGate = draft.rule_summaries.find(
    (summary) =>
      summary.state_changes.length === 0 &&
      summary.inputs_and_guards.some(
        (part) => part.effect_control?.effect_point_id === output.id,
      ),
  );
  expect(plainGate).toBeDefined();
  expect(plainGate!.state_changes).toEqual([]);
  expect(
    draft.statements.some((statement) =>
      statement.text.startsWith("已存结果门控关联："),
    ),
  ).toBe(false);
  expect(
    report.mechanic_graph.nodes.filter(
      (node) =>
        node.kind === "effect" && node.id === gameplayEffectId(output.id),
    ),
  ).toHaveLength(1);
  if (fixture.kind === "and0")
    for (const recipe of recipes) {
      expect(recipe).toContain("AND[8 位]");
      expect(recipe).toContain("原字面常量 0");
      expect(recipe).toContain("不化简或重算");
    }
  for (const current of report.game_drafts) {
    expect(current.meaning_verification).toBe("unverified");
    expect(current.whole_game_rules_complete).toBe(false);
  }
  if (!caller) {
    expect(bridges.join("\n")).not.toContain("Caller");
    return;
  }
  for (const bridge of bridges) {
    expect(bridge).toContain("CallerGateBit");
    expect(bridge).toContain("CallerMode");
    expect(bridge).toContain("$80");
    expect(bridge).not.toContain("CallerWholeOnly");
    expect(bridge).not.toContain("Caller candidate");
  }
  expect(recipes.some((recipe) => recipe.includes("CallerStoredResult"))).toBe(
    true,
  );
  expect(draft.draft_text).toContain(
    "调用者候选胜利（待验证）：Caller candidate victory",
  );
  expect(draft.draft_text).toContain(
    "调用者候选进程推进（待验证）：Caller candidate progression",
  );
  expect(report.game_drafts[1]!.draft_text).not.toMatch(
    /已存结果门控关联：|CallerGateBit|CallerMode|CallerStoredResult/u,
  );
  for (const summary of draft.rule_summaries)
    for (const candidate of summary.candidate_results)
      expect(candidate).toMatchObject({
        basis: "caller-interpretation",
        verification: "unverified-meaning",
      });
}

async function runScenario(cli: TestCli, fixture: Fixture) {
  const workspace = await createTestTempDirectory(
      "rea-stored-gate-connection-",
    ),
    client = await connectTestMcp("cartridge-stored-gate-connection"),
    delivery = await createToolDelivery(client, cli, workspace),
    path = join(workspace, `${fixture.kind}.sfc`),
    digest = createHash("sha256").update(fixture.bytes).digest("hex");
  await writeFile(path, fixture.bytes);
  const parent = await delivery.invoke("discover-snes-code", {
      path,
      ...fixture.request,
    }),
    snapshot = JSON.stringify(parent),
    plain = await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
      source: parent,
    }),
    plainReport = cartridgeGameplayReportSchema.parse(plain.normalized_result),
    games = gameplayStoredGateConnectionGames(plainReport, fixture),
    input = { source: parent, games },
    wire = delivery.contract("analyze_cartridge_gameplay");
  expect(plain.confidence).toBe("inferred");
  expect(
    createHash("sha256")
      .update(await readFile(path))
      .digest("hex"),
  ).toBe(digest);
  assertDraft(parent, plainReport, fixture, false);
  expect(wire.input(input), JSON.stringify(wire.input.errors)).toBe(true);
  await unlink(path);
  const workflow = join(workspace, "gameplay.json");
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
      source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
      games,
    }),
    evidence,
  );
  expect(evidence.subject).toEqual(parent.subject);
  expect(evidence.parameters).toEqual({
    source_evidence_id: parent.evidence_id,
    games,
  });
  expect(evidence.evidence_links).toEqual([parent.evidence_id]);
  expect(evidence.confidence).toBe("inferred");
  expect(JSON.stringify(parent)).toBe(snapshot);
  const report = cartridgeGameplayReportSchema.parse(
    evidence.normalized_result,
  );
  for (const key of [
    "state_changes",
    "memory_accesses",
    "memory_flows",
    "input_candidates",
    "conditional_rules",
    "guard_effect_controls",
    "value_provenance",
    "mechanic_graph",
    "comparison_memory_sources",
    "comparison_stored_results",
    "comparison_stored_dependencies",
  ] as const)
    assert.deepEqual(report[key], plainReport[key]);
  assertDraft(parent, report, fixture, true);
}

cliTest(
  "connects exact SFC input and mode gate certificates to a stored-result condition through CLI/default SDK",
  ({ cli }) =>
    runScenario(cli, snesGameplayStoredGateConnectionCartridge("main")),
);
cliTest(
  "retains AND0 structural consumption without promoting gates to input influence after ROM deletion",
  ({ cli }) =>
    runScenario(cli, snesGameplayStoredGateConnectionCartridge("and0")),
);
