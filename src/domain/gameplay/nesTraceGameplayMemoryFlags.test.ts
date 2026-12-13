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
    path = "/synthetic/nes-memory-flags.nes",
    derived = await deriveNesFixtureTrace(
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
        "Authored conditional native trace, not observed play or verified game meaning.",
      ],
    }),
    original = JSON.stringify(raw),
    source = adaptNesTraceGameplaySource(raw),
    report = projectCartridgeGameplay(source, `ev_${"b".repeat(64)}`);
  expect(JSON.stringify(raw)).toBe(original);
  for (const fact of source.state_change_facts ?? []) {
    for (const pointer of fact.source_refs) resolve(raw, pointer);
    for (const native of Object.values(fact.flags_after ?? {})) {
      expect(resolve(raw, native.source_ref)).toBe(native.value);
      expect(fact.source_refs).toContain(native.source_ref);
    }
  }
  for (const transfer of source.transfers) {
    const condition = transfer.condition;
    if (condition === null) continue;
    for (const pointer of [
      ...condition.producer_refs,
      ...condition.predicate_refs,
      ...(condition.memory_result?.source_refs ?? []),
      ...(condition.memory_result?.result_write_refs ?? []),
    ])
      resolve(raw, pointer);
  }
  return { raw, source, report, ...derived, entry: rom.entry };
}
type Sample = Awaited<ReturnType<typeof scenario>>;
function memory(sample: Sample, operator: string) {
  const instruction = sample.trace.instructions.find(
    (instruction) =>
      instruction.mnemonic === operator &&
      instruction.addressing_mode !== "acc",
  );
  if (instruction === undefined)
    throw new Error(`Missing actual memory ${operator}`);
  const fact = sample.source.state_change_facts!.find(
    (fact) => fact.point_id === `nes-trace:${instruction.index}`,
  )!;
  expect(fact).toBeDefined();
  return { instruction, fact };
}
function branch(sample: Sample, mnemonic?: string) {
  const transfer = sample.source.transfers.find(
    (transfer) =>
      transfer.condition !== null &&
      (mnemonic === undefined ||
        sample.source.nodes.find((node) => node.point.id === transfer.from)
          ?.point.mnemonic === mnemonic),
  );
  if (transfer?.condition == null)
    throw new Error(`Missing original branch ${mnemonic ?? ""}`);
  return transfer.condition;
}

it.each([
  {
    operator: "INC",
    opcode: 0xe6,
    before: 255,
    after: 0,
    branch: 0xf0,
    flag: "z",
    value: true,
    carry: false,
  },
  {
    operator: "DEC",
    opcode: 0xc6,
    before: 0,
    after: 255,
    branch: 0x30,
    flag: "n",
    value: true,
    carry: false,
  },
  {
    operator: "ASL",
    opcode: 0x06,
    before: 128,
    after: 0,
    branch: 0xb0,
    flag: "c",
    value: true,
    carry: false,
  },
  {
    operator: "LSR",
    opcode: 0x46,
    before: 1,
    after: 0,
    branch: 0xf0,
    flag: "z",
    value: true,
    carry: false,
  },
  {
    operator: "ROL",
    opcode: 0x26,
    before: 128,
    after: 0,
    branch: 0xb0,
    flag: "c",
    value: true,
    carry: false,
  },
  {
    operator: "ROR",
    opcode: 0x66,
    before: 1,
    after: 128,
    branch: 0x30,
    flag: "n",
    value: true,
    carry: true,
  },
] as const)(
  "binds $operator direct $flag to the actual result write rather than its dummy or accumulator",
  async ({
    operator,
    opcode,
    before,
    after,
    branch: opcodeBranch,
    flag,
    value,
    carry,
  }) => {
    const sample = await scenario(
        [0xa9, before, 0x85, 2, opcode, 2, opcodeBranch, 1, 2, 2],
        { cpu: { sp: 255, c: carry, d: false } },
      ),
      { instruction, fact } = memory(sample, operator),
      condition = branch(sample),
      prefix = ref(instruction.index),
      expected = [`${prefix}/writes/1`];
    expect(instruction.writes.map((write) => write.value)).toEqual([
      before,
      after,
    ]);
    expect(instruction.cpu_after.a).toBe(before);
    expect(fact.writes).toEqual([
      {
        write_ref: `${prefix}/writes/0`,
        byte_position: 0,
        phase: "rmw-dummy",
        certainty: "definite",
      },
      {
        write_ref: `${prefix}/writes/1`,
        byte_position: 0,
        phase: "rmw-result",
        certainty: "definite",
      },
    ]);
    expect(Object.keys(fact.flags_after!).sort()).toEqual(
      operator === "INC" || operator === "DEC" ? ["n", "z"] : ["c", "n", "z"],
    );
    expect(condition).toMatchObject({
      flag,
      value,
      subjects: [],
      memory_result: {
        qualification: "conditional-trace-memory-result",
        effect_point_id: fact.point_id,
        result_write_refs: expected,
      },
    });
    expect(condition.predicate).toEqual(
      flag === "c"
        ? {
            kind: "shift-carry",
            width_bits: 8,
            operator,
            is_set: value,
          }
        : flag === "n"
          ? {
              kind: "bit-test",
              width_bits: 8,
              expression: "result",
              bit_index: 7,
              is_set: value,
            }
          : {
              kind: "zero-test",
              width_bits: 8,
              operation_width_bits: 8,
              expression: "result",
              mask: null,
              equals_zero: value,
            },
    );
    expect(condition.producer_refs).toEqual([prefix]);
    expect(condition.predicate_refs).toContain(`${prefix}/cpu_after/${flag}`);
    expect(condition.memory_result!.source_refs).toContain(
      `${prefix}/cpu_after/${flag}`,
    );
    expect(condition.memory_result!.result_write_refs).not.toContain(
      `${prefix}/writes/0`,
    );
    expect(
      sample.source.value_provenance?.nodes.filter(
        (node) => node.point_id === fact.point_id && node.kind === "unary",
      ) ?? [],
    ).toEqual([]);
    expect(
      sample.source.value_provenance?.conditions?.filter(
        (root) =>
          root.point_id ===
          sample.source.transfers.find(
            (transfer) => transfer.condition === condition,
          )!.from,
      ) ?? [],
    ).toEqual([]);
    expect(
      sample.report.state_changes.find(
        (change) => change.point.id === fact.point_id,
      )?.flags_after,
    ).toEqual(fact.flags_after);
  },
);

it("retains partial rotate outputs and original unknown flags without taking a caller choice as a native fact", async () => {
  const partial = await scenario([0xa9, 128, 0x85, 2, 0x26, 2, 0xb0, 1, 2, 2], {
      cpu: { sp: 255, c: null, d: false },
    }),
    rotated = memory(partial, "ROL"),
    condition = branch(partial);
  expect(rotated.instruction.writes[1]!.value).toBeNull();
  expect(rotated.fact.flags_after).toMatchObject({
    c: { value: true },
    z: { value: null },
    n: { value: false },
  });
  expect(condition.predicate).toEqual({
    kind: "shift-carry",
    width_bits: 8,
    operator: "ROL",
    is_set: true,
  });
  expect(condition.memory_result?.result_write_refs).toEqual([
    `${ref(rotated.instruction.index)}/writes/1`,
  ]);
  const { entry } = nesPpuFixture([]),
    unknown = await scenario([0xe6, 2, 0xd0, 1, 2, 2], {
      branch_choices: [{ address: entry + 2, taken: false }],
    }),
    changed = memory(unknown, "INC"),
    assumed = branch(unknown);
  expect(changed.fact.flags_after).toMatchObject({
    z: { value: null },
    n: { value: null },
  });
  expect(assumed).toMatchObject({
    flag: "z",
    value: true,
    outcome_basis: "caller-branch-choice",
  });
  expect(assumed.memory_result!.source_refs).toContain(
    `${ref(unknown.trace.instructions.find((instruction) => instruction.mnemonic === "BNE")!.index)}/branch_assumption`,
  );
});

it("uses actual canonical RAM and exact indexed semantic reads while keeping the final write identity", async () => {
  for (const program of [
    [0xa9, 255, 0x8d, 2, 8, 0xee, 2, 8, 0xf0, 1, 2, 2],
    [0xa2, 1, 0xa9, 255, 0x95, 1, 0xf6, 1, 0xf0, 1, 2, 2],
  ]) {
    const sample = await scenario(program),
      { instruction, fact } = memory(sample, "INC"),
      condition = branch(sample),
      effect = sample.report.state_changes.find(
        (effect) => effect.point.id === fact.point_id,
      )!;
    expect(effect.writes.map((write) => write.address)).toEqual([2, 2]);
    expect(fact.operand_reads).toEqual([
      { read_ref: `${ref(instruction.index)}/data_reads/0`, byte_position: 0 },
    ]);
    expect(condition.memory_result!.result_write_refs).toEqual([
      `${ref(instruction.index)}/writes/1`,
    ]);
  }
});

it("retires the old register operation in favor of a same-valued memory RMW writer", async () => {
  const sample = await scenario([
      0xa9, 128, 0x0a, 0x85, 2, 0x46, 2, 0x90, 1, 2, 2,
    ]),
    { instruction, fact } = memory(sample, "LSR"),
    condition = branch(sample);
  expect(instruction.writes.map((write) => write.value)).toEqual([0, 0]);
  expect(condition.predicate).toEqual({
    kind: "shift-carry",
    width_bits: 8,
    operator: "LSR",
    is_set: false,
  });
  expect(condition.memory_result!.effect_point_id).toBe(fact.point_id);
  expect(condition.producer_refs).not.toContain(
    ref(
      sample.trace.instructions.find(
        (instruction) => instruction.mnemonic === "ASL",
      )!.index,
    ),
  );
  expect(sample.source.value_provenance?.conditions ?? []).toEqual([]);
});

it("retires only flags actually written later and never publishes memory overflow or INC carry", async () => {
  const replacement = await scenario([
    0xa9, 255, 0x85, 2, 0xe6, 2, 0xa9, 0, 0xf0, 1, 2, 2,
  ]);
  expect(branch(replacement).memory_result).toBeUndefined();
  expect(branch(replacement).producer_refs).toEqual([ref(3)]);
  for (const [tail, test] of [
    [[0x18], 0xf0],
    [[0xb8], 0xb0],
    [[0xa9, 0], 0xb0],
  ] as const) {
    const sample = await scenario([
      0xa9,
      1,
      0x85,
      2,
      0x46,
      2,
      ...tail,
      test,
      1,
      2,
      2,
    ]);
    expect(branch(sample).memory_result!.effect_point_id).toBe(
      memory(sample, "LSR").fact.point_id,
    );
  }
  const carry = await scenario([
    0x38, 0xa9, 255, 0x85, 2, 0xe6, 2, 0xb0, 1, 2, 2,
  ]);
  expect(branch(carry).memory_result).toBeUndefined();
  expect(memory(carry, "INC").fact.flags_after).not.toHaveProperty("c");
  const overflow = await scenario([
    0xa9, 255, 0x85, 2, 0xa9, 127, 0x18, 0x69, 1, 0xe6, 2, 0x70, 1, 2, 2,
  ]);
  expect(branch(overflow)).toMatchObject({
    predicate: { kind: "arithmetic-flag", operator: "ADC", flag: "v" },
  });
  expect(branch(overflow).memory_result).toBeUndefined();
  expect(memory(overflow, "INC").fact.flags_after).not.toHaveProperty("v");
});

it("keeps the tested historical result even if a later same-cell store changes RAM without changing flags", async () => {
  const sample = await scenario([
      0xa9, 255, 0x85, 2, 0xe6, 2, 0x85, 2, 0xf0, 1, 2, 2,
    ]),
    { instruction, fact } = memory(sample, "INC"),
    condition = branch(sample),
    replacement = sample.trace.instructions
      .filter((instruction) => instruction.mnemonic === "STA")
      .at(-1)!;
  expect(replacement.writes[0]!.value).toBe(255);
  expect(condition.memory_result!.effect_point_id).toBe(fact.point_id);
  expect(condition.memory_result!.result_write_refs).toEqual([
    `${ref(instruction.index)}/writes/1`,
  ]);
  expect(condition.memory_result!.result_write_refs).not.toContain(
    `${ref(replacement.index)}/writes/0`,
  );
});

it("cuts direct memory conditions after ordinary branches, real returns and an actual OAM DMA phase", async () => {
  const twice = await scenario([
    0xa9, 255, 0x85, 2, 0xe6, 2, 0xf0, 1, 2, 0x30, 1, 2, 2,
  ]);
  expect(branch(twice, "BEQ").memory_result).toBeDefined();
  expect(branch(twice, "BMI").memory_result).toBeUndefined();
  const { entry } = nesPpuFixture([]),
    target = entry + 13,
    called = await scenario([
      0xa9,
      255,
      0x85,
      2,
      0xe6,
      2,
      0x20,
      target & 255,
      target >>> 8,
      0xf0,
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
  expect(branch(called).memory_result).toBeUndefined();
  const phased = await scenario(
    [0xa9, 255, 0x85, 2, 0xa9, 0, 0xe6, 2, 0x8d, 0x14, 0x40, 0xf0, 1, 2, 2],
    {
      initial_ppu: nesPpuFixtureState({ oam: nesPpuFixtureOam() }),
    },
  );
  expect(
    phased.trace.instructions.some(
      (instruction) => "oam_dma_reads" in instruction,
    ),
  ).toBe(true);
  expect(branch(phased).memory_result).toBeUndefined();
  expect(memory(phased, "INC").fact.flags_after).toBeDefined();
});

it("does not interpret unofficial composite operations or non-RAM writes as official memory results", async () => {
  const unofficial = await scenario([0xa9, 1, 0x85, 2, 0xc7, 2, 0xb0, 1, 2, 2]);
  expect(memory(unofficial, "DCP").fact.flags_after).toBeUndefined();
  expect(branch(unofficial).memory_result).toBeUndefined();
  const rom = await scenario([0xee, 0, 0x80, 0x30, 1, 2, 2]);
  expect(rom.source.state_change_facts ?? []).toEqual([]);
  expect(branch(rom).memory_result).toBeUndefined();
});

it.each(["opcode", "missing-result"] as const)(
  "leaves a %s-corrupted RMW record unqualified instead of promoting an incomplete event",
  async (kind) => {
    const sample = await scenario([0xa9, 255, 0x85, 2, 0xe6, 2, 0xf0, 1, 2, 2]),
      raw = structuredClone(sample.raw);
    if (raw.code_trace.status !== "derived")
      throw new Error("Missing native trace");
    const instruction = raw.code_trace.instructions.find(
        (instruction) => instruction.mnemonic === "INC",
      )!,
      flags = JSON.stringify(instruction.cpu_after);
    if (kind === "opcode") instruction.bytes_hex = "e6";
    else instruction.writes.pop();
    const source = adaptNesTraceGameplaySource(
        nesCodeTraceReportSchema.parse(raw),
      ),
      fact = source.state_change_facts!.find(
        (fact) => fact.point_id === `nes-trace:${instruction.index}`,
      )!;
    expect(fact.flags_after).toBeUndefined();
    expect(
      source.transfers.find((transfer) => transfer.condition !== null)!
        .condition!.memory_result,
    ).toBeUndefined();
    expect(JSON.stringify(instruction.cpu_after)).toBe(flags);
    projectCartridgeGameplay(source, `ev_${"b".repeat(64)}`);
  },
);

it("refuses native flag and binding growth before retaining new representations without mutating source evidence", async () => {
  const sample = await scenario([0xa9, 255, 0x85, 2, 0xe6, 2, 0xf0, 1, 2, 2]),
    original = JSON.stringify(sample.raw);
  for (const selected of [
    "nes-memory-result-native-flags",
    "gameplay-memory-result-flags",
    "nes-memory-result-flag-owner",
    "nes-memory-result-condition",
    "gameplay-memory-result-binding",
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
