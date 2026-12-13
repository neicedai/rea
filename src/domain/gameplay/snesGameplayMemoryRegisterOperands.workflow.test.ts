import { expect, it } from "vitest";
import type { GameplaySource } from "./cartridgeGameplay.js";
import { projectCartridgeGameplayClues } from "./cartridgeGameplayProjection.js";
import {
  gameplayComparisonMemoryFixture,
  resolveComparisonMemorySource,
} from "./gameplayComparisonMemorySources.fixture.js";
import { projectGameplayConditionDecision } from "./gameplayConditionDecision.js";
import { projectGameplayConditionFormula } from "./gameplayConditionFormula.js";
import { gameplayStoredGateConnectionViews } from "./gameplayStoredGateConnection.fixture.js";
import {
  gameplayMemoryRegisterOperandSchema,
  gameplayValueNodeInputs,
  gameplayValueProvenanceSchema,
  type GameplayMemoryRegisterOperand,
} from "./gameplayValueProvenance.js";
import { snesGameplayRegisterInputFixture } from "./snesGameplayRegisterInput.fixture.js";
import { snesGameplayInputResultFixture } from "./snesGameplayInputResult.fixture.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";

type Sample = { source: GameplaySource; raw: unknown };
type Formula = NonNullable<ReturnType<typeof projectGameplayConditionFormula>>;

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
    if (decision?.native.kind !== "comparison") continue;
    const formula = projectGameplayConditionFormula(decision, query);
    if (formula !== null) return { ...current, query, formula, decision };
  }
  throw new Error("Missing original comparison formula");
}

function records(sample: Sample) {
  return sample.source.value_provenance?.memory_register_operands ?? [];
}

function ancestry(sample: Sample, operand: GameplayMemoryRegisterOperand) {
  const nodes = new Map(
      sample.source.value_provenance!.nodes.map((node) => [node.id, node]),
    ),
    pending = operand.sources.map((source) => source.node_id),
    seen = new Set<string>();
  while (pending.length > 0) {
    const id = pending.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = nodes.get(id);
    if (node === undefined) throw new Error(`Missing original byte ${id}`);
    for (const source of gameplayValueNodeInputs(node))
      pending.push(source.node_id);
  }
  return [...seen].map((id) => nodes.get(id)!);
}

function masks(formula: Formula, address: number, expected: readonly number[]) {
  const access = formula.inputs.find((read) => read.cpu_address === address);
  if (access === undefined) throw new Error(`Missing actual input ${address}`);
  const result = formula.functions.sensitivity(formula.root, access);
  expect([
    result.sensitive_mask,
    result.insensitive_mask,
    result.unknown_mask,
  ]).toEqual(expected);
  for (const witness of result.witnesses) {
    expect(witness.zero.value ^ witness.one.value).toBe(1 << witness.bit);
    expect(witness.zero.truth).not.toBe(witness.one.truth);
  }
  return { result, access };
}

function unchanged(sample: Sample, run: () => void) {
  const raw = JSON.stringify(sample.raw),
    source = structuredClone(sample.source);
  run();
  expect(JSON.stringify(sample.raw)).toBe(raw);
  expect(sample.source).toEqual(source);
}

it.each([
  { kind: "tsb-byte", low: 128, high: null },
  { kind: "trb-byte", low: 128, high: null },
  { kind: "tsb-full", low: 255, high: null },
  { kind: "tsb-word-xba", low: 240, high: 128 },
  { kind: "trb-word-xba", low: 240, high: 128 },
  { kind: "and-zero", low: 0, high: null },
] as const)(
  "retains the complete before-A expression for native $kind without changing the original bit certificates",
  async ({ kind, low, high }) => {
    const sample = await snesGameplayRegisterInputFixture(kind),
      operand = records(sample)[0]!,
      { formula, query } = context(sample),
      effect = query.clues.state_changes.find(
        (effect) => effect.point.id === operand.point_id,
      )!;
    expect(records(sample)).toHaveLength(1);
    expect(operand).toMatchObject({
      register: "a",
      width_bits: high === null ? 8 : 16,
      point_id: effect.point.id,
    });
    expect(operand.sources).toHaveLength(high === null ? 1 : 2);
    expect(new Set(operand.sources.map((source) => source.node_id)).size).toBe(
      operand.sources.length,
    );
    for (const source of operand.sources) {
      const node = sample.source.value_provenance!.nodes.find(
        (node) => node.id === source.node_id,
      )!;
      expect(source.byte_position).toBe(0);
      expect(node).toMatchObject({
        kind: "transport",
        width_bits: 8,
        point_id: operand.point_id,
      });
      expect(node.source_refs).toContain(`${effect.point.analysis_ref}/facts`);
    }
    const ancestors = ancestry(sample, operand);
    expect(ancestors.some((node) => node.kind === "read")).toBe(true);
    if (kind === "and-zero") {
      expect(effect.register_inputs).toEqual([]);
      expect(ancestors.some((node) => node.kind === "logical")).toBe(true);
    }
    if (high !== null) {
      expect(effect.write_facts.map((fact) => fact.byte_position)).toEqual([
        1, 0,
      ]);
      const swap = sample.source.nodes.find(
        (node) => node.point.mnemonic === "XBA",
      )!;
      expect(
        ancestors.some(
          (node) =>
            node.kind === "transport" && node.point_id === swap.point.id,
        ),
      ).toBe(true);
    }
    expect(effect.flags_after).toBeUndefined();
    expect(
      sample.source.transfers.some(
        (transfer) =>
          transfer.condition?.memory_result?.effect_point_id ===
          effect.point.id,
      ),
    ).toBe(false);
    unchanged(sample, () => {
      masks(formula, 0x4218, [low, 255 ^ low, 0]);
      if (high !== null) masks(formula, 0x4219, [high, 255 ^ high, 0]);
      for (const item of [operand, ...ancestors])
        for (const ref of item.source_refs)
          expect(resolveComparisonMemorySource(sample.raw, ref)).toBeDefined();
      for (const ref of formula.source_refs)
        expect(resolveComparisonMemorySource(sample.raw, ref)).toBeDefined();
    });
  },
);

it("keeps the WRAM-port old operand separate from the destination and supplies all A bits to a whole-byte comparison", async () => {
  const sample = await snesGameplayInputResultFixture("port"),
    { formula, query } = context(sample),
    operand = records(sample)[0]!,
    effect = query.clues.state_changes.find(
      (effect) => effect.point.id === operand.point_id,
    )!,
    old = query.index.accesses.get(effect.operand_reads![0]!.read_ref)!,
    write = effect.writes[0]!;
  expect(old).toMatchObject({ cpu_address: 0x2180, address: 0x900, value: 0 });
  expect(write.address).toBe(0x901);
  expect(
    formula.suppliers.find((item) => item.flow.read_ref === old.source_ref)!
      .write.address,
  ).toBe(0x900);
  const { result, access } = masks(formula, 0x4218, [128, 127, 0]);
  for (const witness of result.witnesses)
    for (const value of [witness.zero, witness.one])
      expect(value.truth).toBe((value.value & 128) !== 128);
  expect(effect.register_inputs[0]!.input_ref).toBe(access.source_ref);
  unchanged(sample, () => expect(formula.reasons).toEqual([]));
});

it.each(["tsb-partial", "trb-partial"] as const)(
  "keeps independent original input reads on both sides of native $kind",
  async (kind) => {
    const sample = await snesGameplayInputResultFixture(kind),
      { formula } = context(sample);
    expect(formula.inputs).toHaveLength(2);
    const first = masks(formula, 0x4218, [255, 0, 0]),
      other = masks(formula, 0x4219, [15, 240, 0]);
    expect(first.access.source_ref).not.toBe(other.access.source_ref);
    expect(
      first.result.witnesses.some((witness) =>
        witness.other_values.some(
          ({ parameter }) => parameter.access === other.access,
        ),
      ),
    ).toBe(true);
    unchanged(sample, () => expect(records(sample)).toHaveLength(1));
  },
);

it("does not merge two original reads of the same input address into one formal byte", async () => {
  const sample = await gameplayComparisonMemoryFixture([
      0xad, 0x18, 0x42, 0x29, 15, 0x8d, 0, 9, 0xad, 0x18, 0x42, 0x29, 128, 0x0c,
      0, 9, 0xad, 0, 9, 0xc9, 128, 0xd0, 1, 0xdb, 0xdb,
    ]),
    { formula } = context(sample),
    first = formula.inputs.find(
      (read) => read.point_id === sample.source.nodes[0]!.point.id,
    )!,
    second = formula.inputs.find((read) => read !== first)!;
  expect(formula.inputs).toHaveLength(2);
  expect(first.cpu_address).toBe(second.cpu_address);
  expect(first.source_ref).not.toBe(second.source_ref);
  for (const [read, expected] of [
    [first, 15],
    [second, 128],
  ] as const) {
    const result = formula.functions.sensitivity(formula.root, read);
    expect([
      result.sensitive_mask,
      result.insensitive_mask,
      result.unknown_mask,
    ]).toEqual([expected, 255 ^ expected, 0]);
    expect(
      result.witnesses.every((witness) =>
        witness.other_values.some(
          ({ parameter }) =>
            parameter.access !== read &&
            formula.inputs.includes(parameter.access),
        ),
      ),
    ).toBe(true);
  }
  unchanged(sample, () => expect(records(sample)).toHaveLength(1));
});

it("retains a native ROM-target TSB operand without inventing a RAM effect or a dangling graph edge", async () => {
  const sample = await gameplayComparisonMemoryFixture([
      0xad, 0x18, 0x42, 0x29, 128, 0x0c, 0, 0x80, 0xdb,
    ]),
    operand = records(sample)[0]!,
    id = gameplayEffectId(operand.point_id);
  expect(records(sample)).toHaveLength(1);
  expect(sample.report.state_changes).toEqual([]);
  expect(ancestry(sample, operand).some((node) => node.kind === "read")).toBe(
    true,
  );
  expect(
    sample.report.mechanic_graph.nodes.some((node) => node.id === id),
  ).toBe(false);
  expect(
    sample.report.mechanic_graph.links.some(
      (link) => link.kind === "memory-register-operand" && link.to === id,
    ),
  ).toBe(false);
  if (!("discovery" in sample.raw) || sample.raw.discovery.status !== "derived")
    throw new Error("Missing original SFC discovery");
  const state = sample.raw.discovery.states.find(
    (state) =>
      state.status === "decoded" && state.instruction.mnemonic === "TSB",
  )!;
  if (state.status !== "decoded") throw new Error("Missing original TSB");
  expect(state.ram_writes).toEqual([]);
  unchanged(sample, () => expect(operand.sources).toHaveLength(1));
});

it.each(["clobber", "no-input", "tsb-constant", "trb-constant"] as const)(
  "does not borrow a same-value earlier input for native $kind",
  async (kind) => {
    const sample = await snesGameplayRegisterInputFixture(kind),
      { formula } = context(sample);
    if (kind === "clobber" || kind === "no-input") {
      expect(formula.inputs).toEqual([]);
      expect(
        ancestry(sample, records(sample)[0]!).some(
          (node) => node.kind === "read",
        ),
      ).toBe(false);
    } else masks(formula, 0x4218, [0, 255, 0]);
    unchanged(sample, () => expect(records(sample)).toHaveLength(1));
  },
);

it.each(["branch-boundary", "call-boundary", "phase-boundary"] as const)(
  "does not recover pre-boundary input identity through native $kind",
  async (kind) => {
    const sample = await snesGameplayRegisterInputFixture(kind),
      operands = records(sample),
      { formula } = context(sample);
    expect(operands.length).toBeGreaterThan(0);
    for (const operand of operands)
      expect(
        ancestry(sample, operand).some((node) => node.kind === "unknown"),
      ).toBe(true);
    expect(formula.inputs).toEqual([]);
    unchanged(sample, () => expect(formula.reasons.length).toBeGreaterThan(0));
  },
);

it.each([false, true])(
  "retains an unknown hidden A high byte without filling it from scalar facts (selected-low=%s)",
  async (selected) => {
    const sample = await gameplayComparisonMemoryFixture([
        0xc2,
        0x20,
        0x9c,
        0,
        9,
        0xe2,
        0x20,
        0xad,
        0x18,
        0x42,
        0x29,
        128,
        0xc2,
        0x20,
        0x0c,
        0,
        9,
        0xad,
        0,
        9,
        ...(selected ? [0x29, 128, 0] : []),
        0xc9,
        128,
        0,
        0xd0,
        1,
        0xdb,
        0xdb,
      ]),
      operand = records(sample)[0]!,
      { formula } = context(sample),
      high = ancestry(sample, {
        ...operand,
        width_bits: 8,
        sources: [operand.sources[1]!],
      });
    expect(operand.width_bits).toBe(16);
    expect(high.some((node) => node.kind === "unknown")).toBe(true);
    unchanged(sample, () =>
      masks(formula, 0x4218, selected ? [128, 127, 0] : [0, 0, 255]),
    );
  },
);

it("keeps native unknown-M child operands and their widths separate without requiring a retained result write", async () => {
  const sample = await snesStateChangeFixture([0x0c, 0, 9, 0xdb], { m: null }),
    operands = records(sample);
  expect(operands).toHaveLength(2);
  expect(new Set(operands.map((operand) => operand.width_bits))).toEqual(
    new Set([8, 16]),
  );
  expect(new Set(operands.map((operand) => operand.point_id)).size).toBe(2);
  expect(
    operands.reduce((count, operand) => count + operand.sources.length, 0),
  ).toBe(3);
  unchanged(sample, () => {
    expect(
      projectCartridgeGameplayClues(sample.source).value_provenance!
        .memory_register_operands,
    ).toEqual(operands);
    for (const operand of operands)
      expect(
        ancestry(sample, operand).some((node) => node.kind === "unknown"),
      ).toBe(true);
    expect(
      operands
        .flatMap((operand) => ancestry(sample, operand))
        .some((node) => node.kind === "constant" || node.kind === "read"),
    ).toBe(false);
  });
});

it("rejects malformed register tuples, wrong owners, missing proofs and value cycles at the source boundary", async () => {
  const sample = await snesGameplayRegisterInputFixture("tsb-word-xba"),
    value = sample.source.value_provenance!,
    operand = records(sample)[0]!,
    root = value.nodes.find((node) => node.id === operand.sources[0]!.node_id)!;
  if (operand.width_bits !== 16 || root.kind !== "transport")
    throw new Error("Missing original word A transport");
  expect(gameplayMemoryRegisterOperandSchema.safeParse(operand).success).toBe(
    true,
  );
  for (const malformed of [
    { ...operand, register: "x" },
    { ...operand, sources: [operand.sources[0]] },
    { ...operand, sources: [null, operand.sources[1]] },
    { ...operand, before: [0, 0] },
  ])
    expect(
      gameplayMemoryRegisterOperandSchema.safeParse(malformed).success,
    ).toBe(false);
  const variants = [
    { ...value, memory_register_operands: [operand, operand] },
    {
      ...value,
      memory_register_operands: [
        { ...operand, point_id: sample.source.nodes[0]!.point.id },
      ],
    },
    {
      ...value,
      memory_register_operands: [
        { ...operand, width_bits: 8 as const, sources: [operand.sources[0]] },
      ],
    },
    {
      ...value,
      memory_register_operands: [
        {
          ...operand,
          sources: [
            { ...operand.sources[0], byte_position: 1 as const },
            operand.sources[1],
          ],
        },
      ],
    },
    { ...value, memory_register_operands: [{ ...operand, source_refs: [] }] },
    {
      ...value,
      nodes: value.nodes.map((node) =>
        node === root ? { ...root, source: operand.sources[0] } : node,
      ),
    },
    {
      ...value,
      nodes: value.nodes.map((node) =>
        node === root ? { ...root, source_refs: [] } : node,
      ),
    },
  ];
  const reload = sample.source.nodes.find(
      (node) => node.point.address === sample.reload_address,
    )!,
    actual = value.nodes.find(
      (node) => node.kind === "read" && node.point_id === reload.point.id,
    )!;
  const mixedCycle = {
    ...value,
    nodes: value.nodes.map((node) =>
      node === root
        ? { ...root, source: { node_id: actual.id, byte_position: 0 as const } }
        : node,
    ),
  };
  unchanged(sample, () => {
    for (const malformed of variants)
      expect(() =>
        projectCartridgeGameplayClues({
          ...sample.source,
          value_provenance: gameplayValueProvenanceSchema.parse(malformed),
        }),
      ).toThrow();
    // Neither graph alone cycles: the original reload's physical flow closes read→write→consumed-A.
    expect(() =>
      projectCartridgeGameplayClues({
        ...sample.source,
        value_provenance: mixedCycle,
      }),
    ).toThrow(/Cyclic original value provenance/);
  });
});

it("does not let a retained legacy whole-byte input certificate fill a frontier-cut numeric before-A source", async () => {
  const sample = await gameplayComparisonMemoryFixture([
    0x9c, 0, 9, 0xad, 0x18, 0x42, 0xea, 0x0c, 0, 9, 0xad, 0, 9, 0xc9, 128, 0xd0,
    1, 0xdb, 0xdb,
  ]);
  if (!("discovery" in sample.raw) || sample.raw.discovery.status !== "derived")
    throw new Error("Missing original SFC discovery");
  const graph = structuredClone(sample.raw.discovery),
    boundary = graph.states.find(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === "NOP",
    )!;
  graph.frontiers.push({
    state_index: boundary.index,
    address: boundary.address,
    reason: "dma-context",
    message: "Explicit raw continuity boundary",
    source_bytes: [],
  });
  const bounded = {
      raw: { ...sample.raw, discovery: graph },
      source: adaptSnesGameplaySource({ ...sample.raw, discovery: graph }),
    },
    operand = records(bounded)[0]!,
    current = context(bounded),
    effect = current.query.clues.state_changes.find(
      (effect) => effect.point.id === operand.point_id,
    )!;
  expect(
    ancestry(bounded, operand).some((node) => node.kind === "unknown"),
  ).toBe(true);
  expect(effect.register_inputs).toMatchObject([{ mask: null }]);
  unchanged(bounded, () => masks(current.formula, 0x4218, [0, 0, 255]));
});

it("honors the captured operand scope and charges its allocation before constructing the new record", async () => {
  const sample = await snesGameplayRegisterInputFixture("tsb-byte"),
    current = context(sample),
    operand = records(sample)[0]!,
    source = ancestry(sample, operand).find((node) => node.kind === "read")!,
    scope = new Set(current.scope);
  scope.delete(source.point_id);
  const partial = projectGameplayConditionFormula(current.decision, {
    ...current.query,
    scope,
  });
  expect(partial?.reasons).toContain("missing-or-unscoped");
  expect(partial?.inputs).toEqual([]);
  const absent = { ...current.query.index };
  delete absent.memory_register_operands;
  for (const index of [
    absent,
    { ...current.query.index, memory_register_operands: new Map() },
    {
      ...current.query.index,
      memory_register_operands: new Map([[operand.point_id, []]]),
    },
  ]) {
    const formula = projectGameplayConditionFormula(current.decision, {
      ...current.query,
      index,
    });
    expect(formula).not.toBeNull();
    masks(formula!, 0x4218, [0, 0, 255]);
  }
  const sentinel = new Error("memory register operand allocation rejected");
  unchanged(sample, () =>
    expect(() =>
      adaptSnesGameplaySource(sample.raw, {
        reserve(_bytes, phase) {
          if (phase === "snes-memory-register-operand") throw sentinel;
        },
      }),
    ).toThrow(sentinel),
  );
});
