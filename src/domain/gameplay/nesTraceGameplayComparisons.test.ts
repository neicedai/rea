import { expect, it } from "vitest";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import {
  nesPpuFixture,
  nesPpuFixtureOam,
  nesPpuFixtureState,
} from "../nesPpu.fixture.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import {
  scenario,
  comparison,
  branch,
  ancestry,
} from "./nesTraceGameplayComparisons.fixture.js";

const prefix = [0xe6, 0, 0xa5, 0, 0x18, 0x69, 1, 0xc9, 4];
it.each([
  {
    operator: "CMP",
    register: "a",
    middle: [0xa5, 0, 0x18, 0x69, 1],
    opcode: 0xc9,
    threshold: 4,
    kind: "arithmetic",
  },
  {
    operator: "CMP",
    register: "a",
    middle: [0xa5, 0, 0x0a],
    opcode: 0xc9,
    threshold: 6,
    kind: "unary",
  },
  {
    operator: "CPX",
    register: "x",
    middle: [0xa6, 0, 0xe8],
    opcode: 0xe0,
    threshold: 4,
    kind: "unary",
  },
  {
    operator: "CPY",
    register: "y",
    middle: [0xa4, 0, 0xc8],
    opcode: 0xc0,
    threshold: 4,
    kind: "unary",
  },
] as const)(
  "retains no-store INC/read/$operator operands and its exact native flag root",
  async (test) => {
    const sample = await scenario([
        0xe6,
        0,
        ...test.middle,
        test.opcode,
        test.threshold,
        0xb0,
        1,
        2,
        2,
      ]),
      record = comparison(sample);
    const transfer = branch(sample),
      compare = sample.trace.instructions.find(
        (instruction) => instruction.mnemonic === test.operator,
      )!;
    expect(record).toMatchObject({
      operator: test.operator,
      register: test.register,
      model: "nes-2a03",
      width_bits: 8,
      before: [{ value: test.threshold }],
      operand: [{ value: test.threshold }],
      flags_after: {
        c: { value: true },
        z: { value: true },
        n: { value: false },
      },
    });
    expect(record).not.toHaveProperty("result");
    expect(
      sample.values!.nodes.some(
        (node) => node.point_id === record.point_id && node.kind !== "constant",
      ),
    ).toBe(false);
    expect(sample.values!.stores).toEqual([]);
    expect(sample.values!.conditions).toEqual([
      expect.objectContaining({
        point_id: transfer.from,
        flag: "c",
        comparison_id: record.id,
      }),
    ]);
    expect(sample.values!.conditions![0]!.source_refs).toContain(
      record.flags_after.c.source_ref,
    );
    expect(transfer.condition).toMatchObject({
      subjects: [],
      producer_refs: [`/code_trace/instructions/${compare.index}`],
      predicate: {
        kind: "comparison",
        width_bits: 8,
        operator: "unsigned-ge",
        operand: {
          origin: "immediate",
          known_mask: 255,
          value: test.threshold,
        },
      },
    });
    expect(
      ancestry(sample, record.left[0]).some((node) => node.kind === test.kind),
    ).toBe(true);
    expect(ancestry(sample, record.left[0])).toContainEqual(
      expect.objectContaining({
        kind: "read",
        read_ref: "/code_trace/instructions/1/data_reads/0",
      }),
    );
    expect(sample.source.memory_flows).toContainEqual(
      expect.objectContaining({
        read_ref: "/code_trace/instructions/1/data_reads/0",
        write_point_id: "nes-trace:0",
      }),
    );
  },
);

it("retains distinct actual left and memory RHS reads with their independently identified RMW writers", async () => {
  const sample = await scenario([
      0xe6, 0, 0xa5, 0, 0x18, 0x69, 1, 0xe6, 1, 0xc5, 1, 0xb0, 1, 2, 2,
    ]),
    record = comparison(sample);
  expect(record).toMatchObject({
    before: [{ value: 4 }],
    operand: [{ value: 5 }],
    flags_after: { c: { value: false } },
  });
  expect(ancestry(sample, record.right[0])).toEqual([
    expect.objectContaining({
      kind: "read",
      read_ref: "/code_trace/instructions/5/data_reads/0",
    }),
  ]);
  expect(sample.source.memory_flows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        read_ref: "/code_trace/instructions/1/data_reads/0",
        write_point_id: "nes-trace:0",
      }),
      expect.objectContaining({
        read_ref: "/code_trace/instructions/5/data_reads/0",
        write_point_id: "nes-trace:4",
      }),
    ]),
  );
  expect(branch(sample).condition!.subjects).toEqual([
    expect.objectContaining({
      role: "rhs",
      access_ref: "/code_trace/instructions/5/data_reads/0",
    }),
  ]);
  expect(branch(sample).condition!.predicate).toMatchObject({
    kind: "comparison",
    operator: "unsigned-lt",
    operand: { origin: "evaluated-operand", value: 5 },
  });
});

it("retains comparison N as the original wrapped subtraction sign rather than the positive register result bit", async () => {
  const sample = await scenario([...prefix.slice(0, -1), 5, 0x30, 1, 2, 2]),
    record = comparison(sample),
    transfer = branch(sample);
  expect(record.before[0].value).toBe(4);
  expect(record.flags_after.n.value).toBe(true);
  expect(transfer.condition!.predicate).toEqual({
    kind: "wrapped-subtraction-sign",
    width_bits: 8,
    operand: { origin: "immediate", known_mask: 255, value: 5 },
    is_set: true,
  });
  expect(sample.values!.conditions).toMatchObject([
    { comparison_id: record.id, flag: "n" },
  ]);
});

it.each([
  { operator: "CMP", register: "a", opcode: 0xc9 },
  { operator: "CPX", register: "x", opcode: 0xe0 },
  { operator: "CPY", register: "y", opcode: 0xc0 },
] as const)(
  "keeps a first $operator before fact unknown instead of recovering it from unchanged cpu_after",
  async (test) => {
    const sample = await scenario([test.opcode, 4, 0xb0, 1, 2, 2], {
        cpu: { a: 4, x: 4, y: 4, c: false, d: false },
      }),
      record = comparison(sample);
    expect(record.before).toEqual([{ value: null, bits: null }]);
    expect(record.flags_after.c.value).toBe(true);
    expect(ancestry(sample, record.left[0])).toEqual([
      expect.objectContaining({
        kind: "unknown",
        value: { value: null, bits: null },
      }),
    ]);
  },
);

it("preserves native unknown compare flags and partial register facts independently of a caller branch choice", async () => {
  const { entry } = nesPpuFixture([]),
    sample = await scenario(
      [0xad, 0x16, 0x40, 0x29, 1, 0x0a, 0xc9, 2, 0xb0, 1, 2, 2],
      {
        initial_controllers: {
          model: "standard-controllers",
          strobe: true,
          buttons: [null, null],
          dma_reads: "absent",
          oam_dma_pending: { status: "none" },
        },
        branch_choices: [{ address: entry + 8, taken: true }],
      },
    ),
    record = comparison(sample),
    transfer = branch(sample);
  expect(record.before[0].value).toBeNull();
  expect(record.before[0].bits).not.toBeNull();
  expect(sample.trace.instructions[3]!.cpu_after.c).toBeNull();
  expect(record.flags_after.c).toEqual({
    value: null,
    source_ref: "/code_trace/instructions/3/cpu_after/c",
  });
  expect(transfer.condition).toMatchObject({
    value: true,
    outcome_basis: "caller-branch-choice",
    predicate: { kind: "comparison", operator: "unsigned-ge" },
  });
  expect(sample.values!.conditions![0]!.source_refs).toContain(
    "/code_trace/instructions/4/branch_assumption",
  );
  expect(sample.source.input_state_links).toEqual([]);
});

it("retires comparison flags independently on same-value writes while retaining untouched C or Z", async () => {
  const carry = await scenario([...prefix, 0xa9, 4, 0xb0, 1, 2, 2]),
    record = comparison(carry);
  expect(record.before[0].value).toBe(4);
  expect(
    ancestry(carry, record.left[0]).some((node) => node.kind === "arithmetic"),
  ).toBe(true);
  expect(carry.values!.conditions).toMatchObject([
    { flag: "c", comparison_id: record.id },
  ]);
  const zero = await scenario([...prefix, 0xa9, 4, 0xd0, 1, 2, 2]);
  expect(zero.values!.conditions).toEqual([
    expect.objectContaining({
      point_id: "nes-trace:6",
      flag: "z",
      register_result_id: "nes-register-result:5",
    }),
  ]);
  expect(zero.values!.register_results).toMatchObject([
    {
      id: "nes-register-result:5",
      point_id: "nes-trace:5",
      operator: "LDA",
      result: [{ value: 4 }],
      flags_after: {
        z: {
          value: false,
          source_ref: "/code_trace/instructions/5/cpu_after/z",
        },
      },
    },
  ]);
  expect(zero.values!.comparisons ?? []).toEqual([]);
  expect(zero.values!.conditions![0]).not.toHaveProperty("comparison_id");
  expect(zero.values!.conditions![0]!.source_refs).not.toContain(
    "/code_trace/instructions/4",
  );
  expect(branch(zero).condition!.producer_refs).toEqual([
    "/code_trace/instructions/5",
  ]);
  const clc = await scenario([...prefix, 0x18, 0x90, 1, 2, 2]);
  expect(clc.values).toBeUndefined();
  expect(branch(clc).condition!.predicate).toBeNull();
  const preserved = await scenario([...prefix, 0x18, 0xf0, 1, 2, 2]);
  expect(comparison(preserved).flags_after.z.value).toBe(true);
  expect(preserved.values!.conditions).toMatchObject([{ flag: "z" }]);
  const sameCarry = await scenario([...prefix, 0x38, 0xb0, 1, 2, 2]);
  expect(sameCarry.values).toBeUndefined();
  expect(branch(sameCarry).condition!.producer_refs).toEqual([]);
});

it("lets a later compare replace all C/Z/N origins while preserving an independent arithmetic V", async () => {
  const replaced = await scenario([...prefix, 0xc9, 4, 0xb0, 1, 2, 2]);
  expect(comparison(replaced).point_id).toBe("nes-trace:5");
  expect(replaced.values!.conditions).toMatchObject([
    { comparison_id: comparison(replaced).id },
  ]);
  const overflow = await scenario([
    0xa9, 0x7f, 0x18, 0x69, 1, 0xc9, 0x80, 0x70, 1, 2, 2,
  ]);
  expect(overflow.values!.comparisons).toBeUndefined();
  expect(overflow.values!.conditions).toMatchObject([
    { flag: "v", operation_id: "nes-value:2:operation" },
  ]);
  expect(branch(overflow).condition!.predicate).toMatchObject({
    kind: "arithmetic-flag",
    flag: "v",
  });
});

it("starts a new origin on a same-value immediate reload and keeps an earlier loaded read after RAM replacement", async () => {
  const reload = await scenario([
      ...prefix.slice(0, -2),
      0xa9,
      4,
      0xc9,
      4,
      0xb0,
      1,
      2,
      2,
    ]),
    reloaded = comparison(reload);
  expect(
    ancestry(reload, reloaded.left[0]).some(
      (node) => node.kind === "read" || node.kind === "arithmetic",
    ),
  ).toBe(false);
  const replaced = await scenario([
      ...prefix.slice(0, -2),
      0xa2,
      4,
      0x86,
      0,
      0xc9,
      4,
      0xb0,
      1,
      2,
      2,
    ]),
    record = comparison(replaced);
  expect(ancestry(replaced, record.left[0])).toContainEqual(
    expect.objectContaining({
      kind: "read",
      read_ref: "/code_trace/instructions/1/data_reads/0",
    }),
  );
  expect(replaced.source.memory_flows).toContainEqual(
    expect.objectContaining({
      read_ref: "/code_trace/instructions/1/data_reads/0",
      write_point_id: "nes-trace:0",
    }),
  );
});

it("cuts comparison roots at an ordinary branch without widening legacy subjects or Boolean identities", async () => {
  const sample = await scenario([...prefix, 0xb0, 1, 2, 0xd0, 1, 2, 2]),
    first = branch(sample, "BCS"),
    second = branch(sample, "BNE");
  expect(sample.values!.conditions).toMatchObject([
    { point_id: first.from, flag: "c" },
  ]);
  expect(sample.values!.conditions).toHaveLength(1);
  expect(second.condition).toMatchObject({
    predicate: null,
    producer_refs: [],
    subjects: [],
  });
  expect(sample.source.input_bit_links).toEqual([]);
  expect(sample.source.input_pair_links).toEqual([]);
});

it("does not revive a legacy comparison owner across committed OAM or call/return boundaries", async () => {
  const phased = await scenario([...prefix, 0x8d, 0x14, 0x40, 0xb0, 1, 2, 2], {
    initial_ppu: nesPpuFixtureState({ oam: nesPpuFixtureOam() }),
  });
  expect(
    phased.trace.instructions.some(
      (instruction) => "oam_dma_reads" in instruction,
    ),
  ).toBe(true);
  expect(branch(phased).condition!.predicate).toMatchObject({
    kind: "comparison",
  });
  expect(phased.values).toBeUndefined();
  const { entry } = nesPpuFixture([]),
    target = entry + 16;
  const called = await scenario([
    ...prefix,
    0x20,
    target & 255,
    target >>> 8,
    0xb0,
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
  expect(called.values).toBeUndefined();
  expect(branch(called).condition!.predicate).toBeNull();
});

it("rejects incomplete comparison and branch encodings at the existing full opcode boundary", async () => {
  const sample = await scenario([...prefix, 0xb0, 1, 2, 2]);
  for (const index of [4, 5]) {
    const raw = structuredClone(sample.raw);
    if (raw.code_trace.status !== "derived")
      throw new Error("Missing source trace");
    raw.code_trace.instructions[index]!.bytes_hex = index === 4 ? "c9" : "b0";
    raw.limitations.push(
      "Schema-boundary corruption; not a new native execution.",
    );
    const source = adaptNesTraceGameplaySource(
      nesCodeTraceReportSchema.parse(raw),
    );
    expect(source.value_provenance).toBeUndefined();
  }
});

it("accounts for comparison facts and use roots before growth and preserves caller evidence on refusal", async () => {
  const sample = await scenario([...prefix, 0xb0, 1, 2, 2]),
    snapshot = JSON.stringify(sample.raw);
  for (const phase of [
    "nes-value-comparison-operands",
    "nes-value-comparison-facts",
    "nes-value-comparison-condition",
  ]) {
    const failure = new Error(phase);
    expect(() =>
      adaptNesTraceGameplaySource(sample.raw, {
        reserve(_bytes, current) {
          if (current === phase) throw failure;
        },
      }),
    ).toThrow(failure);
    expect(JSON.stringify(sample.raw)).toBe(snapshot);
  }
});
