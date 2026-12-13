import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesPpuFixture } from "../nesPpu.fixture.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import {
  gameplayValueProvenanceSchema,
  gameplayValueOperationFlag,
} from "./gameplayValueProvenance.js";

async function scenario(
  program: readonly number[],
  extra: Record<string, unknown> = {},
) {
  const rom = nesPpuFixture([...program, 2]),
    path = "/synthetic/nes-operation-flags.nes",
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
        "Authored native conditional trace, not observed play or verified game meaning.",
      ],
    }),
    before = JSON.stringify(raw),
    source = adaptNesTraceGameplaySource(raw),
    values =
      source.value_provenance === undefined
        ? undefined
        : gameplayValueProvenanceSchema.parse(source.value_provenance);
  expect(JSON.stringify(raw)).toBe(before);
  for (const node of values?.nodes ?? []) {
    for (const ref of node.source_refs) resolve(raw, ref);
    if (
      node.kind === "arithmetic" ||
      node.kind === "logical" ||
      node.kind === "unary"
    )
      for (const flag of ["c", "z", "n", "v"] as const) {
        const fact = gameplayValueOperationFlag(node, flag);
        if (fact !== undefined)
          expect(resolve(raw, fact.source_ref)).toBe(fact.value);
      }
  }
  for (const root of values?.conditions ?? [])
    for (const ref of root.source_refs) resolve(raw, ref);
  // Native source facts must also pass the shared operation/flag admission.
  projectCartridgeGameplay(source, `ev_${"b".repeat(64)}`);
  return { raw, source, values, ...derived, entry: rom.entry };
}
type Sample = Awaited<ReturnType<typeof scenario>>;
function resolve(raw: unknown, ref: string): unknown {
  let selected: unknown = raw;
  for (const token of ref.slice(1).split("/")) {
    if (selected === null || typeof selected !== "object")
      throw new Error(`Missing native flag proof ${ref}`);
    selected = Reflect.get(
      selected,
      token.replaceAll("~1", "/").replaceAll("~0", "~"),
    );
  }
  expect(selected, ref).not.toBeUndefined();
  return selected;
}
function branch(sample: Sample, mnemonic?: string) {
  const transfer = sample.source.transfers.find(
    (item) =>
      item.condition !== null &&
      (mnemonic === undefined ||
        sample.source.nodes.find((node) => node.point.id === item.from)?.point
          .mnemonic === mnemonic),
  );
  if (transfer?.condition == null)
    throw new Error(`Missing native branch ${mnemonic ?? ""}`);
  return transfer;
}

function operation(sample: Sample, operator: string) {
  const selected = sample.values?.nodes.find(
    (node) =>
      (node.kind === "logical" ||
        node.kind === "unary" ||
        node.kind === "arithmetic") &&
      node.operator === operator,
  );
  if (
    selected === undefined ||
    !(
      selected.kind === "logical" ||
      selected.kind === "unary" ||
      selected.kind === "arithmetic"
    )
  )
    throw new Error(`Missing native operation ${operator}`);
  return selected;
}

it.each([
  {
    operator: "INX",
    load: 0xa2,
    input: 255,
    opcode: 0xe8,
    test: 0xf0,
    flag: "z",
    result: 0,
  },
  {
    operator: "DEX",
    load: 0xa2,
    input: 0,
    opcode: 0xca,
    test: 0x30,
    flag: "n",
    result: 255,
  },
  {
    operator: "INY",
    load: 0xa0,
    input: 127,
    opcode: 0xc8,
    test: 0x30,
    flag: "n",
    result: 128,
  },
  {
    operator: "DEY",
    load: 0xa0,
    input: 1,
    opcode: 0x88,
    test: 0xf0,
    flag: "z",
    result: 0,
  },
  {
    operator: "ASL",
    load: 0xa9,
    input: 128,
    opcode: 0x0a,
    test: 0xb0,
    flag: "c",
    result: 0,
  },
  {
    operator: "LSR",
    load: 0xa9,
    input: 1,
    opcode: 0x4a,
    test: 0xb0,
    flag: "c",
    result: 0,
  },
  {
    operator: "ROL",
    load: 0xa9,
    input: 128,
    opcode: 0x2a,
    test: 0xb0,
    flag: "c",
    result: 0,
  },
  {
    operator: "ROR",
    load: 0xa9,
    input: 1,
    opcode: 0x6a,
    test: 0xb0,
    flag: "c",
    result: 0,
  },
] as const)(
  "roots native no-store $operator at its direct $flag branch with only its written flags",
  async ({ operator, load, input, opcode, test, flag, result }) => {
    const sample = await scenario([load, input, opcode, test, 1, 2, 2]),
      node = operation(sample, operator),
      transfer = branch(sample);
    expect(node).toMatchObject({ kind: "unary", result: [{ value: result }] });
    expect(sample.values!.stores).toEqual([]);
    expect(sample.values!.conditions).toEqual([
      expect.objectContaining({
        point_id: transfer.from,
        operation_id: node.id,
        flag,
      }),
    ]);
    expect(Object.keys(node.flags_after!).toSorted()).toEqual(
      flag === "c" ? ["c", "n", "z"] : ["n", "z"],
    );
    expect(gameplayValueOperationFlag(node, "v")).toBeUndefined();
    expect(transfer.condition).toMatchObject({
      flag,
      value: true,
      outcome_basis: "source-condition",
      producer_refs: ["/code_trace/instructions/1"],
      predicate:
        flag === "c"
          ? { kind: "shift-carry", width_bits: 8, operator, is_set: true }
          : flag === "z"
            ? { kind: "zero-test", expression: "result", equals_zero: true }
            : {
                kind: "bit-test",
                expression: "result",
                bit_index: 7,
                is_set: true,
              },
    });
    expect(sample.values!.conditions![0]!.source_refs).toContain(
      `/code_trace/instructions/1/cpu_after/${flag}`,
    );
  },
);

it.each([
  {
    operator: "AND",
    input: 255,
    opcode: 0x29,
    operand: 0,
    test: 0xf0,
    flag: "z",
    result: 0,
  },
  {
    operator: "ORA",
    input: 0,
    opcode: 0x09,
    operand: 128,
    test: 0x30,
    flag: "n",
    result: 128,
  },
  {
    operator: "EOR",
    input: 255,
    opcode: 0x49,
    operand: 255,
    test: 0xf0,
    flag: "z",
    result: 0,
  },
] as const)(
  "roots native $operator ZN without a result store or invented C/V facts",
  async ({ operator, input, opcode, operand, test, flag, result }) => {
    const sample = await scenario([
        0xa9,
        input,
        opcode,
        operand,
        test,
        1,
        2,
        2,
      ]),
      node = operation(sample, operator),
      transfer = branch(sample);
    expect(node).toMatchObject({
      kind: "logical",
      result: [{ value: result }],
    });
    expect(Object.keys(node.flags_after!).toSorted()).toEqual(["n", "z"]);
    expect(gameplayValueOperationFlag(node, "c")).toBeUndefined();
    expect(gameplayValueOperationFlag(node, "v")).toBeUndefined();
    expect(sample.values!.stores).toEqual([]);
    expect(sample.values!.conditions).toMatchObject([
      { operation_id: node.id, point_id: transfer.from, flag },
    ]);
    expect(transfer.condition!.producer_refs).toEqual([
      "/code_trace/instructions/1",
    ]);
    expect(transfer.condition!.predicate).toMatchObject(
      operator === "AND"
        ? {
            kind: "zero-test",
            expression: "masked-value",
            mask: 0,
            equals_zero: true,
          }
        : flag === "z"
          ? { kind: "zero-test", expression: "result", equals_zero: true }
          : {
              kind: "bit-test",
              expression: "result",
              bit_index: 7,
              is_set: true,
            },
    );
  },
);

it("keeps unknown original unary flags separate from the later caller-selected branch facts", async () => {
  const { entry } = nesPpuFixture([]),
    sample = await scenario([0xae, 0x16, 0x40, 0xe8, 0xf0, 1, 2, 2], {
      branch_choices: [{ address: entry + 4, taken: false }],
    }),
    node = operation(sample, "INX"),
    transfer = branch(sample);
  expect(node.flags_after!.z.value).toBeNull();
  expect(node.flags_after!.n.value).toBeNull();
  expect(node.result[0].value).toBeNull();
  expect(transfer.condition).toMatchObject({
    value: false,
    outcome_basis: "caller-branch-choice",
    predicate: { kind: "zero-test", expression: "result", equals_zero: false },
  });
  expect(sample.values!.conditions![0]!.source_refs).toContain(
    `/code_trace/instructions/2/branch_assumption`,
  );
});

it("retains direct shift NZ and cleared carry predicates in their actual result coordinates", async () => {
  for (const [input, opcode, operator, test, flag, value] of [
    [64, 0x0a, "ASL", 0x30, "n", true],
    [1, 0x4a, "LSR", 0xf0, "z", true],
    [2, 0x0a, "ASL", 0x90, "c", false],
  ] as const) {
    const sample = await scenario([0xa9, input, opcode, test, 1, 2, 2]),
      node = operation(sample, operator);
    expect(sample.values!.conditions).toMatchObject([
      { flag, operation_id: node.id },
    ]);
    expect(branch(sample).condition).toMatchObject({
      flag,
      value,
      predicate:
        flag === "c"
          ? { kind: "shift-carry", operator, is_set: false }
          : flag === "z"
            ? { kind: "zero-test", expression: "result", equals_zero: true }
            : {
                kind: "bit-test",
                expression: "result",
                bit_index: 7,
                is_set: true,
              },
    });
  }
});

it("retains logical native unknown ZN rather than substituting a caller-selected zero outcome", async () => {
  const { entry } = nesPpuFixture([]),
    sample = await scenario([0xad, 0x16, 0x40, 0x49, 0, 0xf0, 1, 2, 2], {
      branch_choices: [{ address: entry + 5, taken: false }],
    }),
    node = operation(sample, "EOR");
  expect(node.flags_after).toMatchObject({
    z: { value: null },
    n: { value: null },
  });
  expect(node.result[0].value).toBeNull();
  expect(branch(sample).condition).toMatchObject({
    value: false,
    outcome_basis: "caller-branch-choice",
    predicate: { kind: "zero-test", expression: "result", equals_zero: false },
  });
  expect(sample.values!.conditions).toMatchObject([
    { flag: "z", operation_id: node.id },
  ]);
});

it("retains unknown rotate carry/NZ inputs while recording the actual known outgoing carry", async () => {
  const { entry } = nesPpuFixture([]),
    sample = await scenario([0xa9, 0, 0x6a, 0xd0, 1, 2, 2], {
      cpu: { sp: 255, c: null, d: false },
      branch_choices: [{ address: entry + 3, taken: false }],
    }),
    node = operation(sample, "ROR");
  expect(node).toMatchObject({
    kind: "unary",
    carry_in: null,
    result: [{ value: null, bits: { known_mask: 127, value: 0 } }],
    flags_after: {
      c: { value: false },
      z: { value: null },
      n: { value: null },
    },
  });
  expect(branch(sample).condition).toMatchObject({
    value: true,
    outcome_basis: "caller-branch-choice",
  });
  expect(sample.values!.conditions).toMatchObject([
    { flag: "z", operation_id: node.id },
  ]);
});

it("preserves shift carry across a logical ZN writer and arithmetic overflow across a unary ZN writer", async () => {
  const shifted = await scenario([
      0xa9, 128, 0x0a, 0x29, 0, 0x85, 0, 0xb0, 1, 2, 2,
    ]),
    shift = operation(shifted, "ASL"),
    logical = operation(shifted, "AND");
  expect(shifted.values!.conditions).toMatchObject([
    { flag: "c", operation_id: shift.id },
  ]);
  expect(branch(shifted).condition!.predicate).toMatchObject({
    kind: "shift-carry",
    operator: "ASL",
    is_set: true,
  });
  expect(gameplayValueOperationFlag(logical, "c")).toBeUndefined();
  const updated = await scenario([
      0xa9, 127, 0x18, 0x69, 1, 0xa2, 0, 0xe8, 0x86, 0, 0x70, 1, 2, 2,
    ]),
    arithmetic = operation(updated, "ADC"),
    unary = operation(updated, "INX");
  expect(updated.values!.conditions).toMatchObject([
    { flag: "v", operation_id: arithmetic.id },
  ]);
  expect(branch(updated).condition!.predicate).toMatchObject({
    kind: "arithmetic-flag",
    operator: "ADC",
    flag: "v",
  });
  expect(gameplayValueOperationFlag(unary, "c")).toBeUndefined();
  expect(gameplayValueOperationFlag(unary, "v")).toBeUndefined();
});

it("retires independently rewritten carry and same-value replacement NZ without reviving an older operation", async () => {
  for (const [opcode, test, value] of [
    [0x18, 0x90, false],
    [0x38, 0xb0, true],
  ] as const) {
    const sample = await scenario([
      0xa9,
      128,
      0x0a,
      0x85,
      0,
      opcode,
      test,
      1,
      2,
      2,
    ]);
    expect(operation(sample, "ASL").flags_after).toMatchObject({
      c: { value: true },
    });
    expect(branch(sample).condition).toMatchObject({
      flag: "c",
      value,
      predicate: null,
      producer_refs: [],
    });
    expect(sample.values!.conditions).toBeUndefined();
  }
  const replaced = await scenario([
    0xa2, 255, 0xe8, 0x86, 0, 0xa9, 0, 0xf0, 1, 2, 2,
  ]);
  expect(operation(replaced, "INX").flags_after!.z.value).toBe(true);
  expect(branch(replaced).condition!.producer_refs).toEqual([
    "/code_trace/instructions/3",
  ]);
  expect(replaced.values!.conditions).toMatchObject([
    {
      point_id: "nes-trace:4",
      flag: "z",
      register_result_id: "nes-register-result:3",
    },
  ]);
  expect(replaced.values!.register_results).toMatchObject([
    {
      id: "nes-register-result:3",
      point_id: "nes-trace:3",
      operator: "LDA",
      result: [{ value: 0 }],
      flags_after: { z: { value: true } },
    },
  ]);
  expect(replaced.values!.conditions![0]!.source_refs).not.toContain(
    "/code_trace/instructions/1",
  );
  expect(replaced.values!.conditions![0]).not.toHaveProperty("operation_id");
});

it("cuts register-operation flag roots at real calls and memory-RMW writers instead of borrowing equal flag values", async () => {
  const { entry } = nesPpuFixture([]),
    target = entry + 12,
    called = await scenario([
      0xa9,
      1,
      0x4a,
      0x85,
      0,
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
  expect(branch(called).condition).toMatchObject({
    flag: "c",
    predicate: null,
    producer_refs: [],
  });
  expect(called.values!.conditions).toBeUndefined();
  const memory = await scenario([
    0xa9, 128, 0x0a, 0x85, 0, 0x46, 0, 0x90, 1, 2, 2,
  ]);
  expect(branch(memory).condition).toMatchObject({
    flag: "c",
    predicate: {
      kind: "shift-carry",
      operator: "LSR",
      width_bits: 8,
      is_set: false,
    },
    memory_result: {
      qualification: "conditional-trace-memory-result",
      effect_point_id: "nes-trace:3",
      result_write_refs: ["/code_trace/instructions/3/writes/1"],
    },
  });
  expect(branch(memory).condition!.producer_refs).toContain(
    "/code_trace/instructions/3",
  );
  expect(branch(memory).condition!.producer_refs).not.toContain(
    "/code_trace/instructions/1",
  );
  expect(memory.values!.conditions).toBeUndefined();
});

it("keeps an original masked input subject while adding the result's direct flag root", async () => {
  const { entry } = nesPpuFixture([]),
    sample = await scenario([0xad, 0x16, 0x40, 0x29, 1, 0xf0, 1, 2, 2], {
      initial_controllers: {
        model: "standard-controllers",
        strobe: true,
        buttons: [null, null],
        dma_reads: "absent",
        oam_dma_pending: { status: "none" },
      },
      branch_choices: [{ address: entry + 5, taken: false }],
    });
  expect(branch(sample).condition).toMatchObject({
    predicate: {
      kind: "zero-test",
      expression: "masked-value",
      mask: 1,
      equals_zero: false,
    },
    subjects: [
      {
        kind: "input-read",
        access_ref: "/code_trace/instructions/0/data_reads/0",
        mask: 1,
        role: "result",
      },
    ],
  });
  expect(sample.values!.conditions).toMatchObject([
    { operation_id: operation(sample, "AND").id, flag: "z" },
  ]);
  expect(operation(sample, "AND").flags_after!.z.value).toBeNull();
});

it("admits new result flags and condition roots before growth and leaves the original native trace unchanged after refusal", async () => {
  const sample = await scenario([0xa2, 255, 0xe8, 0xf0, 1, 2, 2]),
    snapshot = JSON.stringify(sample.raw);
  for (const selected of [
    "nes-value-result-flags",
    "nes-value-operation-flag-owner",
    "nes-value-operation-condition",
  ]) {
    const failure = new Error(selected);
    expect(() =>
      adaptNesTraceGameplaySource(sample.raw, {
        reserve(_bytes, phase) {
          if (phase === selected) throw failure;
        },
      }),
    ).toThrow(failure);
    expect(JSON.stringify(sample.raw)).toBe(snapshot);
  }
});
