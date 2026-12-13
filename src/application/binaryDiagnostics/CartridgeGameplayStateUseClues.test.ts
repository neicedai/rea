import { expect, it, vi } from "vitest";
import { projectCartridgeGameplay } from "../../domain/gameplay/cartridgeGameplayProjection.js";
import * as usesModule from "../../domain/gameplay/gameplayStateUseClues.js";
import type { GameplayStateUseOwner } from "../../domain/gameplay/gameplayStateUseClues.js";
import { gameplayStateStepUseClues } from "../../domain/gameplay/gameplayStateStepUseClues.js";
import {
  gameplayStateUseCluesFixture,
  gameplayStateUseClueGame,
  type GameplayStateUseClueKind,
} from "../../domain/gameplay/gameplayStateUseClues.fixture.js";
import { resolveComparisonMemorySource as resolve } from "../../domain/gameplay/gameplayComparisonMemorySources.fixture.js";
import { gameplayEffectId } from "../../domain/gameplay/gameplayMechanicGraph.js";

type Fixture = Awaited<ReturnType<typeof gameplayStateUseCluesFixture>>;
type Clue = ReturnType<typeof usesModule.projectGameplayStateUseClues>[number];
const actual = usesModule.projectGameplayStateUseClues,
  evidence = `ev_${"c".repeat(64)}`,
  samples = new Map<GameplayStateUseClueKind, Promise<Fixture>>();
function sample(kind: GameplayStateUseClueKind) {
  let pending = samples.get(kind);
  if (pending === undefined) {
    pending = gameplayStateUseCluesFixture(kind);
    samples.set(kind, pending);
  }
  return pending;
}
function capture(value: Fixture) {
  const snapshot = JSON.stringify(value),
    plain = projectCartridgeGameplay(value.source, evidence, []),
    game = gameplayStateUseClueGame(plain, value.kind),
    spy = vi.spyOn(usesModule, "projectGameplayStateUseClues");
  try {
    const report = projectCartridgeGameplay(value.source, evidence, [game]),
      result = spy.mock.results[0],
      call = spy.mock.calls[0];
    expect(spy).toHaveBeenCalledTimes(1);
    if (result?.type !== "return" || call === undefined)
      throw new Error("Missing original state-use preparation");
    expect(JSON.stringify(value)).toBe(snapshot);
    expect({ ...report, game_drafts: [] }).toEqual({
      ...plain,
      game_drafts: [],
    });
    expect(game.controls).toEqual([]);
    expect(game.variables).toEqual([]);
    expect(game.outcomes).toEqual([]);
    expect(report.game_drafts[0]?.meaning_verification).toBe("unverified");
    expect(
      report.game_drafts[0]?.state_summaries.every(
        (state) => state.semantic_role === null,
      ),
    ).toBe(true);
    return { report, clues: result.value, query: call[0], entries: call[1] };
  } finally {
    spy.mockRestore();
  }
}
function proof(
  value: Fixture,
  clue: Clue,
  query: ReturnType<typeof capture>["query"],
) {
  expect(clue.context.index).toBe(query.index);
  expect(clue.context.scope).toBe(query.scope);
  expect(clue.context.labels).toBe(query.labels);
  expect(clue.status).toBe("unverified-game-meaning");
  const effect = clue.entry.event.effect;
  expect(query.behaviors.events).toContain(clue.entry.event);
  expect(query.index.effects.get(gameplayEffectId(effect.point.id))).toBe(
    effect,
  );
  for (const output of clue.outputs) {
    expect(clue.entry.event.writes).toContain(output);
    expect(effect.writes).toContain(output.write);
    expect(query.scope.has(output.write.point_id)).toBe(true);
    expect(effect.write_facts).toContainEqual(
      expect.objectContaining({
        write_ref: output.write.source_ref,
        byte_position: output.slot,
        certainty: "definite",
      }),
    );
  }
  for (const ref of clue.source_refs)
    expect(() => resolve(value.raw, ref)).not.toThrow();
  expect(JSON.stringify(value.raw)).toBe(value.rawSnapshot);
}

it("derives the mode example's exact step and later literal test without caller variable or outcome annotations", async () => {
  const value = await sample("sfc-game-mode"),
    current = capture(value),
    steps = current.clues.filter(
      (clue) =>
        clue.kind === "step-literal-test" &&
        clue.entry.event.effect.point.id === "snes-state:11",
    );
  expect(steps.length).toBeGreaterThan(0);
  for (const clue of steps) {
    expect(clue.kind).toBe("step-literal-test");
    if (clue.kind !== "step-literal-test") throw new Error("Missing step use");
    expect(clue.basis).toBe("analyst-inference");
    expect(clue.relation.modular_delta).toBe(1);
    expect(clue.relation.domain).toBe("derived-original-source");
    expect(clue.literal.value).toBe(2);
    expect(clue.storage_side).toBe("lhs");
    expect(clue.condition.direction).toBe("write-to-condition");
    expect(
      clue.condition.reads.some((read) => read.point_id === "snes-state:13"),
    ).toBe(true);
    expect(clue.condition.rule.edge_ref).toBe("/discovery/edges/19");
    expect(clue.condition.candidates).toEqual([]);
    expect(clue.state.comparison.point_id).toBe("snes-state:15");
    expect(clue.state.predicate.operand?.origin).toBe("immediate");
    proof(value, clue, current.query);
  }
  expect(current.report.game_drafts[0]?.draft_text).toContain("自动用途线索：");
});

it("requires an actual RAM reload rather than the register compared immediately after a save", async () => {
  const reloaded = await sample("nes-known-adc-reload"),
    saved = await sample("nes-unknown-adc"),
    positive = capture(reloaded),
    negative = capture(saved);
  expect(positive.clues.some((clue) => clue.kind === "step-literal-test")).toBe(
    true,
  );
  const event = negative.entries.find(
    (entry) =>
      entry.event.effect.point.address === saved.literal.addresses.store,
  );
  expect(
    event?.change.relations.some((relation) => relation.modular_delta === 1),
  ).toBe(true);
  expect(
    event?.conditions.some(
      (condition) => condition.direction === "register-to-condition",
    ),
  ).toBe(true);
  expect(
    negative.clues.filter((clue) => clue.kind === "step-literal-test"),
  ).toEqual([]);
  for (const clue of positive.clues) proof(reloaded, clue, positive.query);
});

it.each([
  "nes-copy-other",
  "snes-unknown-adc16",
  "snes-partial-word",
  "snes-xba-crossslots",
  "snes-call-cut",
  "snes-read-then-stz",
] as const)(
  "does not invent a whole stepped-and-reloaded role from %s",
  async (kind) => {
    const value = await sample(kind),
      current = capture(value);
    expect(
      current.clues.filter((clue) => clue.kind === "step-literal-test"),
    ).toEqual([]);
    for (const clue of current.clues) proof(value, clue, current.query);
  },
);

it("does not turn a known sampled RAM comparison operand into a typed literal threshold", async () => {
  const value = await sample("sfc-dynamic-rhs"),
    current = capture(value),
    comparison = current.report.value_provenance?.comparisons?.find((item) =>
      current.report.points.some(
        (point) =>
          point.id === item.point_id &&
          point.address === value.literal.addresses.compare,
      ),
    );
  expect(comparison?.operand[0]?.value).toBe(3);
  expect(
    current.entries.some((entry) =>
      entry.change.relations.some((relation) => relation.modular_delta === 1),
    ),
  ).toBe(true);
  expect(
    current.clues.filter((clue) => clue.kind === "step-literal-test"),
  ).toEqual([]);
  expect(
    current.report.conditional_rules.some(
      (rule) =>
        rule.condition.predicate?.kind === "comparison" &&
        rule.condition.predicate.operand?.origin === "evaluated-operand",
    ),
  ).toBe(true);
});

it("keeps the input-fed OAM X write and each rotated hardware field as exact version candidates", async () => {
  const value = await sample("nes-oam-input"),
    current = capture(value),
    hardware = current.clues.filter(
      (clue) => clue.kind === "hardware-field-source",
    );
  expect(hardware).toHaveLength(4);
  for (const [address, field, mask] of [
    [253, "tile-index", 255],
    [254, "attributes", 227],
    [255, "x", 255],
    [0, "y", 255],
  ] as const) {
    const clue = hardware.find(
      (item) =>
        item.use.destination.kind === "nes-oam" &&
        item.use.destination.address === address,
    );
    expect(clue?.use.destination).toMatchObject({
      field,
      destination_mask: mask,
      status: "written",
    });
    if (clue === undefined)
      throw new Error("Missing original hardware field use");
    expect(clue.basis).toBe("static-derivation");
    if (field === "x") {
      expect(clue.entry.event.effect.point.address).toBe(
        value.literal.addresses["input-store"],
      );
      expect(
        clue.entry.inputs.some(
          (input) => input.kind === "data" || input.kind === "data-path",
        ),
      ).toBe(true);
    }
    proof(value, clue, current.query);
  }
});

it.each(["nes-oam-overwrite", "snes-dma-same-value"] as const)(
  "assigns %s hardware consumption to the latest equal-valued write event",
  async (kind) => {
    const value = await sample(kind),
      current = capture(value),
      hardware = current.clues.filter(
        (clue) => clue.kind === "hardware-field-source",
      ),
      replacement = hardware.find(
        (clue) =>
          clue.entry.event.effect.point.address ===
          value.literal.addresses.replacement,
      );
    expect(replacement).toBeDefined();
    if (replacement === undefined)
      throw new Error("Missing latest writer candidate");
    expect(replacement.use.source_writer?.point_id).toBe(
      replacement.entry.event.effect.point.id,
    );
    expect(replacement.outputs[0]?.write.source_ref).toBe(
      replacement.use.source_writer?.write_ref,
    );
    if (kind === "snes-dma-same-value") {
      expect(replacement.use.source_writer?.write_ref).toBe(
        "/discovery/ram_writes/1",
      );
      expect(resolve(value.raw, replacement.use.read_ref)).toMatchObject({
        write_index: 0,
      });
    }
    for (const clue of hardware) proof(value, clue, current.query);
  },
);

it("preserves partial OAM field identity without selecting a sprite index and rejects unverified device writes", async () => {
  const partial = await sample("nes-oam-partial-start"),
    current = capture(partial),
    fields = current.clues.filter(
      (clue) => clue.kind === "hardware-field-source",
    );
  expect(fields).toHaveLength(4);
  for (const clue of fields) {
    expect(clue.use.destination).toMatchObject({
      sprite_index: null,
      address: null,
    });
    proof(partial, clue, current.query);
  }
  const unknown = await sample("nes-oam-unverified"),
    negative = capture(unknown);
  expect(negative.report.hardware_uses).toHaveLength(256);
  expect(
    negative.clues.filter((clue) => clue.kind === "hardware-field-source"),
  ).toEqual([]);
});

it("retains SFC word byte slots and their separate original DMA port destinations", async () => {
  const value = await sample("snes-dma-word"),
    current = capture(value),
    fields = current.clues.filter(
      (clue) => clue.kind === "hardware-field-source",
    );
  expect(fields).toHaveLength(2);
  expect(fields.map((clue) => clue.outputs[0]?.slot)).toEqual([0, 1]);
  expect(fields.map((clue) => clue.use.destination)).toEqual([
    expect.objectContaining({ kind: "snes-bbus", address: 0x2118 }),
    expect.objectContaining({ kind: "snes-bbus", address: 0x2119 }),
  ]);
  expect(fields[0]?.entry.event).toBe(fields[1]?.entry.event);
  for (const clue of fields) proof(value, clue, current.query);
});

it("combines a real forced bit with a later BIT read whose A mask is a code literal", async () => {
  const value = await sample("nes-bit-set-test"),
    current = capture(value),
    bits = current.clues.filter((clue) => clue.kind === "bit-update-and-test");
  expect(bits.length).toBeGreaterThan(0);
  for (const clue of bits) {
    expect(clue.update).toBe("forced-one");
    expect([clue.update_mask, clue.tested_mask, clue.mask]).toEqual([
      128, 128, 128,
    ]);
    expect(clue.entry.event.effect.point.address).toBe(
      value.literal.addresses.store,
    );
    expect(clue.read.point_id).not.toBe(clue.entry.event.effect.point.id);
    expect(clue.condition.reads).toContain(clue.read);
    expect(clue.condition.direction).toBe("write-to-condition");
    expect(clue.condition.kind).toBe("flow-card");
    if (clue.condition.kind !== "flow-card")
      throw new Error("Missing original BIT read evidence");
    expect(clue.condition.evidence.kind).toBe("memory-test-read");
    proof(value, clue, current.query);
  }
  const test = current.query.index.memory_tests?.values().next().value;
  if (test === undefined) throw new Error("Missing original BIT root");
  const record = current.query.index.memory_register_operands?.get(
    test.point_id,
  )?.[0];
  expect(record?.sources).toHaveLength(1);
  const literalPoint = value.source.nodes.find(
    (node) => node.point.address === value.literal.addresses.literal,
  )?.point;
  if (literalPoint === undefined || record === undefined)
    throw new Error("Missing original code-literal A supplier");
  let source = record.sources[0];
  const seen = new Set<string>();
  while (source !== undefined) {
    expect(seen.has(source.node_id)).toBe(false);
    seen.add(source.node_id);
    const node = current.query.clues.value_provenance?.nodes.find(
      (part) => part.id === source?.node_id,
    );
    if (node?.kind === "transport") {
      source = node.source;
      continue;
    }
    expect(node).toMatchObject({
      kind: "constant",
      value: 128,
      point_id: literalPoint.id,
    });
    expect(node?.source_refs).toContain(literalPoint.analysis_ref);
    expect(resolve(value.raw, literalPoint.analysis_ref)).toMatchObject({
      mnemonic: "LDA",
    });
    break;
  }
  // Malformed private index boundaries do not create new native operand facts.
  const packets = current.query.index.memory_register_operands;
  if (!(packets instanceof Map))
    throw new Error("Missing original operand index");
  const group = packets.get(test.point_id);
  if (group === undefined)
    throw new Error("Missing original operand packet group");
  for (const foreign of [
    { ...record },
    { ...record, point_id: literalPoint.id },
  ]) {
    packets.set(test.point_id, [foreign]);
    try {
      expect(
        actual(current.query, current.entries).filter(
          (clue) => clue.kind === "bit-update-and-test",
        ),
      ).toEqual([]);
    } finally {
      packets.set(test.point_id, group);
    }
  }
});

it("rejects foreign contexts and forged relation arrays while preserving resource cancellation", async () => {
  const value = await sample("sfc-game-mode"),
    current = capture(value),
    q = current.query;
  expect(actual({ ...q, scope: new Set(q.scope) }, current.entries)).toEqual(
    [],
  );
  expect(actual({ ...q, labels: { ...q.labels } }, current.entries)).toEqual(
    [],
  );
  const changed = current.entries.map((entry) => ({
    ...entry,
    change: { ...entry.change, relations: [...entry.change.relations] },
  }));
  expect(actual(q, changed)).toEqual([]);
  const marker = new Error("state-use-capacity");
  expect(() =>
    actual(
      {
        ...q,
        allocation: {
          reserve() {
            throw marker;
          },
        },
      },
      current.entries,
    ),
  ).toThrow(marker);
  expect(JSON.stringify(value.raw)).toBe(value.rawSnapshot);
});

it("requires the hardware consumer context even when the original writer and all source records remain present", async () => {
  const value = await sample("nes-oam-input"),
    current = capture(value),
    clue = current.clues.find((item) => item.kind === "hardware-field-source");
  if (
    clue?.kind !== "hardware-field-source" ||
    clue.use.context === null ||
    !(current.query.scope instanceof Set)
  )
    throw new Error(
      "Missing mutable private scope and original hardware consumer",
    );
  const scope = current.query.scope,
    point = clue.use.context.point_id;
  expect(current.query.clues.hardware_uses).toHaveLength(256);
  expect(scope.has(clue.entry.event.effect.point.id)).toBe(true);
  scope.delete(point);
  try {
    expect(
      actual(current.query, current.entries).filter(
        (item) => item.kind === "hardware-field-source",
      ),
    ).toEqual([]);
    expect(current.query.clues.hardware_uses).toHaveLength(256);
  } finally {
    scope.add(point);
  }
  expect(JSON.stringify(value.raw)).toBe(value.rawSnapshot);
});

it("charges the original hardware view to a labels-only chosen allocation policy", async () => {
  const value = await sample("nes-oam-input"),
    current = capture(value),
    labels = current.query.labels,
    previous = labels.allocation,
    marker = new Error("labels-only-hardware-use-view"),
    phases: string[] = [];
  labels.allocation = {
    reserve(_bytes, phase) {
      phases.push(phase);
      if (phase === "hardware-use-event-view") throw marker;
    },
  };
  try {
    expect(() =>
      actual({ ...current.query, allocation: undefined }, current.entries),
    ).toThrow(marker);
    expect(phases).toContain("hardware-use-event-view");
  } finally {
    labels.allocation = previous;
  }
  expect(JSON.stringify(value.raw)).toBe(value.rawSnapshot);
});

/** A malformed typed boundary, not another native execution or a new RAM-source fact. */
function normalizedWordOwner(
  step: Extract<Clue, { kind: "step-literal-test" }>,
  query: ReturnType<typeof capture>["query"],
  swapped: boolean,
): GameplayStateUseOwner {
  if (
    step.state.lhs.kind !== "ram-word" ||
    step.condition.evidence.kind !== "comparison-memory" ||
    query.clues.comparison_memory_sources === undefined
  )
    throw new Error("Missing original word comparison");
  const original = step.state.lhs.bytes;
  const byte = (position: 0 | 1) => {
    const target = original[swapped ? 1 - position : position]!;
    return {
      ...original[position],
      packet: {
        ...original[position].packet,
        write_ref: target.packet.write_ref,
        write_byte_position: target.packet.write_byte_position,
      },
    };
  };
  const bytes = [byte(0), byte(1)] as const,
    replacements = new Map(
      original.map((part, position) => [part.packet, bytes[position]!.packet]),
    ),
    packets = query.clues.comparison_memory_sources.map(
      (packet) => replacements.get(packet) ?? packet,
    );
  const comparisonSources = new Map(query.index.comparison_memory_sources),
    byEffect = new Map(comparisonSources.get(step.state.comparison.id)),
    group = byEffect.get(step.entry.event.effect.point.id);
  if (group === undefined)
    throw new Error("Missing original word source group");
  byEffect.set(
    step.entry.event.effect.point.id,
    group.map((packet) => replacements.get(packet) ?? packet),
  );
  comparisonSources.set(step.state.comparison.id, byEffect);
  const index = {
      ...query.index,
      comparison_memory_sources: comparisonSources,
    },
    context = { ...step.context, index },
    relation = { ...step.relation, context },
    state = { ...step.state, lhs: { kind: "ram-word" as const, bytes } },
    originalEvidence = step.condition.evidence,
    evidence = {
      ...originalEvidence,
      state,
      bindings: originalEvidence.bindings.map((binding) => {
        const packet = replacements.get(binding.packet) ?? binding.packet,
          write = step.outputs.find(
            (output) => output.write.source_ref === packet.write_ref,
          )?.write;
        if (write === undefined) throw new Error("Missing source write member");
        return { ...binding, packet, write };
      }),
    },
    oldRoute = step.condition.route,
    exit = {
      ...oldRoute.exit,
      evidence: oldRoute.exit.evidence.map((part) =>
        part === originalEvidence ? evidence : part,
      ),
    },
    card = {
      ...oldRoute.card,
      exits: oldRoute.card.exits.map((part) =>
        part === oldRoute.exit ? exit : part,
      ),
    },
    route = { ...oldRoute, card, exit },
    condition = { ...step.condition, evidence, state, route },
    event = {
      ...step.entry.event,
      relations: [relation],
      routes: step.entry.event.routes.map((part) =>
        part === oldRoute ? route : part,
      ),
    },
    entry = {
      ...step.entry,
      context,
      event,
      change: { ...step.entry.change, relations: event.relations },
      conditions: [condition],
    },
    current = {
      ...query,
      index,
      cards: query.cards.map((part) => (part === oldRoute.card ? card : part)),
      clues: { ...query.clues, comparison_memory_sources: packets },
    };
  return {
    query: current,
    context,
    entry,
    outputs: step.outputs,
    allocation: query.allocation,
  };
}

it("keeps a real full-word stepped reload ordered and rejects a swapped-slot normalized proof", async () => {
  const value = await sample("snes-known-adc16-reload"),
    current = capture(value),
    word = current.clues.find(
      (clue) =>
        clue.kind === "step-literal-test" && clue.relation.width_bits === 16,
    );
  if (word?.kind !== "step-literal-test")
    throw new Error("Missing original full-word use candidate");
  expect(word.outputs.map((output) => output.slot)).toEqual([0, 1]);
  expect(word.relation.domain).toBe("derived-original-source");
  expect(word.relation.modular_delta).toBe(1);
  expect(word.literal.value).toBe(512);
  expect(
    gameplayStateStepUseClues(normalizedWordOwner(word, current.query, false)),
  ).toHaveLength(1);
  expect(
    gameplayStateStepUseClues(normalizedWordOwner(word, current.query, true)),
  ).toEqual([]);
  proof(value, word, current.query);
});
