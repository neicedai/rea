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
import { gameplayValueProvenanceNarratives } from "./gameplayValueProvenanceNarrative.js";
import { gameplayRuleSummaryContextRules } from "./gameplayRuleSummaryContextOwners.js";
import { GameplayGuardContextIndex } from "./gameplayGuardContext.js";

const evidence = `ev_${"a".repeat(64)}`;
const directOverflow = [0xd8, 0xa9, 0x7f, 0x18, 0x69, 1, 0x70, 1, 0xdb, 0xdb];
async function sample(program = directOverflow, m = true) {
  const fixture = await snesStateChangeFixture(program, { m }),
    report = cartridgeGameplayReportSchema.parse(
      projectCartridgeGameplay(fixture.source, evidence),
    ),
    rule = report.conditional_rules.find(
      (rule) =>
        rule.admission === "followed" &&
        report.value_provenance?.conditions?.some(
          (root) =>
            root.point_id === rule.branch.id &&
            root.flag === rule.condition.flag &&
            "operation_id" in root &&
            report.value_provenance!.nodes.some(
              (node) =>
                node.id === root.operation_id && node.kind === "arithmetic",
            ),
        ),
    )!;
  return {
    ...fixture,
    report,
    rule,
    scope: new Set(report.points.map((point) => point.id)),
  };
}
function arithmetic(report: CartridgeGameplayReport) {
  const node = report.value_provenance?.nodes.find(
    (node) => node.kind === "arithmetic",
  );
  if (node?.kind !== "arithmetic")
    throw new Error("Missing original arithmetic operation");
  return node;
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

it("retains direct arithmetic flag chains with zero stores and keeps the native flag fact on its operation", async () => {
  const fixture = await sample(),
    node = arithmetic(fixture.report),
    slice = new GameplayCausalIndex(fixture.report).slice(
      fixture.rule,
      fixture.scope,
    );
  expect(fixture.report.value_provenance!.stores).toEqual([]);
  expect(slice.has_update).toBe(true);
  expect(slice.terminal_flows).toEqual([]);
  expect(slice.flows).toEqual([]);
  expect(slice.changes).toEqual([]);
  expect(slice.qualification).toBeNull();
  expect(slice.value_qualification).toBe("local-discovery-register-value");
  expect(slice.value_conditions).toEqual([
    expect.objectContaining({
      point_id: fixture.rule.branch.id,
      flag: "v",
      operation_id: node.id,
    }),
  ]);
  expect(node.flags_after?.v.value).toBe(true);
  expect(chain(fixture).qualification).toBeNull();
  expect(
    chain(fixture)
      .state_changes.map((part) => part.text)
      .join("\n"),
  ).toContain("本分支直接测试原 ADC 运算产生的 V 标志");
  expect(fixture.report.game_drafts[0]!.draft_text).toContain(
    "未记录实际 RAM 写入",
  );
  expect(fixture.rule.condition.subjects).toEqual([]);
  const links = fixture.report.mechanic_graph.links.filter(
    (link) => link.kind === "value-condition",
  );
  expect(links.length).toBeGreaterThan(0);
  expect(links).toContainEqual({
    from: `value:${node.id}`,
    to: `condition:${fixture.rule.edge_ref}`,
    kind: "value-condition",
    at_point_id: fixture.rule.branch.id,
    relation: "local-discovery-register-value",
    flag: "v",
    role: null,
    byte_position: null,
    mask: null,
    source_refs: slice.value_conditions[0]!.source_refs,
  });
  expect(
    links.every((link) => !("value_mapping" in link) && !("value" in link)),
  ).toBe(true);
});

it("walks from the tested flag through the actual RAM read to its physical prior RMW writer", async () => {
  const fixture = await sample([
      0xd8, 0xa9, 0xfe, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0x18, 0x69, 1, 0xb0,
      1, 0xdb, 0xdb,
    ]),
    node = arithmetic(fixture.report),
    index = new GameplayCausalIndex(fixture.report),
    slice = index.slice(fixture.rule, fixture.scope);
  expect(slice.terminal_flows).toEqual([]);
  expect(slice.flows.some((flow) => flow.address === 0x900)).toBe(true);
  expect(slice.changes.some((change) => change.operation === "increment")).toBe(
    true,
  );
  expect(slice.value_stores).toEqual([]);
  const read = slice.value_nodes.find((value) => value.kind === "read")!;
  expect(read).toBeDefined();
  expect(
    chain(fixture)
      .state_changes.map((part) => part.text)
      .join("\n"),
  ).toContain("8 位带进位加法（ADC）");
  expect(
    statements(index, fixture).coveredReads.get(fixture.rule.edge_ref)?.size,
  ).toBe(0);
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
  const scope = new Set(fixture.scope);
  scope.delete(read.point_id);
  const clipped = index.slice(fixture.rule, scope);
  expect(clipped.has_update).toBe(true);
  expect(clipped.value_nodes.some((value) => value.id === read.id)).toBe(false);
  expect(clipped.changes).toEqual([]);
  expect(clipped.stops.map((stop) => stop.reason)).toContain("out-of-scope");
  scope.add(read.point_id);
  scope.delete(node.point_id);
  const stopped = index.slice(fixture.rule, scope);
  expect(stopped.has_update).toBe(false);
  expect(stopped.value_conditions).toEqual([]);
  expect(stopped.value_nodes).toEqual([]);
  expect(stopped.stops.map((stop) => stop.reason)).toContain("out-of-scope");
});

it("selects the exact branch and flag and retains both bytes of a word operation", async () => {
  const fixture = await sample(
      [0xd8, 0xa9, 0xff, 0x7f, 0x18, 0x69, 1, 0, 0x70, 1, 0xdb, 0xdb],
      false,
    ),
    node = arithmetic(fixture.report),
    original = new GameplayCausalIndex(fixture.report).slice(
      fixture.rule,
      fixture.scope,
    );
  expect(node.width_bits).toBe(16);
  expect(node.left).toHaveLength(2);
  expect(node.right).toHaveLength(2);
  expect(
    original.value_nodes.filter((value) => value.id === node.id),
  ).toHaveLength(1);
  expect(new Set(original.value_nodes.map((value) => value.id)).size).toBe(
    original.value_nodes.length,
  );
  for (const source of [...node.left, ...node.right])
    expect(
      original.value_nodes.some((value) => value.id === source.node_id),
    ).toBe(true);
  expect(
    fixture.report.mechanic_graph.links.filter(
      (link) => link.kind === "value-operand" && link.to === `value:${node.id}`,
    ),
  ).toHaveLength(4);
  const root = fixture.report.value_provenance!.conditions!.find(
    (candidate) =>
      "operation_id" in candidate && candidate.operation_id === node.id,
  );
  if (root === undefined || !("operation_id" in root))
    throw new Error("Missing original arithmetic condition");
  for (const condition of [
    {
      ...root,
      point_id: "another-original-branch",
    },
    { ...root, flag: "c" as const },
  ]) {
    const slice = new GameplayCausalIndex({
      ...fixture.report,
      value_provenance: {
        ...fixture.report.value_provenance!,
        conditions: [condition],
      },
    }).slice(fixture.rule, fixture.scope);
    expect(slice.has_update).toBe(false);
    expect(slice.value_conditions).toEqual([]);
    expect(slice.value_nodes).toEqual([]);
  }
});

it("preserves an unknown native flag fact independently of a selected branch condition", async () => {
  const fixture = await sample(),
    node = arithmetic(fixture.report),
    condition = fixture.report.value_provenance!.conditions![0]!,
    unknown = {
      ...node,
      flags_after: {
        ...node.flags_after!,
        v: { ...node.flags_after!.v, value: null },
      },
    };
  const rendered = gameplayValueProvenanceNarratives({
    nodes: [unknown],
    stores: [],
    inputs: [],
    conditions: [condition],
    accesses: new Map(),
    labels: labelIndex(undefined, new Map()),
  });
  expect(rendered.values.map((part) => part.text).join("\n")).toContain(
    "原生标志记录为 未知",
  );
  expect(rendered.values.map((part) => part.text).join("\n")).toContain(
    "分支所选条件不替代此原生记录",
  );
  expect(unknown.flags_after.v.value).toBeNull();
  expect(fixture.rule.condition.value).toBe(true);
});

it("cuts an internal condition-root cycle while retaining only its original terminal arithmetic fact", async () => {
  const fixture = await sample(),
    node = arithmetic(fixture.report);
  if (node.width_bits !== 8) throw new Error("Expected byte operation");
  const cyclic: GameplayValueNode = {
      ...node,
      left: [{ node_id: node.id, byte_position: 0 }],
    },
    clues = {
      ...fixture.report,
      value_provenance: {
        ...fixture.report.value_provenance!,
        nodes: fixture.report.value_provenance!.nodes.map((value) =>
          value.id === node.id ? cyclic : value,
        ),
      },
    },
    snapshot = JSON.stringify(clues),
    index = new GameplayCausalIndex(clues),
    slice = index.slice(fixture.rule, fixture.scope);
  expect(slice.cyclic).toBe(true);
  expect(slice.has_update).toBe(true);
  const result = statements(index, fixture);
  expect(result.statements[0]!.text).toContain("不把循环展示为执行顺序");
  expect(
    result.summaries[0]!.state_changes.map((part) => part.text).join("\n"),
  ).toContain("原 ADC 运算产生的 V 标志");
  expect(result.summaries[0]!.inputs_and_guards).toEqual([]);
  expect(() =>
    new GameplayCausalIndex(clues, {
      reserve(_bytes, phase) {
        if (phase === "causal-value-result")
          throw new Error("condition value capacity");
      },
    }).slice(fixture.rule, fixture.scope),
  ).toThrow("condition value capacity");
  expect(JSON.stringify(clues)).toBe(snapshot);
});

it.each([
  [0x90, "c"],
  [0xd0, "z"],
  [0x30, "n"],
  [0x70, "v"],
] as const)(
  "links the exact tested flag for branch opcode %s",
  async (opcode, flag) => {
    const fixture = await sample([
        0xd8,
        0xa9,
        0x7f,
        0x18,
        0x69,
        1,
        opcode,
        1,
        0xdb,
        0xdb,
      ]),
      node = arithmetic(fixture.report),
      slice = new GameplayCausalIndex(fixture.report).slice(
        fixture.rule,
        fixture.scope,
      );
    expect(fixture.rule.condition.flag).toBe(flag);
    expect(slice.value_conditions[0]!.flag).toBe(flag);
    expect(fixture.report.mechanic_graph.links).toContainEqual(
      expect.objectContaining({
        kind: "value-condition",
        from: `value:${node.id}`,
        to: `condition:${fixture.rule.edge_ref}`,
        flag,
        role: null,
        byte_position: null,
        mask: null,
      }),
    );
    expect(fixture.rule.condition.subjects).toEqual([]);
    expect(
      chain(fixture)
        .state_changes.map((part) => part.text)
        .join("\n"),
    ).toContain(`产生的 ${flag.toUpperCase()} 标志`);
  },
);

it("attaches only original path-order guard packets to a flag-only terminal owner", async () => {
  const fixture = await sample([
      0xd8, 0xad, 0x18, 0x42, 0x29, 0x80, 0xf0, 9, 0xa9, 0x7f, 0x18, 0x69, 1,
      0x70, 1, 0xdb, 0xdb, 0xdb,
    ]),
    root = fixture.report.value_provenance!.conditions!.find(
      (root) => root.point_id === fixture.rule.branch.id,
    )!,
    packet = fixture.report.guard_continuations!.find(
      (packet) => packet.to_edge_ref === fixture.rule.edge_ref,
    )!;
  if (!("operation_id" in root))
    throw new Error("Missing original arithmetic guard root");
  expect(packet).toBeDefined();
  expect(fixture.rule.effects).toEqual([]);
  const historical = chain(fixture).inputs_and_guards.filter(
    (part) => part.guard_path !== undefined,
  );
  expect(historical).toHaveLength(1);
  expect(historical[0]!.guard_path?.to_edge_ref).toBe(fixture.rule.edge_ref);
  expect(historical[0]!.text).toContain(
    "不表示同时成立、持续有效或构成独占操作条件",
  );
  expect(
    gameplayRuleSummaryContextRules({
      rule: fixture.rule,
      guards: [],
      changes: [],
      value_conditions: [root],
    }),
  ).toEqual([fixture.rule]);
  expect(
    gameplayRuleSummaryContextRules({
      rule: fixture.rule,
      guards: [],
      changes: [],
      value_conditions: [{ ...root, flag: "c" }],
    }),
  ).toEqual([]);
  const limited = new Set(fixture.scope);
  limited.delete(packet.corridor_point_ids[0]!);
  const context = new GameplayGuardContextIndex({
    source: fixture.source,
    rules: fixture.report.conditional_rules,
    continuations: [packet],
    scope: limited,
    labels: labelIndex(undefined, new Map()),
  });
  expect(context.forRules([fixture.rule]).statements).toEqual([]);
  const unguarded = new GameplayGuardContextIndex({
    source: fixture.source,
    rules: fixture.report.conditional_rules,
    continuations: [],
    scope: fixture.scope,
    labels: labelIndex(undefined, new Map()),
  });
  expect(unguarded.forRules([fixture.rule]).statements).toEqual([]);
});

it("keeps coarse numeric controller sources and caller outcome meanings independently unverified", async () => {
  const fixture = await sample([
      0xd8, 0xad, 0x18, 0x42, 0x18, 0x69, 1, 0x70, 1, 0xdb, 0xdb,
    ]),
    input = fixture.report.input_candidates[0]!,
    report = cartridgeGameplayReportSchema.parse(
      projectCartridgeGameplay(fixture.source, evidence, [
        {
          id: "game",
          title: "Authored arithmetic condition",
          entry_point_ids: [fixture.report.entry_points[0]!.point_id!],
          objective: null,
          controls: [
            {
              id: "button",
              access_ref: input.access_ref,
              mask: 128,
              button: "CallerAction",
              description: "Caller bit meaning",
            },
          ],
          variables: [],
          outcomes: [
            {
              id: "win",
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
  expect(
    summary.inputs_and_guards.map((part) => part.text).join("\n"),
  ).toContain("实际读取字节参与所列寄存器值的生成");
  expect(
    summary.inputs_and_guards.map((part) => part.text).join("\n"),
  ).not.toContain("CallerAction");
  expect(summary.candidate_results[0]).toMatchObject({
    basis: "caller-interpretation",
    verification: "unverified-meaning",
    annotation_ids: ["win"],
  });
  expect(
    summary.state_changes.every((part) => part.basis === "static-derivation"),
  ).toBe(true);
  expect(fixture.rule.condition.outcome_basis).toBe("source-condition");
  expect(arithmetic(fixture.report).flags_after!.v.value).toBeNull();
});

it("describes the actual SBC flag producer without inventing a register result store", async () => {
  const fixture = await sample([
      0xd8, 0xa9, 0x80, 0x38, 0xe9, 1, 0x70, 1, 0xdb, 0xdb,
    ]),
    node = arithmetic(fixture.report),
    slice = new GameplayCausalIndex(fixture.report).slice(
      fixture.rule,
      fixture.scope,
    );
  expect(node).toMatchObject({
    operator: "SBC",
    before: [{ value: 128 }],
    operand: [{ value: 1 }],
    result: [{ value: 127 }],
    flags_after: { v: { value: true } },
  });
  expect(slice.value_stores).toEqual([]);
  expect(slice.changes).toEqual([]);
  const text = chain(fixture)
    .state_changes.map((part) => part.text)
    .join("\n");
  expect(text).toContain("8 位带借位减法（SBC）");
  expect(text).toContain("原 SBC 运算产生的 V 标志");
  const snapshot = JSON.stringify(fixture.report);
  expect(
    () =>
      new GameplayCausalIndex(fixture.report, {
        reserve(_bytes, phase) {
          if (phase === "causal-value-condition-index")
            throw new Error("condition root capacity");
        },
      }),
  ).toThrow("condition root capacity");
  expect(() =>
    projectCartridgeGameplay(fixture.source, evidence, undefined, {
      reserve(_bytes, phase) {
        if (phase === "graph-value-condition")
          throw new Error("condition graph capacity");
      },
    }),
  ).toThrow("condition graph capacity");
  expect(JSON.stringify(fixture.report)).toBe(snapshot);
});
