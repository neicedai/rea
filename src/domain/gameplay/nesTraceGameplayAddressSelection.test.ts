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
import { captureNesTraceGameplayAddressSelection } from "./nesTraceGameplayAddressSelection.js";
import {
  gameplayValueNodeInputs,
  gameplayValueProvenanceSchema,
  type GameplayIndexedAddressSelection,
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
  for (const [address, value] of [
    [0xc201, 7],
    [0xc202, 9],
    [0xc301, 7],
  ])
    rom.bytes[rom.programOffset + address! - rom.entry] = value!;
  const originalRom = createHash("sha256").update(rom.bytes).digest("hex"),
    path = "/synthetic/nes-address-selection.nes",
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
        "Authored native conditional lookup; no observed play or verified variable meaning.",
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
  expect(createHash("sha256").update(rom.bytes).digest("hex")).toBe(
    originalRom,
  );
  for (const selection of values?.address_selections ?? []) {
    if (selection.addressing_mode === "indirect")
      throw new Error("Expected the original direct indexed selection");
    expect(selection).toMatchObject({
      model: "nes-2a03",
      qualification: "conditional-trace-rom-indexed-read",
      addressing_mode: "absolute-indexed",
      index_width_bits: 8,
    });
    expect(selection.reads).toHaveLength(1);
    for (const pointer of selection.source_refs) resolve(raw, pointer);
    for (const read of selection.reads)
      expect(resolve(raw, read.read_ref)).toMatchObject({
        address: read.cpu_address,
        file_offset: read.file_offset,
      });
    for (const input of selection.sources)
      if (input !== null) {
        expect(input.byte_position).toBe(0);
        expect(nodes.has(input.node_id)).toBe(true);
      }
  }
  return { ...derived, raw, source, values, nodes, entry: rom.entry };
}
type Sample = Awaited<ReturnType<typeof scenario>>;
const lookups = (sample: Sample) =>
  sample.trace.instructions.filter((instruction) =>
    ["abx", "aby"].includes(instruction.addressing_mode),
  );
function selected(
  sample: Sample,
  ordinal = 0,
): GameplayIndexedAddressSelection {
  const lookup = lookups(sample)[ordinal]!,
    selection = sample.values?.address_selections?.find(
      (value) => value.point_id === `nes-trace:${lookup.index}`,
    );
  if (selection === undefined || selection.addressing_mode === "indirect")
    throw new Error("Missing actual indexed PRG selection");
  return selection;
}
function ancestry(
  sample: Sample,
  root: GameplayValueByte | null,
): GameplayValueNode[] {
  const result: GameplayValueNode[] = [],
    pending = root === null ? [] : [root],
    seen = new Set<string>();
  while (pending.length > 0) {
    const input = pending.pop()!,
      node = sample.nodes.get(input.node_id)!;
    expect(node).toBeDefined();
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    result.push(node);
    pending.push(...gameplayValueNodeInputs(node));
  }
  return result;
}

it.each(["x", "y"] as const)(
  "retains the original %s selector read and increment separately from the page-crossing lookup value",
  async (register) => {
    const sample = await scenario(
        [
          0xa9,
          1,
          0x85,
          2,
          register === "x" ? 0xa6 : 0xa4,
          2,
          register === "x" ? 0xe8 : 0xc8,
          register === "x" ? 0xbd : 0xb9,
          0xff,
          0xc2,
          0x85,
          3,
          0xc9,
          7,
          0xd0,
          0,
        ],
        { initial_cpu_bus: { model: "nmos-6502-bus", dma_reads: "absent" } },
      ),
      lookup = lookups(sample)[0]!,
      selection = selected(sample),
      indexNodes = ancestry(sample, selection.sources[0]!);
    expect(lookup.data_reads).toMatchObject([{ address: 0xc301, value: 7 }]);
    expect(lookup.data_reads).toHaveLength(1);
    expect(selection.before).toEqual([{ value: 2, bits: null }]);
    expect(selection.index_register).toBe(register);
    expect(indexNodes).toContainEqual(
      expect.objectContaining({
        kind: "read",
        read_ref: "/code_trace/instructions/2/data_reads/0",
      }),
    );
    expect(indexNodes).toContainEqual(
      expect.objectContaining({
        kind: "unary",
        operator: register === "x" ? "INX" : "INY",
      }),
    );
    const read = sample.values!.nodes.find(
      (node) =>
        node.kind === "read" &&
        node.read_ref === `${ref(lookup.index)}/data_reads/0`,
    )!;
    expect([...gameplayValueNodeInputs(read)]).toEqual([]);
    expect("cpu_bus_cycles" in lookup && lookup.cpu_bus_cycles).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "read",
          role: "dummy",
          read: expect.objectContaining({ address: 0xc201 }),
        }),
        expect.objectContaining({
          kind: "read",
          role: "data",
          read: expect.objectContaining({ address: 0xc301 }),
        }),
      ]),
    );
    expect(selection.source_refs).toContain(
      `${ref(lookup.index)}/cpu_after/${register}`,
    );
    expect(
      sample.source.state_change_facts?.some(
        (fact) => fact.point_id === `nes-trace:${lookup.index}`,
      ),
    ).toBe(false);
  },
);

it("admits all nine official indexed operand families without changing their native reads or writes", async () => {
  for (const [opcode, store] of [
    [0xbd, 0x85],
    [0xbe, 0x86],
    [0xbc, 0x84],
    [0x7d, 0x85],
    [0xf9, 0x85],
    [0x3d, 0x85],
    [0x19, 0x85],
    [0x5d, 0x85],
    [0xd9, 0x85],
  ] as const) {
    const sample = await scenario([
        0xa2,
        1,
        0xa0,
        1,
        0xa9,
        3,
        opcode,
        0,
        0xc2,
        0xd0,
        0,
        store,
        3,
      ]),
      selection = selected(sample),
      lookup = lookups(sample)[0]!;
    expect(lookup.encoding).toBe("official");
    expect(lookup.writes).toEqual([]);
    expect(selection.reads).toEqual([
      {
        read_ref: `${ref(lookup.index)}/data_reads/0`,
        cpu_address: 0xc201,
        file_offset: lookup.data_reads[0]!.file_offset,
      },
    ]);
    expect(selection.before).toEqual([{ value: 1, bits: null }]);
    expect(ancestry(sample, selection.sources[0]!)).toContainEqual(
      expect.objectContaining({ kind: "constant", value: 1 }),
    );
  }
});

it("retains selector copies and calculations rather than replacing them with a numerically equal constant", async () => {
  const sample = await scenario(
      [0xa5, 2, 0x29, 3, 0xaa, 0xe8, 0xbd, 0, 0xc2, 0x85, 3],
      { initial_ram: [{ address: 2, value: 0 }] },
    ),
    nodes = ancestry(sample, selected(sample).sources[0]!);
  expect(nodes).toContainEqual(
    expect.objectContaining({
      kind: "read",
      read_ref: "/code_trace/instructions/0/data_reads/0",
    }),
  );
  expect(nodes).toContainEqual(
    expect.objectContaining({ kind: "logical", operator: "AND" }),
  );
  expect(nodes).toContainEqual(
    expect.objectContaining({ kind: "unary", operator: "INX" }),
  );
  expect(selected(sample).before).toEqual([{ value: 1, bits: null }]);
});

it("uses the latest same-valued index writer and preserves an older actual read when its RAM cell changes later", async () => {
  const replaced = await scenario([0xa6, 2, 0xa2, 1, 0xbd, 0, 0xc2, 0x85, 3], {
      initial_ram: [{ address: 2, value: 1 }],
    }),
    fresh = ancestry(replaced, selected(replaced).sources[0]!);
  expect(fresh).toContainEqual(
    expect.objectContaining({
      kind: "constant",
      point_id: "nes-trace:1",
      value: 1,
    }),
  );
  expect(fresh.some((node) => node.kind === "read")).toBe(false);
  const historical = await scenario(
      [0xa6, 2, 0xa9, 0, 0x85, 2, 0xbd, 0, 0xc2, 0x85, 3],
      { initial_ram: [{ address: 2, value: 1 }] },
    ),
    old = ancestry(historical, selected(historical).sources[0]!);
  expect(old).toContainEqual(
    expect.objectContaining({
      kind: "read",
      read_ref: "/code_trace/instructions/0/data_reads/0",
    }),
  );
  expect(selected(historical).before[0].value).toBe(1);
  expect(historical.trace.instructions[2]!.writes).toMatchObject([
    { address: 2, value: 0 },
  ]);
});

it("retains a native index fact with a null source when initial register identity is unavailable", async () => {
  const sample = await scenario([0xbd, 0, 0xc2, 0x85, 3], {
      cpu: { x: 1, sp: 255, c: false, d: false },
    }),
    selection = selected(sample);
  expect(selection.sources).toEqual([null]);
  expect(selection.before).toEqual([{ value: 1, bits: null }]);
  expect(
    sample.values!.nodes.some(
      (node) => node.kind === "constant" && node.value === 1,
    ),
  ).toBe(false);
});

it("keeps an actual selector read with missing writer witness without borrowing the older writer's value identity", async () => {
  const sample = await scenario([
      0xa9, 1, 0x85, 2, 0xa6, 2, 0xbd, 0, 0xc2, 0x85, 3,
    ]),
    raw = structuredClone(sample.raw),
    trace = raw.code_trace;
  if (trace.status !== "derived") throw new Error("Expected native source");
  expect(trace.instructions[2]!.data_reads[0]!.ram_origins).toHaveLength(1);
  // Explicit raw-schema boundary mutation; native reachability is not claimed.
  trace.instructions[2]!.data_reads[0]!.ram_origins = [];
  const snapshot = JSON.stringify(raw),
    source = adaptNesTraceGameplaySource(nesCodeTraceReportSchema.parse(raw)),
    values = gameplayValueProvenanceSchema.parse(source.value_provenance),
    selection = selected({ ...sample, values }),
    indexNodes = ancestry(
      {
        ...sample,
        nodes: new Map(values.nodes.map((node) => [node.id, node])),
      },
      selection.sources[0]!,
    );
  expect(JSON.stringify(raw)).toBe(snapshot);
  expect(indexNodes).toContainEqual(
    expect.objectContaining({
      kind: "read",
      read_ref: "/code_trace/instructions/2/data_reads/0",
    }),
  );
  expect(indexNodes.some((node) => node.kind === "constant")).toBe(false);
  expect(
    source.memory_flows?.some(
      (flow) => flow.read_ref === "/code_trace/instructions/2/data_reads/0",
    ),
  ).toBe(false);
  expect(selection.before).toEqual([{ value: 1, bits: null }]);
});

it("keeps selector identity through a committed branch choice but cuts it across an actual call and return", async () => {
  const entry = nesPpuFixture([]).entry,
    branched = await scenario(
      [0xa6, 2, 0xa5, 4, 0xf0, 1, 0xea, 0xbd, 0, 0xc2, 0x85, 3],
      {
        initial_ram: [{ address: 2, value: 1 }],
        branch_choices: [{ address: entry + 4, taken: true }],
      },
    ),
    nodes = ancestry(branched, selected(branched).sources[0]!);
  expect(nodes.flatMap((node) => node.source_refs)).toContain(
    "/code_trace/instructions/2/branch_assumption",
  );
  const main = [0xa6, 2, 0x20, 0x20, 0xc1, 0xbd, 0, 0xc2, 0x85, 3, 2];
  while (main.length < 32) main.push(0xea);
  main.push(0x60);
  const called = await scenario(main, {
    initial_ram: [{ address: 2, value: 1 }],
  });
  expect(
    called.trace.instructions.some(
      (instruction) => instruction.mnemonic === "RTS",
    ),
  ).toBe(true);
  expect(selected(called).sources).toEqual([null]);
  expect(selected(called).before[0].value).toBe(1);
});

it("does not revive a selector through OAM phases or post-cut copies or updates, while a fresh load restores it", async () => {
  for (const corridor of [[0xea], [0x8a, 0xaa], [0xe8], [0xa6, 2]]) {
    const sample = await scenario(
        [
          0xa2,
          1,
          0xa9,
          0,
          0x8d,
          0x14,
          0x40,
          ...corridor,
          0xbd,
          0,
          0xc2,
          0x85,
          3,
        ],
        {
          initial_ram: [{ address: 2, value: 1 }],
          initial_ppu: nesPpuFixtureState({ oam: nesPpuFixtureOam() }),
        },
      ),
      phase = sample.trace.instructions.find(
        (instruction) => "oam_dma_reads" in instruction,
      )!;
    expect(phase).toBeDefined();
    expect("oam_dma_reads" in phase && phase.oam_dma_reads).toHaveLength(256);
    const selection = selected(sample);
    if (corridor[0] === 0xa6)
      expect(ancestry(sample, selection.sources[0]!)).toContainEqual(
        expect.objectContaining({
          kind: "read",
          read_ref: `${ref(phase.index)}/data_reads/0`,
        }),
      );
    else expect(selection.sources).toEqual([null]);
    expect(selection.before[0].value).toBe(corridor[0] === 0xe8 ? 2 : 1);
  }
});

it("preserves unresolved or partial indices without inventing a single ROM selection or enumerating candidates", async () => {
  for (const program of [
    [0xa6, 2, 0xbd, 0, 0xc2, 0x85, 3],
    [0xa5, 2, 0x29, 1, 0xaa, 0xbd, 0, 0xc2, 0x85, 3],
  ]) {
    const sample = await scenario(program),
      lookup = lookups(sample)[0]!;
    expect(lookup.data_reads).toMatchObject([
      { address: null, file_offset: null, value: null },
    ]);
    expect(sample.values?.address_selections ?? []).toEqual([]);
    expect(sample.values?.nodes).toContainEqual(
      expect.objectContaining({
        kind: "read",
        read_ref: `${ref(lookup.index)}/data_reads/0`,
      }),
    );
  }
});

it("keeps 16-bit effective-address wrap and unindexed reads as original memory facts outside ROM selection scope", async () => {
  const wrapped = await scenario([0xa2, 1, 0xbd, 255, 255, 0x85, 3], {
    initial_ram: [{ address: 0, value: 7 }],
  });
  expect(lookups(wrapped)[0]!.data_reads).toMatchObject([
    { address: 0, value: 7, file_offset: null },
  ]);
  expect(wrapped.values?.address_selections ?? []).toEqual([]);
  const unindexed = await scenario([0xad, 1, 0xc2, 0x85, 3]);
  expect(
    unindexed.trace.instructions[0]!.data_reads[0]!.file_offset,
  ).not.toBeNull();
  expect(unindexed.values?.address_selections ?? []).toEqual([]);
});

it("retains one record per actual loop instruction event and drops an unused lookup with no retained value root", async () => {
  const loop = await scenario([
    0xa2, 2, 0xbd, 0, 0xc2, 0x85, 3, 0xca, 0xd0, 0xf8,
  ]);
  expect(loop.values?.address_selections).toHaveLength(2);
  expect(
    new Set(loop.values!.address_selections!.map((selection) => selection.id))
      .size,
  ).toBe(2);
  expect(selected(loop, 0).before[0].value).toBe(2);
  expect(selected(loop, 1).before[0].value).toBe(1);
  const dead = await scenario([0xa2, 1, 0xbd, 0, 0xc2, 0xa9, 0, 0x85, 3]);
  expect(lookups(dead)).toHaveLength(1);
  expect(dead.values?.address_selections ?? []).toEqual([]);
});

it("rejects malformed native qualifications and reserves before new records while preserving the parent", async () => {
  const sample = await scenario([0xa2, 1, 0xbd, 0, 0xc2, 0x85, 3]),
    lookup = lookups(sample)[0]!,
    snapshot = JSON.stringify(sample.raw);
  for (const malformed of [
    { ...lookup, encoding: "unofficial" as const },
    { ...lookup, addressing_mode: "abs" },
    { ...lookup, data_reads: [...lookup.data_reads, ...lookup.data_reads] },
    {
      ...lookup,
      writes: sample.trace.instructions.find(
        (instruction) => instruction.writes.length > 0,
      )!.writes,
    },
  ])
    expect(
      captureNesTraceGameplayAddressSelection(malformed, 0, undefined),
    ).toBeUndefined();
  for (const phase of [
    "nes-value-address-selection",
    "gameplay-address-selection",
    "gameplay-address-selection-proof",
  ]) {
    const error = new Error(phase);
    expect(() =>
      adaptNesTraceGameplaySource(sample.raw, {
        reserve(_bytes, current) {
          if (current === phase) throw error;
        },
      }),
    ).toThrow(error);
    expect(JSON.stringify(sample.raw)).toBe(snapshot);
  }
});
