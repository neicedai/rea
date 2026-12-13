import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesPpuFixture } from "../nesPpu.fixture.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";

const ref = (index: number) => `/code_trace/instructions/${index}`;
function resolve(raw: unknown, pointer: string): unknown {
  let value = raw;
  for (const token of pointer.slice(1).split("/")) {
    const key = token.replaceAll("~1", "/").replaceAll("~0", "~");
    expect(value !== null && typeof value === "object", pointer).toBe(true);
    expect(Object.hasOwn(value as object, key), pointer).toBe(true);
    value = Reflect.get(value as object, key);
  }
  expect(value, pointer).not.toBeUndefined();
  return value;
}
async function scenario(
  program: readonly number[],
  extra: Record<string, unknown> = {},
  romByte?: number,
) {
  const rom = nesPpuFixture([...program, 2]),
    path = "/synthetic/nes-bit-zero.nes";
  if (romByte !== undefined) rom.bytes[rom.programOffset + 0x100] = romByte;
  const derived = await deriveNesFixtureTrace(
      rom.bytes,
      rom.bytes.subarray(rom.prgOffset, rom.chrOffset),
      {
        path,
        initial: { mapper: 0 },
        cpu: { sp: 255, c: false, d: false },
        max_instructions: 64,
        ...extra,
      },
    ),
    raw = nesCodeTraceReportSchema.parse({
      artifact: {
        path,
        bytes: rom.bytes.length,
        sha256: createHash("sha256").update(rom.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: [
        "Authored conditional native BIT Z, not observed play or a verified game rule.",
      ],
    }),
    before = JSON.stringify(raw),
    source = adaptNesTraceGameplaySource(raw),
    report = projectCartridgeGameplay(source, `ev_${"b".repeat(64)}`);
  expect(JSON.stringify(raw)).toBe(before);
  for (const edge of source.transfers)
    if (edge.condition !== null)
      for (const pointer of [
        ...edge.condition.producer_refs,
        ...edge.condition.predicate_refs,
        ...edge.condition.subjects.flatMap((subject) => subject.source_refs),
      ])
        resolve(raw, pointer);
  return { raw, source, report, ...derived, entry: rom.entry };
}
type Sample = Awaited<ReturnType<typeof scenario>>;
const bit = (sample: Sample) =>
  sample.trace.instructions.find(
    (instruction) => instruction.mnemonic === "BIT",
  )!;
function branch(sample: Sample) {
  const edge = sample.source.transfers.find(
    (edge) => edge.condition?.flag === "z",
  );
  if (edge?.condition == null) throw new Error("Missing actual Z branch");
  return edge.condition;
}
function choice(prefix: readonly number[], taken = false) {
  return {
    branch_choices: [
      { address: nesPpuFixture([]).entry + prefix.length, taken },
    ],
  };
}
const zero = (
  expression: "masked-operand" | "masked-value" | "retained-expression",
  mask: number | null,
  equals_zero: boolean,
) => ({
  kind: "zero-test",
  width_bits: 8,
  operation_width_bits: 8,
  expression,
  mask,
  equals_zero,
});

it("uses literal A as the mask while retaining the actual updated memory value and its physical result writer", async () => {
  const sample = await scenario([
      0xa9, 0, 0x85, 3, 0xe6, 3, 0xa9, 1, 0x24, 3, 0xd0, 1, 2, 2,
    ]),
    producer = bit(sample),
    condition = branch(sample),
    read = `${ref(producer.index)}/data_reads/0`;
  expect(producer.data_reads[0]!.value).toBe(1);
  expect(condition.predicate).toEqual(zero("masked-operand", 1, false));
  expect(condition.subjects).toMatchObject([
    {
      role: "bit-operand",
      relation: "actual-read",
      access_ref: read,
      address: 3,
      mask: 1,
    },
  ]);
  expect(condition.subjects).toHaveLength(1);
  expect(sample.source.memory_flows).toContainEqual(
    expect.objectContaining({
      write_ref: "/code_trace/instructions/2/writes/1",
      read_ref: read,
    }),
  );
  expect(condition.predicate_refs).toContain(
    `${ref(producer.index)}/cpu_after/z`,
  );
  expect(condition.memory_result).toBeUndefined();
});

it("keeps the value-side actual read even when both Boolean bytes are structural constants", async () => {
  const sample = await scenario([0xa9, 1, 0x85, 3, 0x24, 3, 0xd0, 1, 2, 2]),
    producer = bit(sample),
    condition = branch(sample);
  expect(condition.predicate).toEqual(zero("masked-operand", 1, false));
  expect(condition.subjects).toMatchObject([
    {
      role: "bit-operand",
      access_ref: `${ref(producer.index)}/data_reads/0`,
      mask: 1,
    },
  ]);
});

it("uses an exact literal RAM writer as the operand mask but keeps its read and writer as proof", async () => {
  const prefix = [0xa9, 1, 0x85, 3, 0xa5, 2, 0x24, 3],
    sample = await scenario([...prefix, 0xd0, 1, 2, 2], choice(prefix)),
    producer = bit(sample),
    condition = branch(sample);
  expect(condition.predicate).toEqual(zero("masked-value", 1, true));
  expect(condition.subjects).toMatchObject([
    {
      role: "bit-input",
      relation: "actual-read",
      access_ref: "/code_trace/instructions/2/data_reads/0",
      address: 2,
      mask: 1,
    },
  ]);
  expect(condition.subjects).toHaveLength(1);
  expect(condition.predicate_refs).toEqual(
    expect.arrayContaining([
      `${ref(producer.index)}/data_reads/0`,
      "/code_trace/instructions/1/writes/0",
    ]),
  );
  expect(producer.cpu_after.z).toBeNull();
});

it("qualifies immutable ROM literal masks without inventing a RAM subject for them", async () => {
  const target = nesPpuFixture([]).entry + 0x100,
    prefix = [0xa5, 2, 0x2c, target & 255, target >>> 8],
    sample = await scenario([...prefix, 0xd0, 1, 2, 2], choice(prefix), 1),
    producer = bit(sample),
    condition = branch(sample);
  expect(producer.data_reads[0]!.file_offset).not.toBeNull();
  expect(condition.predicate).toEqual(zero("masked-value", 1, true));
  expect(condition.subjects).toMatchObject([
    { role: "bit-input", address: 2, mask: 1 },
  ]);
  expect(condition.predicate_refs).toContain(
    `${ref(producer.index)}/data_reads/0`,
  );
});

it.each([false, true])(
  "retains both unknown bytes and their exact original read identities under branch choice %s",
  async (taken) => {
    const prefix = [0xa5, 2, 0x24, 3],
      sample = await scenario(
        [...prefix, 0xd0, 1, 2, 2],
        choice(prefix, taken),
      ),
      producer = bit(sample),
      condition = branch(sample);
    expect(producer.cpu_after.a).toBeNull();
    expect(producer.cpu_after.z).toBeNull();
    expect(condition.predicate).toEqual(
      zero("retained-expression", null, !taken),
    );
    expect(condition.outcome_basis).toBe("caller-branch-choice");
    expect(
      condition.subjects.map((subject) => [
        subject.role,
        subject.access_ref,
        subject.mask,
      ]),
    ).toEqual([
      ["bit-input", "/code_trace/instructions/0/data_reads/0", null],
      ["bit-operand", `${ref(producer.index)}/data_reads/0`, null],
    ]);
  },
);

it("does not promote raw-known caller RAM samples to pure constant masks", async () => {
  const sample = await scenario([0xa5, 2, 0x24, 3, 0xd0, 1, 2, 2], {
      initial_ram: [
        { address: 2, value: 1 },
        { address: 3, value: 1 },
      ],
    }),
    producer = bit(sample),
    condition = branch(sample);
  expect(producer.cpu_after.a).toBe(1);
  expect(producer.data_reads[0]!.value).toBe(1);
  expect(condition.predicate).toEqual(zero("retained-expression", null, false));
  expect(condition.subjects.map((subject) => subject.role)).toEqual([
    "bit-input",
    "bit-operand",
  ]);
});

it("keeps partial structural masks on both inputs without declaring either input alone sufficient", async () => {
  const prefix = [0xa5, 2, 0x29, 15, 0x24, 3],
    sample = await scenario([...prefix, 0xd0, 1, 2, 2], choice(prefix)),
    condition = branch(sample);
  expect(condition.predicate).toEqual(zero("retained-expression", null, true));
  expect(
    condition.subjects.map((subject) => [subject.role, subject.mask]),
  ).toEqual([
    ["bit-input", 15],
    ["bit-operand", 15],
  ]);
});

it("suppresses dynamic subjects only when structural bits prove a zero expression", async () => {
  for (const prefix of [
    [0xa9, 0, 0x24, 3],
    [0xa5, 2, 0x29, 0, 0x24, 3],
  ]) {
    const sample = await scenario([...prefix, 0xf0, 1, 2, 2]),
      condition = branch(sample);
    expect(condition.predicate).toEqual(zero("masked-operand", 0, true));
    expect(condition.subjects).toEqual([]);
    expect(bit(sample).cpu_after.z).toBe(true);
  }
  const disjoint = await scenario([
      0xa5, 2, 0x29, 240, 0x85, 4, 0xa5, 3, 0x29, 15, 0x24, 4, 0xf0, 1, 2, 2,
    ]),
    condition = branch(disjoint);
  expect(condition.predicate).toEqual(zero("retained-expression", null, true));
  expect(condition.subjects).toEqual([]);
  expect(bit(disjoint).cpu_after.z).toBe(true);
});

it("keeps an unowned initial A unknown even when its native scalar is known", async () => {
  const prefix = [0x24, 3],
    sample = await scenario([...prefix, 0xd0, 1, 2, 2], {
      ...choice(prefix),
      cpu: { a: 1, sp: 255, c: false, d: false },
    }),
    condition = branch(sample);
  expect(bit(sample).cpu_after.a).toBe(1);
  expect(condition.predicate).toEqual(zero("retained-expression", null, true));
  expect(condition.subjects.map((subject) => subject.role)).toEqual([
    "bit-operand",
  ]);
});

it("keeps the historical A and operand reads after later same-cell stores", async () => {
  const prefix = [0xa5, 2, 0x24, 3, 0x85, 2, 0x85, 3],
    sample = await scenario([...prefix, 0xd0, 1, 2, 2], choice(prefix)),
    producer = bit(sample),
    condition = branch(sample);
  expect(condition.predicate).toEqual(zero("retained-expression", null, true));
  expect(condition.subjects.map((subject) => subject.access_ref)).toEqual([
    "/code_trace/instructions/0/data_reads/0",
    `${ref(producer.index)}/data_reads/0`,
  ]);
  expect(condition.producer_refs).toEqual([ref(producer.index)]);
});

it("retires equal-valued Z writers independently and preserves BIT Z through CLC or CLV", async () => {
  const replaced = await scenario([
    0xa9, 1, 0x85, 3, 0x24, 3, 0xa9, 1, 0xd0, 1, 2, 2,
  ]);
  expect(branch(replaced).predicate).toMatchObject({ expression: "result" });
  expect(branch(replaced).producer_refs).toEqual([ref(3)]);
  for (const opcode of [0x18, 0xb8]) {
    const prefix = [0xa9, 1, 0x24, 3, opcode],
      sample = await scenario([...prefix, 0xd0, 1, 2, 2], choice(prefix));
    expect(branch(sample).predicate).toEqual(zero("masked-operand", 1, true));
    expect(branch(sample).producer_refs).toEqual([ref(bit(sample).index)]);
  }
});

it("does not turn known contradictory branch choices into native or derived BIT facts", async () => {
  const prefix = [0xa9, 0, 0x24, 3],
    sample = await scenario([...prefix, 0xd0, 1, 2, 2], choice(prefix, true));
  expect(bit(sample).cpu_after.z).toBe(true);
  expect(sample.trace.branch_choices_used).toBe(0);
  expect(branch(sample)).toMatchObject({
    value: true,
    outcome_basis: "source-condition",
  });
  expect(branch(sample).predicate).toEqual(zero("masked-operand", 0, true));
});

it("adds no BIT register read/result nodes, effects or operation roots and rejects new proof allocation safely", async () => {
  const sample = await scenario([0xa9, 1, 0x85, 3, 0x24, 3, 0xd0, 1, 2, 2]),
    producer = bit(sample),
    before = JSON.stringify(sample.raw);
  expect(
    sample.source.value_provenance?.nodes.filter(
      (node) =>
        node.point_id === `nes-trace:${producer.index}` &&
        node.kind !== "transport",
    ) ?? [],
  ).toEqual([]);
  const test = sample.source.value_provenance?.memory_tests?.[0];
  expect(test).toMatchObject({
    point_id: `nes-trace:${producer.index}`,
    operator: "BIT",
    width_bits: 8,
    operand_reads: [
      { read_ref: `${ref(producer.index)}/data_reads/0`, byte_position: 0 },
    ],
  });
  expect(sample.source.value_provenance?.conditions).toMatchObject([
    {
      point_id: `nes-trace:${producer.index + 1}`,
      flag: "z",
      memory_test_id: test!.id,
    },
  ]);
  expect(
    sample.report.state_changes.some(
      (effect) => effect.point.id === `nes-trace:${producer.index}`,
    ),
  ).toBe(false);
  for (const selected of [
    "nes-bit-zero-input",
    "nes-bit-zero-condition",
    "nes-bit-zero-predicate-proof",
    "nes-bit-zero-subject",
  ]) {
    const failure = new Error(selected);
    expect(() =>
      adaptNesTraceGameplaySource(sample.raw, {
        reserve(_bytes, phase) {
          if (phase === selected) throw failure;
        },
      }),
    ).toThrow(failure);
    expect(JSON.stringify(sample.raw)).toBe(before);
  }
});

/** The public source schema permits an omitted native RAM witness. This is an
 * adapter-boundary mutation of an otherwise real trace, not native reachability. */
function withoutWriterWitness(sample: Sample, mnemonic: "BIT" | "LDA") {
  const raw = structuredClone(sample.raw),
    trace = raw.code_trace;
  if (trace.status !== "derived")
    throw new Error("Expected a derived source trace");
  const producer = trace.instructions.find(
      (instruction) => instruction.mnemonic === "BIT",
    )!,
    read = trace.instructions.find(
      (instruction) =>
        instruction.mnemonic === mnemonic &&
        instruction.data_reads.length === 1,
    )!.data_reads[0]!;
  expect(read.ram_origins).toHaveLength(1);
  read.ram_origins = [];
  const parsed = nesCodeTraceReportSchema.parse(raw),
    snapshot = JSON.stringify(parsed),
    source = adaptNesTraceGameplaySource(parsed),
    condition = source.transfers.find(
      (edge) =>
        edge.condition?.flag === "z" &&
        edge.condition.producer_refs.includes(ref(producer.index)),
    )!.condition!;
  expect(JSON.stringify(parsed)).toBe(snapshot);
  for (const pointer of [
    ...condition.producer_refs,
    ...condition.predicate_refs,
    ...condition.subjects.flatMap((subject) => subject.source_refs),
  ])
    resolve(parsed, pointer);
  return { raw: parsed, source, condition, producer };
}

it("does not promote weak RAM fallback expressions into BIT constants without original writer witnesses", async () => {
  const prefix = [0xa9, 1, 0x85, 3, 0xa5, 2, 0x24, 3],
    sample = await scenario([...prefix, 0xd0, 1, 2, 2], choice(prefix)),
    missingB = withoutWriterWitness(sample, "BIT");
  expect(branch(sample).predicate).toEqual(zero("masked-value", 1, true));
  expect(missingB.condition.predicate).toEqual(
    zero("retained-expression", null, true),
  );
  expect(missingB.condition.subjects.map((subject) => subject.role)).toEqual([
    "bit-input",
    "bit-operand",
  ]);
  expect(missingB.producer.cpu_after.z).toBeNull();
  const missingZeroB = withoutWriterWitness(
    await scenario([0xa9, 0, 0x85, 3, 0xa9, 1, 0x24, 3, 0xf0, 1, 2, 2]),
    "BIT",
  );
  expect(missingZeroB.condition.predicate).toEqual(
    zero("masked-operand", 1, true),
  );
  expect(missingZeroB.condition.subjects).toMatchObject([
    { role: "bit-operand", mask: 1 },
  ]);
  for (const [tail, expectedMask] of [
    [[], null],
    [[0xaa, 0x8a], null],
    [[0x0a], 254],
    [[0x4a, 0xa9, 0, 0x6a], 128],
  ] as const) {
    const known = await scenario([
        0xa9,
        0,
        0x85,
        2,
        0xa5,
        2,
        ...tail,
        0x24,
        3,
        0xf0,
        1,
        2,
        2,
      ]),
      missingA = withoutWriterWitness(known, "LDA");
    expect(branch(known).predicate).toEqual(zero("masked-operand", 0, true));
    expect(missingA.condition.predicate).toEqual(
      zero("retained-expression", null, true),
    );
    expect(missingA.condition.subjects).toContainEqual(
      expect.objectContaining({
        role: "bit-operand",
        access_ref: `${ref(missingA.producer.index)}/data_reads/0`,
        mask: expectedMask,
      }),
    );
    expect(missingA.producer.cpu_after.a).toBe(0);
    expect(missingA.producer.cpu_after.z).toBe(true);
  }
});

it("retains independently qualified literal annihilators after a weak RAM read", async () => {
  for (const [opcode, value, mask] of [
    [0x29, 0, 0],
    [0x09, 255, 255],
  ] as const) {
    const prefix = [0xa9, 0, 0x85, 2, 0xa5, 2, opcode, value, 0x24, 3],
      sample = await scenario([...prefix, 0xf0, 1, 2, 2], choice(prefix, true)),
      missingA = withoutWriterWitness(sample, "LDA");
    expect(missingA.condition.predicate).toEqual(
      zero("masked-operand", mask, true),
    );
    if (mask === 0) expect(missingA.condition.subjects).toEqual([]);
    else
      expect(missingA.condition.subjects).toMatchObject([
        { role: "bit-operand", mask: null },
      ]);
  }
});
