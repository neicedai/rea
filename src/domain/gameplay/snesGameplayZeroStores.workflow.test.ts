import { expect, it } from "vitest";
import {
  gameplayComparisonMemoryFixture,
  resolveComparisonMemorySource,
} from "./gameplayComparisonMemorySources.fixture.js";
import {
  snesGameplayInputResultFixture,
  snesGameplayInputResultFixtureBytes,
} from "./snesGameplayInputResult.fixture.js";
import { gameplayStoredGateConnectionViews } from "./gameplayStoredGateConnection.fixture.js";
import { projectGameplayConditionDecision } from "./gameplayConditionDecision.js";
import { projectGameplayConditionFormula } from "./gameplayConditionFormula.js";
import { projectCartridgeGameplayClues } from "./cartridgeGameplayProjection.js";
import { gameplayValueStoreSchema } from "./gameplayValueProvenance.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import type { GameplaySource } from "./cartridgeGameplay.js";

type Sample = { source: GameplaySource; raw: unknown };

function stores(sample: Sample) {
  return (sample.source.value_provenance?.stores ?? []).filter(
    (store) => "source_kind" in store,
  );
}
function original(sample: Sample, run: () => void) {
  const raw = JSON.stringify(sample.raw),
    source = structuredClone(sample.source);
  run();
  expect(JSON.stringify(sample.raw)).toBe(raw);
  expect(sample.source).toEqual(source);
}
function context(sample: Sample) {
  const current = gameplayStoredGateConnectionViews(sample.source),
    query = {
      ...current.query,
      clues: current.clues,
      owners: current.owners,
      statements: [],
      game: undefined,
    };
  for (const rule of current.clues.conditional_rules) {
    const decision = projectGameplayConditionDecision({
      ...current.query,
      rule,
    });
    if (decision === null) continue;
    const formula = projectGameplayConditionFormula(decision, query);
    if (formula !== null) return { ...current, query, decision, formula };
  }
  throw new Error("Missing original native condition formula");
}
function targetMasks(sample: Sample, expected: readonly number[]) {
  const current = context(sample),
    access = current.formula.inputs[0];
  if (access === undefined) throw new Error("Missing original input parameter");
  const result = current.formula.functions.sensitivity(
    current.formula.root,
    access,
  );
  expect([
    result.sensitive_mask,
    result.insensitive_mask,
    result.unknown_mask,
  ]).toEqual(expected);
  for (const ref of current.formula.source_refs)
    expect(resolveComparisonMemorySource(sample.raw, ref)).toBeDefined();
  return current;
}

it.each([
  {
    kind: "byte",
    cells: [0x900],
    program: [0x9c, 0, 9, 0xad, 0, 9, 0xc9, 0, 0xf0, 1, 0xdb, 0xdb],
  },
  {
    kind: "word",
    cells: [0x900, 0x901],
    program: [
      0xc2, 0x20, 0x9c, 0, 9, 0xad, 0, 9, 0xc9, 0, 0, 0xf0, 1, 0xdb, 0xdb,
    ],
  },
  {
    kind: "indexed",
    cells: [0x900],
    program: [0xa2, 1, 0x9e, 255, 8, 0xad, 0, 9, 0xc9, 0, 0xf0, 1, 0xdb, 0xdb],
  },
] as const)(
  "captures authentic $kind STZ bytes as distinct zero literals without a register source",
  async (entry) => {
    const sample = await gameplayComparisonMemoryFixture(entry.program),
      value = sample.source.value_provenance!,
      zero = stores(sample);
    expect(zero).toHaveLength(1);
    expect(zero[0]).toMatchObject({ source_kind: "literal-zero" });
    expect(zero[0]).not.toHaveProperty("register");
    expect(zero[0]!.writes.map((write) => write.byte_position)).toEqual(
      entry.cells.map((_, position) => position),
    );
    expect(
      new Set(zero[0]!.writes.map((write) => write.source.node_id)).size,
    ).toBe(entry.cells.length);
    const point = sample.source.nodes.find(
        (node) => node.point.id === zero[0]!.point_id,
      )!,
      fact = sample.source.state_change_facts!.find(
        (item) => item.point_id === point.point.id,
      )!;
    expect(point.point.mnemonic).toBe("STZ");
    expect(fact.flags_after).toBeUndefined();
    for (const [position, binding] of zero[0]!.writes.entries()) {
      const node = value.nodes.find(
          (node) => node.id === binding.source.node_id,
        )!,
        write = point.accesses.find(
          (access) => access.source_ref === binding.write_ref,
        )!;
      expect(binding.source.byte_position).toBe(0);
      expect(node).toMatchObject({
        kind: "constant",
        width_bits: 8,
        point_id: point.point.id,
        value: 0,
      });
      expect(node.source_refs).toContain(`${binding.write_ref}/source`);
      expect(zero[0]!.source_refs).toContain(binding.write_ref);
      expect(write.address).toBe(entry.cells[position]);
      expect(
        resolveComparisonMemorySource(sample.raw, binding.write_ref),
      ).toMatchObject({
        definite: true,
        byte_index: position,
        source: { kind: "zero" },
        value: 0,
      });
    }
    const { formula } = context(sample);
    expect(formula.inputs).toEqual([]);
    expect(sample.report.comparison_stored_results ?? []).toEqual([]);
    expect(sample.report.comparison_stored_dependencies ?? []).toEqual([]);
    expect(
      value.nodes.some(
        (node) => node.kind === "read" && node.point_id !== point.point.id,
      ),
    ).toBe(true);
    original(sample, () => {
      for (const record of [...zero, ...value.nodes])
        for (const ref of record.source_refs)
          expect(resolveComparisonMemorySource(sample.raw, ref)).toBeDefined();
    });
  },
);

it("keeps native unknown-M byte/word qualifications separate and rejects possible-slot literal bindings", async () => {
  const sample = await snesStateChangeFixture([0x9c, 0, 9, 0xdb], { m: null }),
    raw = sample.raw;
  if (raw.discovery.status !== "derived")
    throw new Error("Missing native discovery");
  const graph = raw.discovery,
    states = graph.states.filter(
      (candidate) =>
        candidate.status === "decoded" &&
        candidate.instruction.mnemonic === "STZ",
    );
  expect(states).toHaveLength(2);
  expect(stores(sample)).toHaveLength(2);
  expect(new Set(states.map((state) => state.address)).size).toBe(1);
  expect(new Set(stores(sample).map((store) => store.point_id)).size).toBe(2);
  expect(
    new Set(
      stores(sample).flatMap((store) =>
        store.writes.map((write) => write.source.node_id),
      ),
    ).size,
  ).toBe(3);
  const widths = [];
  for (const state of states) {
    if (state.status !== "decoded") throw new Error("Missing native STZ");
    widths.push(state.instruction.context_before.m);
    const positions = state.instruction.context_before.m ? [0] : [0, 1],
      writes = state.ram_writes.map((index) => graph.ram_writes[index]!);
    expect(writes.map((write) => [write.byte_index, write.definite])).toEqual(
      positions.map((position) => [position, true]),
    );
    expect(
      stores(sample)
        .find((store) => store.point_id === `snes-state:${state.index}`)!
        .writes.map((write) => write.byte_position),
    ).toEqual(positions);
  }
  expect(new Set(widths)).toEqual(new Set([true, false]));
  // A separate boundary reclassifies the high slot as possible; its literal binding must be rejected.
  const word = await gameplayComparisonMemoryFixture([
      0xc2, 0x20, 0x9c, 0, 9, 0xdb,
    ]),
    zero = stores(word)[0]!,
    first = zero.writes[0]!,
    second = zero.writes[1]!;
  const source = {
    ...word.source,
    state_change_facts: word.source.state_change_facts!.map((fact) =>
      fact.point_id === zero.point_id
        ? {
            ...fact,
            writes: fact.writes.map((write) =>
              write.write_ref === second.write_ref
                ? { ...write, certainty: "possible" as const }
                : write,
            ),
          }
        : fact,
    ),
  };
  expect(first.byte_position).toBe(0);
  expect(() => projectCartridgeGameplayClues(source)).toThrow(TypeError);
  original(sample, () => expect(stores(sample)).toHaveLength(2));
});

it.each([false, true])(
  "uses an authentic WRAM-port operand separately from its destination (postmask=%s)",
  async (postmask) => {
    const literal = snesGameplayInputResultFixtureBytes("port").profiles[0]!,
      at = literal.compare_address - literal.root,
      program = [
        ...literal.program.slice(0, at),
        ...(postmask ? [0x29, 128] : []),
        ...literal.program.slice(at),
      ],
      sample = postmask
        ? await gameplayComparisonMemoryFixture(program)
        : await snesGameplayInputResultFixture("port"),
      { formula, query } = targetMasks(sample, [128, 127, 0]),
      effect = formula.suppliers.find(
        (supplier) => supplier.effect.point.mnemonic === "TSB",
      )!.effect,
      operand = query.index.accesses.get(effect.operand_reads![0]!.read_ref)!;
    expect(operand.address).toBe(0x900);
    expect(operand.cpu_address).toBe(0x2180);
    expect(effect.writes[0]!.address).toBe(0x901);
    const old = formula.suppliers.find(
      (supplier) => supplier.flow.read_ref === operand.source_ref,
    )!;
    expect(old.effect.point.mnemonic).toBe("STZ");
    expect(
      stores(sample).some((store) => store.point_id === old.effect.point.id),
    ).toBe(true);
    expect(old.write.address).toBe(0x900);
    expect(
      formula.suppliers.some(
        (supplier) =>
          supplier.flow.read_ref === operand.source_ref &&
          supplier.write.address === 0x901,
      ),
    ).toBe(false);
    expect(formula.reasons).not.toContain("unqualified-flow");
    original(sample, () => expect(operand.value).toBe(0));
  },
);

it("proves TRB of a code-owned zero constant while an unwritten sampled old value stays independent", async () => {
  const literal = await snesGameplayInputResultFixture("trb-constant"),
    current = targetMasks(literal, [0, 255, 0]);
  expect(stores(literal)).toHaveLength(1);
  expect(current.formula.reasons).toEqual([]);
  const unknown = await gameplayComparisonMemoryFixture([
    0xad, 0x18, 0x42, 0x29, 128, 0x1c, 0, 9, 0xad, 0, 9, 0x29, 128, 0xc9, 0,
    0xf0, 1, 0xdb, 0xdb,
  ]);
  expect(stores(unknown)).toEqual([]);
  targetMasks(unknown, [128, 127, 0]);
  original(literal, () =>
    original(unknown, () => expect(current.formula.inputs).toHaveLength(1)),
  );
});

it("uses the exact zero event after a same-value overwrite and retains an earlier loaded input across a later zero store", async () => {
  const replaced = await gameplayComparisonMemoryFixture([
      0xa9, 0, 0x8d, 0, 9, 0x9c, 0, 9, 0xad, 0, 9, 0xc9, 0, 0xf0, 1, 0xdb, 0xdb,
    ]),
    { formula } = context(replaced),
    zero = stores(replaced)[0]!;
  expect(formula.suppliers).toHaveLength(1);
  expect(formula.suppliers[0]!.effect.point.id).toBe(zero.point_id);
  expect(formula.suppliers[0]!.flow.write_ref).toBe(zero.writes[0]!.write_ref);
  const prior = await gameplayComparisonMemoryFixture([
      0xad, 0x18, 0x42, 0x29, 128, 0x8d, 0, 9, 0xad, 0, 9, 0x9c, 0, 9, 0xc9,
      128, 0xf0, 1, 0xdb, 0xdb,
    ]),
    kept = targetMasks(prior, [128, 127, 0]).formula,
    later = stores(prior)[0]!;
  expect(
    kept.suppliers.every(
      (supplier) => supplier.effect.point.id !== later.point_id,
    ),
  ).toBe(true);
  original(replaced, () =>
    original(prior, () => expect(kept.inputs).toHaveLength(1)),
  );
});

it("does not lend a zero initializer across a missing scoped point or an unresolved indexed destination", async () => {
  const sample = await snesGameplayInputResultFixture("trb-constant"),
    current = context(sample),
    zero = stores(sample)[0]!,
    scope = new Set(current.scope);
  scope.delete(zero.point_id);
  const partial = projectGameplayConditionFormula(current.decision, {
    ...current.query,
    scope,
  });
  expect(partial?.reasons).toContain("unqualified-flow");
  const unresolved = await gameplayComparisonMemoryFixture([0x9e, 0, 9, 0xdb]);
  expect(stores(unresolved)).toEqual([]);
  original(sample, () =>
    original(unresolved, () => expect(stores(sample)).toHaveLength(1)),
  );
});

it("keeps same-ROM STZ analysis events and their zero literals separate across two original arms", async () => {
  const sample = await gameplayComparisonMemoryFixture([
      0xad, 0x18, 0x42, 0xf0, 1, 0xea, 0x9c, 0, 9, 0xad, 0, 9, 0xc9, 0, 0xf0, 1,
      0xdb, 0xdb,
    ]),
    zero = stores(sample),
    current = gameplayStoredGateConnectionViews(sample.source);
  expect(zero).toHaveLength(2);
  expect(new Set(zero.map((store) => store.point_id)).size).toBe(2);
  expect(
    new Set(zero.map((store) => store.writes[0]!.source.node_id)).size,
  ).toBe(2);
  const points = zero.map(
    (store) =>
      sample.source.nodes.find((node) => node.point.id === store.point_id)!
        .point,
  );
  expect(new Set(points.map((point) => point.address)).size).toBe(1);
  const selected = new Set<string>();
  for (const rule of current.clues.conditional_rules) {
    const decision = projectGameplayConditionDecision({
      ...current.query,
      rule,
    });
    if (decision?.native.kind !== "comparison") continue;
    const formula = projectGameplayConditionFormula(decision, {
      ...current.query,
      clues: current.clues,
      owners: current.owners,
      statements: [],
      game: undefined,
    });
    expect(formula?.suppliers).toHaveLength(1);
    const supplier = formula!.suppliers[0]!;
    expect(
      zero.some(
        (store) =>
          store.point_id === supplier.effect.point.id &&
          store.writes[0]!.write_ref === supplier.flow.write_ref,
      ),
    ).toBe(true);
    selected.add(supplier.effect.point.id);
  }
  expect(selected).toEqual(new Set(zero.map((store) => store.point_id)));
  original(sample, () =>
    expect(points[0]!.instruction_ref).not.toBe(points[1]!.instruction_ref),
  );
});

it("rejects malformed zero variants and forged literal bindings at the admitted source boundary", async () => {
  const sample = await gameplayComparisonMemoryFixture([
      0xc2, 0x20, 0x9c, 0, 9, 0xdb,
    ]),
    zero = stores(sample)[0]!,
    value = sample.source.value_provenance!,
    binding = zero.writes[0]!,
    node = value.nodes.find((node) => node.id === binding.source.node_id)!;
  if (node.kind !== "constant")
    throw new Error("Missing original zero literal");
  if (!("discovery" in sample.raw))
    throw new Error("Missing native SFC report");
  const raw = sample.raw;
  expect(gameplayValueStoreSchema.safeParse(zero).success).toBe(true);
  expect(
    gameplayValueStoreSchema.safeParse({ ...zero, register: null }).success,
  ).toBe(false);
  expect(
    gameplayValueStoreSchema.safeParse({ ...zero, register: "a" }).success,
  ).toBe(false);
  const mutations = [
    {
      ...value,
      nodes: value.nodes.map((item) =>
        item === node ? { ...node, value: 1 } : item,
      ),
    },
    {
      ...value,
      nodes: value.nodes.map((item) =>
        item === node ? { ...node, point_id: "not-the-zero-producer" } : item,
      ),
    },
    {
      ...value,
      stores: value.stores.map((store) =>
        store === zero
          ? {
              ...zero,
              writes: zero.writes.map((write) => ({
                ...write,
                source: binding.source,
              })),
            }
          : store,
      ),
    },
    {
      ...value,
      nodes: value.nodes.map((item) =>
        item === node
          ? {
              ...node,
              source_refs: node.source_refs.map((ref) =>
                ref === `${binding.write_ref}/source`
                  ? `${binding.write_ref}/value`
                  : ref,
              ),
            }
          : item,
      ),
    },
  ];
  original(sample, () => {
    for (const malformed of mutations)
      expect(() =>
        projectCartridgeGameplayClues({
          ...sample.source,
          value_provenance: malformed,
        }),
      ).toThrow(TypeError);
    for (const contradiction of [
      { value: 1, bits: null },
      { value: null, bits: { known_mask: 1, value: 1 } },
    ]) {
      const source = {
        ...sample.source,
        nodes: sample.source.nodes.map((point) => ({
          ...point,
          accesses: point.accesses.map((access) =>
            access.source_ref === binding.write_ref
              ? { ...access, ...contradiction }
              : access,
          ),
        })),
      };
      expect(() => projectCartridgeGameplayClues(source)).toThrow(TypeError);
    }
    const unknown = {
      ...sample.source,
      nodes: sample.source.nodes.map((point) => ({
        ...point,
        accesses: point.accesses.map((access) =>
          access.source_ref === binding.write_ref
            ? { ...access, value: null, bits: null }
            : access,
        ),
      })),
    };
    expect(
      projectCartridgeGameplayClues(unknown).value_provenance!.stores,
    ).toContainEqual(zero);
    const sentinel = new Error("zero store allocation rejected");
    expect(() =>
      adaptSnesGameplaySource(raw, {
        reserve(_bytes, phase) {
          if (phase === "gameplay-value-store") throw sentinel;
        },
      }),
    ).toThrow(sentinel);
  });
});
