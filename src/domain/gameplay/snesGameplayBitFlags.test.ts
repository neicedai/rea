import { expect, it } from "vitest";
import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import type { GameplayCondition } from "./cartridgeGameplay.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";

type State = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
const ref = (state: State) => `/discovery/states/${state.index}`;
const point = (state: State) => `snes-state:${state.index}`;
function initialized(value: number, word = false) {
  return [
    0xa9,
    value & 255,
    ...(word ? [value >>> 8] : []),
    0x8d,
    0,
    9,
    0xa9,
    1,
    ...(word ? [0] : []),
  ];
}
function resolve(raw: unknown, pointer: string): unknown {
  let value = raw;
  for (const key of pointer.slice(1).split("/")) {
    expect(value !== null && typeof value === "object", pointer).toBe(true);
    expect(Object.hasOwn(value as object, key), pointer).toBe(true);
    value = Reflect.get(value as object, key);
  }
  return value;
}
async function fixture(program: readonly number[], word = false) {
  const sample = await snesStateChangeFixture(program, { m: !word });
  if (sample.raw.discovery.status !== "derived")
    throw new Error(sample.raw.discovery.reason);
  const graph = sample.raw.discovery,
    states = graph.states.filter(
      (state): state is State => state.status === "decoded",
    ),
    snapshot = JSON.stringify(sample.raw),
    report = projectCartridgeGameplay(sample.source, `ev_${"d".repeat(64)}`);
  for (const transfer of sample.source.transfers) {
    const condition = transfer.condition;
    if (condition === null) continue;
    for (const pointer of [
      ...condition.producer_refs,
      ...condition.predicate_refs,
      ...condition.subjects.flatMap((subject) => subject.source_refs),
    ])
      expect(resolve(sample.raw, pointer), pointer).not.toBeUndefined();
  }
  expect(JSON.stringify(sample.raw)).toBe(snapshot);
  return { ...sample, graph, states, report };
}
function named(states: readonly State[], mnemonic: string) {
  const state = states.find((state) => state.instruction.mnemonic === mnemonic);
  if (state === undefined) throw new Error(`Missing ${mnemonic}`);
  return state;
}
function selected(
  source: Awaited<ReturnType<typeof fixture>>["source"],
  mnemonic?: string,
) {
  const transfer = source.transfers.find(
    (transfer) =>
      transfer.admission === "followed" &&
      transfer.condition !== null &&
      (mnemonic === undefined ||
        source.nodes.find((node) => node.point.id === transfer.from)?.point
          .mnemonic === mnemonic),
  );
  if (transfer?.condition == null)
    throw new Error(`Missing followed ${mnemonic ?? "branch"}`);
  return transfer.condition;
}
function operand(condition: GameplayCondition) {
  return (
    condition.predicate?.kind === "bit-test" &&
    condition.predicate.expression === "operand"
  );
}
const branches = [
  { mnemonic: "BMI", opcode: 0x30, flag: "n", is_set: true, mask: 0x80 },
  { mnemonic: "BPL", opcode: 0x10, flag: "n", is_set: false, mask: 0x80 },
  { mnemonic: "BVS", opcode: 0x70, flag: "v", is_set: true, mask: 0x40 },
  { mnemonic: "BVC", opcode: 0x50, flag: "v", is_set: false, mask: 0x40 },
] as const;

it.each(branches)(
  "binds byte BIT $mnemonic to its original operand bit rather than A",
  async ({ mnemonic, opcode, flag, is_set, mask }) => {
    const sample = await fixture([
        ...initialized(is_set ? mask : 0),
        0x2c,
        0,
        9,
        opcode,
        1,
        0xdb,
        0xdb,
      ]),
      producer = named(sample.states, "BIT"),
      condition = selected(sample.source, mnemonic),
      native = flag === "n" ? "negative" : "overflow";
    expect(producer.data_reads.map((read) => read.value)).toEqual([
      is_set ? mask : 0,
    ]);
    expect(producer.facts_after.condition_flags[native]).toBe(is_set);
    expect(condition).toMatchObject({
      flag,
      value: is_set,
      predicate: {
        kind: "bit-test",
        expression: "operand",
        width_bits: 8,
        bit_index: flag === "n" ? 7 : 6,
        is_set,
      },
    });
    expect(condition.subjects).toMatchObject([
      {
        kind: "state-variable",
        address: 0x900,
        access_ref: `${ref(producer)}/data_reads/0`,
        at_point_id: point(producer),
        byte_position: 0,
        role: "bit-operand",
        relation: "actual-read",
        mask,
      },
    ]);
    expect(condition.subjects).toHaveLength(1);
    expect(condition.producer_refs).toContain(`${ref(producer)}/instruction`);
    expect(condition.predicate_refs).toContain(
      `${ref(producer)}/facts_after/condition_flags/${native}`,
    );
    expect(condition.memory_result).toBeUndefined();
    expect(
      sample.report.state_changes.some(
        (effect) => effect.point.id === point(producer),
      ),
    ).toBe(false);
    expect(
      sample.source.value_provenance?.nodes.some(
        (node) => node.point_id === point(producer),
      ),
    ).toBe(false);
    expect(sample.source.value_provenance?.conditions ?? []).toEqual([]);
  },
);

it.each(branches)(
  "keeps word BIT $mnemonic at its original high byte after SEP M",
  async ({ mnemonic, opcode, flag, is_set, mask }) => {
    const sample = await fixture(
        [
          ...initialized(((is_set ? mask : 0) << 8) | 0xc0, true),
          0x2c,
          0,
          9,
          0xe2,
          0x20,
          opcode,
          1,
          0xdb,
          0xdb,
        ],
        true,
      ),
      producer = named(sample.states, "BIT"),
      condition = selected(sample.source, mnemonic);
    expect(producer.data_reads.map((read) => read.value)).toEqual([
      0xc0,
      is_set ? mask : 0,
    ]);
    expect(named(sample.states, mnemonic).instruction.context_before.m).toBe(
      true,
    );
    expect(condition.predicate).toEqual({
      kind: "bit-test",
      expression: "operand",
      width_bits: 16,
      bit_index: flag === "n" ? 15 : 14,
      is_set,
    });
    expect(condition.subjects).toMatchObject([
      {
        address: 0x901,
        access_ref: `${ref(producer)}/data_reads/1`,
        byte_position: 1,
        role: "bit-operand",
        relation: "actual-read",
        mask,
      },
    ]);
    expect(condition.subjects).toHaveLength(1);
  },
);

it("keeps byte BIT coordinates separate from a retained word-coordinate Z expression", async () => {
  const sample = await fixture([
      0xc2, 0x20, 0xad, 0x18, 0x42, 0xe2, 0x20, 0xeb, 0x8d, 0, 9, 0xeb, 0x2c, 0,
      9, 0x70, 1, 0xdb, 0xdb,
    ]),
    producer = named(sample.states, "BIT");
  expect(producer.instruction.context_before.m).toBe(true);
  expect(producer.facts_after.condition_value).toMatchObject({
    width: false,
    operation_width: 8,
    zero: { kind: "bit-joint" },
  });
  expect(selected(sample.source).predicate).toMatchObject({
    expression: "operand",
    width_bits: 8,
    bit_index: 6,
  });
  expect(selected(sample.source).subjects).toMatchObject([
    { byte_position: 0, mask: 0x40 },
  ]);
});

it("retains unknown native flags while describing complementary conditional outcomes", async () => {
  for (const word of [false, true]) {
    const sample = await fixture([0x2c, 0, 9, 0x70, 1, 0xdb, 0xdb], word),
      producer = named(sample.states, "BIT"),
      conditions = sample.source.transfers.flatMap((transfer) =>
        transfer.condition === null ? [] : [transfer.condition],
      );
    expect(producer.facts_after.condition_flags.overflow).toBeNull();
    expect(conditions.map((condition) => condition.value).sort()).toEqual([
      false,
      true,
    ]);
    for (const condition of conditions) {
      expect(condition.predicate).toMatchObject({
        expression: "operand",
        width_bits: word ? 16 : 8,
      });
      const native = `${ref(producer)}/facts_after/condition_flags/overflow`;
      expect(condition.predicate_refs).toContain(native);
      expect(resolve(sample.raw, native)).toBeNull();
    }
  }
});

it("uses native partial operand flags without promoting unknown bits to a scalar", async () => {
  const sample = await fixture([
      0xad, 0x18, 0x42, 0x09, 0x40, 0x8d, 0, 9, 0x2c, 0, 9, 0x70, 1, 0xdb, 0xdb,
    ]),
    producer = named(sample.states, "BIT"),
    condition = selected(sample.source);
  expect(producer.data_reads[0]!.value).toBeNull();
  expect(producer.facts_after.condition_flags).toMatchObject({
    negative: null,
    overflow: true,
  });
  expect(condition.predicate).toMatchObject({
    expression: "operand",
    bit_index: 6,
    is_set: true,
  });
  expect(condition.subjects).toMatchObject([
    {
      address: 0x900,
      mask: 0x40,
      role: "bit-operand",
      relation: "actual-read",
    },
  ]);
});

it("keeps a direct controller-register BIT operand as its own exact masked input read", async () => {
  const sample = await fixture([0x2c, 0x18, 0x42, 0x70, 1, 0xdb, 0xdb]),
    producer = named(sample.states, "BIT"),
    condition = selected(sample.source);
  expect(condition.subjects).toMatchObject([
    {
      kind: "input-read",
      access_ref: `${ref(producer)}/data_reads/0`,
      at_point_id: point(producer),
      byte_position: 0,
      mask: 0x40,
      role: "bit-operand",
      relation: "actual-read",
    },
  ]);
  expect(condition.subjects).toHaveLength(1);
  expect(sample.source.value_provenance).toBeUndefined();
});

it("keeps the historical read through a later same-cell store without creating a result read", async () => {
  const sample = await fixture(
      [
        ...initialized(0x4000, true),
        0x2c,
        0,
        9,
        0x9c,
        0,
        9,
        0xe2,
        0x20,
        0x70,
        1,
        0xdb,
        0xdb,
      ],
      true,
    ),
    producer = named(sample.states, "BIT"),
    condition = selected(sample.source);
  expect(condition.subjects).toMatchObject([
    {
      access_ref: `${ref(producer)}/data_reads/1`,
      address: 0x901,
      byte_position: 1,
      mask: 0x40,
    },
  ]);
  expect(condition.producer_refs).not.toContain(
    `${ref(named(sample.states, "STZ"))}/instruction`,
  );
  expect(producer.data_reads[1]!.value).toBe(0x40);
  expect(condition.predicate).toMatchObject({
    expression: "operand",
    width_bits: 16,
    bit_index: 14,
    is_set: true,
  });
});

it("retires actual N and V writers independently, including same-value replacements", async () => {
  const prefix = [...initialized(0xc0), 0x2c, 0, 9];
  const laterN = await fixture([...prefix, 0xa9, 0x80, 0x30, 1, 0xdb, 0xdb]);
  expect(operand(selected(laterN.source))).toBe(false);
  expect(selected(laterN.source).producer_refs).not.toContain(
    `${ref(named(laterN.states, "BIT"))}/instruction`,
  );
  const laterV = await fixture([...prefix, 0xe2, 0x40, 0x70, 1, 0xdb, 0xdb]);
  expect(operand(selected(laterV.source))).toBe(false);
  const preservedV = await fixture([...prefix, 0xa9, 0, 0x70, 1, 0xdb, 0xdb]);
  expect(operand(selected(preservedV.source))).toBe(true);
  const preservedN = await fixture([...prefix, 0xb8, 0x30, 1, 0xdb, 0xdb]);
  expect(operand(selected(preservedN.source))).toBe(true);
  const carry = await fixture([
    0xa9, 255, 0x18, 0x69, 1, 0x2c, 0, 9, 0xb0, 1, 0xdb, 0xdb,
  ]);
  expect(selected(carry.source).predicate).toMatchObject({
    kind: "arithmetic-flag",
    flag: "c",
    operator: "ADC",
  });
});

it("preserves original memory BIT N/V across immediate BIT and leaves Z on its existing path", async () => {
  for (const branch of [0x30, 0x70]) {
    const sample = await fixture([
        ...initialized(0xc0),
        0x2c,
        0,
        9,
        0x89,
        0,
        branch,
        1,
        0xdb,
        0xdb,
      ]),
      producer = named(sample.states, "BIT");
    expect(operand(selected(sample.source))).toBe(true);
    expect(selected(sample.source).producer_refs).toContain(
      `${ref(producer)}/instruction`,
    );
  }
  const zero = await fixture([
    ...initialized(0xc0),
    0x2c,
    0,
    9,
    0x89,
    0,
    0xf0,
    1,
    0xdb,
    0xdb,
  ]);
  expect(operand(selected(zero.source))).toBe(false);
  expect(selected(zero.source).producer_refs).not.toContain(
    `${ref(named(zero.states, "BIT"))}/instruction`,
  );
});

it("cuts BIT ownership at producer, intermediate and branch frontiers or independent roots", async () => {
  const sample = await fixture([
    ...initialized(0x40),
    0x2c,
    0,
    9,
    0xea,
    0x70,
    1,
    0xdb,
    0xdb,
  ]);
  for (const mnemonic of ["BIT", "NOP", "BVS"]) {
    const graph = structuredClone(sample.graph),
      boundary = named(sample.states, mnemonic);
    graph.frontiers.push({
      state_index: boundary.index,
      address: boundary.address,
      reason: "dma-context",
      message: "Original BIT value boundary",
      source_bytes: [],
    });
    const source = adaptSnesGameplaySource({ ...sample.raw, discovery: graph });
    expect(
      source.transfers.every(
        (transfer) =>
          transfer.condition === null || !operand(transfer.condition),
      ),
    ).toBe(true);
  }
  const graph = structuredClone(sample.graph);
  graph.roots.push({
    input_index: 1,
    entry_source: "caller",
    state_index: named(sample.states, "BVS").index,
  });
  const source = adaptSnesGameplaySource({ ...sample.raw, discovery: graph });
  expect(
    source.transfers.every(
      (transfer) => transfer.condition === null || !operand(transfer.condition),
    ),
  ).toBe(true);
});

it("does not carry BIT ownership across an ordinary branch, completed call or real DMA phase", async () => {
  const prefix = [...initialized(0x40), 0x2c, 0, 9];
  const branched = await fixture([
    ...prefix,
    0x70,
    1,
    0xdb,
    0x70,
    1,
    0xdb,
    0xdb,
  ]);
  expect(
    branched.source.transfers.filter(
      (transfer) =>
        transfer.admission === "followed" &&
        transfer.condition !== null &&
        operand(transfer.condition),
    ),
  ).toHaveLength(1);
  const target = 0x8000 + prefix.length + 7,
    called = await fixture([
      ...prefix,
      0x20,
      target & 255,
      target >>> 8,
      0x70,
      1,
      0xdb,
      0xdb,
      0x60,
    ]);
  expect(
    called.states.some((state) => state.instruction.mnemonic === "RTS"),
  ).toBe(true);
  expect(
    called.source.transfers.every(
      (transfer) => transfer.condition === null || !operand(transfer.condition),
    ),
  ).toBe(true);
  const phased = await fixture([
    ...prefix,
    0x8d,
    0x0b,
    0x42,
    0x70,
    1,
    0xdb,
    0xdb,
  ]);
  expect(
    phased.graph.states.some((state) => state.status === "dma-unresolved"),
  ).toBe(true);
  expect(
    phased.source.transfers.every(
      (transfer) => transfer.condition === null || !operand(transfer.condition),
    ),
  ).toBe(true);
});

it("requires original known width and complete operand bytes", async () => {
  const sample = await fixture(
      [...initialized(0x4000, true), 0x2c, 0, 9, 0x70, 1, 0xdb, 0xdb],
      true,
    ),
    producer = named(sample.states, "BIT");
  for (const incomplete of [true, false]) {
    const graph = structuredClone(sample.graph),
      state = graph.states[producer.index]!;
    if (state.status !== "decoded") throw new Error("Missing original BIT");
    if (incomplete) state.data_reads.pop();
    else state.instruction.context_before.m = null;
    const source = adaptSnesGameplaySource({ ...sample.raw, discovery: graph });
    expect(
      source.transfers.every(
        (transfer) =>
          transfer.condition === null || !operand(transfer.condition),
      ),
    ).toBe(true);
  }
});

it("reserves condition and exact-read proof growth before allocation without changing native evidence", async () => {
  const sample = await fixture([
      ...initialized(0x40),
      0x2c,
      0,
      9,
      0x70,
      1,
      0xdb,
      0xdb,
    ]),
    snapshot = JSON.stringify(sample.raw);
  for (const phase of [
    "snes-gameplay-flag-owners",
    "snes-bit-operand-condition",
    "snes-bit-operand-predicate-proof",
    "snes-input-read-proof",
  ]) {
    expect(() =>
      adaptSnesGameplaySource(sample.raw, {
        reserve(_bytes, current) {
          if (current === phase) throw new Error(phase);
        },
      }),
    ).toThrow(phase);
    expect(JSON.stringify(sample.raw)).toBe(snapshot);
  }
});
