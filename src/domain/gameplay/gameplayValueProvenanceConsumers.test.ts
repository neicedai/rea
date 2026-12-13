import { expect, it } from "vitest";
import {
  cartridgeGameplayReportSchema,
  type CartridgeGameplayReport,
} from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { GameplayCausalIndex } from "./gameplayCausalSlice.js";
import { gameplayUpdateChainStatements } from "./gameplayUpdateChainStatements.js";
import { labelIndex } from "./gameplayDraftLabels.js";
import type { GameplayValueNode } from "./gameplayValueProvenance.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayValueProvenanceNarratives } from "./gameplayValueProvenanceNarrative.js";

const evidence = `ev_${"a".repeat(64)}`;
const arithmeticProgram = [
  0xa9, 2, 0x18, 0x69, 1, 0x8d, 0, 9, 0xad, 0, 9, 0xc9, 3, 0xd0, 1, 0xdb, 0xdb,
];
const mixedComparisonProgram = [
  0xd8, 0xa9, 2, 0x8d, 0, 9, 0xad, 0, 9, 0x8d, 2, 9, 0xad, 0, 9, 0x18, 0x69, 1,
  0x8d, 1, 9, 0xad, 1, 9, 0xcd, 2, 9, 0xd0, 1, 0xdb, 0xdb,
];
async function sample(program: readonly number[] = arithmeticProgram) {
  const fixture = await snesStateChangeFixture(program);
  const report = cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(fixture.source, evidence),
  );
  const rule = report.conditional_rules.find(
    (rule) => rule.admission === "followed",
  )!;
  return {
    ...fixture,
    report,
    rule,
    scope: new Set(report.points.map((point) => point.id)),
  };
}
function arithmetic(report: CartridgeGameplayReport) {
  const node = report.value_provenance!.nodes.find(
    (node) => node.kind === "arithmetic",
  );
  if (node?.kind !== "arithmetic" || node.width_bits !== 8)
    throw new Error("Expected the literal 8-bit ADC");
  return node;
}

it("keeps a register arithmetic recipe separate from the actual store and its target before-value", async () => {
  const { report, rule, scope } = await sample();
  const slice = new GameplayCausalIndex(report).slice(rule, scope),
    node = arithmetic(report);
  expect(slice.has_update).toBe(true);
  expect(
    slice.value_nodes.filter((value) => value.id === node.id),
  ).toHaveLength(1);
  expect(slice.changes).toHaveLength(1);
  expect(slice.changes[0]).toMatchObject({
    operation: "store",
    operand_reads: null,
  });
  const draft = report.game_drafts[0]!,
    summary = draft.rule_summaries.find(
      (summary) =>
        summary.condition_ref === rule.edge_ref &&
        summary.relation === "state-update-chain",
    )!;
  const text = summary.state_changes.map((part) => part.text).join("\n");
  expect(text).toContain("8 位带进位加法（ADC）");
  expect(text).toContain("原寄存器用值 $02");
  expect(text).toContain("原始操作数 $01");
  expect(text).toContain("源记录结果 $03");
  expect(text).not.toContain("WRAM[$900] 的实际操作前值 $02");
  expect(text).not.toContain(node.id);
  expect(report.mechanic_graph.links).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "value-write",
        value_mapping: { source_byte_position: 0, target_byte_position: 0 },
      }),
    ]),
  );
});

it("scopes every actual source read, operation and store without borrowing an omitted ancestor", async () => {
  const fixture = await sample([
    0xd8, 0xa9, 2, 0x8d, 0, 9, 0xad, 0, 9, 0x18, 0x69, 1, 0x8d, 1, 9, 0xad, 1,
    9, 0xc9, 3, 0xd0, 1, 0xdb, 0xdb,
  ]);
  const node = arithmetic(fixture.report),
    source = fixture.report.value_provenance!.nodes.find(
      (value) =>
        value.kind === "read" && value.point_id !== fixture.rule.branch.id,
    )!;
  const index = new GameplayCausalIndex(fixture.report),
    complete = index.slice(fixture.rule, fixture.scope);
  expect(complete.value_nodes.some((value) => value.id === source.id)).toBe(
    true,
  );
  for (const point of [
    source.point_id,
    node.point_id,
    complete.changes[0]!.point.id,
  ]) {
    const scope = new Set(fixture.scope);
    scope.delete(point);
    const sliced = index.slice(fixture.rule, scope);
    expect(sliced.stops.some((stop) => stop.reason === "out-of-scope")).toBe(
      true,
    );
    expect(sliced.value_nodes.some((value) => value.point_id === point)).toBe(
      false,
    );
    expect(sliced.value_inputs).toEqual([]);
  }
  const draft = fixture.report.game_drafts[0]!,
    summaryIndex = draft.rule_summaries.findIndex(
      (summary) =>
        summary.condition_ref === fixture.rule.edge_ref &&
        summary.relation === "state-update-chain",
    );
  expect(
    draft.state_summaries.find((state) => state.address === 0x900)!
      .related_rules,
  ).toContainEqual({
    rule_summary_index: summaryIndex,
    roles: ["write-target", "value-source"],
  });
});

it("retains a pure logical DAG without replacing existing direct memory-flow rule cards with a coarse update chain", async () => {
  const { report, rule, scope } = await sample([
    0xa9, 2, 0x29, 1, 0x8d, 0, 9, 0xad, 0, 9, 0xc9, 0, 0xd0, 1, 0xdb, 0xdb,
  ]);
  expect(
    report.value_provenance!.nodes.some((node) => node.kind === "logical"),
  ).toBe(true);
  expect(new GameplayCausalIndex(report).slice(rule, scope).has_update).toBe(
    false,
  );
  const summaries = report.game_drafts[0]!.rule_summaries.filter(
    (summary) => summary.condition_ref === rule.edge_ref,
  );
  expect(summaries.some((summary) => summary.relation === "memory-flow")).toBe(
    true,
  );
  expect(
    summaries.some((summary) => summary.relation === "state-update-chain"),
  ).toBe(false);
});

it("retains the full comparison dependency while covering only each terminal read's own update ancestry", async () => {
  const fixture = await sample(mixedComparisonProgram);
  const original = new GameplayCausalIndex(fixture.report),
    terminal = original.conditionFlows(fixture.rule),
    copy = terminal.find((flow) => flow.address === 0x902)!,
    updated = terminal.find((flow) => flow.address === 0x901)!;
  expect(copy).toBeDefined();
  expect(updated).toBeDefined();
  const clues = {
    ...fixture.report,
    memory_flows: fixture.report.memory_flows.map((flow) =>
      flow === copy && flow.space === "snes-wram"
        ? { ...flow, qualification: "local-join-last-writer" as const }
        : flow,
    ),
  };
  const index = new GameplayCausalIndex(clues),
    slice = index.slice(fixture.rule, fixture.scope),
    result = gameplayUpdateChainStatements({
      index,
      rules: [fixture.rule],
      scope: fixture.scope,
      labels: labelIndex(undefined, new Map()),
      game: undefined,
      outcome_supports: new Map(),
      inputWrites: new Map(),
    });
  expect(slice.terminal_flows.map((flow) => flow.read_ref)).toEqual([
    updated.read_ref,
  ]);
  expect(slice.qualification).toBe("local-join-last-writer");
  expect(slice.value_context).toBe(false);
  expect(slice.flows.some((flow) => flow.read_ref === copy.read_ref)).toBe(
    true,
  );
  expect(
    slice.changes.some((change) => change.point.id === copy.write_point_id),
  ).toBe(true);
  expect(
    result.coveredReads.get(fixture.rule.edge_ref)?.has(copy.read_ref),
  ).toBe(false);
  expect(
    result.coveredReads.get(fixture.rule.edge_ref)?.has(updated.read_ref),
  ).toBe(true);
  expect(
    fixture.report.game_drafts[0]!.rule_summaries.some(
      (summary) =>
        summary.condition_ref === fixture.rule.edge_ref &&
        summary.relation === "memory-flow",
    ),
  ).toBe(true);
  const scope = new Set(fixture.scope);
  scope.delete(arithmetic(fixture.report).point_id);
  const withoutUpdate = index.slice(fixture.rule, scope);
  expect(withoutUpdate.has_update).toBe(false);
  expect(withoutUpdate.terminal_flows).toEqual([]);
  expect(withoutUpdate.stops.map((stop) => stop.reason)).toContain(
    "out-of-scope",
  );
});

it("keeps independent terminal-read qualification when the older source format has no comparison records or roots", async () => {
  const fixture = await sample(mixedComparisonProgram),
    terminal = new GameplayCausalIndex(fixture.report).conditionFlows(
      fixture.rule,
    ),
    copy = terminal.find((flow) => flow.address === 0x902)!,
    updated = terminal.find((flow) => flow.address === 0x901)!,
    {
      comparisons: _comparisons,
      conditions: _conditions,
      ...legacyValues
    } = fixture.report.value_provenance!;
  const slice = new GameplayCausalIndex({
    ...fixture.report,
    value_provenance: legacyValues,
    memory_flows: fixture.report.memory_flows.map((flow) =>
      flow === copy && flow.space === "snes-wram"
        ? { ...flow, qualification: "local-join-last-writer" as const }
        : flow,
    ),
  }).slice(fixture.rule, fixture.scope);
  expect(slice.value_comparisons).toEqual([]);
  expect(slice.value_conditions).toEqual([]);
  expect(slice.terminal_flows.map((flow) => flow.read_ref)).toEqual([
    updated.read_ref,
  ]);
  expect(slice.qualification).toBe("local-path-last-writer");
  expect(slice.flows.some((flow) => flow.read_ref === copy.read_ref)).toBe(
    false,
  );
  expect(
    slice.changes.some((change) => change.point.id === copy.write_point_id),
  ).toBe(false);
});

it("does not revive earlier controller identity through a same-value constant reload", async () => {
  const { report, rule, scope } = await sample([
    0xad, 0x18, 0x42, 0x29, 0x80, 0x8d, 0, 9, 0xa9, 0x80, 0x8d, 0, 9, 0xad, 0,
    9, 0x18, 0x69, 1, 0x8d, 1, 9, 0xad, 1, 9, 0xc9, 0x81, 0xd0, 1, 0xdb, 0xdb,
  ]);
  expect(report.input_state_links).toHaveLength(1);
  const slice = new GameplayCausalIndex(report).slice(rule, scope);
  expect(slice.inputs).toEqual([]);
  expect(slice.value_inputs).toEqual([]);
  const summary = report.game_drafts[0]!.rule_summaries.find(
    (summary) =>
      summary.condition_ref === rule.edge_ref &&
      summary.relation === "state-update-chain",
  )!;
  expect(summary.inputs_and_guards).toEqual([]);
  expect(summary.state_changes.map((part) => part.text).join("\n")).toContain(
    "原寄存器用值 $80",
  );
});

it("retains unknown carry and missing source history instead of inventing a simple increment", async () => {
  const { report, rule } = await sample([
    0x69, 1, 0x8d, 0, 9, 0xad, 0, 9, 0xc9, 3, 0xd0, 1, 0xdb, 0xdb,
  ]);
  const summary = report.game_drafts[0]!.rule_summaries.find(
    (summary) =>
      summary.condition_ref === rule.edge_ref &&
      summary.relation === "state-update-chain",
  )!;
  const text = summary.state_changes.map((part) => part.text).join("\n");
  const unknownCarry = { ...arithmetic(report), carry_in: null };
  const rendered = gameplayValueProvenanceNarratives({
    nodes: [unknownCarry],
    stores: [],
    inputs: [],
    accesses: new Map(),
    labels: labelIndex(undefined, new Map()),
  });
  expect(rendered.values[0]!.text).toContain("进位输入 未知");
  expect(text).toContain("更早值来源未保留");
  expect(text).not.toContain("递增 WRAM");
  expect(summary.boundaries).toContain("更早的寄存器值来源未保留");
});

it("stops an inconsistent internal value cycle without publishing upstream values as a sequence", async () => {
  const fixture = await sample(),
    node = arithmetic(fixture.report);
  const cyclic: GameplayValueNode = {
    ...node,
    left: [{ node_id: node.id, byte_position: 0 }],
  };
  const clues = {
    ...fixture.report,
    value_provenance: {
      ...fixture.report.value_provenance!,
      nodes: fixture.report.value_provenance!.nodes.map((value) =>
        value.id === node.id ? cyclic : value,
      ),
    },
  };
  const index = new GameplayCausalIndex(clues),
    slice = index.slice(fixture.rule, fixture.scope);
  expect(slice.cyclic).toBe(true);
  expect(slice.stops).toContainEqual({ ref: node.id, reason: "cycle" });
  const result = gameplayUpdateChainStatements({
    index,
    rules: [fixture.rule],
    scope: fixture.scope,
    labels: labelIndex(undefined, new Map()),
    game: undefined,
    outcome_supports: new Map(),
    inputWrites: new Map(),
  });
  expect(result.statements[0]!.text).toContain("仅保留已证明的终端写入和读取");
  expect(
    result.summaries[0]!.state_changes.some((part) =>
      part.text.includes("带进位加法"),
    ),
  ).toBe(false);
});

it("walks one shared transport DAG iteratively and admits growth before retaining new value results", async () => {
  const fixture = await sample(),
    original = fixture.report.value_provenance!,
    store = original.stores[0]!,
    source = store.writes[0]!.source;
  const nodes: GameplayValueNode[] = [...original.nodes],
    added = new Set<string>();
  let tail = source;
  for (let index = 0; index < 2048; index++) {
    const node: GameplayValueNode = {
      id: `transport-${index}`,
      point_id: store.point_id,
      kind: "transport",
      width_bits: 8,
      source: tail,
      source_refs: store.source_refs,
    };
    nodes.push(node);
    added.add(node.id);
    tail = { node_id: node.id, byte_position: 0 };
  }
  const clues = {
    ...fixture.report,
    value_provenance: {
      ...original,
      nodes,
      stores: [{ ...store, writes: [{ ...store.writes[0]!, source: tail }] }],
    },
  };
  const snapshot = JSON.stringify(clues),
    phases: string[] = [];
  const allocation: GameplayAllocation = {
    reserve(_bytes, phase) {
      phases.push(phase);
    },
  };
  const index = new GameplayCausalIndex(clues, allocation),
    slice = index.slice(fixture.rule, fixture.scope);
  expect(slice.cyclic).toBe(false);
  expect(slice.value_nodes.filter((node) => added.has(node.id))).toHaveLength(
    2048,
  );
  expect(new Set(slice.value_nodes.map((node) => node.id)).size).toBe(
    slice.value_nodes.length,
  );
  expect(
    phases.filter((phase) => phase === "causal-value-result"),
  ).toHaveLength(slice.value_nodes.length);
  const rejecting: GameplayAllocation = {
    reserve(_bytes, phase) {
      if (phase === "causal-value-result")
        throw new Error("value result capacity");
    },
  };
  expect(() =>
    new GameplayCausalIndex(clues, rejecting).slice(
      fixture.rule,
      fixture.scope,
    ),
  ).toThrow("value result capacity");
  expect(JSON.stringify(clues)).toBe(snapshot);
});
