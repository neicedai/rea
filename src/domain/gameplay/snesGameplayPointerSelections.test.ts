import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { snesCartridgeFixture } from "../snes.fixture.js";
import { parseSnesRom } from "../snes.js";
import { mapSnesCpuAddress } from "../snesMapper.js";
import {
  discoverSnesCode,
  type SnesDiscoveryRoot,
} from "../snesCodeDiscoveryDerivation.js";
import { snesCodeDiscoveryReportSchema } from "../snesCodeDiscovery.js";
import { err, ok } from "../result.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";
import { snesGameplayPointerSelection } from "./snesGameplayPointerSelections.js";
import { snesGameplayRegisterValueFact } from "./snesGameplayValueSources.js";

const store = (values: readonly number[], address = 0x20) =>
  values.flatMap((value, position) => [
    0xa9,
    value,
    0x8d,
    (address + position) & 255,
    (address + position) >>> 8,
  ]);
const end = [0x8d, 2, 9, 0xc9, 0x40, 0xf0, 1, 0xdb, 0xdb];
async function fixture(
  program: readonly number[],
  options: {
    root?: Partial<SnesDiscoveryRoot>;
    mapping?: "lorom" | "hirom";
    tables?: readonly (readonly [number, readonly number[]])[];
  } = {},
) {
  const bytes = snesCartridgeFixture({
      mapping: options.mapping ?? "lorom",
      size: 0x20000,
      copierHeader: true,
    }),
    parsed = parseSnesRom(bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const put = (address: number, values: readonly number[]) => {
    for (const [position, value] of values.entries()) {
      const mapped = mapSnesCpuAddress(parsed.value, address + position);
      if (mapped.status !== "rom") throw new Error("Unmapped literal ROM");
      bytes[mapped.file_offset] = value;
    }
  };
  put(0x808000, [...program, 0xdb]);
  for (const [address, values] of options.tables ?? [[0x008100, [0x40, 0x80]]])
    put(address, values);
  const ready = parseSnesRom(bytes);
  if (!ready.ok) throw new Error(ready.error);
  const graph = await discoverSnesCode(
    (address) => {
      const mapped = mapSnesCpuAddress(ready.value, address);
      return mapped.status === "rom"
        ? ok({
            value: bytes[mapped.file_offset]!,
            file_offset: mapped.file_offset,
          })
        : err("Outside authored pointer fixture ROM");
    },
    [
      {
        address: 0x808000,
        entry_source: "caller",
        context: { e: false, m: true, x: true, c: null },
        data_bank: 0,
        direct_page: 0,
        stack_pointer: 0x1ff0,
        hdma_events: [],
        interrupt_events: [],
        decimal_mode: false,
        ...options.root,
      },
    ],
    { maxWorkItems: 128 },
  );
  const raw = snesCodeDiscoveryReportSchema.parse({
    cartridge: {
      artifact: {
        path: "/synthetic/sfc-pointer-selection.sfc",
        bytes: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      },
      header: ready.value,
      address_lookup: null,
      offset_lookup: null,
      limitations: ["Authored literal source; no observed gameplay."],
    },
    discovery: { ...graph, status: "derived" },
  });
  if (raw.discovery.status !== "derived") throw new Error(raw.discovery.reason);
  const snapshot = structuredClone(raw),
    source = adaptSnesGameplaySource(raw);
  expect(raw).toEqual(snapshot);
  const states = graph.states.filter((state) => state.status === "decoded");
  return { raw: { ...raw, discovery: raw.discovery }, source, states };
}
type Sample = Awaited<ReturnType<typeof fixture>>;
function selection(sample: Sample) {
  const records = sample.source.value_provenance?.address_selections;
  expect(records).toHaveLength(1);
  const selected = records![0]!;
  if (selected.addressing_mode !== "indirect")
    throw new Error("Missing indirect selection");
  return selected;
}
function lookup(sample: Sample) {
  const state = sample.states.find((state) => state.data_pointer !== null);
  if (state === undefined) throw new Error("Missing native pointer reads");
  return state;
}
function assertPointerProofs(sample: Sample) {
  const selected = selection(sample),
    native = lookup(sample);
  expect(selected).toMatchObject({
    point_id: `snes-state:${native.index}`,
    model: "snes-65c816",
    qualification: "local-discovery-rom-pointer-read",
  });
  expect(selected.pointer.reads.map((read) => read.cpu_address)).toEqual(
    native.data_pointer!.source_bytes.map((read) => read.cpu_address),
  );
  expect(selected.reads).toEqual(
    native.data_reads.map((read, position) => {
      if (read.source !== "rom") throw new Error("Missing original ROM byte");
      return {
        read_ref: `/discovery/states/${native.index}/data_reads/${position}`,
        cpu_address: read.cpu_address,
        file_offset: read.file_offset,
      };
    }),
  );
  for (const [position, read] of selected.pointer.reads.entries()) {
    expect(read.read_ref).toBe(
      `/discovery/states/${native.index}/data_pointer/source_bytes/${position}`,
    );
    expect(sample.source.nodes.flatMap((node) => node.accesses)).toContainEqual(
      expect.objectContaining({
        source_ref: read.read_ref,
        kind: "read",
        purpose: "data",
      }),
    );
    expect(
      sample.source.memory_flows?.some(
        (flow) => flow.read_ref === read.read_ref,
      ),
    ).toBe(false);
    expect(
      sample.source.value_provenance?.nodes.some(
        (node) => node.kind === "read" && node.read_ref === read.read_ref,
      ),
    ).toBe(false);
    if (read.flow !== null)
      expect(read.flow).toMatchObject({
        read_ref: read.read_ref,
        read_point_id: selected.point_id,
      });
  }
  for (const ref of selected.source_refs) {
    let value: unknown = sample.raw;
    for (const key of ref.slice(1).split("/"))
      value = Reflect.get(value as object, key);
    expect(value, ref).not.toBeUndefined();
  }
}

it.each(
  (
    [
      ["(d)", [0, 0x81], [], [0xb2, 0x20], null],
      ["(d,X)", [0, 0x81], [0xa2, 2], [0xa1, 0x1e], "pointer-address"],
      ["(d),Y", [0xff, 0x80], [0xa0, 1], [0xb1, 0x20], "data-address"],
      ["[d]", [0, 0x81, 0x80], [], [0xa7, 0x20], null],
      ["[d],Y", [0xff, 0x80, 0x80], [0xa0, 1], [0xb7, 0x20], "data-address"],
      ["(d,S),Y", [0, 0x81], [0xa0, 0], [0xb3, 1], "data-address"],
    ] as const
  ).map(([name, pointer, setup, instruction, stage]) => ({
    name,
    pointer,
    setup,
    instruction,
    stage,
  })),
)(
  "retains $name actual pointer bytes and their independent physical writers",
  async ({ name, pointer, setup, instruction, stage }) => {
    const sample = await fixture([
        ...store(pointer, name === "(d,S),Y" ? 0x1ff1 : 0x20),
        ...setup,
        ...instruction,
        ...end,
      ]),
      selected = selection(sample);
    assertPointerProofs(sample);
    expect(selected.pointer.width_bits).toBe(pointer.length * 8);
    expect(selected.pointer.reads.every((read) => read.flow !== null)).toBe(
      true,
    );
    expect(selected.index === null ? null : selected.index.stage).toBe(stage);
    if (selected.index !== null) {
      expect(selected.index.width_bits).toBe(8);
      expect(selected.index.sources.every((source) => source !== null)).toBe(
        true,
      );
    }
  },
);

it("keeps pointer, index and operand widths independent with historical Y before a later overwrite", async () => {
  const sample = await fixture([
      ...store([0xff, 0x80]),
      0xc2,
      0x10,
      0xa0,
      1,
      0,
      0xc2,
      0x20,
      0xb1,
      0x20,
      0x8d,
      2,
      9,
      0xa0,
      0,
      0,
      0xe2,
      0x10,
      0xdb,
    ]),
    selected = selection(sample),
    native = lookup(sample);
  assertPointerProofs(sample);
  expect(selected.pointer.width_bits).toBe(16);
  expect(selected.reads).toHaveLength(2);
  expect(selected.index).toMatchObject({
    register: "y",
    width_bits: 16,
    before: [{ value: 1 }, { value: 0 }],
  });
  expect(selected.index?.sources).toHaveLength(2);
  expect(native.facts.y_value).toBe(1);
  expect(sample.states.at(-1)?.facts.y_value).toBe(0);
});

it("does not require X width for unindexed indirect modes", async () => {
  const sample = await fixture([...store([0, 0x81]), 0xb2, 0x20, ...end], {
    root: { context: { e: false, m: true, x: null, c: null } },
  });
  expect(selection(sample).index).toBeNull();
  expect(lookup(sample).instruction.context_before.x).toBeNull();
});

it.each([
  ["SEP", [0xe2, 0x10]],
  ["branch", [0x80, 0]],
  ["call", [0x20, 0x80, 0x80]],
] as const)(
  "preserves the %s register boundary without erasing the actual pointer reads",
  async (_name, corridor) => {
    const sample = await fixture(
        [...store([0xff, 0x80]), 0xa0, 1, ...corridor, 0xb1, 0x20, ...end],
        {
          tables: [
            [0x008080, [0x60]],
            [0x008100, [0x40]],
          ],
        },
      ),
      chosen = selection(sample);
    expect(chosen.index).toMatchObject({
      sources: [null],
      before: [{ value: 1 }],
    });
    expect(chosen.pointer.reads.every((read) => read.flow !== null)).toBe(true);
  },
);

it("does not carry pointer writers or index identities through an intermediate frontier", async () => {
  const sample = await fixture([
      ...store([0xff, 0x80]),
      0xa0,
      1,
      0xea,
      0xb1,
      0x20,
      ...end,
    ]),
    boundary = sample.states.find(
      (state) => state.instruction.mnemonic === "NOP",
    )!,
    raw = structuredClone(sample.raw);
  raw.discovery.frontiers.push({
    state_index: boundary.index,
    address: boundary.address,
    reason: "dma-context",
    message: "Explicit value frontier metadata",
    source_bytes: [],
  });
  const snapshot = structuredClone(raw),
    chosen = selection({ ...sample, source: adaptSnesGameplaySource(raw) });
  expect(chosen.index).toMatchObject({ sources: [null] });
  expect(chosen.pointer.reads.every((read) => read.flow === null)).toBe(true);
  expect(raw).toEqual(snapshot);
});

it("keeps an actual unresolved DMA phase from restoring pointer values and accepts fresh post-phase reads", async () => {
  const dma = [0xa9, 1, 0x8d, 0x0b, 0x42];
  const sample = await fixture([
    ...store([0xff, 0x80]),
    0xa0,
    1,
    ...dma,
    0xb1,
    0x20,
    ...end,
  ]);
  expect(
    sample.raw.discovery.states.some(
      (state) => state.status === "dma-unresolved",
    ),
  ).toBe(true);
  expect(lookup(sample).data_pointer?.data_address).toBeNull();
  expect(sample.source.value_provenance?.address_selections).toBeUndefined();
  const fresh = await fixture([
      ...dma,
      ...store([0xff, 0x80]),
      0xa0,
      1,
      0xb1,
      0x20,
      ...end,
    ]),
    chosen = selection(fresh);
  expect(chosen.index?.sources.every((source) => source !== null)).toBe(true);
  expect(chosen.pointer.reads.every((read) => read.flow !== null)).toBe(true);
});

it("retains native emulation direct-page pointer wrapping without treating slots as consecutive addresses", async () => {
  const sample = await fixture(
    [...store([0], 0xff), ...store([0x81], 0), 0xb2, 0xff, ...end],
    {
      root: {
        context: { e: true, m: true, x: true, c: null },
        stack_pointer: 0x1f0,
      },
    },
  );
  assertPointerProofs(sample);
  expect(
    selection(sample).pointer.reads.map((read) => read.cpu_address),
  ).toEqual([255, 0]);
});

it("retains a direct NZ consumer and an arithmetic operand without requiring a store", async () => {
  const direct = await fixture([
      ...store([0, 0x81]),
      0xb2,
      0x20,
      0x30,
      1,
      0xdb,
      0xdb,
    ]),
    arithmetic = await fixture([
      ...store([0, 0x81]),
      0xa0,
      0,
      0xa9,
      1,
      0x18,
      0x71,
      0x20,
      0x30,
      1,
      0xdb,
      0xdb,
    ]);
  expect(selection(direct).pointer.reads).toHaveLength(2);
  expect(selection(arithmetic).pointer.reads).toHaveLength(2);
  expect(arithmetic.source.value_provenance?.nodes).toContainEqual(
    expect.objectContaining({ kind: "arithmetic", operator: "ADC" }),
  );
});

it("does not revive a discarded ROM read or use the later pointer writer", async () => {
  const discarded = await fixture([
    ...store([0, 0x81]),
    0xb2,
    0x20,
    0xa9,
    1,
    ...end,
  ]);
  expect(discarded.source.value_provenance?.address_selections).toBeUndefined();
  const sample = await fixture([
      ...store([0, 0x81]),
      0xb2,
      0x20,
      0x64,
      0x20,
      0x64,
      0x21,
      ...end,
    ]),
    selected = selection(sample),
    native = lookup(sample);
  for (const read of selected.pointer.reads)
    expect(
      sample.states.find(
        (state) => `snes-state:${state.index}` === read.flow?.write_point_id,
      )!.index,
    ).toBeLessThan(native.index);
});

it("selects the latest physical same-value writer independently of a reused native value witness", async () => {
  const sample = await fixture([
      ...store([0, 0x81]),
      0xa9,
      0x81,
      0x85,
      0x21,
      0xb2,
      0x20,
      ...end,
    ]),
    native = lookup(sample),
    selected = selection(sample),
    high = native.data_pointer!.source_bytes[1]!;
  if (high.source !== "ram")
    throw new Error("Missing literal pointer RAM read");
  expect(high.write_index).not.toBeNull();
  expect(selected.pointer.reads[1].flow!.write_ref).not.toBe(
    `/discovery/ram_writes/${high.write_index}`,
  );
  expect(selected.pointer.reads[1].flow!.write_point_id).toBe(
    `snes-state:${native.index - 1}`,
  );
});

it.each([0x1ff0, undefined])(
  "keeps protected stack pointer reads as actual reads without inventing a physical writer (%s)",
  async (stack_pointer) => {
    const sample = await fixture(
      [
        ...(stack_pointer === undefined
          ? [
              0xc2, 0x20, 0xad, 0x18, 0x42, 0x29, 0x7f, 0, 0x09, 0, 1, 0x1b,
              0xe2, 0x20,
            ]
          : []),
        0xa9,
        0x81,
        0x48,
        0xa9,
        0,
        0x48,
        0xa0,
        0,
        0xb3,
        1,
        ...end,
      ],
      { root: { stack_pointer } },
    );
    const selected = selection(sample);
    assertPointerProofs(sample);
    expect(selected.pointer.reads.every((read) => read.flow === null)).toBe(
      true,
    );
    if (stack_pointer === undefined)
      expect(selected.pointer.reads.map((read) => read.cpu_address)).toEqual([
        null,
        null,
      ]);
  },
);

it("uses original word ROM byte coordinates across a bank without remapping or pointer-slot collapse", async () => {
  const sample = await fixture(
    [...store([0xff, 0xff, 0x40]), 0xc2, 0x20, 0xa7, 0x20, 0x8d, 2, 9, 0xdb],
    {
      mapping: "hirom",
      tables: [
        [0x40ffff, [0x34]],
        [0x410000, [0x12]],
      ],
    },
  );
  assertPointerProofs(sample);
  expect(selection(sample).reads.map((read) => read.cpu_address)).toEqual([
    0x40ffff, 0x410000,
  ]);
  expect(selection(sample).pointer.reads).toHaveLength(3);
});

it("omits partial pointer, non-ROM operand and unknown indexed width without guessing source slots", async () => {
  const incomplete = await fixture([...store([0]), 0xb2, 0x20, ...end]);
  expect(
    incomplete.source.value_provenance?.address_selections,
  ).toBeUndefined();
  const sample = await fixture([
      ...store([0xff, 0x80]),
      0xa0,
      1,
      0xb1,
      0x20,
      ...end,
    ]),
    native = lookup(sample),
    run = (state: typeof native) =>
      snesGameplayPointerSelection(state, {
        allocation: undefined,
        source: () => null,
        before: (field) => snesGameplayRegisterValueFact(state, field, false),
        pointerFlow: () => null,
      }),
    partial = structuredClone(native),
    unknownIndex = structuredClone(native),
    nonRom = structuredClone(native);
  partial.data_pointer!.source_bytes.splice(0, 1);
  unknownIndex.instruction.context_before.x = null;
  nonRom.data_reads[0] = {
    source: "unavailable",
    value: null,
    cpu_address: 0x8100,
    reason: "Authored helper boundary",
  };
  expect(run(partial)).toBeNull();
  expect(run(unknownIndex)).toBeNull();
  expect(run(nonRom)).toBeNull();
  expect(run(native)?.index).toMatchObject({
    sources: [null],
    before: [{ value: 1 }],
  });
});

it.each(["snes-pointer-selection", "snes-pointer-memory-read"])(
  "admits %s before constructing the new packet or flow",
  async (phase) => {
    const sample = await fixture([...store([0, 0x81]), 0xb2, 0x20, ...end]),
      snapshot = structuredClone(sample.raw);
    expect(() =>
      adaptSnesGameplaySource(sample.raw, {
        reserve: (_bytes, current) => {
          if (current === phase) throw new Error(phase);
        },
      }),
    ).toThrow(phase);
    expect(sample.raw).toEqual(snapshot);
  },
);
