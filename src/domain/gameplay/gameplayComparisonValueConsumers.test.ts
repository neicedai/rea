import { expect, it } from "vitest";
import { cartridgeGameplayReportSchema } from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { GameplayCausalIndex } from "./gameplayCausalSlice.js";
import { gameplayUpdateChainStatements } from "./gameplayUpdateChainStatements.js";
import { labelIndex } from "./gameplayDraftLabels.js";
import type { GameplayValueNode } from "./gameplayValueProvenance.js";

const evidence = `ev_${"a".repeat(64)}`;
const counterThreshold = [
  0xd8, 0xa9, 2, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0x18, 0x69, 1, 0xc9, 4,
  0xb0, 1, 0xdb, 0xdb,
];
async function sample(program = counterThreshold, m = true) {
  const fixture = await snesStateChangeFixture(program, { m }),
    report = cartridgeGameplayReportSchema.parse(
      projectCartridgeGameplay(fixture.source, evidence),
    ),
    root = report.value_provenance!.conditions!.find(
      (root) => "comparison_id" in root,
    )!,
    rule = report.conditional_rules.find(
      (rule) =>
        rule.admission === "followed" &&
        rule.branch.id === root.point_id &&
        rule.condition.flag === root.flag,
    )!,
    comparison = report.value_provenance!.comparisons!.find(
      (comparison) =>
        "comparison_id" in root && comparison.id === root.comparison_id,
    )!;
  return {
    ...fixture,
    report,
    root,
    rule,
    comparison,
    scope: new Set(report.points.map((point) => point.id)),
  };
}
function chain(fixture: Awaited<ReturnType<typeof sample>>) {
  return fixture.report.game_drafts[0]!.rule_summaries.find(
    (summary) =>
      summary.condition_ref === fixture.rule.edge_ref &&
      summary.relation === "state-update-chain",
  )!;
}
function statements(
  index: GameplayCausalIndex,
  fixture: Awaited<ReturnType<typeof sample>>,
) {
  return gameplayUpdateChainStatements({
    index,
    rules: [fixture.rule],
    scope: fixture.scope,
    labels: labelIndex(undefined, new Map()),
    game: undefined,
    outcome_supports: new Map(),
    inputWrites: new Map(),
  });
}

it("recovers an unstored arithmetic result through its real CMP threshold to the original RAM read and prior writer", async () => {
  const fixture = await sample(),
    slice = new GameplayCausalIndex(fixture.report).slice(
      fixture.rule,
      fixture.scope,
    );
  expect(fixture.comparison).toMatchObject({
    operator: "CMP",
    register: "a",
    width_bits: 8,
    before: [{ value: 4 }],
    operand: [{ value: 4 }],
    flags_after: { c: { value: true } },
  });
  expect("result" in fixture.comparison).toBe(false);
  expect(slice.has_update).toBe(true);
  expect(slice.value_comparisons).toEqual([fixture.comparison]);
  expect(slice.terminal_flows).toEqual([]);
  expect(
    slice.value_nodes.some(
      (node) =>
        node.kind === "arithmetic" && node.flags_after!.c.value === false,
    ),
  ).toBe(true);
  expect(slice.changes.some((change) => change.operation === "increment")).toBe(
    true,
  );
  expect(slice.flows.some((flow) => flow.address === 0x900)).toBe(true);
  expect(slice.value_stores).toEqual([]);
  expect(fixture.rule.condition.predicate).toMatchObject({
    kind: "comparison",
    operator: "unsigned-ge",
    operand: { value: 4 },
  });
  expect(fixture.rule.condition.subjects).toEqual([]);
  const text = chain(fixture)
    .state_changes.map((part) => part.text)
    .join("\n");
  expect(text).toContain("带进位加法（ADC）");
  expect(text).toContain("8 位寄存器 A 比较（CMP）");
  expect(text).toContain("不产生或写回寄存器结果字节");
  expect(text).toContain("原 CMP 比较产生的 C 标志");
  const graph = fixture.report.mechanic_graph;
  expect(graph.nodes).toContainEqual(
    expect.objectContaining({
      id: `comparison:${fixture.comparison.id}`,
      kind: "comparison",
      point_id: fixture.comparison.point_id,
    }),
  );
  expect(
    graph.nodes.some((node) => node.id === `value:${fixture.comparison.id}`),
  ).toBe(false);
  expect(graph.links).toContainEqual(
    expect.objectContaining({
      from: `comparison:${fixture.comparison.id}`,
      to: `condition:${fixture.rule.edge_ref}`,
      kind: "value-condition",
      flag: "c",
      role: null,
      byte_position: null,
      mask: null,
    }),
  );
  expect(
    graph.links.filter(
      (link) =>
        link.kind === "comparison-operand" &&
        link.to === `comparison:${fixture.comparison.id}`,
    ),
  ).toHaveLength(2);
  const summaryIndex = fixture.report.game_drafts[0]!.rule_summaries.indexOf(
    chain(fixture),
  );
  expect(
    fixture.report.game_drafts[0]!.state_summaries.find(
      (state) => state.address === 0x900,
    )!.related_rules,
  ).toContainEqual({
    rule_summary_index: summaryIndex,
    roles: ["write-target", "update-operand", "value-source"],
  });
});

it("does not turn a plain comparison or copied RAM value into a register update or cover its independent memory-flow card", async () => {
  const fixture = await sample([
      0xd8, 0xa9, 2, 0x8d, 0, 9, 0xad, 0, 9, 0xc9, 2, 0xb0, 1, 0xdb, 0xdb,
    ]),
    index = new GameplayCausalIndex(fixture.report),
    slice = index.slice(fixture.rule, fixture.scope);
  expect(fixture.report.value_provenance!.comparisons).toHaveLength(1);
  expect(slice.has_update).toBe(false);
  expect(slice.value_comparisons).toEqual([]);
  expect(slice.value_conditions).toEqual([]);
  expect(chain(fixture)).toBeUndefined();
  expect(
    fixture.report.game_drafts[0]!.rule_summaries.some(
      (summary) =>
        summary.condition_ref === fixture.rule.edge_ref &&
        summary.relation === "memory-flow",
    ),
  ).toBe(true);
  expect(
    statements(index, fixture).coveredReads.has(fixture.rule.edge_ref),
  ).toBe(false);
});

it("retains both word sides as one comparison dependency after M changes and keeps the RHS actual reads", async () => {
  const fixture = await sample(
      [
        0xd8, 0xa9, 1, 1, 0x8d, 2, 9, 0xa9, 0xff, 0, 0x8d, 0, 9, 0xee, 0, 9,
        0xad, 0, 9, 0x18, 0x69, 1, 0, 0xcd, 2, 9, 0xe2, 0x20, 0xb0, 1, 0xdb,
        0xdb,
      ],
      false,
    ),
    index = new GameplayCausalIndex(fixture.report),
    slice = index.slice(fixture.rule, fixture.scope);
  expect(fixture.comparison).toMatchObject({
    width_bits: 16,
    before: [{ value: 1 }, { value: 1 }],
    operand: [{ value: 1 }, { value: 1 }],
  });
  expect(fixture.comparison.left).toHaveLength(2);
  expect(fixture.comparison.right).toHaveLength(2);
  for (const source of [
    ...fixture.comparison.left,
    ...fixture.comparison.right,
  ])
    expect(slice.value_nodes.some((node) => node.id === source.node_id)).toBe(
      true,
    );
  expect(slice.flows.some((flow) => flow.address === 0x902)).toBe(true);
  expect(slice.flows.some((flow) => flow.address === 0x903)).toBe(true);
  expect(slice.value_comparisons).toHaveLength(1);
  expect(fixture.rule.condition.predicate).toMatchObject({
    kind: "comparison",
    width_bits: 16,
  });
  const links = fixture.report.mechanic_graph.links.filter(
    (link) =>
      link.kind === "comparison-operand" &&
      link.to === `comparison:${fixture.comparison.id}`,
  );
  expect(links).toHaveLength(4);
  expect(
    links.map((link) => ({ role: link.role, position: link.byte_position })),
  ).toEqual([
    { role: "lhs", position: 0 },
    { role: "lhs", position: 1 },
    { role: "rhs", position: 0 },
    { role: "rhs", position: 1 },
  ]);
  expect(
    fixture.report.game_drafts[0]!.rule_summaries.some(
      (summary) =>
        summary.condition_ref === fixture.rule.edge_ref &&
        summary.relation === "memory-flow",
    ),
  ).toBe(true);
  expect(
    statements(index, fixture).coveredReads.get(fixture.rule.edge_ref)?.size,
  ).toBe(0);
});

it("requires the exact comparison and every traversed source to stay inside the selected game scope", async () => {
  const fixture = await sample(),
    index = new GameplayCausalIndex(fixture.report),
    complete = index.slice(fixture.rule, fixture.scope),
    read = complete.value_nodes.find((node) => node.kind === "read")!;
  const withoutRead = new Set(fixture.scope);
  withoutRead.delete(read.point_id);
  const clipped = index.slice(fixture.rule, withoutRead);
  expect(clipped.has_update).toBe(true);
  expect(clipped.value_comparisons).toHaveLength(1);
  expect(clipped.value_nodes.some((node) => node.id === read.id)).toBe(false);
  expect(clipped.changes).toEqual([]);
  expect(clipped.stops.map((stop) => stop.reason)).toContain("out-of-scope");
  const withoutComparison = new Set(fixture.scope);
  withoutComparison.delete(fixture.comparison.point_id);
  const stopped = index.slice(fixture.rule, withoutComparison);
  expect(stopped.has_update).toBe(false);
  expect(stopped.value_conditions).toEqual([]);
  expect(stopped.value_comparisons).toEqual([]);
  expect(stopped.value_nodes).toEqual([]);
  expect(stopped.stops.map((stop) => stop.reason)).toContain("out-of-scope");
});

it.each([
  {
    load: 0xae,
    modify: 0xe8,
    compare: 0xe0,
    operator: "CPX",
    register: "x",
    unary: "INX",
  },
  {
    load: 0xac,
    modify: 0xc8,
    compare: 0xc0,
    operator: "CPY",
    register: "y",
    unary: "INY",
  },
])(
  "connects the original $operator inputs through an unstored $unary value",
  async ({ load, modify, compare, operator, register, unary }) => {
    const fixture = await sample([
        0xd8,
        0xa9,
        2,
        0x8d,
        0,
        9,
        load,
        0,
        9,
        modify,
        compare,
        3,
        0xb0,
        1,
        0xdb,
        0xdb,
      ]),
      slice = new GameplayCausalIndex(fixture.report).slice(
        fixture.rule,
        fixture.scope,
      );
    expect(fixture.comparison).toMatchObject({
      operator,
      register,
      before: [{ value: 3 }],
      operand: [{ value: 3 }],
    });
    expect(slice.has_update).toBe(true);
    expect(
      slice.value_nodes.some(
        (node) => node.kind === "unary" && node.operator === unary,
      ),
    ).toBe(true);
    expect(slice.changes.every((change) => change.operation === "store")).toBe(
      true,
    );
    expect(fixture.report.game_drafts[0]!.draft_text).toContain(
      "包含 0 次更新",
    );
    expect(fixture.report.game_drafts[0]!.draft_text).toContain(
      "另保留 1 个寄存器运算分析点",
    );
  },
);

it("keeps unknown native comparison flags separate from candidate outcomes and coarse controller dependencies", async () => {
  const fixture = await sample([
      0xd8, 0xad, 0x18, 0x42, 0x18, 0x69, 1, 0xc9, 4, 0xb0, 1, 0xdb, 0xdb,
    ]),
    input = fixture.report.input_candidates[0]!,
    report = cartridgeGameplayReportSchema.parse(
      projectCartridgeGameplay(fixture.source, evidence, [
        {
          id: "game",
          title: "Authored threshold",
          entry_point_ids: [fixture.report.entry_points[0]!.point_id!],
          objective: null,
          controls: [
            {
              id: "bit",
              access_ref: input.access_ref,
              mask: 128,
              button: "CallerAction",
              description: "Bit-specific caller label",
            },
          ],
          variables: [],
          outcomes: [
            {
              id: "candidate",
              edge_ref: fixture.rule.edge_ref,
              kind: "win",
              description: "Caller victory hypothesis",
            },
          ],
        },
      ]),
    ),
    summary = report.game_drafts[0]!.rule_summaries.find(
      (summary) =>
        summary.condition_ref === fixture.rule.edge_ref &&
        summary.relation === "state-update-chain",
    )!;
  expect(fixture.comparison.flags_after.c.value).toBeNull();
  expect(fixture.comparison.before[0]!.value).toBeNull();
  expect(summary.state_changes.map((part) => part.text).join("\n")).toContain(
    "该比较的原生标志记录为 未知",
  );
  expect(
    summary.inputs_and_guards.map((part) => part.text).join("\n"),
  ).toContain("实际读取字节参与所列寄存器值的生成");
  expect(
    summary.inputs_and_guards.map((part) => part.text).join("\n"),
  ).not.toContain("CallerAction");
  expect(summary.candidate_results[0]).toMatchObject({
    basis: "caller-interpretation",
    verification: "unverified-meaning",
    annotation_ids: ["candidate"],
  });
  expect(
    summary.state_changes.every((part) => part.basis === "static-derivation"),
  ).toBe(true);
  expect(report.game_drafts[0]!.draft_text).toContain("未记录实际 RAM 写入");
  expect(report.game_drafts[0]!.draft_text).toContain(
    "另保留 1 个寄存器运算分析点",
  );
});

it("retains only the native comparison terminal facts when an internal value dependency cycles and admits allocation before growth", async () => {
  const fixture = await sample(),
    original = fixture.report.value_provenance!,
    node = original.nodes.find((node) => node.kind === "arithmetic")!;
  if (node.kind !== "arithmetic" || node.width_bits !== 8)
    throw new Error("Missing byte arithmetic");
  const cyclic: GameplayValueNode = {
      ...node,
      left: [{ node_id: node.id, byte_position: 0 }],
    },
    clues = {
      ...fixture.report,
      value_provenance: {
        ...original,
        nodes: original.nodes.map((value) =>
          value.id === node.id ? cyclic : value,
        ),
      },
    },
    snapshot = JSON.stringify(clues),
    index = new GameplayCausalIndex(clues),
    slice = index.slice(fixture.rule, fixture.scope),
    result = statements(index, fixture);
  expect(slice.cyclic).toBe(true);
  expect(slice.has_update).toBe(true);
  expect(slice.value_comparisons).toHaveLength(1);
  expect(
    result.summaries[0]!.state_changes.map((part) => part.text).join("\n"),
  ).toContain("原 CMP 比较产生的 C 标志");
  expect(
    result.summaries[0]!.state_changes.map((part) => part.text).join("\n"),
  ).not.toContain("带进位加法（ADC）");
  expect(result.summaries[0]!.inputs_and_guards).toEqual([]);
  for (const phase of ["causal-comparison-index", "causal-comparison-result"])
    expect(() =>
      new GameplayCausalIndex(clues, {
        reserve(_bytes, current) {
          if (current === phase) throw new Error(phase);
        },
      }).slice(fixture.rule, fixture.scope),
    ).toThrow(phase);
  expect(() =>
    projectCartridgeGameplay(fixture.source, evidence, undefined, {
      reserve(_bytes, phase) {
        if (phase === "graph-comparison-operand")
          throw new Error("comparison graph capacity");
      },
    }),
  ).toThrow("comparison graph capacity");
  expect(JSON.stringify(clues)).toBe(snapshot);
});

it("keeps the threshold's original guard packet when an unstored ADC adds an update beside a separate RHS RMW terminal flow", async () => {
  const fixture = await sample([
      0xd8, 0xad, 0x18, 0x42, 0x29, 0x80, 0xf0, 20, 0xa9, 4, 0x8d, 2, 9, 0xee,
      2, 9, 0xa9, 4, 0x18, 0x69, 1, 0xcd, 2, 9, 0xb0, 1, 0xdb, 0xdb, 0xdb,
    ]),
    slice = new GameplayCausalIndex(fixture.report).slice(
      fixture.rule,
      fixture.scope,
    ),
    packet = fixture.report.guard_continuations!.find(
      (packet) => packet.to_edge_ref === fixture.rule.edge_ref,
    )!;
  expect(slice.has_update).toBe(true);
  expect(slice.terminal_flows).toHaveLength(1);
  expect(slice.terminal_flows[0]!.address).toBe(0x902);
  expect(slice.value_nodes.some((node) => node.kind === "arithmetic")).toBe(
    true,
  );
  expect(slice.value_context).toBe(true);
  expect(packet).toBeDefined();
  expect(chain(fixture).inputs_and_guards).toContainEqual(
    expect.objectContaining({
      guard_path: expect.objectContaining({
        from_edge_ref: packet.from_edge_ref,
        to_edge_ref: fixture.rule.edge_ref,
      }),
    }),
  );
  expect(
    chain(fixture)
      .inputs_and_guards.map((part) => part.text)
      .join("\n"),
  ).toContain("不表示同时成立、持续有效或构成独占操作条件");
  expect("value_context" in fixture.report).toBe(false);
});
