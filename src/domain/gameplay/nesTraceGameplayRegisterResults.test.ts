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
import { captureNesTraceGameplayRegisterResult } from "./nesTraceGameplayRegisterResults.js";
import {
  gameplayValueNodeInputs,
  gameplayValueProvenanceSchema,
  type GameplayValueByte,
  type GameplayValueNode,
} from "./gameplayValueProvenance.js";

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
) {
  const rom = nesPpuFixture([...program, 2]);
  rom.bytes[rom.programOffset + 0x101] = 0x80;
  const hash = createHash("sha256").update(rom.bytes).digest("hex"),
    path = "/synthetic/nes-register-results.nes",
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
      artifact: { path, bytes: rom.bytes.length, sha256: hash },
      header: derived.header,
      code_trace: derived.trace,
      limitations: [
        "Authored conditional native load/transfer, not physical play or a verified game rule.",
      ],
    }),
    snapshot = JSON.stringify(raw),
    source = adaptNesTraceGameplaySource(raw),
    values =
      source.value_provenance === undefined
        ? undefined
        : gameplayValueProvenanceSchema.parse(source.value_provenance),
    nodes = new Map(values?.nodes.map((node) => [node.id, node]) ?? []);
  expect(JSON.stringify(raw)).toBe(snapshot);
  expect(createHash("sha256").update(rom.bytes).digest("hex")).toBe(hash);
  for (const result of values?.register_results ?? []) {
    expect(result).toMatchObject({ model: "nes-2a03", width_bits: 8 });
    expect(result.sources).toHaveLength(1);
    expect(result.result).toHaveLength(1);
    for (const pointer of result.source_refs) resolve(raw, pointer);
    for (const flag of ["z", "n"] as const)
      expect(resolve(raw, result.flags_after[flag].source_ref)).toBe(
        result.flags_after[flag].value,
      );
    for (const input of result.sources)
      if (input !== null) {
        expect(input.byte_position).toBe(0);
        expect(nodes.has(input.node_id)).toBe(true);
      }
    expect(
      values!.nodes.some(
        (node) =>
          node.point_id === result.point_id &&
          ["arithmetic", "logical", "unary"].includes(node.kind),
      ),
    ).toBe(false);
    expect(
      source.state_change_facts?.some(
        (fact) => fact.point_id === result.point_id,
      ),
    ).toBe(false);
  }
  for (const condition of values?.conditions ?? [])
    for (const pointer of condition.source_refs) resolve(raw, pointer);
  return { ...derived, raw, source, values, nodes, entry: rom.entry };
}
type Sample = Awaited<ReturnType<typeof scenario>>;
function result(sample: Sample) {
  const found = sample.values?.register_results;
  if (found?.length !== 1)
    throw new Error(
      `Expected one retained register result, got ${found?.length ?? 0}`,
    );
  return found[0]!;
}
function branch(sample: Sample) {
  const found = sample.source.transfers.find(
    (edge) => edge.condition !== null,
  )?.condition;
  if (found == null) throw new Error("Missing native branch");
  return found;
}
function ancestry(sample: Sample, input: GameplayValueByte | null) {
  const pending = input === null ? [] : [input],
    seen = new Set<string>(),
    found: GameplayValueNode[] = [];
  while (pending.length > 0) {
    const value = pending.pop()!,
      node = sample.nodes.get(value.node_id)!;
    expect(node).toBeDefined();
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    found.push(node);
    pending.push(...gameplayValueNodeInputs(node));
  }
  return found;
}

it.each([
  ["LDA", 0xa5, "a"],
  ["LDX", 0xa6, "x"],
  ["LDY", 0xa4, "y"],
] as const)(
  "binds actual %s load bytes and native NZ to direct branches without a store, comparison or arithmetic",
  async (operator, opcode, register) => {
    for (const [value, branchOpcode, flag] of [
      [0, 0xf0, "z"],
      [1, 0xd0, "z"],
      [128, 0x30, "n"],
      [1, 0x10, "n"],
    ] as const) {
      const sample = await scenario([opcode, 2, branchOpcode, 1, 2, 2], {
          initial_ram: [{ address: 2, value }],
        }),
        record = result(sample),
        condition = branch(sample);
      expect(record).toMatchObject({
        operator,
        register,
        result: [{ value, bits: null }],
      });
      expect(record.sources[0]).not.toBeNull();
      expect(ancestry(sample, record.sources[0]!)).toContainEqual(
        expect.objectContaining({
          kind: "read",
          read_ref: "/code_trace/instructions/0/data_reads/0",
        }),
      );
      expect(sample.values!.stores).toEqual([]);
      expect(sample.values!.conditions).toMatchObject([
        { flag, register_result_id: record.id },
      ]);
      expect(condition.producer_refs).toEqual([ref(0)]);
      expect(condition.predicate_refs).toContain(`${ref(0)}/cpu_after/${flag}`);
      expect(condition.predicate).toMatchObject(
        flag === "z"
          ? {
              kind: "zero-test",
              width_bits: 8,
              operation_width_bits: 8,
              expression: "result",
              mask: null,
            }
          : {
              kind: "bit-test",
              width_bits: 8,
              expression: "result",
              bit_index: 7,
            },
      );
    }
  },
);

it("retains indexed ROM address selection through the loaded-result flag root alone", async () => {
  const sample = await scenario([0xa6, 2, 0xbd, 0, 0xc2, 0x30, 1, 2, 2], {
      initial_ram: [{ address: 2, value: 1 }],
    }),
    record = result(sample),
    selection = sample.values!.address_selections![0]!;
  if (selection.addressing_mode === "indirect")
    throw new Error("Expected the original direct indexed selection");
  expect(record.operator).toBe("LDA");
  expect(record.result[0].value).toBe(128);
  expect(record.flags_after.n.value).toBe(true);
  expect(selection).toMatchObject({
    point_id: "nes-trace:1",
    index_register: "x",
    reads: [
      {
        read_ref: "/code_trace/instructions/1/data_reads/0",
        cpu_address: 0xc201,
      },
    ],
  });
  expect(ancestry(sample, selection.sources[0]!)).toContainEqual(
    expect.objectContaining({
      kind: "read",
      read_ref: "/code_trace/instructions/0/data_reads/0",
    }),
  );
  expect(sample.values!.stores).toEqual([]);
});

it("keeps an actual RAM update-to-load flow distinct from the load's result flags", async () => {
  const sample = await scenario([
      0xa9, 0, 0x85, 2, 0xe6, 2, 0xa5, 2, 0xd0, 1, 2, 2,
    ]),
    record = result(sample);
  expect(record.operator).toBe("LDA");
  expect(branch(sample).memory_result).toBeUndefined();
  expect(branch(sample).producer_refs).toEqual([ref(3)]);
  expect(sample.source.memory_flows).toContainEqual(
    expect.objectContaining({
      write_ref: "/code_trace/instructions/2/writes/1",
      read_ref: "/code_trace/instructions/3/data_reads/0",
    }),
  );
  expect(ancestry(sample, record.sources[0]!)).toContainEqual(
    expect.objectContaining({
      kind: "read",
      read_ref: "/code_trace/instructions/3/data_reads/0",
    }),
  );
});

it("keeps unknown input results and native flags separate from caller-selected branch facts", async () => {
  const entry = nesPpuFixture([]).entry,
    sample = await scenario([0xad, 0x16, 0x40, 0xf0, 1, 2, 2], {
      initial_controllers: {
        model: "standard-controllers",
        strobe: true,
        buttons: [null, null],
        dma_reads: "absent",
        oam_dma_pending: { status: "none" },
      },
      branch_choices: [{ address: entry + 3, taken: true }],
    }),
    record = result(sample);
  expect(record.result[0].value).toBeNull();
  expect(record.flags_after.z.value).toBeNull();
  expect(sample.trace.instructions[0]!.cpu_after.z).toBeNull();
  expect(branch(sample)).toMatchObject({
    value: true,
    outcome_basis: "caller-branch-choice",
  });
  expect(ancestry(sample, record.sources[0]!)).toContainEqual(
    expect.objectContaining({
      kind: "read",
      read_ref: "/code_trace/instructions/0/data_reads/0",
    }),
  );
});

it("uses the actual indirect data byte rather than either pointer read", async () => {
  const sample = await scenario([0xa0, 0, 0xb1, 0x20, 0x30, 1, 2, 2], {
      initial_ram: [
        { address: 0x20, value: 0 },
        { address: 0x21, value: 0xc2 },
      ],
    }),
    record = result(sample);
  expect(sample.trace.instructions[1]!.data_reads).toHaveLength(3);
  expect(
    ancestry(sample, record.sources[0]!)
      .filter((node) => node.kind === "read")
      .map((node) => node.read_ref),
  ).toEqual(["/code_trace/instructions/1/data_reads/2"]);
  const packets = sample.values!.address_selections!;
  expect(packets).toHaveLength(1);
  const packet = packets[0]!,
    data = sample.trace.instructions[1]!.data_reads[2]!;
  if (packet.addressing_mode !== "indirect" || packet.model !== "nes-2a03")
    throw new Error("Missing original indirect pointer selection");
  expect(packet.qualification).toBe("conditional-trace-rom-pointer-read");
  expect(packet.index).toMatchObject({
    stage: "data-address",
    register: "y",
    width_bits: 8,
    before: [{ value: 0, bits: null }],
  });
  expect(packet.pointer.width_bits).toBe(16);
  expect(
    packet.pointer.reads.map((slot) => [
      slot.read_ref,
      slot.cpu_address,
      slot.flow,
    ]),
  ).toEqual([
    [ref(1) + "/data_reads/0", 0x20, null],
    [ref(1) + "/data_reads/1", 0x21, null],
  ]);
  expect(packet.reads).toEqual([
    {
      read_ref: ref(1) + "/data_reads/2",
      cpu_address: data.address,
      file_offset: data.file_offset,
    },
  ]);
  expect(ancestry(sample, packet.index.sources[0]!)).toContainEqual(
    expect.objectContaining({ kind: "constant", value: 0 }),
  );
  expect(
    sample
      .values!.nodes.filter((node) => node.kind === "read")
      .map((node) => node.read_ref),
  ).toEqual([ref(1) + "/data_reads/2"]);
});

it("binds all five flag-setting copies to their new native producer and preserves the original read identity", async () => {
  for (const [load, copy, operator] of [
    [0xa5, [0xaa], "TAX"],
    [0xa5, [0xa8], "TAY"],
    [0xa6, [0x8a], "TXA"],
    [0xa4, [0x98], "TYA"],
    [0xa6, [0x9a, 0xba], "TSX"],
  ] as const) {
    const sample = await scenario([load, 2, ...copy, 0x30, 1, 2, 2], {
        initial_ram: [{ address: 2, value: 128 }],
      }),
      record = result(sample),
      producer = sample.trace.instructions.find(
        (instruction) => instruction.mnemonic === operator,
      )!;
    expect(record.operator).toBe(operator);
    expect(record.point_id).toBe(`nes-trace:${producer.index}`);
    expect(branch(sample).producer_refs).toEqual([ref(producer.index)]);
    expect(ancestry(sample, record.sources[0]!)).toContainEqual(
      expect.objectContaining({
        kind: "read",
        read_ref: "/code_trace/instructions/0/data_reads/0",
      }),
    );
  }
  const initial = await scenario([0xba, 0x30, 1, 2, 2], {
    cpu: { sp: 128, c: false, d: false },
  });
  expect(result(initial).sources).toEqual([null]);
  expect(result(initial).result[0].value).toBe(128);
  const txs = await scenario([0xa6, 2, 0x9a, 0x30, 1, 2, 2], {
    initial_ram: [{ address: 2, value: 128 }],
  });
  expect(result(txs).operator).toBe("LDX");
  expect(branch(txs).producer_refs).toEqual([ref(0)]);
});

it("retires same-valued new load/copy writers and keeps the historical source after later RAM stores", async () => {
  const replaced = await scenario([0xa5, 2, 0xa2, 1, 0xd0, 1, 2, 2], {
    initial_ram: [{ address: 2, value: 1 }],
  });
  expect(result(replaced).operator).toBe("LDX");
  expect(
    ancestry(replaced, result(replaced).sources[0]!).some(
      (node) => node.kind === "read",
    ),
  ).toBe(false);
  const copied = await scenario([0xa5, 2, 0xaa, 0xd0, 1, 2, 2], {
    initial_ram: [{ address: 2, value: 1 }],
  });
  expect(result(copied).operator).toBe("TAX");
  expect(branch(copied).producer_refs).toEqual([ref(1)]);
  const historical = await scenario([0xa5, 2, 0x85, 2, 0xf0, 1, 2, 2], {
    initial_ram: [{ address: 2, value: 0 }],
  });
  expect(ancestry(historical, result(historical).sources[0]!)).toContainEqual(
    expect.objectContaining({
      kind: "read",
      read_ref: "/code_trace/instructions/0/data_reads/0",
    }),
  );
  expect(branch(historical).producer_refs).toEqual([ref(0)]);
});

it("preserves passive NZ through CLC/SEC/CLV but lets actual later flag writers take ownership", async () => {
  const preserved = await scenario([0xa5, 2, 0x18, 0x38, 0xb8, 0xf0, 1, 2, 2], {
    initial_ram: [{ address: 2, value: 0 }],
  });
  expect(result(preserved).operator).toBe("LDA");
  expect(branch(preserved).producer_refs).toEqual([ref(0)]);
  for (const tail of [[0xc9, 0], [0x24, 3], [0x0a]]) {
    const sample = await scenario([0xa5, 2, ...tail, 0xf0, 1, 2, 2], {
      initial_ram: [
        { address: 2, value: 0 },
        { address: 3, value: 0 },
      ],
    });
    expect(sample.values?.register_results ?? []).toEqual([]);
    expect(branch(sample).producer_refs).not.toContain(ref(0));
  }
  const carry = await scenario([0xa9, 1, 0x4a, 0xa5, 2, 0xb0, 1, 2, 2], {
    initial_ram: [{ address: 2, value: 0 }],
  });
  expect(branch(carry).predicate).toMatchObject({
    kind: "shift-carry",
    operator: "LSR",
  });
  expect(carry.values?.register_results ?? []).toEqual([]);
});

it("does not revive a pre-phase result, and gives a post-phase copy a new producer with an unknown source", async () => {
  for (const corridor of [[0xea], [0xea, 0xaa], [0xea, 0xa5, 2]]) {
    const sample = await scenario(
        [0xa2, 0, 0xa5, 2, 0x8e, 0x14, 0x40, ...corridor, 0xf0, 1, 2, 2],
        {
          initial_ram: [{ address: 2, value: 0 }],
          initial_ppu: nesPpuFixtureState({ oam: nesPpuFixtureOam() }),
        },
      ),
      phase = sample.trace.instructions.find(
        (instruction) => "oam_dma_reads" in instruction,
      )!;
    expect("oam_dma_reads" in phase && phase.oam_dma_reads).toHaveLength(256);
    if (corridor.length === 1) {
      expect(sample.values?.register_results ?? []).toEqual([]);
      continue;
    }
    const record = result(sample);
    expect(record.operator).toBe(corridor[1] === 0xaa ? "TAX" : "LDA");
    if (corridor[1] === 0xaa) {
      expect(record.sources).toEqual([null]);
      expect(branch(sample).subjects).toEqual([]);
    } else
      expect(ancestry(sample, record.sources[0]!)).toContainEqual(
        expect.objectContaining({
          kind: "read",
          read_ref: `${ref(phase.index + 1)}/data_reads/0`,
        }),
      );
  }
});

it("cuts old flag ownership at branches and calls while allowing a fresh copy after a committed branch", async () => {
  const cut = await scenario([0xa5, 2, 0xf0, 0, 0x30, 1, 2, 2], {
    initial_ram: [{ address: 2, value: 0 }],
  });
  expect(cut.values?.conditions).toHaveLength(1);
  expect(
    cut.source.transfers.filter((edge) => edge.condition !== null).at(-1)!
      .condition!.producer_refs,
  ).toEqual([]);
  const fresh = await scenario([0xa5, 2, 0xf0, 0, 0xaa, 0xf0, 1, 2, 2], {
    initial_ram: [{ address: 2, value: 0 }],
  });
  expect(fresh.values!.register_results).toHaveLength(2);
  expect(
    fresh.values!.register_results!.map((record) => record.operator).sort(),
  ).toEqual(["LDA", "TAX"]);
  const main = [0xa5, 2, 0x20, 0x20, 0xc1, 0xf0, 1, 2, 2];
  while (main.length < 32) main.push(0xea);
  main.push(0x60);
  const called = await scenario(main, {
    initial_ram: [{ address: 2, value: 0 }],
  });
  expect(
    called.trace.instructions.some(
      (instruction) => instruction.mnemonic === "RTS",
    ),
  ).toBe(true);
  expect(called.values?.register_results ?? []).toEqual([]);
});

it("retains only the actual current read when a writer witness is omitted, not an older equal-value recipe", async () => {
  const sample = await scenario([0xa9, 0, 0x85, 2, 0xa5, 2, 0xf0, 1, 2, 2]),
    raw = structuredClone(sample.raw),
    trace = raw.code_trace;
  if (trace.status !== "derived") throw new Error("Expected derived source");
  trace.instructions[2]!.data_reads[0]!.ram_origins = [];
  const source = adaptNesTraceGameplaySource(
      nesCodeTraceReportSchema.parse(raw),
    ),
    values = gameplayValueProvenanceSchema.parse(source.value_provenance),
    record = values.register_results![0]!,
    nodes = ancestry(
      {
        ...sample,
        nodes: new Map(values.nodes.map((node) => [node.id, node])),
      },
      record.sources[0]!,
    );
  expect(nodes).toContainEqual(
    expect.objectContaining({
      kind: "read",
      read_ref: "/code_trace/instructions/2/data_reads/0",
    }),
  );
  expect(nodes.some((node) => node.kind === "constant")).toBe(false);
  expect(source.memory_flows).toEqual([]);
});

it("rejects malformed/unofficial passive producers and pre-reserves records without changing the parent", async () => {
  const sample = await scenario([0xa5, 2, 0xf0, 1, 2, 2], {
      initial_ram: [{ address: 2, value: 0 }],
    }),
    load = sample.trace.instructions[0]!,
    snapshot = JSON.stringify(sample.raw);
  for (const malformed of [
    { ...load, encoding: "unofficial" as const },
    { ...load, addressing_mode: "imm" },
    { ...load, data_reads: [] },
    {
      ...load,
      writes: [{ address: 2, value: 0, preceded_by_cpu_write: null }],
    },
  ])
    expect(
      captureNesTraceGameplayRegisterResult(malformed, {}),
    ).toBeUndefined();
  for (const phase of [
    "nes-value-register-result-facts",
    "nes-value-register-result-owner",
    "gameplay-value-register-result",
    "gameplay-value-register-result-proof",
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
