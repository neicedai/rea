import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import {
  nesPpuFixture,
  nesPpuFixtureOam,
  nesPpuFixtureState,
} from "../nesPpu.fixture.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";

const ref = (index: number) => `/code_trace/instructions/${index}`;
const prefix = (value: number) => [0xa9, value, 0x85, 2, 0xa9, 1, 0x24, 2];
function resolve(raw: unknown, pointer: string): unknown {
  let value: unknown = raw;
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
) {
  const rom = nesPpuFixture([...program, 2]),
    path = "/synthetic/nes-bit-flags.nes",
    derived = await deriveNesFixtureTrace(
      rom.bytes,
      rom.bytes.subarray(rom.prgOffset, rom.chrOffset),
      {
        path,
        initial: { mapper: 0 },
        cpu: { a: 1, sp: 255, c: false, d: false },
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
        "Authored conditional native BIT source, not observed play or verified game meaning.",
      ],
    }),
    before = JSON.stringify(raw),
    source = adaptNesTraceGameplaySource(raw),
    report = projectCartridgeGameplay(source, `ev_${"b".repeat(64)}`);
  expect(JSON.stringify(raw)).toBe(before);
  for (const edge of source.transfers) {
    const condition = edge.condition;
    if (condition === null) continue;
    for (const pointer of [
      ...condition.producer_refs,
      ...condition.predicate_refs,
      ...condition.subjects.flatMap((subject) => subject.source_refs),
    ])
      resolve(raw, pointer);
  }
  return { raw, source, report, ...derived, entry: rom.entry };
}
type Sample = Awaited<ReturnType<typeof scenario>>;
function bit(sample: Sample) {
  const instruction = sample.trace.instructions.find(
    (instruction) => instruction.mnemonic === "BIT",
  );
  if (instruction === undefined) throw new Error("Missing actual native BIT");
  return instruction;
}
function branch(sample: Sample, mnemonic?: string) {
  const edge = sample.source.transfers.find(
    (edge) =>
      edge.condition !== null &&
      (mnemonic === undefined ||
        sample.source.nodes.find((node) => node.point.id === edge.from)?.point
          .mnemonic === mnemonic),
  );
  if (edge?.condition == null) throw new Error("Missing original BIT branch");
  return edge.condition;
}

it.each([
  { input: 128, opcode: 0x30, flag: "n", index: 7, value: true },
  { input: 0, opcode: 0x10, flag: "n", index: 7, value: false },
  { input: 64, opcode: 0x70, flag: "v", index: 6, value: true },
  { input: 0, opcode: 0x50, flag: "v", index: 6, value: false },
] as const)(
  "binds BIT operand bit $index ($flag=$value) to the original read rather than A or a RAM result",
  async ({ input, opcode, flag, index, value }) => {
    const sample = await scenario([...prefix(input), opcode, 1, 2, 2]),
      producer = bit(sample),
      condition = branch(sample),
      read_ref = `${ref(producer.index)}/data_reads/0`;
    expect(producer.data_reads[0]!.value).toBe(input);
    expect(producer.cpu_after.a).toBe(1);
    expect(producer.cpu_after[flag]).toBe(value);
    expect(producer.writes).toEqual([]);
    expect(condition.predicate).toEqual({
      kind: "bit-test",
      width_bits: 8,
      expression: "operand",
      bit_index: index,
      is_set: value,
    });
    expect(condition.producer_refs).toEqual([ref(producer.index)]);
    expect(condition.predicate_refs).toEqual(
      expect.arrayContaining([
        read_ref,
        `${ref(producer.index)}/cpu_after/${flag}`,
      ]),
    );
    expect(condition.subjects).toEqual([
      expect.objectContaining({
        kind: "state-variable",
        space: "nes-ram",
        address: 2,
        access_ref: read_ref,
        at_point_id: `nes-trace:${producer.index}`,
        role: "bit-operand",
        relation: "actual-read",
        byte_position: 0,
        mask: 1 << index,
      }),
    ]);
    expect(condition.memory_result).toBeUndefined();
    expect(
      sample.report.state_changes.some(
        (change) => change.point.id === `nes-trace:${producer.index}`,
      ),
    ).toBe(false);
    expect(
      sample.source.value_provenance?.nodes.filter(
        (node) =>
          node.point_id === `nes-trace:${producer.index}` &&
          node.kind !== "transport",
      ) ?? [],
    ).toEqual([]);
    expect(sample.source.value_provenance?.conditions ?? []).toEqual([]);
  },
);

it.each([
  { input: 128, opcode: 0x30, flag: "n" },
  { input: 64, opcode: 0x70, flag: "v" },
] as const)(
  "keeps historical BIT $flag after a later same-cell store without reloading the new value",
  async ({ input, opcode, flag }) => {
    const sample = await scenario([...prefix(input), 0x85, 2, opcode, 1, 2, 2]),
      producer = bit(sample),
      condition = branch(sample),
      later = sample.trace.instructions
        .filter((instruction) => instruction.mnemonic === "STA")
        .at(-1)!;
    expect(later.writes[0]!.value).toBe(1);
    expect(condition.producer_refs).toEqual([ref(producer.index)]);
    expect(condition.subjects[0]!.access_ref).toBe(
      `${ref(producer.index)}/data_reads/0`,
    );
    expect(condition.predicate_refs).toContain(
      `${ref(producer.index)}/cpu_after/${flag}`,
    );
    expect(sample.source.memory_flows).toContainEqual(
      expect.objectContaining({
        write_ref: "/code_trace/instructions/1/writes/0",
        read_ref: `${ref(producer.index)}/data_reads/0`,
      }),
    );
    expect(
      condition.subjects.flatMap((subject) => subject.source_refs),
    ).not.toContain(`${ref(later.index)}/writes/0`);
  },
);

it("retires an equal-valued old BIT on a second actual read instead of matching addresses or flag values", async () => {
  const sample = await scenario([
      0xa9, 128, 0x85, 2, 0x85, 3, 0x24, 2, 0x24, 3, 0x30, 1, 2, 2,
    ]),
    producers = sample.trace.instructions.filter(
      (instruction) => instruction.mnemonic === "BIT",
    ),
    condition = branch(sample);
  expect(producers.map((instruction) => instruction.cpu_after.n)).toEqual([
    true,
    true,
  ]);
  expect(condition.producer_refs).toEqual([ref(producers[1]!.index)]);
  expect(condition.subjects).toMatchObject([
    {
      address: 3,
      access_ref: `${ref(producers[1]!.index)}/data_reads/0`,
      mask: 128,
    },
  ]);
  expect(condition.predicate_refs).not.toContain(
    `${ref(producers[0]!.index)}/cpu_after/n`,
  );
});

it("retires N or V only on its actual writer, including equal-valued replacement flags", async () => {
  const replaced = await scenario([...prefix(128), 0xa9, 128, 0x30, 1, 2, 2]);
  expect(branch(replaced).predicate).toMatchObject({
    kind: "bit-test",
    expression: "result",
    bit_index: 7,
  });
  expect(branch(replaced).producer_refs).toEqual([
    ref(
      replaced.trace.instructions.findLast(
        (instruction) => instruction.mnemonic === "LDA",
      )!.index,
    ),
  ]);
  const cleared = await scenario([...prefix(64), 0xb8, 0x50, 1, 2, 2]);
  expect(branch(cleared)).toMatchObject({
    predicate: null,
    producer_refs: [],
    subjects: [],
  });
  for (const [input, tail, opcode, flag] of [
    [64, [0xa9, 0], 0x70, "v"],
    [128, [0xb8], 0x30, "n"],
  ] as const) {
    const sample = await scenario([...prefix(input), ...tail, opcode, 1, 2, 2]);
    expect(branch(sample).producer_refs).toEqual([ref(bit(sample).index)]);
    expect(branch(sample).flag).toBe(flag);
    expect(branch(sample).predicate).toMatchObject({ expression: "operand" });
  }
});

it("keeps C owned by the original register or memory shift while BIT Z tests its fixed A mask", async () => {
  const register = await scenario([
      0xa9, 0, 0x85, 2, 0xa9, 128, 0x0a, 0x24, 2, 0xb0, 1, 2, 2,
    ]),
    shift = register.trace.instructions.find(
      (instruction) => instruction.mnemonic === "ASL",
    )!;
  expect(branch(register).predicate).toEqual({
    kind: "shift-carry",
    width_bits: 8,
    operator: "ASL",
    is_set: true,
  });
  expect(branch(register).producer_refs).toEqual([ref(shift.index)]);
  const memory = await scenario([
      0xa9, 0, 0x85, 3, 0xa9, 1, 0x85, 2, 0x46, 2, 0x24, 3, 0xb0, 1, 2, 2,
    ]),
    memoryShift = memory.trace.instructions.find(
      (instruction) => instruction.mnemonic === "LSR",
    )!;
  expect(branch(memory).memory_result!.effect_point_id).toBe(
    `nes-trace:${memoryShift.index}`,
  );
  expect(branch(memory).producer_refs).toEqual([ref(memoryShift.index)]);
  const zero = await scenario([0xa9, 1, 0x85, 2, 0x24, 2, 0xd0, 1, 2, 2]);
  expect(branch(zero)).toMatchObject({
    flag: "z",
    value: false,
    predicate: {
      kind: "zero-test",
      width_bits: 8,
      operation_width_bits: 8,
      expression: "masked-operand",
      mask: 1,
      equals_zero: false,
    },
    producer_refs: [ref(bit(zero).index)],
    subjects: [
      expect.objectContaining({
        role: "bit-operand",
        access_ref: `${ref(bit(zero).index)}/data_reads/0`,
        mask: 1,
      }),
    ],
  });
  const zeroTest = zero.source.value_provenance?.memory_tests?.[0];
  expect(zeroTest).toMatchObject({
    point_id: `nes-trace:${bit(zero).index}`,
    operator: "BIT",
    width_bits: 8,
    operand_reads: [
      { read_ref: `${ref(bit(zero).index)}/data_reads/0`, byte_position: 0 },
    ],
  });
  expect(zero.source.value_provenance?.conditions).toMatchObject([
    {
      point_id: `nes-trace:${bit(zero).index + 1}`,
      flag: "z",
      memory_test_id: zeroTest!.id,
    },
  ]);
});

it.each([
  { opcode: 0x30, flag: "n", index: 7 },
  { opcode: 0x70, flag: "v", index: 6 },
] as const)(
  "keeps native unknown BIT $flag distinct from an explicit branch choice",
  async ({ opcode, flag, index }) => {
    const { entry } = nesPpuFixture([]),
      sample = await scenario([0x24, 2, opcode, 1, 2, 2], {
        branch_choices: [{ address: entry + 2, taken: false }],
      }),
      producer = bit(sample),
      condition = branch(sample);
    expect(producer.data_reads[0]!.value).toBeNull();
    expect(producer.cpu_after[flag]).toBeNull();
    expect(condition).toMatchObject({
      flag,
      value: false,
      outcome_basis: "caller-branch-choice",
      predicate: {
        kind: "bit-test",
        width_bits: 8,
        expression: "operand",
        bit_index: index,
        is_set: false,
      },
    });
    expect(condition.predicate_refs).toContain(
      `${ref(producer.index)}/cpu_after/${flag}`,
    );
    expect(condition.predicate_refs).toContain(
      `${ref(sample.trace.instructions.find((instruction) => instruction.mnemonic !== "BIT")!.index)}/branch_assumption`,
    );
    expect(condition.subjects[0]!.mask).toBe(1 << index);
  },
);

it("preserves a partial operand's known N and unknown V independently", async () => {
  const { entry } = nesPpuFixture([]),
    sample = await scenario(
      [0xa5, 2, 0x29, 64, 0x85, 3, 0xa9, 1, 0x24, 3, 0x70, 1, 2, 2],
      { branch_choices: [{ address: entry + 10, taken: false }] },
    ),
    producer = bit(sample),
    condition = branch(sample);
  expect(producer.data_reads[0]!.value).toBeNull();
  expect(producer.cpu_after).toMatchObject({ n: false, v: null });
  expect(condition).toMatchObject({
    flag: "v",
    value: false,
    outcome_basis: "caller-branch-choice",
  });
  expect(condition.subjects).toMatchObject([
    { address: 3, mask: 64, role: "bit-operand" },
  ]);
});

it("cuts BIT identity at ordinary branches, real calls, execution phases and an unexamined prefix", async () => {
  const branched = await scenario([...prefix(192), 0x30, 1, 2, 0x70, 1, 2, 2]);
  expect(branch(branched, "BMI").predicate).toMatchObject({
    expression: "operand",
  });
  expect(branch(branched, "BVS")).toMatchObject({
    predicate: null,
    producer_refs: [],
  });
  const { entry } = nesPpuFixture([]),
    target = entry + 15,
    called = await scenario([
      ...prefix(128),
      0x20,
      target & 255,
      target >>> 8,
      0x30,
      1,
      2,
      2,
      0x60,
    ]);
  expect(
    called.trace.instructions.some(
      (instruction) => instruction.mnemonic === "RTS",
    ),
  ).toBe(true);
  expect(branch(called)).toMatchObject({ predicate: null, producer_refs: [] });
  const phased = await scenario(
    [0xa9, 128, 0x85, 2, 0xa9, 0, 0x24, 2, 0x8d, 0x14, 0x40, 0x30, 1, 2, 2],
    { initial_ppu: nesPpuFixtureState({ oam: nesPpuFixtureOam() }) },
  );
  expect(
    phased.trace.instructions.some(
      (instruction) => "oam_dma_reads" in instruction,
    ),
  ).toBe(true);
  expect(branch(phased)).toMatchObject({ predicate: null, producer_refs: [] });
  const stopped = await scenario([...prefix(128), 0x30, 1, 2, 2], {
    max_instructions: 4,
  });
  expect(stopped.trace.stop.reason).toBe("instruction-budget");
  expect(stopped.trace.instructions.at(-1)!.mnemonic).toBe("BIT");
  expect(
    stopped.source.transfers.every((transfer) => transfer.condition === null),
  ).toBe(true);
  const frontier = await scenario([0x24, 2, 0x30, 1, 2, 2]);
  expect(frontier.trace.stop.reason).toBe("unknown-branch");
  expect(frontier.trace.instructions.at(-1)!.mnemonic).toBe("BIT");
  expect(
    frontier.source.transfers.every((edge) => edge.condition === null),
  ).toBe(true);
  const rooted = await scenario([0x30, 1, 2, 2], {
    cpu: { sp: 255, n: true, c: false, d: false },
  });
  expect(branch(rooted)).toMatchObject({ predicate: null, producer_refs: [] });
});

it("keeps canonical RAM, controller reads and ROM reads in their actual source categories", async () => {
  const mirrored = await scenario([
    0xa9, 128, 0x8d, 2, 8, 0x2c, 2, 8, 0x30, 1, 2, 2,
  ]);
  expect(bit(mirrored).data_reads[0]!.address).toBe(0x802);
  expect(branch(mirrored).subjects).toMatchObject([
    { kind: "state-variable", space: "nes-ram", address: 2, mask: 128 },
  ]);
  const { entry } = nesPpuFixture([]),
    io = await scenario([0x2c, 0x16, 0x40, 0x10, 1, 2, 2], {
      initial_controllers: {
        model: "standard-controllers",
        strobe: true,
        buttons: [null, null],
        dma_reads: "absent",
        oam_dma_pending: { status: "none" },
      },
      branch_choices: [{ address: entry + 3, taken: true }],
    });
  expect(branch(io).subjects).toMatchObject([
    {
      kind: "input-read",
      access_ref: `${ref(bit(io).index)}/data_reads/0`,
      mask: 128,
      role: "bit-operand",
      relation: "actual-read",
    },
  ]);
  const rom = await scenario([0x2c, entry & 255, entry >>> 8, 0x50, 1, 2, 2]);
  expect(branch(rom).predicate).toMatchObject({
    kind: "bit-test",
    expression: "operand",
    bit_index: 6,
    is_set: false,
  });
  expect(branch(rom).subjects).toEqual([]);
  expect(branch(rom).predicate_refs).toContain(
    `${ref(bit(rom).index)}/data_reads/0`,
  );
});

it.each(["opcode", "multiple-reads"] as const)(
  "does not authenticate a %s-corrupted BIT record as a new operand source",
  async (kind) => {
    const sample = await scenario([...prefix(128), 0x30, 1, 2, 2]),
      raw = structuredClone(sample.raw);
    if (raw.code_trace.status !== "derived")
      throw new Error("Missing native trace");
    const producer = raw.code_trace.instructions.find(
        (instruction) => instruction.mnemonic === "BIT",
      )!,
      native = JSON.stringify(producer.cpu_after);
    if (kind === "opcode") producer.bytes_hex = "24";
    else producer.data_reads.push({ ...producer.data_reads[0]! });
    const source = adaptNesTraceGameplaySource(
      nesCodeTraceReportSchema.parse(raw),
    );
    expect(
      source.transfers.find((edge) => edge.condition !== null)!.condition,
    ).toMatchObject({ predicate: null, producer_refs: [], subjects: [] });
    expect(JSON.stringify(producer.cpu_after)).toBe(native);
  },
);

it("preflights flag-owner, condition and operand projection allocations without mutating the source", async () => {
  const sample = await scenario([...prefix(128), 0x30, 1, 2, 2]),
    original = JSON.stringify(sample.raw);
  for (const selected of [
    "nes-bit-operand-flag-owner",
    "nes-bit-operand-condition",
    "nes-bit-operand-predicate-proof",
    "nes-bit-operand-subject",
  ]) {
    const failure = new Error(selected);
    expect(() =>
      adaptNesTraceGameplaySource(sample.raw, {
        reserve(_bytes, phase) {
          if (phase === selected) throw failure;
        },
      }),
    ).toThrow(failure);
    expect(JSON.stringify(sample.raw)).toBe(original);
  }
});
