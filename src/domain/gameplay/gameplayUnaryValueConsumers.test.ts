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

const evidence = `ev_${"a".repeat(64)}`;
const shiftedCounter = [
  0xd8, 0xa9, 2, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0x0a, 0x8d, 1, 9, 0xad, 1,
  9, 0xc9, 6, 0xd0, 1, 0xdb, 0xdb,
];
async function sample(program = shiftedCounter, m = true) {
  const fixture = await snesStateChangeFixture(program, { m }),
    report = cartridgeGameplayReportSchema.parse(
      projectCartridgeGameplay(fixture.source, evidence),
    ),
    rule = report.conditional_rules.find(
      (rule) => rule.admission === "followed",
    )!;
  return {
    ...fixture,
    report,
    rule,
    scope: new Set(report.points.map((point) => point.id)),
  };
}
function unary(report: CartridgeGameplayReport) {
  const node = report.value_provenance!.nodes.find(
    (node) => node.kind === "unary",
  );
  if (node?.kind !== "unary") throw new Error("Missing original unary node");
  return node;
}
function chain(fixture: Awaited<ReturnType<typeof sample>>) {
  return fixture.report.game_drafts[0]!.rule_summaries.find(
    (summary) =>
      summary.condition_ref === fixture.rule.edge_ref &&
      summary.relation === "state-update-chain",
  )!;
}

it("keeps the original RAM read and update through a register shift without converting the later store to an RMW", async () => {
  const fixture = await sample(),
    node = unary(fixture.report),
    slice = new GameplayCausalIndex(fixture.report).slice(
      fixture.rule,
      fixture.scope,
    );
  expect(node).toMatchObject({
    operator: "ASL",
    register: "a",
    width_bits: 8,
    before: [{ value: 3 }],
    result: [{ value: 6 }],
    carry_in: null,
  });
  expect(slice.has_update).toBe(true);
  expect(
    slice.value_nodes.filter((value) => value.id === node.id),
  ).toHaveLength(1);
  expect(slice.flows.some((flow) => flow.address === 0x900)).toBe(true);
  expect(slice.changes.some((change) => change.operation === "increment")).toBe(
    true,
  );
  const target = slice.changes.find((change) =>
    change.writes.some((write) => write.address === 0x901),
  )!;
  expect(target).toMatchObject({ operation: "store", operand_reads: null });
  expect(target.write_facts.every((fact) => fact.phase === "store")).toBe(true);
  const text = chain(fixture)
    .state_changes.map((part) => part.text)
    .join("\n");
  expect(text).toContain("8 位寄存器 A 左移（ASL）");
  expect(text).toContain("原寄存器用值 $03");
  expect(text).toContain("源记录结果 $06");
  expect(text).toContain("不表示读取了随后存储目标的旧值");
  expect(text).not.toContain(node.id);
  expect(text).not.toContain("WRAM[$901] 的实际操作前值 $03");
});

it("counts a unary calculation separately from actual RAM RMW events even with a constant origin", async () => {
  const fixture = await sample([
    0xd8, 0xa9, 2, 0x0a, 0x8d, 0, 9, 0xad, 0, 9, 0xc9, 4, 0xd0, 1, 0xdb, 0xdb,
  ]);
  const slice = new GameplayCausalIndex(fixture.report).slice(
    fixture.rule,
    fixture.scope,
  );
  expect(slice.has_update).toBe(true);
  expect(slice.changes).toHaveLength(1);
  expect(slice.changes[0]!.operation).toBe("store");
  expect(fixture.report.game_drafts[0]!.draft_text).toContain("包含 0 次更新");
  expect(fixture.report.game_drafts[0]!.draft_text).toContain(
    "另保留 1 个寄存器运算分析点",
  );
  expect(
    chain(fixture).state_changes.some((part) => part.text.includes("（ASL）")),
  ).toBe(true);
});

it("requires every actual unary source and operation to stay in the selected game scope", async () => {
  const fixture = await sample(),
    node = unary(fixture.report),
    original = new GameplayCausalIndex(fixture.report),
    complete = original.slice(fixture.rule, fixture.scope),
    read = complete.value_nodes.find((value) => value.kind === "read")!;
  expect(read).toBeDefined();
  const withoutRead = new Set(fixture.scope);
  withoutRead.delete(read.point_id);
  const clipped = original.slice(fixture.rule, withoutRead);
  expect(clipped.stops.some((stop) => stop.reason === "out-of-scope")).toBe(
    true,
  );
  expect(clipped.value_nodes.some((value) => value.id === read.id)).toBe(false);
  expect(
    clipped.changes.some((change) => change.operation === "increment"),
  ).toBe(false);
  const withoutUnary = new Set(fixture.scope);
  withoutUnary.delete(node.point_id);
  const stopped = original.slice(fixture.rule, withoutUnary);
  expect(stopped.has_update).toBe(false);
  expect(stopped.terminal_flows).toEqual([]);
  expect(stopped.value_nodes).toEqual([]);
  expect(stopped.stops.some((stop) => stop.reason === "out-of-scope")).toBe(
    true,
  );
});

it("keeps both original bytes on one word shift and maps each stored output byte without dropping cross-byte dependencies", async () => {
  const fixture = await sample(
    [
      0xd8, 0xa9, 0, 1, 0x4a, 0x8d, 0, 9, 0xad, 0, 9, 0xc9, 0x80, 0, 0xd0, 1,
      0xdb, 0xdb,
    ],
    false,
  );
  const node = unary(fixture.report),
    slice = new GameplayCausalIndex(fixture.report).slice(
      fixture.rule,
      fixture.scope,
    );
  expect(node).toMatchObject({
    width_bits: 16,
    operator: "LSR",
    before: [{ value: 0 }, { value: 1 }],
    result: [{ value: 128 }, { value: 0 }],
  });
  expect(node.sources).toHaveLength(2);
  expect(
    slice.value_nodes.filter((value) => value.id === node.id),
  ).toHaveLength(1);
  const operands = fixture.report.mechanic_graph.links.filter(
    (link) => link.kind === "value-operand" && link.to === `value:${node.id}`,
  );
  expect(operands).toHaveLength(2);
  expect(
    operands.map((link) => {
      if (link.kind !== "value-operand")
        throw new Error("Expected an original unary operand edge");
      return link.value_mapping;
    }),
  ).toEqual([
    {
      source_byte_position: node.sources[0]!.byte_position,
      target_byte_position: 0,
    },
    {
      source_byte_position: node.sources[1]!.byte_position,
      target_byte_position: 1,
    },
  ]);
  const writes = fixture.report.value_provenance!.stores.flatMap(
    (store) => store.writes,
  );
  expect(new Set(writes.map((write) => write.byte_position))).toEqual(
    new Set([0, 1]),
  );
  const text = chain(fixture)
    .state_changes.map((part) => part.text)
    .join("\n");
  expect(text).toContain("低字节 $00、高字节 $01");
  expect(text).toContain("低字节 $80、高字节 $00");
});

it("keeps coarse numeric input dependencies separate from bit-specific button interpretations", async () => {
  const fixture = await sample([
    0xd8, 0xad, 0x18, 0x42, 0x0a, 0x8d, 0, 9, 0xad, 0, 9, 0xc9, 0, 0xd0, 1,
    0xdb, 0xdb,
  ]);
  const input = fixture.report.input_candidates[0]!,
    node = unary(fixture.report),
    sliced = new GameplayCausalIndex(fixture.report).slice(
      fixture.rule,
      fixture.scope,
    );
  expect(sliced.value_inputs.map((read) => read.source_ref)).toContain(
    input.access_ref,
  );
  const rendered = gameplayValueProvenanceNarratives({
    nodes: [node],
    stores: [],
    inputs: sliced.value_inputs,
    accesses: new Map(
      fixture.report.memory_accesses.map((access) => [
        access.source_ref,
        access,
      ]),
    ),
    labels: labelIndex(
      {
        id: "current",
        title: "Current",
        entry_point_ids: [fixture.report.entry_points[0]!.point_id!],
        objective: null,
        controls: [
          {
            id: "button",
            access_ref: input.access_ref,
            mask: 128,
            button: "CallerAction",
            description: "Only this original bit",
          },
        ],
        variables: [],
        outcomes: [],
      },
      new Map(),
    ),
  });
  expect(rendered.input_uses.map((use) => use.mask)).toEqual([null]);
  expect(rendered.inputs.map((value) => value.text).join("\n")).not.toContain(
    "CallerAction",
  );
  expect(
    rendered.inputs.every((value) => value.basis === "static-derivation"),
  ).toBe(true);
  expect(rendered.values[0]!.text).toContain(
    "不证明某个输入位会改变结果或胜负",
  );
});

it("keeps unknown rotate carry and partial native byte knowledge explicit without solving a numeric result", () => {
  const node: Extract<GameplayValueNode, { kind: "unary" }> = {
    id: "rotate",
    point_id: "current",
    kind: "unary",
    operator: "ROR",
    register: "a",
    model: "snes-65c816",
    width_bits: 8,
    sources: [{ node_id: "source", byte_position: 0 }],
    before: [{ value: null, bits: { known_mask: 254, value: 4 } }],
    result: [{ value: null, bits: { known_mask: 127, value: 2 } }],
    carry_in: null,
    source_refs: ["/original/rotate"],
  };
  const rendered = gameplayValueProvenanceNarratives({
    nodes: [node],
    stores: [],
    inputs: [],
    accesses: new Map(),
    labels: labelIndex(undefined, new Map()),
  });
  expect(rendered.values[0]!.text).toContain("8 位寄存器 A 带进位右旋（ROR）");
  expect(rendered.values[0]!.text).toContain("进位输入 未知");
  expect(rendered.values[0]!.text).toContain("值未知");
  expect(rendered.values[0]!.text).not.toContain(node.id);
  expect(node.before[0]!.value).toBeNull();
  expect(node.result[0]!.value).toBeNull();
});

it("stops malformed internal unary cycles and admits value-result growth before retaining it", async () => {
  const fixture = await sample(),
    node = unary(fixture.report),
    graph = fixture.report.value_provenance!,
    snapshot = JSON.stringify(fixture.report),
    cyclic: GameplayValueNode =
      node.width_bits === 8
        ? { ...node, sources: [{ node_id: node.id, byte_position: 0 }] }
        : {
            ...node,
            sources: [
              { node_id: node.id, byte_position: 0 },
              { node_id: node.id, byte_position: 1 },
            ],
          };
  const clues = {
      ...fixture.report,
      value_provenance: {
        ...graph,
        nodes: graph.nodes.map((value) =>
          value.id === node.id ? cyclic : value,
        ),
      },
    },
    index = new GameplayCausalIndex(clues),
    slice = index.slice(fixture.rule, fixture.scope);
  expect(slice.cyclic).toBe(true);
  const summaries = gameplayUpdateChainStatements({
    index,
    rules: [fixture.rule],
    scope: fixture.scope,
    labels: labelIndex(undefined, new Map()),
    game: undefined,
    outcome_supports: new Map(),
    inputWrites: new Map(),
  });
  expect(
    summaries.summaries[0]!.state_changes.some((part) =>
      part.text.includes("（ASL）"),
    ),
  ).toBe(false);
  expect(() =>
    new GameplayCausalIndex(fixture.report, {
      reserve(_bytes, phase) {
        if (phase === "causal-value-result")
          throw new Error("unary result capacity");
      },
    }).slice(fixture.rule, fixture.scope),
  ).toThrow("unary result capacity");
  expect(JSON.stringify(fixture.report)).toBe(snapshot);
});
