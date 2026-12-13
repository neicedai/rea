import { expect, it } from "vitest";
import { GameplayCausalIndex } from "./gameplayCausalSlice.js";
import { gameplayAddressSelectionId } from "./gameplayAddressSelectionGraph.js";
import { gameplayAddressSelectionText } from "./gameplayAddressSelectionNarrative.js";
import {
  gameplayMemoryReadId,
  gameplayMemoryWriteId,
} from "./gameplayMechanicGraph.js";
import { gameplayMechanicGraphSchema } from "./gameplayMechanicGraphSchema.js";
import { labelIndex } from "./gameplayDraftLabels.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { addressSelectionGame } from "./gameplayAddressSelectionConsumers.fixture.js";
import {
  project,
  evidence,
} from "./gameplayRegisterResultConsumers.fixture.js";
import {
  pointerConsumer,
  nesPointerStages,
  nesPointerCounter,
  snesWordPointerCounter,
} from "./gameplayPointerSelectionConsumers.fixture.js";
import type { GameplayIndirectAddressSelection } from "./gameplayValueProvenance.js";

it.each(nesPointerStages)(
  "keeps NES %s pointer and data locations distinct without a value leaf or fake update",
  async (stage, program, pointerCells) => {
    const fixture = await pointerConsumer("nes", program),
      { selection, report, slice } = fixture;
    expect(selection.index?.stage).toBe(stage);
    expect(selection.reads[0].cpu_address).toBe(0xc202);
    expect(new Set(slice.address_reads.map((read) => read.address))).toEqual(
      new Set(pointerCells),
    );
    expect(slice.address_reads).toHaveLength(pointerCells.length);
    expect(
      slice.address_reads.every((read) => read.purpose === "transfer"),
    ).toBe(true);
    expect(slice.has_update).toBe(false);
    expect(
      report.game_drafts[0]!.rule_summaries.some(
        (view) => view.relation === "state-update-chain",
      ),
    ).toBe(false);
    for (const pointer of selection.pointer.reads) {
      expect(pointer.flow).not.toBeNull();
      expect(
        report.memory_flows.some((flow) => flow.read_ref === pointer.read_ref),
      ).toBe(false);
      expect(
        report.value_provenance!.nodes.some(
          (node) => node.kind === "read" && node.read_ref === pointer.read_ref,
        ),
      ).toBe(false);
      const state = report.game_drafts[0]!.state_summaries.find(
        (state) =>
          state.address ===
          report.memory_accesses.find(
            (read) => read.source_ref === pointer.read_ref,
          )!.address,
      )!;
      expect(state.read_refs).toContain(pointer.read_ref);
      expect(state.condition_uses).toEqual([]);
      expect(state.related_rules.flatMap((view) => view.roles)).toContain(
        "address-source",
      );
      expect(report.mechanic_graph.links).toContainEqual(
        expect.objectContaining({
          kind: "reaching-write",
          from: gameplayMemoryWriteId(pointer.flow!.write_ref),
          to: gameplayMemoryReadId(pointer.read_ref),
        }),
      );
    }
    const links = report.mechanic_graph.links.filter(
      (link) => link.kind === "read-index",
    );
    expect(links).toContainEqual(
      expect.objectContaining({ index_stage: stage }),
    );
    const guide = report.game_drafts[0]!.draft_text.split("玩法规则速览")[0]!;
    expect(guide).toContain(
      stage === "pointer-address"
        ? "先用索引选择指针读取位置"
        : "解引用后用索引选择数据地址",
    );
  },
);

it.each([
  [16, [0xb2, 0x10]],
  [24, [0xa7, 0x10]],
] as const)(
  "keeps unindexed SFC %s-bit pointers readable without synthesizing an index",
  async (width, opcode) => {
    const fixture = await pointerConsumer("snes", [
      0xa9,
      0,
      0x85,
      0x10,
      0xa9,
      0x81,
      0x85,
      0x11,
      ...(width === 24 ? [0xa9, 0x80, 0x85, 0x12] : []),
      ...opcode,
      0xd0,
      1,
      0xdb,
      0xdb,
    ]);
    expect(fixture.selection.pointer.width_bits).toBe(width);
    expect(fixture.selection.index).toBeNull();
    expect(fixture.slice.address_reads).toHaveLength(width / 8);
    expect(fixture.slice.has_update).toBe(false);
    expect(
      fixture.report.mechanic_graph.links.some(
        (link) => link.kind === "read-index",
      ),
    ).toBe(false);
    expect(
      fixture.report.game_drafts[0]!.draft_text.split("玩法规则速览")[0],
    ).toContain("不使用寄存器索引");
    if (width === 24)
      expect(fixture.report.mechanic_graph.links).toContainEqual(
        expect.objectContaining({
          kind: "read-pointer",
          pointer_mapping: { pointer_byte_position: 2 },
        }),
      );
  },
);

it("counts an actual pointer INC once and preserves its old read point, later overwrite, guard and candidate boundaries", async () => {
  const fixture = await pointerConsumer("nes", nesPointerCounter, {
    input: true,
  });
  const { selection, slice, report } = fixture,
    low = selection.pointer.reads[0],
    update = slice.changes.find((change) => change.operation === "increment")!;
  expect(slice.has_update).toBe(true);
  expect(
    slice.changes.filter((change) => change.operation === "increment"),
  ).toHaveLength(1);
  expect(low.flow!.write_point_id).toBe(update.point.id);
  const later = report.state_changes.find(
    (change) => change.point.mnemonic === "STY",
  )!;
  expect(slice.changes.map((change) => change.point.id)).not.toContain(
    later.point.id,
  );
  const game = addressSelectionGame(fixture.source.entries[0]!.point_id!);
  for (const [id, point, label] of [
    ["old", selection.point_id, "OriginalPointerRead"],
    ["later", later.point.id, "LaterPointerStore"],
  ] as const)
    game.variables.push({
      id,
      space: "nes-ram",
      address: 0x10,
      at_point_ids: [point],
      label,
      description: "Unverified point meaning",
    });
  game.outcomes.push({
    id: "candidate",
    edge_ref: fixture.rule.edge_ref,
    kind: "win",
    description: "Candidate pointer result",
  });
  const described = project(fixture.source, [game]),
    draft = described.game_drafts[0]!;
  const chain = draft.rule_summaries.find(
    (view) =>
      view.relation === "state-update-chain" &&
      view.condition_ref === fixture.rule.edge_ref,
  )!;
  expect(
    chain.inputs_and_guards.some(
      (part) => part.guard_path?.to_edge_ref === fixture.rule.edge_ref,
    ),
  ).toBe(true);
  expect(
    chain.candidate_results.flatMap((part) => part.annotation_ids),
  ).toEqual(["candidate"]);
  const text = chain.state_changes.map((part) => part.text).join(" ");
  expect(text).toContain("OriginalPointerRead");
  expect(text).not.toContain("LaterPointerStore");
  expect(draft.draft_text).toContain("包含 1 次更新");
  expect(draft.draft_text.split("玩法规则速览")[0]).toContain(
    "OriginalPointerRead",
  );
  for (const point of [
    update.point.id,
    selection.point_id,
    fixture.rule.branch.id,
  ]) {
    const scope = new Set(fixture.scope);
    scope.delete(point);
    expect(fixture.index.slice(fixture.rule, scope).has_update).toBe(false);
  }
  const late = {
    ...game,
    id: "late",
    entry_point_ids: [selection.point_id],
    variables: [],
    controls: [],
    outcomes: [],
  };
  expect(
    project(fixture.source, [late]).game_drafts[0]!.rule_summaries.some(
      (view) => view.relation === "state-update-chain",
    ),
  ).toBe(false);
});

it("keeps a whole input's post-index role separate from data values and exact-bit caller meanings", async () => {
  const fixture = await pointerConsumer(
    "nes",
    [
      0xa9, 0, 0x85, 0x10, 0xa9, 0xc2, 0x85, 0x11, 0xad, 0x16, 0x40, 0x29, 1,
      0xa8, 0xb1, 0x10, 0xd0, 1, 2, 2,
    ],
    { input: true },
  );
  const input = fixture.report.input_candidates[0]!,
    game = addressSelectionGame(fixture.source.entries[0]!.point_id!);
  for (const [id, mask, button] of [
    ["whole", null, "WholeIndex"],
    ["bit", 1, "D0Meaning"],
  ] as const)
    game.controls.push({
      id,
      access_ref: input.access_ref,
      mask,
      button,
      description: "Caller meaning",
    });
  const report = project(fixture.source, [game]),
    card = report.game_drafts[0]!.rule_summaries.find(
      (view) =>
        view.relation === "condition" &&
        view.condition_ref === fixture.rule.edge_ref,
    )!;
  expect(fixture.slice.value_inputs).toEqual([]);
  expect(fixture.slice.address_inputs.map((read) => read.source_ref)).toEqual([
    input.access_ref,
  ]);
  const inputs = card.inputs_and_guards.filter((part) =>
    part.text.includes("选址来源输入"),
  );
  expect(inputs.flatMap((part) => part.annotation_ids)).toEqual(["whole"]);
  expect(inputs.map((part) => part.text).join(" ")).not.toContain("D0Meaning");
  expect(fixture.slice.has_update).toBe(false);
});

it("follows only word N's high data byte while keeping all three pointer reads, byte index and one word pointer update", async () => {
  const fixture = await pointerConsumer("snes", snesWordPointerCounter, {
    flag: "n",
  });
  expect(fixture.record.width_bits).toBe(16);
  expect(fixture.selection.pointer.width_bits).toBe(24);
  expect(fixture.selection.index?.width_bits).toBe(8);
  const high = fixture.selection.reads[1]!,
    low = fixture.selection.reads[0];
  const reads = fixture.slice.value_nodes.flatMap((node) =>
    node.kind === "read" ? [node.read_ref] : [],
  );
  expect(reads).toContain(high.read_ref);
  expect(reads).not.toContain(low.read_ref);
  expect(fixture.slice.address_reads).toHaveLength(3);
  const update = fixture.slice.changes.find(
    (change) => change.operation === "increment",
  )!;
  expect(update.width_bits).toBe(16);
  expect(update.operand_reads).toHaveLength(2);
  expect(
    fixture.slice.changes.filter((change) => change.operation === "increment"),
  ).toHaveLength(1);
  const report = {
    ...fixture.report,
    value_provenance: {
      ...fixture.report.value_provenance!,
      register_results: fixture.report.value_provenance!.register_results!.map(
        (record) =>
          record.id === fixture.record.id && record.width_bits === 16
            ? {
                ...record,
                sources: [record.sources[0], null] as [
                  (typeof record.sources)[0],
                  null,
                ],
              }
            : record,
      ),
    },
  };
  const weakened = new GameplayCausalIndex(report).slice(
    fixture.rule,
    fixture.scope,
  );
  expect(weakened.register_results).toHaveLength(1);
  expect(weakened.address_selections).toEqual([]);
  expect(weakened.address_reads).toEqual([]);
  expect(weakened.has_update).toBe(false);
});

it("keeps a nullable pointer flow and index source distinct from known native bytes and selected ROM reads", async () => {
  const fixture = await pointerConsumer(
    "snes",
    [
      0xa9, 0, 0x85, 0x10, 0xa9, 0x81, 0x85, 0x11, 0xc2, 0x10, 0xa0, 0, 0, 0xb1,
      0x10, 0xd0, 1, 0xdb, 0xdb,
    ],
  );
  const selection = fixture.selection;
  if (selection.model !== "snes-65c816" || selection.index?.width_bits !== 16)
    throw new Error("Missing historical word index");
  const weakened: GameplayIndirectAddressSelection = {
    ...selection,
    pointer: {
      width_bits: 16,
      reads: [
        { ...selection.pointer.reads[0], flow: null },
        selection.pointer.reads[1],
      ],
    },
    index: { ...selection.index, sources: [selection.index.sources[0], null] },
  };
  const clues = {
    ...fixture.report,
    value_provenance: {
      ...fixture.report.value_provenance!,
      address_selections: [weakened],
    },
  };
  const slice = new GameplayCausalIndex(clues).slice(
    fixture.rule,
    fixture.scope,
  );
  expect(slice.address_reads).toHaveLength(2);
  expect(slice.address_selections[0]!.reads).toEqual(selection.reads);
  expect(slice.stops).toContainEqual({
    ref: selection.pointer.reads[0].read_ref,
    reason: "missing-flow",
  });
  expect(slice.stops).toContainEqual({
    ref: selection.id,
    reason: "unknown-value",
  });
  const text = gameplayAddressSelectionText(weakened, {
    labels: labelIndex(undefined, new Map()),
    accesses: fixture.index.accesses,
    scope: fixture.scope,
    node: (id) => fixture.index.values.nodes.get(id),
  });
  expect(text).toContain("索引高字节来源未知");
  expect(text).toContain("更早物理写入未证明");
  const unlocated: GameplayIndirectAddressSelection = {
    ...weakened,
    pointer: {
      width_bits: 16,
      reads: [
        weakened.pointer.reads[0],
        { ...weakened.pointer.reads[1], cpu_address: null, flow: null },
      ],
    },
  };
  const unlocatedClues = {
    ...clues,
    memory_accesses: clues.memory_accesses.map((read) =>
      read.source_ref === unlocated.pointer.reads[1].read_ref
        ? { ...read, cpu_address: null }
        : read,
    ),
    value_provenance: {
      ...clues.value_provenance,
      address_selections: [unlocated],
    },
  };
  const unlocatedIndex = new GameplayCausalIndex(unlocatedClues);
  expect(
    unlocatedIndex.slice(fixture.rule, fixture.scope).address_reads,
  ).toHaveLength(2);
  expect(
    gameplayAddressSelectionText(unlocated, {
      labels: labelIndex(undefined, new Map()),
      accesses: unlocatedIndex.accesses,
      scope: fixture.scope,
      node: (id) => unlocatedIndex.values.nodes.get(id),
    }),
  ).toContain("CPU 地址未知");
  expect(weakened.index!.before[1]!.value).toBe(0);
  expect(slice.has_update).toBe(false);
});

it("does not authorize an ordinary numeric RAM flow merely because a transfer-purpose pointer read exists", async () => {
  const fixture = await pointerConsumer("nes", nesPointerCounter, {
      input: true,
    }),
    pointer = fixture.selection.pointer.reads[0],
    flow = pointer.flow!;
  const clues = {
    ...fixture.report,
    memory_flows: [...fixture.report.memory_flows, flow],
    value_provenance: {
      ...fixture.report.value_provenance!,
      address_selections: [],
      conditions: [],
      register_results: [],
    },
  };
  const rule = {
    ...fixture.rule,
    condition: {
      ...fixture.rule.condition,
      subjects: [
        {
          kind: "state-variable" as const,
          space: flow.space,
          address: flow.address,
          at_point_id: flow.read_point_id,
          access_ref: flow.read_ref,
          relation: "actual-read" as const,
          role: "result" as const,
          mask: null,
          byte_position: 0 as const,
          source_refs: [flow.read_ref],
        },
      ],
    },
  };
  const slice = new GameplayCausalIndex(clues).slice(rule, fixture.scope);
  expect(slice.has_update).toBe(false);
  expect(slice.address_reads).toEqual([]);
  expect(slice.stops).toContainEqual({
    ref: flow.read_ref,
    reason: "missing-writer",
  });
  const withoutSelection = project({
    ...fixture.source,
    value_provenance: {
      ...fixture.source.value_provenance!,
      address_selections: [],
    },
  });
  expect(withoutSelection.memory_accesses).toContainEqual(
    expect.objectContaining({
      source_ref: pointer.read_ref,
      purpose: "transfer",
    }),
  );
  expect(
    withoutSelection.game_drafts[0]!.state_summaries.flatMap(
      (state) => state.read_refs,
    ),
  ).not.toContain(pointer.read_ref);
});

it("retains a cycle boundary across pointer flow and stored selected value, and refuses expansion before mutation", async () => {
  const fixture = await pointerConsumer(
    "nes",
    [
      0xa9, 0, 0x85, 0x10, 0xa9, 0xc2, 0x85, 0x11, 0xa0, 0, 0xb1, 0x10, 0x85,
      0x10, 0xd0, 1, 2, 2,
    ],
  );
  const later = fixture.report.state_changes.at(-1)!,
    original = fixture.selection;
  if (original.model !== "nes-2a03")
    throw new Error("Missing NES pointer model");
  const selection: GameplayIndirectAddressSelection = {
    ...original,
    pointer: {
      width_bits: 16,
      reads: [
        {
          ...original.pointer.reads[0],
          flow: {
            ...original.pointer.reads[0].flow!,
            write_ref: later.writes[0]!.source_ref,
            write_point_id: later.point.id,
            source_refs: [
              ...original.pointer.reads[0].flow!.source_refs,
              later.writes[0]!.source_ref,
            ],
          },
        },
        original.pointer.reads[1],
      ],
    },
  };
  const clues = {
      ...fixture.report,
      value_provenance: {
        ...fixture.report.value_provenance!,
        address_selections: [selection],
      },
    },
    snapshot = JSON.stringify(clues);
  const slice = new GameplayCausalIndex(clues).slice(
    fixture.rule,
    fixture.scope,
  );
  expect(slice.cyclic).toBe(true);
  expect(slice.has_update).toBe(false);
  expect(slice.stops.some((stop) => stop.reason === "cycle")).toBe(true);
  for (const phase of [
    "causal-pointer-read-index",
    "causal-pointer-read",
    "causal-pointer-flow",
  ])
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
        if (phase === "graph-read-pointer") throw new Error(phase);
      },
    }),
  ).toThrow("graph-read-pointer");
  expect(JSON.stringify(clues)).toBe(snapshot);
  const link = fixture.report.mechanic_graph.links.find(
    (link) => link.kind === "read-pointer",
  )!;
  expect(link.to).toBe(gameplayAddressSelectionId(original.id));
  expect(
    gameplayMechanicGraphSchema.safeParse(fixture.report.mechanic_graph)
      .success,
  ).toBe(true);
  for (const patch of [
    { mask: 128 },
    { value_mapping: { source_byte_position: 0, target_byte_position: 0 } },
    { pointer_mapping: { pointer_byte_position: 3 } },
  ])
    expect(
      gameplayMechanicGraphSchema.safeParse({
        ...fixture.report.mechanic_graph,
        links: [{ ...link, ...patch }],
      }).success,
    ).toBe(false);
});
