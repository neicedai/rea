import { beforeAll, expect, it } from "vitest";
import {
  gameplayStateBehaviorKinds,
  gameplayStateBehaviorsFixture,
  type GameplayStateBehaviorKind,
} from "./gameplayStateBehaviors.fixture.js";
import { gameplayFlowDraftCardsFixture } from "./gameplayFlowDraftCards.fixture.js";
import { GameplayExitConsequenceIndex } from "./gameplayExitConsequences.js";
import { projectGameplayConditionDecision } from "./gameplayConditionDecision.js";
import { gameplayPlayGuideInputs } from "./gameplayPlayGuideInputs.js";
import { projectGameplayExitActionCards } from "./gameplayExitActionCards.js";
import { projectGameplayStateBehaviors } from "./gameplayStateBehaviors.js";
import { gameplayStateBehaviorLines } from "./gameplayStateBehaviorNarrative.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { gameplayValueId } from "./gameplayValueProvenanceGraph.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { assertSourceReferences } from "../../../tests/support/cartridgeGameplayDraftAssertions.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

type Sample = Awaited<ReturnType<typeof gameplayStateBehaviorsFixture>>;
const samples = new Map<GameplayStateBehaviorKind, Sample>();
beforeAll(async () => {
  for (const kind of gameplayStateBehaviorKinds)
    samples.set(kind, await gameplayStateBehaviorsFixture(kind));
});
function sample(kind: GameplayStateBehaviorKind) {
  const result = samples.get(kind);
  if (result === undefined) throw new Error(`Missing native ${kind}`);
  return result;
}
function prepare(kind: GameplayStateBehaviorKind) {
  const native = sample(kind),
    original = gameplayFlowDraftCardsFixture(native.source),
    index = new GameplayExitConsequenceIndex(original.query, original.gates),
    views = original.views.map((view) => {
      const rule = view.query.index.rules.get(view.query.owner.condition_ref);
      return {
        query: view.query,
        position: view.position,
        consequences: rule === undefined ? null : index.get(rule),
        decision: projectGameplayConditionDecision(view.query),
        input: gameplayPlayGuideInputs(view.query),
      };
    }),
    actions = projectGameplayExitActionCards({
      views,
      covered: original.cards,
      game: undefined,
    }),
    query = {
      ...original.query,
      clues: original.clues,
      owners: original.owners,
      statements: [],
      game: undefined,
      views,
      cards: original.cards,
      actions,
    },
    behaviors = projectGameplayStateBehaviors(query);
  return { native, ...original, query, behaviors };
}
function target(current: ReturnType<typeof prepare>) {
  const events = current.behaviors.events.filter(
    (event) => event.effect.point.address === current.native.addresses.store,
  );
  expect(events.length).toBeGreaterThan(0);
  return events;
}
const positive = new Set<GameplayStateBehaviorKind>([
  "nes-unknown-adc",
  "nes-known-adc",
  "nes-unknown-and",
  "nes-register-inc",
  "nes-call-cut",
  "snes-unknown-adc8",
  "snes-unknown-and8",
  "snes-unknown-adc16",
  "snes-known-adc16",
  "snes-register-inc16",
  "snes-xba-crossslots",
  "snes-call-cut",
  "snes-join-samevalue",
  "snes-common-read-join",
  "snes-read-then-stz",
  "nes-known-adc-reload",
  "snes-known-adc16-reload",
]);

it.each(gameplayStateBehaviorKinds)(
  "keeps native %s target-before and saved-value provenance as independent original facts",
  (kind) => {
    const native = sample(kind),
      raw = JSON.stringify(native.raw),
      source = JSON.stringify(native.source),
      current = prepare(kind),
      events = target(current),
      proofs = events.flatMap((event) => event.before);
    if (kind === "snes-partial-word") {
      expect(
        proofs
          .filter((part) => part.slot === 0)
          .every((part) => part.proof.kind === "store-read"),
      ).toBe(true);
      expect(
        proofs
          .filter((part) => part.slot === 1)
          .every((part) => part.proof.kind === "unknown"),
      ).toBe(true);
    } else
      expect(
        proofs.every(
          (part) =>
            part.proof.kind === (positive.has(kind) ? "store-read" : "unknown"),
        ),
      ).toBe(true);
    for (const event of events) {
      expect(current.clues.state_changes).toContain(event.effect);
      for (const before of event.before) {
        expect(event.effect.writes).toContain(before.write);
        expect(
          current.query.index.accesses.get(before.write.source_ref),
        ).toEqual(before.write);
        if (before.proof.kind !== "store-read") continue;
        const { packet, read } = before.proof;
        expect(current.clues.store_before_reads).toContainEqual(packet);
        expect(packet.effect_point_id).toBe(event.effect.point.id);
        expect(packet.write_ref).toBe(before.write.source_ref);
        expect(packet.write_byte_position).toBe(before.slot);
        expect(packet.read_ref).toBe(read.source_ref);
        expect(packet.read_point_id).toBe(read.point_id);
        expect(read.address).toBe(before.write.address);
        expect(read.space).toBe(before.write.space);
        expect(read.point_id).not.toBe(event.effect.point.id);
        expect(packet.qualification).toBe(
          native.platform === "nes"
            ? "conditional-trace-store-before"
            : "local-discovery-store-before",
        );
        expect(packet.history.point_ids).toContain(read.point_id);
        expect(packet.history.point_ids).toContain(event.effect.point.id);
        expect(packet.source_refs).toEqual(
          expect.arrayContaining([
            read.source_ref,
            before.write.source_ref,
            ...packet.history.transfer_refs,
          ]),
        );
        expect(event.source_refs).toEqual(
          expect.arrayContaining(packet.source_refs),
        );
      }
    }
    expect(JSON.stringify(native.raw)).toBe(raw);
    expect(JSON.stringify(native.raw)).toBe(native.rawSnapshot);
    expect(JSON.stringify(native.source)).toBe(source);
  },
);

it("does not manufacture old values for unknown target reads or count source calculations as RAM RMW", () => {
  for (const kind of [
    "nes-unknown-adc",
    "snes-unknown-adc16",
    "snes-register-inc16",
  ] as const) {
    const current = prepare(kind);
    for (const event of target(current)) {
      for (const part of event.before) {
        expect(part.proof.kind).toBe("store-read");
        if (part.proof.kind !== "store-read")
          throw new Error("Missing retained read");
        expect(part.proof.read.value).toBeNull();
        expect(part.write.value).toBeNull();
      }
      expect(
        event.update?.writes.every((part) => part.before.kind === "unknown"),
      ).toBe(true);
      expect(event.update?.saves.length).toBeGreaterThan(0);
      expect(
        event.routes.every(
          (route) =>
            route.kind !== "condition" ||
            route.substitutions.every(
              (substitution) =>
                substitution.before_input_value === null &&
                substitution.before_satisfies === null,
            ),
        ),
      ).toBe(true);
    }
    const text = gameplayStateBehaviorLines(
      current.behaviors,
      current.query,
    ).join("\n");
    expect(text).toContain("保存值来源与目标旧值分开");
    expect(text).not.toContain("按两次");
  }
});

it("retains known word before bytes without manufacturing a RAM transition when there is no reload", () => {
  const current = prepare("snes-known-adc16"),
    events = target(current);
  for (const event of events) {
    expect(event.before.map((part) => part.slot).sort()).toEqual([0, 1]);
    const values = [...event.before].sort((a, b) => a.slot! - b.slot!);
    expect(
      values.map((part) =>
        part.proof.kind === "store-read" ? part.proof.read.value : null,
      ),
    ).toEqual([255, 1]);
    expect(values.map((part) => part.write.value)).toEqual([0, 2]);
    expect(
      event.routes.flatMap((route) =>
        route.kind === "condition" ? route.substitutions : [],
      ),
    ).toEqual([]);
  }
});

it.each([
  { kind: "nes-known-adc-reload", before: 1, after: 2, width: 8 },
  { kind: "snes-known-adc16-reload", before: 0x1ff, after: 0x200, width: 16 },
] as const)(
  "supplements a real $kind RAM transition with complete before certificates while preserving the original unknown",
  ({ kind, before, after, width }) => {
    const native = sample(kind),
      raw = JSON.stringify(native.raw),
      source = JSON.stringify(native.source),
      current = prepare(kind);
    for (const event of target(current)) {
      const supplements = event.routes.flatMap((route) =>
        route.kind === "condition" ? route.substitutions : [],
      );
      expect(supplements.length).toBeGreaterThan(0);
      for (const supplement of supplements) {
        const original = supplement.original;
        expect(original.effect).toBe(event.effect);
        expect(
          current.cards.some(
            (card) =>
              card.effect === event.effect &&
              card.exits.some((exit) => exit.substitutions.includes(original)),
          ),
        ).toBe(true);
        expect(original.input_width_bits).toBe(width);
        expect(original.before_reason).toBe("store-has-no-before");
        expect(original.before_reads).toBeNull();
        expect(original.before_input_value).toBeNull();
        expect(original.before_satisfies).toBeNull();
        expect(original.after_input_value).toBe(after);
        expect(original.after_satisfies).toBe(true);
        expect(supplement.certificates).toHaveLength(width / 8);
        expect(supplement.before_input_value).toBe(before);
        expect(supplement.before_satisfies).toBe(false);
        for (const certificate of supplement.certificates) {
          expect(
            event.before.some(
              (part) =>
                part.proof.kind === "store-read" &&
                part.proof.packet === certificate,
            ),
          ).toBe(true);
          expect(
            original.byte_mapping.some(
              (mapping) =>
                mapping.write_ref === certificate.write_ref &&
                mapping.write_byte_position === certificate.write_byte_position,
            ),
          ).toBe(true);
          expect(supplement.source_refs).toEqual(
            expect.arrayContaining(certificate.source_refs),
          );
        }
        expect(supplement.source_refs).toEqual(
          expect.arrayContaining(original.source_refs),
        );
      }
    }
    const text = gameplayStateBehaviorLines(
      current.behaviors,
      current.query,
    ).join("\n");
    expect(text).toContain("目标前值补充代入");
    expect(text).toContain("按原比较输入排列代入不满足；原结果字节代入满足");
    expect(text).toContain("并非执行前后两次判断");
    expect(JSON.stringify(native.raw)).toBe(raw);
    expect(JSON.stringify(native.source)).toBe(source);
  },
);

it("links copy sources to their prior writer while leaving the unrelated target-before unknown", () => {
  for (const kind of [
    "nes-copy-other",
    "snes-copy-other8",
    "snes-sty-copy",
  ] as const) {
    const current = prepare(kind),
      snapshot = JSON.stringify(current.native.source);
    for (const event of target(current)) {
      expect(event.before.every((part) => part.proof.kind === "unknown")).toBe(
        true,
      );
      const saved = event.sources.filter(
        (source) => source.role === "saved-value",
      );
      expect(saved.length).toBeGreaterThan(0);
      for (const source of saved) {
        expect(source.read.address).not.toBe(event.writes[0]!.write.address);
        expect(source.supplier).not.toBeNull();
        expect(source.supplier!.effect.point.address).toBe(
          current.native.addresses.sourceSeed,
        );
        expect(source.supplier!.flow.read_ref).toBe(source.read.source_ref);
        const original = source.supplier!.effect,
          key = gameplayEffectId(original.point.id),
          effects = new Map(current.query.index.effects);
        expect(effects.get(key)).toBe(original);
        effects.delete(key);
        effects.set("wrong-supplier-key", original);
        const aliased = projectGameplayStateBehaviors({
            ...current.query,
            index: { ...current.query.index, effects },
            views: [],
            cards: [],
            actions: [],
          }),
          target = aliased.events.find(
            (entry) => entry.effect === event.effect,
          ),
          retained = target?.sources.find(
            (entry) =>
              entry.role === "saved-value" && entry.read === source.read,
          );
        expect(target).toBeDefined();
        expect(retained).toBeDefined();
        expect(retained!.path).toEqual(source.path);
        expect(retained!.supplier).toBeNull();
        expect(current.query.index.effects.get(key)).toBe(original);
      }
    }
    expect(JSON.stringify(current.native.source)).toBe(snapshot);
    expect(JSON.stringify(current.native.raw)).toBe(current.native.rawSnapshot);
  }
});

it("preserves qualified call history but not a reconstructed pre-call register value", () => {
  for (const kind of ["nes-call-cut", "snes-call-cut"] as const) {
    const current = prepare(kind);
    for (const event of target(current)) {
      expect(
        event.before.every((part) => part.proof.kind === "store-read"),
      ).toBe(true);
      const callPoint = current.clues.state_changes.find(
        (effect) => effect.point.address === current.native.addresses.call,
      );
      expect(callPoint).toBeUndefined();
      const nodes = event.update!.saves.flatMap((save) => save.recipe.nodes);
      expect(nodes.some((node) => node.kind === "unknown")).toBe(true);
    }
  }
});

it("keeps physical target slots through XBA, common-read joins, and a non-dependent zero save", () => {
  for (const kind of [
    "snes-xba-crossslots",
    "snes-common-read-join",
    "snes-read-then-stz",
  ] as const) {
    const current = prepare(kind);
    for (const event of target(current))
      for (const before of event.before) {
        expect(before.proof.kind).toBe("store-read");
        if (before.proof.kind !== "store-read")
          throw new Error("Missing physical before");
        const read = before.proof.read;
        expect(read.address).toBe(before.write.address);
        expect(
          current.clues.memory_accesses.find(
            (access) => access.source_ref === read.source_ref,
          ),
        ).toBeDefined();
      }
    if (kind === "snes-read-then-stz")
      for (const event of target(current)) {
        expect(event.update!.saves[0]!.store).toHaveProperty(
          "source_kind",
          "literal-zero",
        );
        expect(
          event.update!.saves[0]!.recipe.nodes.every(
            (node) => node.kind === "constant",
          ),
        ).toBe(true);
      }
  }
});

it("fails closed on absent, foreign, malformed or partial-scope before certificates while retaining independent save graphs", () => {
  const current = prepare("snes-known-adc16"),
    before = JSON.stringify(current.native.source),
    packet = current.clues.store_before_reads![0]!;
  for (const field of ["read_ref", "write_ref"] as const) {
    const source = structuredClone(current.native.source);
    source.store_before_reads![0]![field] = "/foreign/original";
    expect(() =>
      projectCartridgeGameplay(source, `ev_${"a".repeat(64)}`),
    ).toThrow();
  }
  const scope = new Set(current.scope);
  scope.delete(packet.read_point_id);
  const narrowed = projectGameplayStateBehaviors({
    ...current.query,
    scope,
    views: [],
    cards: [],
    actions: [],
  });
  expect(
    narrowed.events.every((event) =>
      event.before.every((part) => part.proof.kind !== "store-read"),
    ),
  ).toBe(true);
  const without = { ...current.clues };
  delete without.store_before_reads;
  const omitted = projectGameplayStateBehaviors({
    ...current.query,
    clues: without,
  });
  expect(
    omitted.events.every((event) =>
      event.before.every((part) => part.proof.kind !== "store-read"),
    ),
  ).toBe(true);
  const foreign = projectGameplayStateBehaviors({
    ...current.query,
    clues: {
      ...current.clues,
      store_before_reads: [
        { ...packet, qualification: "conditional-trace-store-before" },
      ],
    },
  });
  expect(
    foreign.events.every((event) =>
      event.before.every((part) => part.proof.kind !== "store-read"),
    ),
  ).toBe(true);
  expect(target(current).every((event) => event.update!.saves.length > 0)).toBe(
    true,
  );
  expect(JSON.stringify(current.native.source)).toBe(before);
});

function beforeSource(kind: GameplayStateBehaviorKind) {
  const native = sample(kind),
    source = structuredClone(native.source),
    points = new Set(
      source.nodes
        .filter((node) => node.point.address === native.addresses.store)
        .map((node) => node.point.id),
    ),
    packet = source.store_before_reads?.find((packet) =>
      points.has(packet.effect_point_id),
    );
  if (packet === undefined)
    throw new Error(`Missing original before certificate for ${kind}`);
  return { native, source, packet };
}

it("retains the common unknown actual-read anchor across a real coalesced SFC join with an extra read in one arm", async () => {
  // Same authored writes=false program as the native common-anchor probe: the
  // common LDX#0/LDA#0 converges contexts before one final actual store event.
  const program = [
      0xad, 0, 9, 0xae, 5, 9, 0xe0, 0, 0xf0, 5, 0xad, 0, 9, 0x80, 1, 0xea, 0xa2,
      0, 0xa9, 0, 0x8d, 0, 9, 0xdb,
    ],
    native = await snesStateChangeFixture(program),
    raw = JSON.stringify(native.raw),
    source = JSON.stringify(native.source),
    report = projectCartridgeGameplay(native.source, `ev_${"a".repeat(64)}`),
    stores = report.state_changes.filter(
      (effect) => effect.point.address === 0x808014,
    ),
    common = native.source.nodes.find(
      (node) => node.point.address === 0x808000,
    ),
    extra = native.source.nodes.find((node) => node.point.address === 0x80800a);
  expect(stores).toHaveLength(1);
  expect(
    native.source.nodes.filter((node) => node.point.address === 0x808014),
  ).toHaveLength(1);
  if (common === undefined || extra === undefined)
    throw new Error("Missing original native arm reads");
  const certificates = report.store_before_reads?.filter(
    (packet) => packet.effect_point_id === stores[0]!.point.id,
  );
  expect(certificates).toHaveLength(1);
  const certificate = certificates![0]!,
    read = common.accesses.find(
      (access) => access.kind === "read" && access.address === 0x900,
    ),
    second = extra.accesses.find(
      (access) => access.kind === "read" && access.address === 0x900,
    );
  expect(read).toBeDefined();
  expect(second).toBeDefined();
  expect(read!.value).toBeNull();
  expect(second!.value).toBeNull();
  expect(certificate.read_ref).toBe(read!.source_ref);
  expect(certificate.read_ref).not.toBe(second!.source_ref);
  expect(certificate.read_point_id).toBe(common.point.id);
  expect(certificate.history.point_ids).toEqual(
    expect.arrayContaining([
      common.point.id,
      extra.point.id,
      stores[0]!.point.id,
    ]),
  );
  const selected = native.source.transfers.filter((edge) =>
    certificate.history.transfer_refs.includes(edge.source_ref),
  );
  expect(
    selected.some(
      (edge) =>
        selected.filter(
          (other) => other.to === edge.to && other.admission === "followed",
        ).length >= 2,
    ),
  ).toBe(true);
  expect(certificate.source_refs).toEqual(
    expect.arrayContaining([
      read!.source_ref,
      certificate.write_ref,
      ...certificate.history.transfer_refs,
    ]),
  );
  expect(stores[0]!.writes[0]!.value).toBe(0);
  expect(stores[0]!.operand_reads ?? []).toEqual([]);
  expect(native.source.store_before_reads).toContainEqual(certificate);
  assertSourceReferences(native.raw, certificate.source_refs);
  expect(JSON.stringify(native.source)).toBe(source);
  expect(JSON.stringify(native.raw)).toBe(raw);
});

it("rejects an omitted clean incoming arm using original native source endpoints", () => {
  const { native, source, packet } = beforeSource("snes-common-read-join"),
    snapshot = JSON.stringify(native.source),
    other = source.store_before_reads?.find(
      (other) =>
        other.effect_point_id !== packet.effect_point_id &&
        other.read_ref === packet.read_ref,
    ),
    incoming = source.transfers.find(
      (edge) =>
        edge.to === other?.effect_point_id && edge.admission === "followed",
    );
  if (other === undefined || incoming === undefined)
    throw new Error("Missing the second original native arm");
  // The native states retain two same-PC events because their Z contexts differ.
  // This malformed normalized source redirects the other original incoming edge
  // to one event while retaining only its clean-arm proof. No native join is claimed.
  expect(packet.history.transfer_refs).not.toContain(incoming.source_ref);
  const omitted = {
    ...source,
    transfers: source.transfers.map((edge) =>
      edge === incoming ? { ...edge, to: packet.effect_point_id } : edge,
    ),
  };
  expect(() =>
    projectCartridgeGameplay(omitted, `ev_${"a".repeat(64)}`),
  ).toThrow("Incomplete original store-before incoming history");
  expect(JSON.stringify(native.source)).toBe(snapshot);
  expect(JSON.stringify(native.raw)).toBe(native.rawSnapshot);
});

it("rejects an independent interior root and a selected cycle in otherwise original normalized source proofs", () => {
  const { native, source, packet } = beforeSource("snes-known-adc16"),
    snapshot = JSON.stringify(native.source),
    interior = packet.history.point_ids.find(
      (point) =>
        point !== packet.read_point_id && point !== packet.effect_point_id,
    ),
    node = source.nodes.find((node) => node.point.id === interior);
  if (node === undefined) throw new Error("Missing native interior point");
  expect(() =>
    projectCartridgeGameplay(
      {
        ...source,
        entries: [
          ...source.entries,
          {
            ...source.entries[0]!,
            point_id: node.point.id,
            address: node.point.address,
          },
        ],
      },
      `ev_${"a".repeat(64)}`,
    ),
  ).toThrow("Incomplete original store-before incoming history");
  const outgoing = source.transfers.find(
    (edge) =>
      edge.from === packet.effect_point_id &&
      edge.admission === "followed" &&
      edge.to !== null,
  );
  if (outgoing === undefined)
    throw new Error("Missing actual post-store transfer");
  packet.history.transfer_refs.push(outgoing.source_ref);
  if (!packet.source_refs.includes(outgoing.source_ref))
    packet.source_refs.push(outgoing.source_ref);
  const cyclic = {
    ...source,
    transfers: source.transfers.map((edge) =>
      edge === outgoing ? { ...edge, to: packet.read_point_id } : edge,
    ),
  };
  expect(() =>
    projectCartridgeGameplay(cyclic, `ev_${"a".repeat(64)}`),
  ).toThrow("Cyclic original store-before history");
  expect(JSON.stringify(native.source)).toBe(snapshot);
  expect(JSON.stringify(native.raw)).toBe(native.rawSnapshot);
});

it("rejects foreign, cross-namespace and duplicate history members without accepting detached native facts", () => {
  for (const member of [
    "foreign-point",
    "nes-trace:foreign",
    "duplicate",
  ] as const) {
    const { native, source, packet } = beforeSource("snes-known-adc16"),
      snapshot = JSON.stringify(native.source);
    packet.history.point_ids.push(
      member === "duplicate" ? packet.read_point_id : member,
    );
    expect(() =>
      projectCartridgeGameplay(source, `ev_${"a".repeat(64)}`),
    ).toThrow(
      member === "duplicate"
        ? "Duplicate store-before proof identity"
        : "Foreign original store-before history member",
    );
    expect(JSON.stringify(native.source)).toBe(snapshot);
    expect(JSON.stringify(native.raw)).toBe(native.rawSnapshot);
  }
});

it("uses NES before-phase boundaries: a marked store endpoint rejects while a fresh actual read can anchor after the cut", () => {
  const { native, source, packet } = beforeSource("nes-known-adc-reload"),
    snapshot = JSON.stringify(native.source);
  expect(() =>
    projectCartridgeGameplay(
      { ...source, control_boundary_point_ids: [packet.effect_point_id] },
      `ev_${"a".repeat(64)}`,
    ),
  ).toThrow("crosses its source boundary");
  const fresh = projectCartridgeGameplay(
    { ...source, control_boundary_point_ids: [packet.read_point_id] },
    `ev_${"a".repeat(64)}`,
  );
  expect(fresh.store_before_reads).toEqual(source.store_before_reads);
  expect(JSON.stringify(native.source)).toBe(snapshot);
  expect(JSON.stringify(native.raw)).toBe(native.rawSnapshot);
});

it("uses SFC committed after-phase boundaries: a marked store endpoint is retained but old-read and interior cuts reject", () => {
  const { native, source, packet } = beforeSource("snes-known-adc16-reload"),
    snapshot = JSON.stringify(native.source),
    interior = packet.history.point_ids.find(
      (point) =>
        point !== packet.read_point_id && point !== packet.effect_point_id,
    );
  if (interior === undefined) throw new Error("Missing actual interior point");
  for (const point of [packet.read_point_id, interior])
    expect(() =>
      projectCartridgeGameplay(
        { ...source, control_boundary_point_ids: [point] },
        `ev_${"a".repeat(64)}`,
      ),
    ).toThrow("crosses its source boundary");
  const committed = projectCartridgeGameplay(
    { ...source, control_boundary_point_ids: [packet.effect_point_id] },
    `ev_${"a".repeat(64)}`,
  );
  expect(committed.store_before_reads).toEqual(source.store_before_reads);
  expect(JSON.stringify(native.source)).toBe(snapshot);
  expect(JSON.stringify(native.raw)).toBe(native.rawSnapshot);
});

it("precharges source and narrative expansion under explicit or labels-only allocation without changing originals", () => {
  const current = prepare("snes-known-adc16"),
    source = JSON.stringify(current.native.source),
    marker = new Error("state capacity"),
    allocation: GameplayAllocation = {
      reserve(_bytes, phase) {
        if (phase === "state-behaviors") throw marker;
      },
    };
  expect(() =>
    projectGameplayStateBehaviors({ ...current.query, allocation }),
  ).toThrow(marker);
  expect(() =>
    projectGameplayStateBehaviors({
      ...current.query,
      labels: { ...current.labels, allocation },
    }),
  ).toThrow(marker);
  const strings: GameplayAllocation = {
    reserve() {},
    checkString(_length, phase) {
      if (phase === "state-behavior-text") throw marker;
    },
  };
  expect(() =>
    gameplayStateBehaviorLines(current.behaviors, {
      labels: current.labels,
      allocation: strings,
    }),
  ).toThrow(marker);
  expect(() =>
    gameplayStateBehaviorLines(current.behaviors, {
      labels: { ...current.labels },
    }),
  ).toThrow("different original context");
  for (const event of target(current))
    for (const save of event.update!.saves)
      for (const mapping of save.mappings)
        expect(
          current.query.index.values.get(
            gameplayValueId(mapping.source.node_id),
          ),
        ).toBeDefined();
  expect(JSON.stringify(current.native.source)).toBe(source);
});
