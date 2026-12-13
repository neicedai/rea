import { expect, it } from "vitest";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { GameplayCausalIndex } from "./gameplayCausalSlice.js";
import {
  addressSelectionGame,
  nesAddressSelectionConsumer,
} from "./gameplayAddressSelectionConsumers.fixture.js";
import { gameplayRegisterResultId } from "./gameplayRegisterResultGraph.js";
import { gameplayValueId } from "./gameplayValueProvenanceGraph.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import { gameplayMechanicGraphSchema } from "./gameplayMechanicGraphSchema.js";
import type {
  GameplayValueNode,
  GameplayValueRegisterResult,
} from "./gameplayValueProvenance.js";
import {
  evidence,
  project,
  consumer,
  sample,
  conditionCard,
  readAddresses,
} from "./gameplayRegisterResultConsumers.fixture.js";

it.each(["nes", "snes"] as const)(
  "keeps a direct %s RAM load in a zero-update condition, with its exact old writer and independent RAM card",
  async (platform) => {
    const stop = platform === "nes" ? 2 : 0xdb;
    const fixture = await sample(platform, [
      0xa9,
      0,
      0x8d,
      0,
      9,
      0xad,
      0,
      9,
      0x8d,
      0,
      9,
      0xf0,
      1,
      stop,
      stop,
    ]);
    const read = fixture.slice.value_nodes.find(
      (node) => node.kind === "read",
    )!;
    expect(read.kind).toBe("read");
    if (read.kind !== "read") throw new Error("Missing original RAM load");
    const actual = fixture.report.memory_accesses.find(
      (access) => access.source_ref === read.read_ref,
    )!;
    const flow = fixture.report.memory_flows.find(
      (flow) => flow.read_ref === read.read_ref,
    )!;
    const later = fixture.report.state_changes.at(-1)!;
    expect(fixture.slice.has_update).toBe(false);
    expect(fixture.slice.register_results).toEqual([fixture.record]);
    expect(fixture.slice.flows).toContainEqual(flow);
    expect(
      fixture.slice.changes.map((effect) => effect.point.id),
    ).not.toContain(later.point.id);
    expect(
      fixture.report.game_drafts[0]!.rule_summaries.some(
        (item) => item.relation === "state-update-chain",
      ),
    ).toBe(false);
    const game = addressSelectionGame(fixture.source.entries[0]!.point_id!);
    for (const [id, point, label] of [
      ["old", actual.point_id, "OriginalLoad"],
      ["later", later.point.id, "LaterStore"],
    ] as const)
      game.variables.push({
        id,
        space: actual.space === "nes-ram" ? "nes-ram" : "snes-wram",
        address: actual.address!,
        at_point_ids: [point],
        label,
        description: "Caller event meaning",
      });
    game.outcomes.push({
      id: "candidate",
      edge_ref: fixture.rule.edge_ref,
      kind: "progression",
      description: "Candidate loaded state",
    });
    const described = project(fixture.source, [game]),
      card = conditionCard(fixture, described);
    expect(card).toBeDefined();
    expect(card.state_changes.map((part) => part.text).join(" ")).toContain(
      "OriginalLoad",
    );
    expect(card.state_changes.map((part) => part.text).join(" ")).not.toContain(
      "LaterStore",
    );
    expect(card.candidate_results).toContainEqual(
      expect.objectContaining({
        annotation_ids: ["candidate"],
        verification: "unverified-meaning",
      }),
    );
    expect(
      described.game_drafts[0]!.rule_summaries.some(
        (item) =>
          item.relation === "memory-flow" &&
          item.state_changes.some((part) =>
            part.mechanic_node_ids.includes(
              gameplayEffectId(flow.write_point_id),
            ),
          ),
      ),
    ).toBe(true);
    const guide =
      described.game_drafts[0]!.draft_text.split("玩法规则速览")[0]!;
    expect(guide).toContain("LDA 原始结果");
    expect(guide).toContain("OriginalLoad");
    expect(guide).toContain("Candidate loaded state");
    const scope = new Set(fixture.scope);
    scope.delete(fixture.record.point_id);
    expect(fixture.index.slice(fixture.rule, scope).register_results).toEqual(
      [],
    );
  },
);

it("shows a plain IO transfer condition with whole-byte input meaning and no fake operation or update", async () => {
  const native = await nesAddressSelectionConsumer(
    [0xad, 0x16, 0x40, 0xaa, 0xd0, 1, 2, 2],
    true,
  );
  const fixture = consumer(native.report),
    input = fixture.report.input_candidates[0]!;
  const game = addressSelectionGame(native.source.entries[0]!.point_id!);
  for (const [id, mask, button] of [
    ["whole", null, "WholeRead"],
    ["bit", 1, "OnlyD0"],
  ] as const)
    game.controls.push({
      id,
      access_ref: input.access_ref,
      mask,
      button,
      description: "Caller input meaning",
    });
  const report = project(native.source, [game]),
    card = conditionCard(fixture, report);
  expect(fixture.record.operator).toBe("TAX");
  expect(fixture.slice.has_update).toBe(false);
  expect(fixture.slice.address_selections).toEqual([]);
  expect(fixture.slice.value_inputs.map((read) => read.source_ref)).toEqual([
    input.access_ref,
  ]);
  const valueInputs = card.inputs_and_guards.filter((part) =>
    part.text.includes("值来源输入"),
  );
  expect(valueInputs.flatMap((part) => part.annotation_ids)).toEqual(["whole"]);
  expect(valueInputs.map((part) => part.text).join(" ")).not.toContain(
    "OnlyD0",
  );
  expect(report.state_changes).toEqual([]);
  expect(
    report.value_provenance!.nodes.some(
      (node) =>
        node.point_id === fixture.record.point_id &&
        ["arithmetic", "logical", "unary"].includes(node.kind),
    ),
  ).toBe(false);
  expect(report.game_drafts[0]!.draft_text.split("玩法规则速览")[0]).toContain(
    "TAX 原始结果",
  );
});

it("keeps bare indexed loads and their selector inputs readable without inventing a numeric operand or update", async () => {
  const native = await nesAddressSelectionConsumer(
    [0xad, 0x16, 0x40, 0x29, 1, 0xaa, 0xbd, 0, 0xc2, 0x85, 0x20, 0xd0, 1, 2, 2],
    true,
  );
  const fixture = consumer(native.report),
    selection = fixture.slice.address_selections[0]!;
  expect(fixture.record.operator).toBe("LDA");
  expect(fixture.slice.has_update).toBe(false);
  expect(fixture.slice.value_inputs).toEqual([]);
  expect(fixture.slice.address_inputs).toHaveLength(1);
  expect(selection.reads[0].cpu_address).toBe(0xc201);
  const card = conditionCard(fixture);
  expect(card.state_changes.map((part) => part.text).join(" ")).toContain(
    "ROM",
  );
  expect(card.inputs_and_guards.map((part) => part.text).join(" ")).toContain(
    "选址索引来源输入",
  );
  expect(
    native.report.game_drafts[0]!.rule_summaries.some(
      (item) => item.relation === "state-update-chain",
    ),
  ).toBe(false);
  for (const point of [selection.point_id, fixture.rule.branch.id]) {
    const scope = new Set(fixture.scope);
    scope.delete(point);
    expect(fixture.index.slice(fixture.rule, scope).register_results).toEqual(
      [],
    );
  }
});

it("counts an actual selector INC once through a bare load result and keeps its prior input guard and candidate edge", async () => {
  const native = await nesAddressSelectionConsumer(
    [
      0xad, 0x16, 0x40, 0x29, 1, 0xf0, 14, 0xa9, 0, 0x85, 0x10, 0xe6, 0x10,
      0xa6, 0x10, 0xbd, 0, 0xc2, 0xd0, 1, 2, 2, 2,
    ],
    true,
  );
  const fixture = consumer(native.report),
    updates = fixture.slice.changes.filter(
      (effect) => effect.operation === "increment",
    );
  expect(fixture.slice.has_update).toBe(true);
  expect(updates).toHaveLength(1);
  expect(fixture.slice.terminal_flows).toEqual([]);
  const game = addressSelectionGame(native.source.entries[0]!.point_id!);
  game.outcomes.push({
    id: "outcome",
    edge_ref: fixture.rule.edge_ref,
    kind: "win",
    description: "Candidate selected value",
  });
  const report = project(native.source, [game]);
  const chain = report.game_drafts[0]!.rule_summaries.find(
    (item) =>
      item.relation === "state-update-chain" &&
      item.condition_ref === fixture.rule.edge_ref,
  )!;
  expect(
    chain.inputs_and_guards.some(
      (part) =>
        part.guard_path?.to_edge_ref === fixture.rule.edge_ref &&
        part.guard_path.from_edge_ref !== fixture.rule.edge_ref,
    ),
  ).toBe(true);
  expect(
    chain.candidate_results.flatMap((part) => part.annotation_ids),
  ).toEqual(["outcome"]);
  expect(report.game_drafts[0]!.draft_text).toContain("包含 1 次更新");
  expect(chain.state_changes.map((part) => part.text).join(" ")).toContain(
    "LDA 原始结果",
  );
  const scope = new Set(fixture.scope);
  scope.delete(updates[0]!.point.id);
  expect(fixture.index.slice(fixture.rule, scope).has_update).toBe(false);
});

const wordSources = [
  0xa9, 0x80, 0x8d, 1, 9, 0xad, 0x18, 0x42, 0x29, 1, 0x8d, 0, 9, 0xc2, 0x20,
  0xad, 0, 9, 0xe2, 0x20,
];
it.each([
  ["n", 0x30, false],
  ["z", 0xf0, true],
] as const)(
  "uses the original word %s destination slots across SEP, and retains a relevant-null boundary",
  async (flag, opcode, lowInput) => {
    const fixture = await sample(
      "snes",
      [...wordSources, opcode, 1, 0xdb, 0xdb],
      flag,
    );
    expect(fixture.record.width_bits).toBe(16);
    expect(
      fixture.slice.value_inputs.length + fixture.slice.inputs.length > 0,
    ).toBe(lowInput);
    expect(readAddresses(fixture)).toContain(0x901);
    if (!lowInput) expect(readAddresses(fixture)).not.toContain(0x900);
    const changed = structuredClone(fixture.source);
    const values = fixture.report.value_provenance!;
    const changedSource = {
      ...changed,
      value_provenance: {
        ...values,
        register_results:
          values.register_results!.map<GameplayValueRegisterResult>((record) =>
            record.id === fixture.record.id && record.width_bits === 16
              ? { ...record, sources: [record.sources[0], null] }
              : record,
          ),
      },
    };
    const weakened = consumer(project(changedSource), flag);
    expect(weakened.record.result[1]!.value).toBe(128);
    expect(weakened.slice.stops).toContainEqual({
      ref: fixture.record.id,
      reason: "unknown-value",
    });
    expect(
      weakened.slice.value_inputs.length + weakened.slice.inputs.length > 0,
    ).toBe(lowInput);
    expect(
      weakened.slice.value_nodes.some(
        (node) => node.id === fixture.record.sources[0]?.node_id,
      ),
    ).toBe(lowInput);
    expect(
      conditionCard(weakened)
        .state_changes.map((part) => part.text)
        .join(" "),
    ).toContain("所需字节的来源未完整保留");
    expect(
      weakened.report.game_drafts[0]!.draft_text.split("玩法规则速览")[0],
    ).toContain("高字节来源未知");
    expect(weakened.slice.has_update).toBe(false);
  },
);

it("maps a word producer's high byte to XBA's byte result without calling the transfer an update", async () => {
  const fixture = await sample(
    "snes",
    [
      0xd8, 0xc2, 0x20, 0xa9, 0xff, 0x7f, 0x18, 0x69, 1, 0, 0xeb, 0xe2, 0x20,
      0x30, 1, 0xdb, 0xdb,
    ],
    "n",
  );
  expect(fixture.record).toMatchObject({
    operator: "XBA",
    width_bits: 8,
    sources: [{ byte_position: 0 }],
  });
  expect(fixture.slice.has_update).toBe(true);
  expect(
    fixture.slice.value_nodes.filter((node) => node.kind === "arithmetic"),
  ).toHaveLength(1);
  expect(fixture.report.state_changes).toEqual([]);
  const graph = fixture.report.mechanic_graph,
    id = gameplayRegisterResultId(fixture.record.id);
  expect(graph.links).toContainEqual(
    expect.objectContaining({
      kind: "register-result-source",
      to: id,
      result_mapping: { source_byte_position: 0, result_byte_position: 0 },
      mask: null,
      byte_position: null,
    }),
  );
  const operation = fixture.slice.value_nodes.find(
    (node) => node.kind === "arithmetic",
  )!;
  expect(graph.links).toContainEqual(
    expect.objectContaining({
      kind: "value-operand",
      from: gameplayValueId(operation.id),
      value_mapping: { source_byte_position: 1, target_byte_position: 0 },
    }),
  );
  const use = graph.links.find(
    (link) => link.kind === "value-condition" && link.from === id,
  )!;
  expect(use).toMatchObject({ flag: "n", mask: null, byte_position: null });
  expect(use).not.toHaveProperty("value");
  expect(graph.nodes.find((node) => node.id === id)).toMatchObject({
    kind: "register-result",
    point_id: fixture.record.point_id,
  });
  expect(fixture.report.game_drafts[0]!.draft_text).toContain(
    "另保留 1 个寄存器运算分析点",
  );
  expect(gameplayMechanicGraphSchema.safeParse(graph).success).toBe(true);
  const source = graph.links.find(
    (link) => link.kind === "register-result-source",
  )!;
  for (const patch of [
    { mask: 128 },
    { value_mapping: { source_byte_position: 1, target_byte_position: 0 } },
    { result_mapping: { source_byte_position: 1, result_byte_position: 2 } },
  ])
    expect(
      gameplayMechanicGraphSchema.safeParse({
        ...graph,
        links: [{ ...source, ...patch }],
      }).success,
    ).toBe(false);
});

it("retains unknown native facts and cyclic boundaries without recovering a source from equal values, and preallocates new representations", async () => {
  const fixture = await sample("snes", [0xad, 0x18, 0x42, 0xf0, 1, 0xdb, 0xdb]);
  expect(fixture.record.flags_after.z.value).toBeNull();
  expect(
    conditionCard(fixture)
      .state_changes.map((part) => part.text)
      .join(" "),
  ).toContain("原生记录 未知");
  const source = fixture.record.sources[0]!;
  const cyclic: GameplayValueNode = {
    id: source.node_id,
    point_id: fixture.record.point_id,
    source_refs: fixture.record.source_refs,
    kind: "transport",
    width_bits: 8,
    source: { node_id: source.node_id, byte_position: 0 },
  };
  const clues = {
    ...fixture.report,
    value_provenance: {
      ...fixture.report.value_provenance!,
      nodes: fixture.report.value_provenance!.nodes.map((node) =>
        node.id === source.node_id ? cyclic : node,
      ),
    },
  };
  const snapshot = JSON.stringify(clues);
  const slice = new GameplayCausalIndex(clues).slice(
    fixture.rule,
    fixture.scope,
  );
  expect(slice.cyclic).toBe(true);
  expect(slice.register_results).toEqual([fixture.record]);
  expect(slice.has_update).toBe(false);
  for (const phase of [
    "causal-register-result-index",
    "causal-register-result",
    "causal-register-result-reach",
  ])
    expect(() =>
      new GameplayCausalIndex(clues, {
        reserve(_bytes, current) {
          if (phase === current) throw new Error(phase);
        },
      }).slice(fixture.rule, fixture.scope),
    ).toThrow(phase);
  expect(() =>
    projectCartridgeGameplay(fixture.source, evidence, undefined, {
      reserve(_bytes, phase) {
        if (phase === "graph-register-result-source") throw new Error(phase);
      },
    }),
  ).toThrow("graph-register-result-source");
  expect(JSON.stringify(clues)).toBe(snapshot);
  expect(
    fixture.report.mechanic_graph.links.some(
      (link) =>
        link.from === gameplayValueId(source.node_id) &&
        link.to === gameplayRegisterResultId(fixture.record.id),
    ),
  ).toBe(true);
});
