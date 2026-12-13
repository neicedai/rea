import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import {
  nesPpuFixture,
  nesPpuFixtureOam,
  nesPpuFixtureState,
} from "../nesPpu.fixture.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import {
  gameplayValueProvenanceSchema,
  type GameplayValueNode,
} from "./gameplayValueProvenance.js";

async function scenario(
  program: readonly number[],
  extra: Record<string, unknown> = {},
) {
  const rom = nesPpuFixture([...program, 2]),
    path = "/synthetic/nes-arithmetic-flags.nes",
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
    if (node.kind === "arithmetic" && node.flags_after !== undefined)
      for (const flag of ["c", "z", "n", "v"] as const)
        expect(resolve(raw, node.flags_after[flag].source_ref)).toBe(
          node.flags_after[flag].value,
        );
  }
  for (const root of values?.conditions ?? [])
    for (const ref of root.source_refs) resolve(raw, ref);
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
function arithmetic(
  sample: Sample,
): Extract<GameplayValueNode, { kind: "arithmetic" }> {
  const nodes = sample.values?.nodes.filter(
    (node) => node.kind === "arithmetic",
  );
  expect(nodes).toHaveLength(1);
  const node = nodes![0]!;
  if (node.kind !== "arithmetic")
    throw new Error("Missing original arithmetic node");
  return node;
}

it.each([
  {
    operator: "ADC",
    input: 0xff,
    carry: 0x18,
    opcode: 0x69,
    mnemonic: "BCS",
    test: 0xb0,
    flag: "c",
    result: 0,
  },
  {
    operator: "SBC",
    input: 0x80,
    carry: 0x38,
    opcode: 0xe9,
    mnemonic: "BVS",
    test: 0x70,
    flag: "v",
    result: 0x7f,
  },
] as const)(
  "retains no-store $operator and its native flag facts as a direct condition root",
  async ({ operator, input, carry, opcode, mnemonic, test, flag, result }) => {
    const sample = await scenario([
        0xa9,
        input,
        carry,
        opcode,
        1,
        test,
        1,
        2,
        2,
      ]),
      operation = arithmetic(sample),
      transfer = branch(sample, mnemonic),
      condition = transfer.condition!;
    expect(sample.values!.stores).toEqual([]);
    expect(operation).toMatchObject({
      operator,
      model: "nes-2a03",
      result: [{ value: result }],
    });
    expect(sample.values!.conditions).toMatchObject([
      { point_id: transfer.from, flag, operation_id: operation.id },
    ]);
    expect(condition).toMatchObject({
      flag,
      value: true,
      outcome_basis: "source-condition",
      subjects: [],
      predicate: {
        kind: "arithmetic-flag",
        operator,
        width_bits: 8,
        flag,
        is_set: true,
      },
      producer_refs: ["/code_trace/instructions/2"],
    });
    expect(sample.values!.conditions![0]!.source_refs).toContain(
      operation.flags_after![flag].source_ref,
    );
    for (const flagName of ["c", "z", "n", "v"] as const) {
      expect(operation.flags_after![flagName]).toEqual({
        value: sample.trace.instructions[2]!.cpu_after[flagName],
        source_ref: `/code_trace/instructions/2/cpu_after/${flagName}`,
      });
    }
  },
);

it.each([
  { input: 0xff, branch: 0xf0, flag: "z", kind: "zero-test" },
  { input: 0x7f, branch: 0x30, flag: "n", kind: "bit-test" },
] as const)(
  "keeps the original $flag result predicate while adding the same arithmetic condition root",
  async ({ input, branch: opcode, flag, kind }) => {
    const sample = await scenario([
        0xa9,
        input,
        0x18,
        0x69,
        1,
        opcode,
        1,
        2,
        2,
      ]),
      transfer = branch(sample),
      operation = arithmetic(sample);
    expect(transfer.condition!.predicate).toMatchObject({
      kind,
      width_bits: 8,
      expression: "result",
    });
    expect(transfer.condition!.producer_refs).toEqual([
      "/code_trace/instructions/2",
    ]);
    expect(sample.values!.conditions).toMatchObject([
      { point_id: transfer.from, flag, operation_id: operation.id },
    ]);
    expect(transfer.condition!.subjects).toEqual([]);
  },
);

it("retains actual RAM operand and physical RMW proof without requiring an arithmetic result store", async () => {
  const sample = await scenario([
      0xd8, 0xa9, 2, 0x85, 0, 0xe6, 0, 0xa5, 0, 0x18, 0x69, 0xff, 0xb0, 1, 2, 2,
    ]),
    operation = arithmetic(sample),
    root = sample.values!.conditions![0]!;
  expect(operation).toMatchObject({
    before: [{ value: 3 }],
    result: [{ value: 2 }],
    flags_after: { c: { value: true } },
  });
  expect(sample.values!.nodes).toContainEqual(
    expect.objectContaining({
      kind: "read",
      read_ref: "/code_trace/instructions/4/data_reads/0",
    }),
  );
  expect(sample.source.memory_flows).toContainEqual(
    expect.objectContaining({
      read_ref: "/code_trace/instructions/4/data_reads/0",
      write_point_id: "nes-trace:3",
    }),
  );
  expect("operation_id" in root && root.operation_id).toBe(operation.id);
  expect(sample.values!.stores.map((store) => store.point_id)).toEqual([
    "nes-trace:2",
  ]);
  expect(
    sample.values!.nodes.filter((node) => node.id === operation.id),
  ).toHaveLength(1);
});

it("does not publish legacy NZ predicates for a branch whose original encoding contradicts its mnemonic", async () => {
  const sample = await scenario([0xa9, 0xff, 0x18, 0x69, 1, 0xf0, 1, 2, 2]),
    raw = structuredClone(sample.raw);
  if (raw.code_trace.status !== "derived")
    throw new Error("Missing original trace");
  const native = raw.code_trace.instructions.find(
    (instruction) => instruction.mnemonic === "BEQ",
  )!;
  native.bytes_hex = "d001";
  const source = adaptNesTraceGameplaySource(
    nesCodeTraceReportSchema.parse(raw),
  );
  expect(source.value_provenance?.conditions).toBeUndefined();
  expect(
    source.transfers.find(
      (transfer) => transfer.from === `nes-trace:${native.index}`,
    )!.condition,
  ).toBeNull();
});

it("keeps a producing flag unknown when the branch is narrowed by an explicit caller choice", async () => {
  const { entry } = nesPpuFixture([]),
    sample = await scenario(
      [0xad, 0x16, 0x40, 0x29, 1, 0x69, 0x7f, 0x70, 1, 2, 2],
      {
        initial_controllers: {
          model: "standard-controllers",
          strobe: true,
          buttons: [null, null],
          dma_reads: "absent",
          oam_dma_pending: { status: "none" },
        },
        branch_choices: [{ address: entry + 7, taken: false }],
      },
    ),
    operation = arithmetic(sample),
    transfer = branch(sample, "BVS");
  expect(sample.trace.instructions[2]!.cpu_after.v).toBeNull();
  expect(sample.trace.instructions[3]!.cpu_after.v).toBe(false);
  expect(operation.flags_after!.v).toEqual({
    value: null,
    source_ref: "/code_trace/instructions/2/cpu_after/v",
  });
  expect(transfer.condition).toMatchObject({
    value: false,
    outcome_basis: "caller-branch-choice",
    predicate: {
      kind: "arithmetic-flag",
      operator: "ADC",
      flag: "v",
      is_set: false,
    },
  });
  expect(sample.values!.conditions![0]!.source_refs).toContain(
    "/code_trace/instructions/3/branch_assumption",
  );
  expect(operation.result[0].value).toBeNull();
});

it.each([
  { opcode: 0x18, test: 0x90, value: false },
  { opcode: 0x38, test: 0xb0, value: true },
] as const)(
  "retires an ADC carry source on an independent flag write even when its value is $value",
  async ({ opcode, test, value }) => {
    const sample = await scenario([
        0xa9,
        0xff,
        0x18,
        0x69,
        1,
        0x85,
        0,
        opcode,
        test,
        1,
        2,
        2,
      ]),
      operation = arithmetic(sample),
      condition = branch(sample).condition!;
    expect(operation.flags_after!.c.value).toBe(true);
    expect(sample.trace.instructions[4]!.cpu_after.c).toBe(value);
    expect(condition).toMatchObject({
      flag: "c",
      value,
      predicate: null,
      producer_refs: [],
    });
    expect(sample.values!.conditions).toBeUndefined();
  },
);

it("preserves only the arithmetic flags untouched by an unrelated load or comparison", async () => {
  for (const intermediate of [
    [0xa9, 0],
    [0xc9, 0x80],
  ]) {
    const sample = await scenario([
        0xa9,
        0x7f,
        0x18,
        0x69,
        1,
        ...intermediate,
        0x70,
        1,
        2,
        2,
      ]),
      operation = arithmetic(sample);
    expect(branch(sample).condition).toMatchObject({
      flag: "v",
      predicate: { kind: "arithmetic-flag", operator: "ADC", flag: "v" },
      producer_refs: ["/code_trace/instructions/2"],
    });
    expect(sample.values!.conditions).toMatchObject([
      { flag: "v", operation_id: operation.id },
    ]);
  }
  const loadZero = await scenario([
    0xa9, 0x7f, 0x18, 0x69, 1, 0xa9, 0, 0xf0, 1, 2, 2,
  ]);
  expect(branch(loadZero).condition).toMatchObject({
    flag: "z",
    predicate: { kind: "zero-test", equals_zero: true },
    producer_refs: ["/code_trace/instructions/3"],
  });
  expect(loadZero.values!.conditions).toMatchObject([
    {
      point_id: "nes-trace:4",
      flag: "z",
      register_result_id: "nes-register-result:3",
    },
  ]);
  expect(loadZero.values!.register_results).toMatchObject([
    {
      id: "nes-register-result:3",
      point_id: "nes-trace:3",
      operator: "LDA",
      result: [{ value: 0 }],
      flags_after: { z: { value: true } },
    },
  ]);
  expect(
    loadZero.values!.nodes.some((node) => node.kind === "arithmetic"),
  ).toBe(false);
  expect(loadZero.values!.conditions![0]!.source_refs).not.toContain(
    "/code_trace/instructions/2",
  );
  const cleared = await scenario([
    0xa9, 1, 0x18, 0x69, 1, 0x85, 0, 0xb8, 0x50, 1, 2, 2,
  ]);
  expect(arithmetic(cleared).flags_after!.v.value).toBe(false);
  expect(branch(cleared).condition).toMatchObject({
    flag: "v",
    value: false,
    predicate: null,
    producer_refs: [],
  });
  expect(cleared.values!.conditions).toBeUndefined();
});

it("cuts flag ownership after the tested branch while retaining the original qualified generic value path", async () => {
  const sample = await scenario([
      0xa9, 0x7f, 0x18, 0x69, 1, 0x90, 1, 0xea, 0x70, 1, 2, 0x85, 0, 2,
    ]),
    operation = arithmetic(sample),
    first = branch(sample, "BCC"),
    second = branch(sample, "BVS");
  expect(first.condition!.predicate).toMatchObject({
    kind: "arithmetic-flag",
    flag: "c",
    is_set: false,
  });
  expect(second.condition).toMatchObject({
    predicate: null,
    producer_refs: [],
  });
  expect(sample.values!.conditions).toMatchObject([
    { point_id: first.from, operation_id: operation.id, flag: "c" },
  ]);
  expect(sample.values!.conditions).toHaveLength(1);
  expect(sample.values!.stores).toHaveLength(1);
  expect(
    sample.values!.nodes.filter((node) => node.kind === "arithmetic"),
  ).toHaveLength(1);
});

it("retains a single canonical arithmetic node when both a result store and a condition root reach it", async () => {
  const sample = await scenario([
      0xa9, 0xff, 0x18, 0x69, 1, 0x85, 0, 0xb0, 1, 2, 2,
    ]),
    operation = arithmetic(sample);
  expect(sample.values!.stores).toHaveLength(1);
  expect(sample.values!.conditions).toMatchObject([
    { operation_id: operation.id, flag: "c" },
  ]);
  expect(
    sample.values!.nodes.filter((node) => node.id === operation.id),
  ).toHaveLength(1);
});

it("does not recover an old flag producer across call/return or committed OAM phase boundaries", async () => {
  const { entry } = nesPpuFixture([]),
    target = entry + 12,
    called = await scenario([
      0xa9,
      0x7f,
      0x18,
      0x69,
      1,
      0x20,
      target & 255,
      target >>> 8,
      0x70,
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
    predicate: null,
    producer_refs: [],
  });
  expect(called.values).toBeUndefined();
  const phased = await scenario(
    [0xa9, 0x7f, 0x18, 0x69, 1, 0x8d, 0x14, 0x40, 0x70, 1, 2, 2],
    {
      initial_ppu: nesPpuFixtureState({ oam: nesPpuFixtureOam() }),
    },
  );
  expect(
    phased.trace.instructions.some(
      (instruction) => "oam_dma_reads" in instruction,
    ),
  ).toBe(true);
  expect(branch(phased).condition).toMatchObject({
    predicate: null,
    producer_refs: [],
  });
  expect(phased.values).toBeUndefined();
});

it("rejects incomplete arithmetic encodings at the shared instruction boundary without keeping a flag root", async () => {
  const sample = await scenario([0xa9, 0xff, 0x18, 0x69, 1, 0xb0, 1, 2, 2]),
    raw = structuredClone(sample.raw);
  if (raw.code_trace.status !== "derived")
    throw new Error("Missing original derived trace");
  raw.code_trace.instructions[2]!.bytes_hex = "69";
  raw.limitations.push(
    "Schema-boundary corruption only; no second native CPU derivation.",
  );
  const source = adaptNesTraceGameplaySource(
    nesCodeTraceReportSchema.parse(raw),
  );
  expect(source.value_provenance).toBeUndefined();
  expect(
    source.transfers.find((transfer) => transfer.condition !== null)!.condition,
  ).toMatchObject({ predicate: null, producer_refs: [] });
});

it("admits original flag and condition representations before growth and leaves the source unchanged on refusal", async () => {
  const sample = await scenario([0xa9, 0xff, 0x18, 0x69, 1, 0xb0, 1, 2, 2]),
    snapshot = JSON.stringify(sample.raw);
  for (const phase of [
    "nes-value-arithmetic-flags",
    "nes-value-arithmetic-flag-owner",
    "nes-value-arithmetic-condition",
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
