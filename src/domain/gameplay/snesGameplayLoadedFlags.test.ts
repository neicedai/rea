import { expect, it } from "vitest";
import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import type { GameplaySource } from "./cartridgeGameplay.js";
import { snesDraftCoverageFixture } from "./gameplayDraftCoverage.fixture.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { snesGameplayFixtureBytes } from "./snesGameplay.fixture.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";

type State = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
type Sample = Awaited<ReturnType<typeof fixture>>;
const point = (state: State) => `snes-state:${state.index}`;
const ref = (state: State) => `/discovery/states/${state.index}`;
const readRef = (state: State, index = 0) =>
  `${ref(state)}/data_reads/${index}`;
function references(source: GameplaySource, raw: unknown) {
  for (const transfer of source.transfers) {
    const condition = transfer.condition;
    if (condition === null) continue;
    for (const pointer of [
      ...condition.producer_refs,
      ...condition.predicate_refs,
      ...condition.subjects.flatMap((subject) => subject.source_refs),
    ]) {
      let value: unknown = raw;
      for (const token of pointer.slice(1).split("/")) {
        const key = token.replaceAll("~1", "/").replaceAll("~0", "~");
        expect(value !== null && typeof value === "object", pointer).toBe(true);
        expect(Object.hasOwn(value as object, key), pointer).toBe(true);
        value = Reflect.get(value as object, key);
      }
      expect(value, pointer).not.toBeUndefined();
    }
  }
}
async function fixture(
  program: readonly number[],
  options?: Parameters<typeof snesStateChangeFixture>[1],
) {
  const sample = await snesStateChangeFixture(program, options);
  if (sample.raw.discovery.status !== "derived")
    throw new Error(sample.raw.discovery.reason);
  references(sample.source, sample.raw);
  return {
    ...sample,
    graph: sample.raw.discovery,
    states: sample.raw.discovery.states.filter(
      (state): state is State => state.status === "decoded",
    ),
  };
}
function named(sample: Sample, mnemonic: string) {
  const state = sample.states.find(
    (state) => state.instruction.mnemonic === mnemonic,
  );
  if (state === undefined) throw new Error(`Missing native ${mnemonic}`);
  return state;
}
function loaded(sample: Sample, mnemonic = "LDA", address = 0x900) {
  const state = sample.states.find((state) => {
    const read = state.data_reads[0];
    return (
      state.instruction.mnemonic === mnemonic &&
      read !== undefined &&
      "ram_offset" in read &&
      read.ram_offset === address
    );
  });
  if (state === undefined)
    throw new Error(`Missing actual ${mnemonic} RAM read`);
  return state;
}
function selected(sample: Sample, mnemonic: string) {
  const state = named(sample, mnemonic),
    condition = sample.source.transfers.find(
      (transfer) =>
        transfer.from === point(state) && transfer.admission === "followed",
    )?.condition;
  if (condition == null)
    throw new Error(`Missing original ${mnemonic} condition`);
  return condition;
}
function actualReads(
  condition: NonNullable<GameplaySource["transfers"][number]["condition"]>,
) {
  return condition.subjects.filter(
    (subject) =>
      subject.kind === "state-variable" && subject.relation === "actual-read",
  );
}
function initialized(value: number, word = false) {
  return [0xa9, value & 255, ...(word ? [value >>> 8] : []), 0x8d, 0, 9];
}

it.each(
  (
    [
      ["LDA", 0xad, false, 0, "BEQ", 0xf0],
      ["LDA", 0xad, true, 0x8000, "BMI", 0x30],
      ["LDX", 0xae, false, 1, "BNE", 0xd0],
      ["LDX", 0xae, true, 0, "BEQ", 0xf0],
      ["LDY", 0xac, false, 0x80, "BMI", 0x30],
      ["LDY", 0xac, true, 0x100, "BNE", 0xd0],
    ] as const
  ).map(([mnemonic, opcode, word, value, branch, branchOpcode]) => ({
    mnemonic,
    opcode,
    word,
    value,
    branch,
    branchOpcode,
  })),
)(
  "recovers known $mnemonic word=$word without keeping redundant core constraints",
  async ({ mnemonic, opcode, word, value, branch, branchOpcode }) => {
    const sample = await fixture(
        [
          ...(word && mnemonic !== "LDA" ? [0xc2, 0x10] : []),
          ...initialized(value, word),
          opcode,
          0,
          9,
          branchOpcode,
          1,
          0xdb,
          0xdb,
        ],
        { m: !word },
      ),
      producer = loaded(sample, mnemonic),
      condition = selected(sample, branch),
      width_bits = word ? 16 : 8;
    expect(producer.facts_after.condition_value).toBeNull();
    expect(condition.producer_refs).toContain(`${ref(producer)}/instruction`);
    expect(condition.predicate).toEqual(
      branch === "BMI"
        ? {
            kind: "bit-test",
            width_bits,
            expression: "result",
            bit_index: word ? 15 : 7,
            is_set: true,
          }
        : {
            kind: "zero-test",
            width_bits,
            operation_width_bits: width_bits,
            expression: "result",
            mask: null,
            equals_zero: value === 0,
          },
    );
    const reads = actualReads(condition);
    expect(reads.map((subject) => subject.access_ref)).toEqual(
      branch === "BMI"
        ? [readRef(producer, word ? 1 : 0)]
        : producer.data_reads.map((_, index) => readRef(producer, index)),
    );
    expect(
      reads.map((subject) => [subject.byte_position, subject.mask]),
    ).toEqual(
      branch === "BMI"
        ? [[word ? 1 : 0, 128]]
        : word
          ? [
              [0, null],
              [1, null],
            ]
          : [[0, null]],
    );
    expect(reads.every((subject) => subject.role === "result")).toBe(true);
  },
);

it("tests only the original word high byte for sign even when the low byte has bit seven set", async () => {
  const sample = await fixture(
      [...initialized(0x80, true), 0xad, 0, 9, 0x10, 1, 0xdb, 0xdb],
      { m: false },
    ),
    producer = loaded(sample),
    condition = selected(sample, "BPL");
  expect(condition.predicate).toEqual({
    kind: "bit-test",
    width_bits: 16,
    expression: "result",
    bit_index: 15,
    is_set: false,
  });
  expect(actualReads(condition)).toMatchObject([
    {
      access_ref: readRef(producer, 1),
      byte_position: 1,
      mask: 128,
      address: 0x901,
    },
  ]);
  expect(condition.subjects.map((subject) => subject.access_ref)).not.toContain(
    readRef(producer),
  );
});

it("retains the actual historical read and writer when STZ replaces the same RAM cell later", async () => {
  const sample = await fixture([
      ...initialized(0x80),
      0xad,
      0,
      9,
      0x9c,
      0,
      9,
      0x30,
      1,
      0xdb,
      0xdb,
    ]),
    producer = loaded(sample),
    overwrite = named(sample, "STZ"),
    condition = selected(sample, "BMI"),
    flow = sample.source.memory_flows!.find(
      (flow) => flow.read_ref === readRef(producer),
    )!;
  expect(sample.graph.ram_writes.map((write) => write.value)).toEqual([128, 0]);
  expect(producer.data_reads[0]).toMatchObject({ value: 128, write_index: 0 });
  expect(flow.write_ref).toBe("/discovery/ram_writes/0");
  expect(actualReads(condition).map((subject) => subject.access_ref)).toEqual([
    readRef(producer),
  ]);
  expect(condition.producer_refs).toContain(`${ref(producer)}/instruction`);
  expect(
    condition.subjects.flatMap((subject) => subject.source_refs),
  ).not.toContain(`${ref(overwrite)}/instruction`);
});

it("retires equal-valued old NZ writers on a different load and on an actual transfer", async () => {
  const sample = await fixture([
      0x9c, 0, 9, 0x9c, 1, 9, 0xad, 0, 9, 0xae, 1, 9, 0xf0, 1, 0xdb, 0xdb,
    ]),
    old = loaded(sample),
    current = loaded(sample, "LDX", 0x901),
    condition = selected(sample, "BEQ");
  expect(condition.producer_refs).toContain(`${ref(current)}/instruction`);
  expect(condition.producer_refs).not.toContain(`${ref(old)}/instruction`);
  expect(actualReads(condition).map((subject) => subject.access_ref)).toEqual([
    readRef(current),
  ]);
  const transferred = await fixture([
      0x9c, 0, 9, 0x9c, 1, 9, 0xad, 0, 9, 0xae, 1, 9, 0xaa, 0xf0, 1, 0xdb, 0xdb,
    ]),
    transfer = named(transferred, "TAX"),
    selectedTransfer = selected(transferred, "BEQ");
  expect(selectedTransfer.producer_refs).toContain(
    `${ref(transfer)}/instruction`,
  );
  expect(selectedTransfer.producer_refs).not.toContain(
    `${ref(loaded(transferred, "LDX", 0x901))}/instruction`,
  );
  expect(
    actualReads(selectedTransfer).map((subject) => subject.access_ref),
  ).toEqual([readRef(loaded(transferred))]);
});

it.each([
  ["LDA", 0xad, "TAX", 0xaa],
  ["LDA", 0xad, "TAY", 0xa8],
  ["LDX", 0xae, "TXA", 0x8a],
  ["LDY", 0xac, "TYA", 0x98],
  ["LDX", 0xae, "TXY", 0x9b],
  ["LDY", 0xac, "TYX", 0xbb],
] as const)(
  "retains the original %s read as the actual %s flag input",
  async (load, opcode, transfer, transferOpcode) => {
    const sample = await fixture([
        ...initialized(0x80),
        opcode,
        0,
        9,
        transferOpcode,
        0x30,
        1,
        0xdb,
        0xdb,
      ]),
      producer = named(sample, transfer),
      condition = selected(sample, "BMI");
    expect(producer.facts_after.condition_value).toBeNull();
    expect(condition.producer_refs).toContain(`${ref(producer)}/instruction`);
    expect(condition.predicate).toEqual({
      kind: "bit-test",
      width_bits: 8,
      expression: "result",
      bit_index: 7,
      is_set: true,
    });
    expect(actualReads(condition)).toMatchObject([
      {
        access_ref: readRef(loaded(sample, load)),
        byte_position: 0,
        mask: 128,
      },
    ]);
  },
);

it("keeps XBA's byte result tied to the original loaded high byte", async () => {
  const sample = await fixture(
      [...initialized(0x8000, true), 0xad, 0, 9, 0xeb, 0x30, 1, 0xdb, 0xdb],
      { m: false },
    ),
    producer = named(sample, "XBA"),
    condition = selected(sample, "BMI");
  expect(condition.producer_refs).toContain(`${ref(producer)}/instruction`);
  expect(condition.predicate).toEqual({
    kind: "bit-test",
    width_bits: 8,
    expression: "result",
    bit_index: 7,
    is_set: true,
  });
  expect(actualReads(condition)).toMatchObject([
    { access_ref: readRef(loaded(sample), 1), byte_position: 0, mask: 128 },
  ]);
});

it("keeps historical M and X widths even when mode changes discard or expose current register bytes", async () => {
  for (const [program, word, branch, width_bits, position] of [
    [
      [...initialized(0x80), 0xad, 0, 9, 0xc2, 0x20, 0x30, 1, 0xdb, 0xdb],
      false,
      "BMI",
      8,
      0,
    ],
    [
      [
        ...initialized(0x8000, true),
        0xad,
        0,
        9,
        0xe2,
        0x20,
        0x30,
        1,
        0xdb,
        0xdb,
      ],
      true,
      "BMI",
      16,
      1,
    ],
    [
      [
        0xc2,
        0x10,
        ...initialized(0x8000, true),
        0xae,
        0,
        9,
        0xe2,
        0x10,
        0x30,
        1,
        0xdb,
        0xdb,
      ],
      true,
      "BMI",
      16,
      1,
    ],
  ] as const) {
    const sample = await fixture(program, { m: !word }),
      producer = loaded(
        sample,
        program.some((byte) => byte === 0xae) ? "LDX" : "LDA",
      ),
      condition = selected(sample, branch);
    expect(condition.predicate).toMatchObject({
      kind: "bit-test",
      width_bits,
      bit_index: width_bits - 1,
    });
    expect(actualReads(condition).map((subject) => subject.access_ref)).toEqual(
      [readRef(producer, position)],
    );
    if (producer.instruction.mnemonic === "LDX") {
      expect(named(sample, branch).facts.x_value).toBe(0);
      expect(named(sample, branch).instruction.context_before.x).toBe(true);
    }
  }
});

it("preserves NZ across CLC and CLV but retires each selected REP or SEP flag independently", async () => {
  for (const [mode, branch, expectedFlag, survives] of [
    [[0x18, 0xb8], 0x30, "n", true],
    [[0xe2, 2], 0x30, "n", true],
    [[0xc2, 0x80], 0xd0, "z", true],
    [[0xe2, 2], 0xf0, "z", false],
    [[0xc2, 0x80], 0x10, "n", false],
  ] as const) {
    const sample = await fixture([
        ...initialized(0x80),
        0xad,
        0,
        9,
        ...mode,
        branch,
        1,
        0xdb,
        0xdb,
      ]),
      producer = loaded(sample),
      condition = sample.source.transfers.find(
        (edge) => edge.admission === "followed" && edge.condition !== null,
      )!.condition!;
    expect(condition.flag).toBe(expectedFlag);
    expect(
      condition.producer_refs.includes(`${ref(producer)}/instruction`),
    ).toBe(survives);
    if (survives)
      expect(
        actualReads(condition).map((subject) => subject.access_ref),
      ).toEqual([readRef(producer)]);
    else {
      expect(condition.predicate).toBeNull();
      expect(condition.subjects).toEqual([]);
    }
  }
});

it("does not restore a load through an ordinary branch, completed call or a real unresolved DMA phase", async () => {
  for (const [tail, branch] of [
    [[0xd0, 1, 0xdb, 0x30, 1, 0xdb, 0xdb], "BMI"],
    [[0x20, 0x10, 0x80, 0x30, 1, 0xdb, 0xdb, 0xdb, 0x60], "BMI"],
    [[0x8d, 0x0b, 0x42, 0xd0, 1, 0xdb, 0xdb], "BNE"],
  ] as const) {
    const sample = await fixture([...initialized(1), 0xad, 0, 9, ...tail]),
      producer = loaded(sample),
      condition = selected(sample, branch);
    expect(condition.producer_refs).not.toContain(
      `${ref(producer)}/instruction`,
    );
    expect(condition.subjects).toEqual([]);
    if (tail[0] === 0x8d) {
      expect(
        sample.graph.states.some((state) => state.status === "dma-unresolved"),
      ).toBe(true);
      expect(
        sample.graph.frontiers.some(
          (frontier) => frontier.reason === "dma-context",
        ),
      ).toBe(true);
    }
  }
});

it("keeps an independent root's branch separate from a preceding loaded value", async () => {
  const fixture = snesGameplayFixtureBytes("threshold");
  fixture.bytes.set(
    [...initialized(0x80), 0xad, 0, 9, 0x30, 1, 0xdb, 0xdb],
    512,
  );
  const sample = await snesDraftCoverageFixture(
    fixture.bytes,
    [0x808000, 0x808008],
  );
  if (sample.raw.discovery.status !== "derived")
    throw new Error(sample.raw.discovery.reason);
  references(sample.source, sample.raw);
  const root = sample.raw.discovery.roots.find(
    (root) => root.input_index === 1,
  )!;
  expect(
    sample.source.transfers
      .filter((edge) => edge.from === `snes-state:${root.state_index}`)
      .map((edge) => edge.condition),
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ predicate: null, subjects: [] }),
    ]),
  );
});

it.each([
  ["TAX", 0xaa, false],
  ["XBA", 0xeb, true],
] as const)(
  "does not borrow an earlier actual read across a value frontier before %s",
  async (transfer, opcode, word) => {
    const sample = await fixture(
        [
          ...initialized(word ? 0x8000 : 0x80, word),
          0xad,
          0,
          9,
          0xea,
          opcode,
          0x30,
          1,
          0xdb,
          0xdb,
        ],
        { m: !word },
      ),
      graph = structuredClone(sample.graph),
      boundary = named(sample, "NOP"),
      producer = named(sample, transfer);
    graph.frontiers.push({
      state_index: boundary.index,
      address: boundary.address,
      reason: "dma-context",
      message: "An explicit source value-continuity boundary",
      source_bytes: [],
    });
    const raw = { ...sample.raw, discovery: graph },
      source = adaptSnesGameplaySource(raw),
      condition = source.transfers.find(
        (edge) =>
          edge.from === point(named(sample, "BMI")) &&
          edge.admission === "followed",
      )!.condition!;
    references(source, raw);
    expect(condition.producer_refs).toContain(`${ref(producer)}/instruction`);
    expect(condition.subjects).toEqual([]);
    expect(JSON.stringify(graph.states)).toBe(
      JSON.stringify(sample.graph.states),
    );
  },
);

it("uses only actually decoded widths after an unknown M root is explicitly split", async () => {
  const sample = await fixture([0xad, 0, 9, 0xf0, 1, 0xdb, 0xdb], { m: null });
  expect(
    sample.graph.states.some((state) => state.status === "mode-condition"),
  ).toBe(true);
  for (const transfer of sample.source.transfers.filter(
    (edge) => edge.condition !== null,
  )) {
    const branch = sample.states.find(
        (state) => point(state) === transfer.from,
      )!,
      predicate = transfer.condition!.predicate;
    expect(branch.instruction.context_before.m).not.toBeNull();
    expect(predicate?.width_bits).toBe(
      branch.instruction.context_before.m ? 8 : 16,
    );
    const producer = sample.states.find((state) =>
        transfer.condition!.producer_refs.includes(`${ref(state)}/instruction`),
      )!,
      reads = actualReads(transfer.condition!);
    expect(reads.map((subject) => subject.access_ref)).toEqual(
      producer.data_reads.map((_, index) => readRef(producer, index)),
    );
    expect(reads).toHaveLength(branch.instruction.context_before.m ? 1 : 2);
  }
});

it("keeps immediate and ROM predicates free of invented RAM/input subjects and preserves the unknown IO route", async () => {
  const rom = snesGameplayFixtureBytes("threshold");
  rom.bytes[512 + 0x1200] = 0x80;
  for (const [program, options] of [
    [[0xa9, 0x80, 0x30, 1, 0xdb, 0xdb], undefined],
    [[0xad, 0, 0x92, 0x30, 1, 0xdb, 0xdb], { bytes: rom.bytes }],
  ] as const) {
    const sample = await fixture(program, options),
      condition = selected(sample, "BMI");
    expect(condition.predicate).toEqual({
      kind: "bit-test",
      width_bits: 8,
      expression: "result",
      bit_index: 7,
      is_set: true,
    });
    expect(condition.subjects).toEqual([]);
    expect(condition.producer_refs).toContain(
      `${ref(named(sample, "LDA"))}/instruction`,
    );
  }
  const unknown = await fixture([0xad, 0x18, 0x42, 0xf0, 1, 0xdb, 0xdb]),
    input = named(unknown, "LDA");
  expect(input.data_reads[0]!.value).toBeNull();
  expect(input.facts_after.condition_value).not.toBeNull();
  for (const edge of unknown.source.transfers.filter(
    (edge) => edge.condition !== null,
  )) {
    expect(edge.condition!.producer_refs).toContain(
      `${ref(input)}/instruction`,
    );
    expect(edge.condition!.predicate).toMatchObject({
      kind: "zero-test",
      width_bits: 8,
      operation_width_bits: 8,
    });
    expect(edge.condition!.subjects).toContainEqual(
      expect.objectContaining({
        kind: "input-read",
        access_ref: readRef(input),
        role: "result",
      }),
    );
  }
  const partial = await fixture([
    0xad, 0x18, 0x42, 0x29, 0x80, 0xf0, 1, 0xdb, 0xdb,
  ]);
  for (const edge of partial.source.transfers.filter(
    (edge) => edge.condition !== null,
  )) {
    expect(edge.condition!.predicate).toMatchObject({
      kind: "zero-test",
      width_bits: 8,
      operation_width_bits: 8,
      expression: "masked-result",
      mask: 128,
    });
    expect(edge.condition!.producer_refs).toContain(
      `${ref(named(partial, "AND"))}/instruction`,
    );
    expect(edge.condition!.subjects).toContainEqual(
      expect.objectContaining({
        kind: "input-read",
        mask: 128,
        access_ref: readRef(named(partial, "LDA")),
      }),
    );
  }
});
