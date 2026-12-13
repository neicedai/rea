import { expect, it } from "vitest";
import type { GameplayAddressSelection } from "./gameplayValueProvenance.js";
import { GameplayCausalIndex } from "./gameplayCausalSlice.js";
import { gameplayAddressSelectionId } from "./gameplayAddressSelectionGraph.js";
import { gameplayMechanicGraphSchema } from "./gameplayMechanicGraphSchema.js";
import {
  gameplayEffectId,
  gameplayMemoryReadId,
} from "./gameplayMechanicGraph.js";
import { gameplayValueId } from "./gameplayValueProvenanceGraph.js";
import {
  addressSelectionGame,
  nesAddressSelectionConsumer,
  snesAddressSelectionConsumer,
  projectAddressSelection,
} from "./gameplayAddressSelectionConsumers.fixture.js";

function indexed(selection: GameplayAddressSelection) {
  if (selection.addressing_mode === "indirect")
    throw new Error("Expected the original direct-indexed selection");
  return selection;
}

const tail = [0xc9, 7, 0xd0, 1, 2, 2];
const counterProgram = [
  0xa9, 7, 0x85, 0x20, 0xa9, 0, 0x85, 0x10, 0xe6, 0x10, 0xa6, 0x10, 0xa0, 5,
  0xbd, 0, 0xc2, 0x84, 0x10, 0xa2, 1, 0xc5, 0x20, 0xd0, 1, 2, 2,
];
const pureProgram = [0xad, 0x16, 0x40, 0x29, 1, 0xaa, 0xbd, 0, 0xc2, ...tail];

it("keeps selector updates, selected ROM values, physical RHS cards and later equal-value writers under their exact owners", async () => {
  const sample = await nesAddressSelectionConsumer(counterProgram),
    selection = indexed(
      sample.report.value_provenance!.address_selections![0]!,
    ),
    draft = sample.report.game_drafts[0]!,
    chain = draft.rule_summaries.find(
      (summary) =>
        summary.condition_ref === sample.rule.edge_ref &&
        summary.relation === "state-update-chain",
    )!,
    update = sample.slice.changes.find(
      (change) => change.operation === "increment",
    )!,
    indexRead = sample.report.memory_accesses.find(
      (access) =>
        access.kind === "read" &&
        access.address === 0x10 &&
        access.point_id !== update.point.id,
    )!,
    later = sample.report.state_changes.find(
      (change) => change.point.mnemonic === "STY",
    )!,
    rhs = sample.report.memory_flows.find((flow) => flow.address === 0x20)!;
  expect(sample.slice.has_update).toBe(true);
  expect(
    sample.slice.changes.filter((change) => change.operation === "increment"),
  ).toHaveLength(1);
  expect(sample.slice.changes.map((change) => change.point.id)).not.toContain(
    later.point.id,
  );
  expect(
    sample.report.state_changes.some(
      (effect) => effect.point.id === selection.point_id,
    ),
  ).toBe(false);
  expect(
    chain.state_changes.some((part) =>
      part.mechanic_node_ids.includes(gameplayAddressSelectionId(selection.id)),
    ),
  ).toBe(true);
  expect(
    draft.rule_summaries.some(
      (summary) =>
        summary.relation === "memory-flow" &&
        summary.condition_ref === sample.rule.edge_ref &&
        summary.state_changes.some((part) =>
          part.mechanic_node_ids.includes(gameplayEffectId(rhs.write_point_id)),
        ),
    ),
  ).toBe(true);
  const summaryIndex = draft.rule_summaries.indexOf(chain),
    state = draft.state_summaries.find((state) => state.address === 0x10)!,
    relation = state.related_rules.find(
      (item) => item.rule_summary_index === summaryIndex,
    )!;
  expect(relation.roles).toContain("address-source");
  expect(relation.roles).not.toContain("value-source");
  expect(state.condition_uses).toEqual([]);
  expect(
    sample.rule.condition.subjects.some(
      (subject) =>
        subject.kind === "state-variable" && subject.address === 0x10,
    ),
  ).toBe(false);
  const selected = addressSelectionGame(sample.source.entries[0]!.point_id!);
  for (const [id, point, label] of [
    ["index", indexRead.point_id, "OriginalIndexRead"],
    ["later", later.point.id, "LaterIndexOverwrite"],
  ] as const)
    selected.variables.push({
      id,
      space: "nes-ram",
      address: 0x10,
      at_point_ids: [point],
      label,
      description: "Caller meaning at one actual event",
    });
  selected.outcomes.push({
    id: "candidate",
    edge_ref: sample.rule.edge_ref,
    kind: "progression",
    description: "Candidate exact comparison",
  });
  const described = projectAddressSelection(sample.source, [selected])
      .game_drafts[0]!,
    text = described.rule_summaries
      .find((item) => item.relation === "state-update-chain")!
      .state_changes.map((part) => part.text)
      .join(" ");
  expect(text).toContain("OriginalIndexRead");
  expect(text).not.toContain("LaterIndexOverwrite");
  expect(
    described.rule_summaries
      .filter((item) => item.condition_ref === sample.rule.edge_ref)
      .flatMap((item) => item.candidate_results),
  ).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  for (const point of [
    indexRead.point_id,
    update.point.id,
    selection.point_id,
    sample.rule.branch.id,
  ]) {
    const scope = new Set(sample.scope);
    scope.delete(point);
    expect(sample.index.slice(sample.rule, scope).has_update).toBe(false);
  }
});

it("explains a pure input lookup in its condition and guide without an update, numeric-operand claim or borrowed bit meaning", async () => {
  const sample = await nesAddressSelectionConsumer(pureProgram, true),
    input = sample.report.input_candidates[0]!,
    selected = addressSelectionGame(sample.source.entries[0]!.point_id!);
  for (const [id, mask, button] of [
    ["whole", null, "IndexWhole"],
    ["bit", 1, "OnlyD0"],
  ] as const)
    selected.controls.push({
      id,
      access_ref: input.access_ref,
      mask,
      button,
      description: "Unverified caller meaning",
    });
  selected.outcomes.push({
    id: "result",
    edge_ref: sample.rule.edge_ref,
    kind: "win",
    description: "Candidate lookup branch",
  });
  const late = {
      ...selected,
      id: "late",
      entry_point_ids: [sample.rule.branch.id],
      controls: [],
      variables: [],
      outcomes: [],
    },
    report = projectAddressSelection(sample.source, [selected, late]),
    draft = report.game_drafts[0]!,
    summary = draft.rule_summaries.find(
      (item) =>
        item.relation === "condition" &&
        item.condition_ref === sample.rule.edge_ref,
    )!;
  expect(sample.slice.has_update).toBe(false);
  expect(sample.report.state_changes).toEqual([]);
  expect(
    draft.rule_summaries.some((item) => item.relation === "state-update-chain"),
  ).toBe(false);
  expect(sample.slice.value_inputs).toEqual([]);
  expect(sample.slice.address_inputs.map((read) => read.source_ref)).toEqual([
    input.access_ref,
  ]);
  const inputs = summary.inputs_and_guards.map((part) => part.text).join(" ");
  expect(inputs).toContain("选址索引来源输入");
  expect(inputs).toContain("IndexWhole");
  expect(inputs).not.toMatch(/运算值来源输入|OnlyD0/u);
  expect(summary.state_changes.map((part) => part.text).join(" ")).toContain(
    "CPU $C201",
  );
  const guide = draft.draft_text.split("玩法规则速览")[0]!;
  expect(guide).toContain("ROM 选址");
  expect(guide).toContain("IndexWhole");
  expect(guide).toContain("不同地址可能读到相同值");
  expect(
    draft.verification_tasks.find(
      (task) =>
        task.target.type === "control-meaning" &&
        task.target.annotation_id === "bit",
    )!.rule_summary_indices,
  ).toEqual([]);
  expect(report.game_drafts[1]!.draft_text).not.toContain("IndexWhole");
  expect(summary.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["result"],
      verification: "unverified-meaning",
    }),
  );
});

it("retains both numeric and address roles when one original input read feeds both paths", async () => {
  const sample = await nesAddressSelectionConsumer(
      [
        0xad, 0x16, 0x40, 0x29, 1, 0xaa, 0x18, 0x7d, 0, 0xc2, 0xc9, 8, 0xd0, 1,
        2, 2,
      ],
      true,
    ),
    input = sample.report.input_candidates[0]!;
  expect(sample.slice.value_inputs.map((read) => read.source_ref)).toEqual([
    input.access_ref,
  ]);
  expect(sample.slice.address_inputs.map((read) => read.source_ref)).toEqual([
    input.access_ref,
  ]);
  expect(
    sample.slice.value_nodes.filter((node) => node.kind === "arithmetic"),
  ).toHaveLength(1);
  const summary = sample.report.game_drafts[0]!.rule_summaries.find(
      (item) => item.relation === "state-update-chain",
    )!,
    parts = summary.inputs_and_guards.map((part) => part.text).join(" ");
  expect(parts).toContain("运算值来源输入");
  expect(parts).toContain("选址索引来源输入");
  expect(
    sample.slice.changes.filter((effect) => effect.operation === "increment"),
  ).toEqual([]);
});

it.each([
  {
    name: "word index and byte read",
    m: true,
    width: 16,
    reads: 1,
    program: [
      0xc2, 0x10, 0xa2, 1, 1, 0xbd, 0, 0x81, 0x8d, 4, 9, 0xe2, 0x10, 0xad, 4, 9,
      0xc9, 7, 0xd0, 1, 0xdb, 0xdb,
    ],
  },
  {
    name: "byte index and word read",
    m: false,
    width: 8,
    reads: 2,
    program: [
      0xa2, 1, 0xbd, 0, 0x81, 0x8d, 4, 9, 0xe2, 0x20, 0xad, 4, 9, 0xc9, 7, 0xd0,
      1, 0xdb, 0xdb,
    ],
  },
])(
  "keeps SFC $name widths and both native word reads under one selection after a mode change",
  async ({ program, m, width, reads }) => {
    const sample = await snesAddressSelectionConsumer(program, m),
      selection = indexed(
        sample.report.value_provenance!.address_selections![0]!,
      ),
      graph = sample.report.mechanic_graph,
      id = gameplayAddressSelectionId(selection.id),
      incoming = graph.links.filter(
        (link) => link.kind === "read-index" && link.to === id,
      ),
      outgoing = graph.links.filter(
        (link) => link.kind === "selected-read" && link.from === id,
      );
    expect(selection.index_width_bits).toBe(width);
    expect(selection.sources).toHaveLength(width / 8);
    expect(selection.reads).toHaveLength(reads);
    expect(graph.nodes.filter((node) => node.id === id)).toHaveLength(1);
    expect(incoming).toHaveLength(width / 8);
    expect(outgoing).toHaveLength(reads);
    expect(sample.slice.has_update).toBe(false);
    expect(
      sample.report.game_drafts[0]!.draft_text.split("玩法规则速览")[0],
    ).toContain(`原 ${width} 位 X 索引`);
    for (const link of [...incoming, ...outgoing]) {
      expect(link.role).toBeNull();
      expect(link.byte_position).toBeNull();
      expect(link.mask).toBeNull();
      expect(link).not.toHaveProperty("value_mapping");
    }
  },
);

it("keeps a null high-index identity unknown despite its native known byte and preserves the real ROM read", async () => {
  const sample = await snesAddressSelectionConsumer([
      0xc2, 0x10, 0xa2, 1, 1, 0xbd, 0, 0x81, 0xc9, 7, 0xd0, 1, 0xdb, 0xdb,
    ]),
    value = sample.source.value_provenance!,
    selection = indexed(value.address_selections![0]!);
  if (selection.index_width_bits !== 16)
    throw new Error("Expected original word index");
  const report = projectAddressSelection({
      ...sample.source,
      value_provenance: {
        ...value,
        address_selections: [
          { ...selection, sources: [selection.sources[0], null] },
        ],
      },
    }),
    scoped = new Set(report.points.map((point) => point.id)),
    index = new GameplayCausalIndex(report),
    slice = index.slice(sample.rule, scoped),
    summary = report.game_drafts[0]!.rule_summaries.find(
      (item) =>
        item.condition_ref === sample.rule.edge_ref &&
        item.relation === "condition",
    )!;
  expect(slice.stops).toContainEqual({
    ref: selection.id,
    reason: "unknown-value",
  });
  expect(
    indexed(report.value_provenance!.address_selections![0]!).before[1]!.value,
  ).toBe(1);
  expect(summary.state_changes.map((part) => part.text).join(" ")).toContain(
    "索引高字节来源未知",
  );
  expect(
    report.mechanic_graph.links.filter(
      (link) =>
        link.kind === "read-index" &&
        link.to === gameplayAddressSelectionId(selection.id),
    ),
  ).toHaveLength(1);
  expect(report.mechanic_graph.links).toContainEqual(
    expect.objectContaining({
      kind: "selected-read",
      to: gameplayMemoryReadId(selection.reads[0].read_ref),
    }),
  );
});

it("keeps repeated same-PC and same-value table reads as distinct original selection events", async () => {
  const sample = await nesAddressSelectionConsumer([
      0xa0,
      2,
      0xa2,
      1,
      0xbd,
      0,
      0xc2,
      0x85,
      0x20,
      0x88,
      0xd0,
      0xf6,
      0xa5,
      0x20,
      ...tail,
    ]),
    selections =
      sample.report.value_provenance!.address_selections!.map(indexed);
  expect(selections).toHaveLength(2);
  expect(new Set(selections.map((selection) => selection.point_id)).size).toBe(
    2,
  );
  expect(
    new Set(
      selections.map(
        (selection) =>
          sample.report.points.find((point) => point.id === selection.point_id)!
            .address,
      ),
    ).size,
  ).toBe(1);
  expect(selections.map((selection) => selection.reads[0].cpu_address)).toEqual(
    [0xc201, 0xc201],
  );
  expect(selections[0]!.sources).not.toEqual(selections[1]!.sources);
  expect(
    sample.report.mechanic_graph.nodes.filter(
      (node) => node.kind === "address-selection",
    ),
  ).toHaveLength(2);
});

it("uses explicit graph mappings and refuses new address expansion before allocating or mutating canonical facts", async () => {
  const sample = await nesAddressSelectionConsumer(counterProgram),
    original = JSON.stringify(sample.report),
    graph = sample.report.mechanic_graph,
    selection = indexed(
      sample.report.value_provenance!.address_selections![0]!,
    ),
    link = graph.links.find((link) => link.kind === "read-index")!;
  expect(gameplayMechanicGraphSchema.safeParse(graph).success).toBe(true);
  expect(link).toMatchObject({
    from: gameplayValueId(selection.sources[0]!.node_id),
    index_mapping: {
      source_byte_position: selection.sources[0]!.byte_position,
      index_byte_position: 0,
    },
  });
  for (const patch of [
    { value_mapping: { source_byte_position: 0, target_byte_position: 0 } },
    { mask: 1 },
    { byte_position: 0 },
    { index_mapping: { source_byte_position: 0, index_byte_position: 2 } },
  ])
    expect(
      gameplayMechanicGraphSchema.safeParse({
        ...graph,
        links: [{ ...link, ...patch }],
      }).success,
    ).toBe(false);
  const guarded = new GameplayCausalIndex(sample.report, {
    reserve: (_bytes, phase) => {
      if (phase === "causal-address-reach")
        throw new RangeError("Address capacity refused");
    },
  });
  expect(() => guarded.slice(sample.rule, sample.scope)).toThrow(
    /Address capacity refused/u,
  );
  expect(JSON.stringify(sample.report)).toBe(original);
  const clipped = new Set(sample.scope);
  clipped.delete(selection.point_id);
  expect(sample.index.slice(sample.rule, clipped).address_selections).toEqual(
    [],
  );
});
