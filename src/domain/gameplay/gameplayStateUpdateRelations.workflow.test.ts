import { expect, it, vi } from "vitest";
import * as relationsModule from "./gameplayStateUpdateRelations.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import {
  gameplayStateUpdateRelationFixture,
  gameplayStateUpdateRelationGame,
  type GameplayStateUpdateRelationKind,
} from "./gameplayStateUpdateRelations.fixture.js";
import { resolveComparisonMemorySource as resolve } from "./gameplayComparisonMemorySources.fixture.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import { GameplayStateBehaviorSources } from "./gameplayStateBehaviorSources.js";
import { cartridgeGameplayReportSchema } from "./cartridgeGameplay.js";
import { indexGameplayPlayGuideFacts } from "./gameplayPlayGuideFacts.js";

const actual = relationsModule.projectGameplayStateUpdateRelations,
  evidence = `ev_${"a".repeat(64)}`;
type Sample = Awaited<ReturnType<typeof gameplayStateUpdateRelationFixture>>;
type Frame = {
  effect: Parameters<typeof actual>[0];
  before: Parameters<typeof actual>[1];
  query: Parameters<typeof actual>[2];
  relations: ReturnType<typeof actual>;
};
const samples = new Map<GameplayStateUpdateRelationKind, Promise<Sample>>();
function sample(kind: GameplayStateUpdateRelationKind) {
  let value = samples.get(kind);
  if (value === undefined) {
    value = gameplayStateUpdateRelationFixture(kind);
    samples.set(kind, value);
  }
  return value;
}
function capture(value: Sample) {
  const plain = projectCartridgeGameplay(value.source, evidence),
    game = gameplayStateUpdateRelationGame(plain, value.literal),
    spy = vi.spyOn(relationsModule, "projectGameplayStateUpdateRelations");
  try {
    const report = projectCartridgeGameplay(value.source, evidence, [game]),
      frames: Frame[] = [];
    for (const [position, call] of spy.mock.calls.entries()) {
      const result = spy.mock.results[position];
      if (result?.type !== "return")
        throw new Error("Original update projector did not return");
      frames.push({
        effect: call[0],
        before: call[1],
        query: call[2],
        relations: result.value,
      });
    }
    const target = frames.filter(
      (frame) => frame.effect.point.address === value.literal.addresses.store,
    );
    expect(target.length).toBeGreaterThan(0);
    return { report, game, frames, target };
  } finally {
    spy.mockRestore();
  }
}
function unchanged(value: Sample) {
  expect(JSON.stringify(value.raw)).toBe(value.rawSnapshot);
  expect(JSON.stringify(value.source)).toBe(value.sourceSnapshot);
}
function proof(value: Sample, frame: Frame) {
  expect(
    frame.query.index.effects.get(gameplayEffectId(frame.effect.point.id)),
  ).toBe(frame.effect);
  for (const relation of frame.relations) {
    expect(relation.effect).toBe(frame.effect);
    expect(relation.context.index).toBe(frame.query.index);
    expect(relation.context.scope).toBe(frame.query.scope);
    expect(relation.context.labels).toBe(frame.query.labels);
    for (const output of relation.outputs) {
      expect(frame.before).toContain(output.before);
      expect(frame.query.index.accesses.get(output.write.source_ref)).toBe(
        output.write,
      );
      expect(frame.query.index.accesses.get(output.read.source_ref)).toBe(
        output.read,
      );
      expect(output.read.value).toBe(
        output.before.proof.kind === "unknown"
          ? undefined
          : output.before.proof.read.value,
      );
      expect(output.write.address).toBe(output.read.address);
      expect(output.write.space).toBe(output.read.space);
      expect(frame.query.scope.has(output.write.point_id)).toBe(true);
      expect(frame.query.scope.has(output.read.point_id)).toBe(true);
      const fact = frame.effect.write_facts.find(
        (fact) => fact.write_ref === output.write.source_ref,
      );
      expect(fact).toMatchObject({
        certainty: "definite",
        byte_position: output.slot,
      });
      expect(["store", "rmw-result"]).toContain(fact?.phase);
    }
    for (const ref of relation.source_refs)
      expect(() => resolve(value.raw, ref)).not.toThrow();
  }
  unchanged(value);
}

it("proves the native unknown-RAM ADC self update in its original read domain without converting STA into RMW", async () => {
  const value = await sample("nes-unknown-adc"),
    current = capture(value);
  for (const frame of current.target) {
    expect(frame.effect.operation).toBe("store");
    expect(frame.effect.operand_reads ?? []).toEqual([]);
    expect(frame.relations).toHaveLength(1);
    const relation = frame.relations[0]!;
    expect(relation).toMatchObject({
      width_bits: 8,
      domain: "independent-original-reads",
      identity: false,
      constant: null,
      modular_delta: 1,
      bits: { toggled_mask: 1, unclassified_mask: 254, unknown_mask: 0 },
    });
    expect(relation.outputs[0]!.read.value).toBeNull();
    expect(relation.outputs[0]!.write.value).toBeNull();
    expect(relation.outputs[0]!.before.proof.kind).toBe("store-read");
    expect(
      relation.assumptions.some(
        (item) => item.parameter === "carry_in" && item.value === false,
      ),
    ).toBe(true);
    proof(value, frame);
  }
  expect(current.report.game_drafts[0]!.draft_text).toContain(
    "本次目标前值更新关系",
  );
  expect(current.report.game_drafts[0]!.meaning_verification).toBe(
    "unverified",
  );
  expect(
    current.report.game_drafts[0]!.state_summaries.every(
      (state) => state.semantic_role === null,
    ),
  ).toBe(true);
});

it.each([
  {
    kind: "nes-unknown-and",
    preserved: 15,
    zero: 240,
    one: 0,
    toggled: 0,
    delta: null,
  },
  {
    kind: "nes-self-or",
    preserved: 127,
    zero: 0,
    one: 128,
    toggled: 0,
    delta: null,
  },
  {
    kind: "nes-self-xor",
    preserved: 240,
    zero: 0,
    one: 0,
    toggled: 15,
    delta: null,
  },
  {
    kind: "nes-register-inc",
    preserved: 0,
    zero: 0,
    one: 0,
    toggled: 1,
    delta: 1,
  },
] as const)(
  "reads the real $kind update as a relation rather than guessing a counter name",
  async (entry) => {
    const value = await sample(entry.kind),
      current = capture(value);
    for (const frame of current.target) {
      expect(frame.relations).toHaveLength(1);
      const relation = frame.relations[0]!;
      expect(relation.domain).toBe("independent-original-reads");
      expect(relation.constant).toBeNull();
      expect(relation.modular_delta).toBe(entry.delta);
      expect(relation.bits).toMatchObject({
        preserved_mask: entry.preserved,
        forced_zero_mask: entry.zero,
        forced_one_mask: entry.one,
        toggled_mask: entry.toggled,
        unknown_mask: 0,
      });
      expect(relation.outputs[0]!.read.value).toBeNull();
      expect(relation.outputs[0]!.write.value).toBeNull();
      proof(value, frame);
    }
  },
);

it("retains a full SFC16 modular update and its real interbyte carry without inventing two counters", async () => {
  const value = await sample("snes-unknown-adc16"),
    current = capture(value);
  for (const frame of current.target) {
    expect(frame.effect.width_bits).toBe(16);
    expect(frame.relations).toHaveLength(3);
    const word = frame.relations.find(
      (relation) => relation.width_bits === 16,
    )!;
    expect(word).toMatchObject({
      domain: "independent-original-reads",
      constant: null,
      modular_delta: 1,
    });
    expect(word.outputs.map((output) => output.slot)).toEqual([0, 1]);
    expect(
      word.outputs.every(
        (output) => output.read.value === null && output.write.value === null,
      ),
    ).toBe(true);
    expect(word.bits).toMatchObject({
      toggled_mask: 1,
      unclassified_mask: 65534,
      unknown_mask: 0,
    });
    const bytes = frame.relations.filter(
      (relation) => relation.width_bits === 8,
    );
    expect(
      bytes.find((relation) => relation.outputs[0]!.slot === 0)!.modular_delta,
    ).toBe(1);
    expect(
      bytes.find((relation) => relation.outputs[0]!.slot === 1)!.modular_delta,
    ).toBeNull();
    expect(
      word.assumptions.some(
        (assumption) =>
          assumption.parameter === "decimal_mode" && assumption.value === false,
      ),
    ).toBe(true);
    proof(value, frame);
  }
});

it.each([
  { kind: "nes-known-adc", width: 8, before: [1], after: [2], constant: 2 },
  {
    kind: "snes-known-adc16",
    width: 16,
    before: [255, 1],
    after: [0, 2],
    constant: 512,
  },
] as const)(
  "does not cut the actual known supplier into a free target domain for $kind",
  async (entry) => {
    const value = await sample(entry.kind),
      current = capture(value);
    for (const frame of current.target) {
      const relation = frame.relations.find(
        (relation) => relation.width_bits === entry.width,
      )!;
      expect(relation).toBeDefined();
      expect(relation.domain).toBe("derived-original-source");
      expect(relation.outputs.map((output) => output.read.value)).toEqual(
        entry.before,
      );
      expect(relation.outputs.map((output) => output.write.value)).toEqual(
        entry.after,
      );
      expect(relation.constant).toBe(entry.constant);
      expect(relation.modular_delta).toBe(1);
      expect(relation.bits.unknown_mask).toBe(0);
      proof(value, frame);
    }
    expect(current.report.game_drafts[0]!.draft_text).toContain(
      "不能推广为任意旧值的更新规律",
    );
  },
);

it("keeps the partial-word before proof local to its certified low byte", async () => {
  const value = await sample("snes-partial-word"),
    current = capture(value);
  for (const frame of current.target) {
    expect(frame.effect.width_bits).toBe(16);
    expect(frame.relations).toHaveLength(1);
    const relation = frame.relations[0]!;
    expect(relation.width_bits).toBe(8);
    expect(relation.outputs.map((output) => output.slot)).toEqual([0]);
    expect(relation.modular_delta).toBe(1);
    expect(relation.reasons).toContain("incomplete-target-word");
    proof(value, frame);
  }
});

it("does not turn a complete XBA permutation into identity, a fixed delta or unknown arithmetic", async () => {
  const value = await sample("snes-xba-crossslots"),
    current = capture(value);
  for (const frame of current.target) {
    const word = frame.relations.find(
      (relation) => relation.width_bits === 16,
    )!;
    expect(word).toMatchObject({
      domain: "independent-original-reads",
      identity: false,
      constant: null,
      modular_delta: null,
    });
    expect(word.bits).toEqual({
      preserved_mask: 0,
      forced_zero_mask: 0,
      forced_one_mask: 0,
      toggled_mask: 0,
      unclassified_mask: 65535,
      unknown_mask: 0,
    });
    expect(word.outputs.map((output) => output.read.address)).toEqual([
      0x900, 0x901,
    ]);
    proof(value, frame);
  }
});

it.each([
  "nes-copy-other",
  "nes-mirror-overwrite",
  "snes-same-value-overwrite8",
  "snes-stz-zero",
] as const)(
  "does not fabricate a target-before law from a saved value or same-value write in %s",
  async (kind) => {
    const value = await sample(kind),
      current = capture(value);
    for (const frame of current.target) {
      expect(frame.before.every((part) => part.proof.kind === "unknown")).toBe(
        true,
      );
      expect(frame.relations).toEqual([]);
      expect(frame.effect.writes.length).toBeGreaterThan(0);
      proof(value, frame);
    }
  },
);

it("retains physical before proof through a qualified call without reconstructing the lost register source", async () => {
  const value = await sample("snes-call-cut"),
    current = capture(value);
  for (const frame of current.target) {
    expect(frame.before.every((part) => part.proof.kind === "store-read")).toBe(
      true,
    );
    expect(frame.relations).toHaveLength(1);
    const relation = frame.relations[0]!;
    expect(relation.constant).toBeNull();
    expect(relation.modular_delta).toBeNull();
    expect(relation.bits.unknown_mask).toBe(255);
    expect(relation.reasons).toContain("original-unknown");
    proof(value, frame);
  }
});

it("proves a literal-zero output only when a real earlier target read supplies its independent before domain", async () => {
  const value = await sample("snes-read-then-stz"),
    current = capture(value);
  for (const frame of current.target) {
    expect(frame.relations).toHaveLength(1);
    const relation = frame.relations[0]!;
    expect(relation).toMatchObject({
      domain: "independent-original-reads",
      constant: 0,
      modular_delta: null,
      identity: false,
    });
    expect(relation.bits.forced_zero_mask).toBe(255);
    expect(relation.bits.unknown_mask).toBe(0);
    expect(relation.outputs[0]!.read.value).toBeNull();
    expect(relation.outputs[0]!.write.value).toBe(0);
    proof(value, frame);
  }
});

it("rejects borrowed owners and duplicate before slots while honoring explicit and labels-only policy replacement", async () => {
  const value = await sample("nes-unknown-adc"),
    current = capture(value),
    frame = current.target[0]!,
    q = frame.query;
  expect(actual({ ...frame.effect }, frame.before, q)).toEqual([]);
  expect(
    actual(
      frame.effect,
      frame.before.map((part) => ({ ...part, write: { ...part.write } })),
      q,
    ),
  ).toEqual([]);
  expect(actual(frame.effect, [...frame.before, ...frame.before], q)).toEqual(
    [],
  );
  expect(actual(frame.effect, [], q)).toEqual([]);
  expect(
    actual(frame.effect, frame.before, { ...q, scope: new Set(q.scope) }),
  ).toEqual([]);
  expect(
    actual(frame.effect, frame.before, { ...q, labels: { ...q.labels } }),
  ).toEqual([]);
  for (const labelsOnly of [false, true]) {
    let blocked = false,
      oldCalls = 0,
      chosenCalls = 0;
    const marker = new Error("replaced-policy"),
      oldPolicy = {
        reserve() {
          oldCalls++;
          if (blocked) throw marker;
        },
      },
      chosen = {
        reserve() {
          chosenCalls++;
        },
      },
      labels = labelsOnly ? { ...q.labels, allocation: chosen } : q.labels,
      sources = new GameplayStateBehaviorSources(
        { ...q, labels, allocation: oldPolicy },
        q.clues.store_before_reads,
      );
    blocked = true;
    const previous = oldCalls,
      relations = actual(frame.effect, frame.before, {
        ...q,
        labels,
        sources,
        allocation: labelsOnly ? undefined : chosen,
      });
    expect(relations).toHaveLength(1);
    expect(oldCalls).toBe(previous);
    expect(chosenCalls).toBeGreaterThan(0);
    expect(() =>
      sources.before(
        frame.effect,
        frame.before[0]!.write,
        frame.before[0]!.slot,
      ),
    ).toThrow(marker);
  }
  const marker = new Error("state-update-capacity");
  expect(() =>
    actual(frame.effect, frame.before, {
      ...q,
      allocation: {
        reserve() {
          throw marker;
        },
      },
    }),
  ).toThrow(marker);
  unchanged(value);
});

it("accepts original canonical E write members after full report schema roundtrip without requiring global access aliasing", async () => {
  const value = await sample("nes-unknown-adc"),
    current = capture(value),
    original = current.target[0]!,
    clues = cartridgeGameplayReportSchema.parse(
      JSON.parse(JSON.stringify(current.report)),
    ),
    base = {
      ...original.query,
      clues,
      owners: [],
      statements: [],
      game: undefined,
    },
    index = indexGameplayPlayGuideFacts(base),
    query = {
      ...base,
      index,
      control_target_frontiers: clues.control_target_frontiers,
    },
    sources = new GameplayStateBehaviorSources(query, clues.store_before_reads),
    effect = index.effects.get(gameplayEffectId(original.effect.point.id));
  if (effect === undefined) throw new Error("Missing parsed canonical event");
  const before = effect.writes.map((write) => {
    expect(index.accesses.get(write.source_ref)).not.toBe(write);
    const slot =
      effect.write_facts.find((fact) => fact.write_ref === write.source_ref)
        ?.byte_position ?? null;
    return { write, slot, proof: sources.before(effect, write, slot) };
  });
  expect(before).toHaveLength(1);
  expect(before[0]!.proof.kind).toBe("store-read");
  const relations = actual(effect, before, { ...query, sources });
  expect(relations).toHaveLength(1);
  expect(relations[0]).toMatchObject({
    domain: "independent-original-reads",
    modular_delta: 1,
    constant: null,
  });
  expect(relations[0]!.outputs[0]!.before).toBe(before[0]);
  expect(relations[0]!.outputs[0]!.write).toBe(
    index.accesses.get(before[0]!.write.source_ref),
  );
  for (const ref of relations[0]!.source_refs)
    expect(() => resolve(value.raw, ref)).not.toThrow();
  unchanged(value);
});

it("proves a nonempty identity law for a real AND-FF self save over unknown RAM", async () => {
  const value = await sample("nes-self-identity"),
    current = capture(value);
  for (const frame of current.target) {
    expect(frame.relations).toHaveLength(1);
    const relation = frame.relations[0]!;
    expect(relation).toMatchObject({
      domain: "independent-original-reads",
      identity: true,
      constant: null,
      modular_delta: 0,
    });
    expect(relation.bits).toEqual({
      preserved_mask: 255,
      forced_zero_mask: 0,
      forced_one_mask: 0,
      toggled_mask: 0,
      unclassified_mask: 0,
      unknown_mask: 0,
    });
    expect(relation.outputs[0]!.read.value).toBeNull();
    expect(relation.outputs[0]!.write.value).toBeNull();
    expect(relation.outputs[0]!.before.proof.kind).toBe("store-read");
    proof(value, frame);
  }
});

it("roots a real DEC negative modular step in its own RMW read and final phase rather than the earlier register ADC", async () => {
  const value = await sample("nes-rmw-dec"),
    current = capture(value);
  for (const frame of current.target) {
    expect(frame.effect.point.mnemonic).toBe("DEC");
    expect(frame.effect.operation).toBe("decrement");
    expect(frame.effect.write_facts.map((fact) => fact.phase)).toEqual([
      "rmw-dummy",
      "rmw-result",
    ]);
    expect(frame.relations).toHaveLength(1);
    const relation = frame.relations[0]!,
      output = relation.outputs[0]!;
    expect(relation).toMatchObject({
      domain: "independent-original-reads",
      identity: false,
      constant: null,
      modular_delta: 255,
    });
    expect(relation.bits).toMatchObject({
      toggled_mask: 1,
      unclassified_mask: 254,
      unknown_mask: 0,
    });
    expect(output.before.proof.kind).toBe("rmw-read");
    expect(output.read.point_id).toBe(frame.effect.point.id);
    expect(output.read.source_ref).toBe(
      frame.effect.operand_reads![0]!.read_ref,
    );
    expect(output.write.source_ref).toBe(
      frame.effect.write_facts[1]!.write_ref,
    );
    expect(output.write.source_ref).not.toBe(
      frame.effect.write_facts[0]!.write_ref,
    );
    expect(output.read.value).toBeNull();
    expect(output.write.value).toBeNull();
    expect(
      relation.assumptions.some(
        (assumption) => assumption.operation.operator === "ADC",
      ),
    ).toBe(false);
    expect(
      current.report.memory_accesses.find(
        (access) =>
          access.point_id === frame.effect.point.id && access.kind === "read",
      ),
    ).toBe(output.read);
    proof(value, frame);
  }
});

it("does not cut an indexed known supplier into an independent old-value domain when clue inventories are incomplete or foreign", async () => {
  const value = await sample("nes-known-adc"),
    current = capture(value),
    frame = current.target[0]!,
    query = frame.query,
    read = frame.relations[0]!.outputs[0]!.read,
    flows = query.clues.memory_flows ?? [],
    supplier = flows.find((flow) => flow.read_ref === read.source_ref);
  if (supplier === undefined)
    throw new Error("Missing real known before supplier");
  expect(query.index.memory_flows?.get(read.source_ref)).toContain(supplier);
  const original = actual(frame.effect, frame.before, query);
  expect(original[0]).toMatchObject({
    domain: "derived-original-source",
    constant: 2,
    modular_delta: 1,
  });
  for (const memory_flows of [
    flows.filter((flow) => flow !== supplier),
    flows.map((flow) => (flow === supplier ? { ...flow } : flow)),
    [...flows, supplier],
  ]) {
    expect(
      actual(frame.effect, frame.before, {
        ...query,
        clues: { ...query.clues, memory_flows },
      }),
    ).toEqual([]);
    expect(query.index.memory_flows?.get(read.source_ref)).toContain(supplier);
    expect(query.clues.memory_flows).toBe(flows);
  }
  const scope = new Set(query.scope);
  scope.delete(supplier.write_point_id);
  const narrowed = { ...query, scope },
    index = indexGameplayPlayGuideFacts(narrowed),
    scopedQuery = { ...narrowed, index },
    sources = new GameplayStateBehaviorSources(
      {
        ...scopedQuery,
        control_target_frontiers: query.clues.control_target_frontiers,
      },
      query.clues.store_before_reads,
    ),
    before = frame.before.map((part) => ({
      write: part.write,
      slot: part.slot,
      proof: sources.before(frame.effect, part.write, part.slot),
    }));
  expect(index.memory_flows?.get(read.source_ref)).toBeUndefined();
  expect(before.every((part) => part.proof.kind === "store-read")).toBe(true);
  const constrained = actual(frame.effect, before, { ...scopedQuery, sources });
  expect(constrained.length).toBeGreaterThan(0);
  expect(
    constrained.every(
      (relation) => relation.domain !== "independent-original-reads",
    ),
  ).toBe(true);
  expect(
    actual(frame.effect, before, {
      ...scopedQuery,
      sources,
      clues: {
        ...query.clues,
        memory_flows: flows.filter((flow) => flow !== supplier),
      },
    }),
  ).toEqual([]);
  const wordValue = await sample("snes-known-adc16"),
    word = capture(wordValue).target[0]!,
    reordered = actual(word.effect, word.before, {
      ...word.query,
      clues: {
        ...word.query.clues,
        memory_flows: [...word.query.clues.memory_flows!].reverse(),
      },
    });
  expect(word.query.clues.memory_flows!.length).toBeGreaterThan(1);
  expect(
    reordered.find((relation) => relation.width_bits === 16),
  ).toMatchObject({
    domain: "derived-original-source",
    constant: 512,
    modular_delta: 1,
  });
  unchanged(wordValue);
  unchanged(value);
});
