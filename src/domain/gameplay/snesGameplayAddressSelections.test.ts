import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { snesCartridgeFixture } from "../snes.fixture.js";
import { parseSnesRom } from "../snes.js";
import { mapSnesCpuAddress } from "../snesMapper.js";
import { discoverSnesCode } from "../snesCodeDiscoveryDerivation.js";
import { snesCodeDiscoveryReportSchema } from "../snesCodeDiscovery.js";
import { err, ok } from "../result.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { snesGameplayFixtureBytes } from "./snesGameplay.fixture.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";
import { snesGameplayAddressSelection } from "./snesGameplayAddressSelections.js";
import { snesGameplayRegisterValueFact } from "./snesGameplayValueSources.js";
import {
  gameplayValueNodeInputs,
  gameplayValueProvenanceSchema,
  type GameplayValueByte,
} from "./gameplayValueProvenance.js";

type Sample = Awaited<ReturnType<typeof fixture>>;
const ref = (index: number) => `/discovery/states/${index}`;
const readRef = (index: number, position = 0) =>
  `${ref(index)}/data_reads/${position}`;
async function fixture(
  program: readonly number[],
  options?: { word?: boolean; table?: number; values?: number[] },
) {
  const bytes = snesGameplayFixtureBytes("threshold").bytes;
  bytes.fill(0xdb, 512, 768);
  bytes.set(
    options?.values ?? [0x20, 0x40, 0x60],
    512 + (options?.table ?? 0x100),
  );
  const sample = await snesStateChangeFixture(program, {
    bytes,
    m: !options?.word,
  });
  if (sample.raw.discovery.status !== "derived")
    throw new Error(sample.raw.discovery.reason);
  const states = sample.raw.discovery.states.filter(
      (state) => state.status === "decoded",
    ),
    values = gameplayValueProvenanceSchema.parse(
      sample.source.value_provenance,
    );
  for (const selection of values.address_selections ?? [])
    for (const pointer of selection.source_refs) {
      let value: unknown = sample.raw;
      for (const key of pointer.slice(1).split("/"))
        value = Reflect.get(value as object, key);
      expect(value, pointer).not.toBeUndefined();
    }
  return {
    ...sample,
    raw: { ...sample.raw, discovery: sample.raw.discovery },
    states,
    values,
  };
}
function lookup(sample: Sample) {
  const state = sample.states.find((state) =>
    ["absolute-x", "absolute-y", "absolute-long-x"].includes(
      state.instruction.addressing_mode,
    ),
  );
  if (state === undefined) throw new Error("Missing native indexed read");
  return state;
}
function selection(sample: Pick<Sample, "source">) {
  const selections = sample.source.value_provenance?.address_selections;
  expect(selections).toHaveLength(1);
  const chosen = selections![0]!;
  if (chosen.addressing_mode === "indirect")
    throw new Error("Missing direct indexed selection");
  return chosen;
}
function ancestry(
  sample: Sample,
  sources: readonly (GameplayValueByte | null)[],
) {
  const nodes = new Map(sample.values.nodes.map((node) => [node.id, node])),
    pending = sources.filter((source) => source !== null),
    seen = new Set<string>(),
    found = [];
  for (
    let source = pending.pop();
    source !== undefined;
    source = pending.pop()
  ) {
    if (seen.has(source.node_id)) continue;
    seen.add(source.node_id);
    const node = nodes.get(source.node_id);
    if (node === undefined) throw new Error("Missing selector source node");
    found.push(node);
    pending.push(...gameplayValueNodeInputs(node));
  }
  return found;
}
const seed = [0xa9, 0, 0x8d, 0, 9, 0xee, 0, 9];
const end = [0x8d, 2, 9, 0xc9, 0x40, 0xf0, 1, 0xdb, 0xdb];

it.each([
  ["x", 0xae, [0xbd, 0, 0x81], "absolute-indexed"],
  ["y", 0xac, [0xb9, 0, 0x81], "absolute-indexed"],
  ["x", 0xae, [0xbf, 0, 0x81, 0x80], "long-indexed"],
] as const)(
  "retains original %s address selection without changing the selected value or Boolean subjects",
  async (index, load, encoded, mode) => {
    const sample = await fixture([...seed, load, 0, 9, ...encoded, ...end]),
      state = lookup(sample),
      chosen = selection(sample),
      selector = sample.states.find(
        (item) => item.instruction.mnemonic === (index === "x" ? "LDX" : "LDY"),
      )!,
      nodes = ancestry(sample, chosen.sources);
    expect(chosen).toMatchObject({
      point_id: `snes-state:${state.index}`,
      model: "snes-65c816",
      qualification: "local-discovery-rom-indexed-read",
      addressing_mode: mode,
      index_register: index,
      index_width_bits: 8,
      before: [{ value: 1, bits: { known_mask: 255, value: 1 } }],
      reads: state.data_reads.map((read, position) => ({
        read_ref: readRef(state.index, position),
        cpu_address: read.cpu_address,
        file_offset: "file_offset" in read ? read.file_offset : null,
      })),
    });
    expect(nodes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "read",
          read_ref: readRef(selector.index),
        }),
      ]),
    );
    expect(sample.source.memory_flows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ read_ref: readRef(selector.index) }),
      ]),
    );
    expect(state.data_reads[0]?.value).toBe(0x40);
    expect(
      sample.values.nodes.filter(
        (node) => node.point_id === chosen.point_id && node.kind === "read",
      ),
    ).toHaveLength(1);
    expect(sample.source.input_bit_links).toEqual([]);
    expect(sample.source.input_state_links).toEqual([]);
    expect(
      sample.source.transfers.find((edge) => edge.condition !== null)?.condition
        ?.subjects,
    ).toMatchObject([
      {
        kind: "state-variable",
        address: 0x902,
        access_ref: null,
        relation: "value-equivalent",
      },
    ]);
  },
);

it("shares one word read owner with an independent byte index and retains both native ROM positions", async () => {
  const sample = await fixture(
      [
        ...seed,
        0xc2,
        0x20,
        0xac,
        0,
        9,
        0xb9,
        0,
        0x81,
        0x8d,
        2,
        9,
        0xc9,
        0x34,
        0x12,
        0xf0,
        1,
        0xdb,
        0xdb,
      ],
      { values: [0x20, 0x34, 0x12] },
    ),
    chosen = selection(sample),
    state = lookup(sample);
  expect(state.instruction.context_before).toMatchObject({ m: false, x: true });
  expect(chosen.index_width_bits).toBe(8);
  expect(chosen.sources).toHaveLength(1);
  expect(chosen.reads).toEqual([
    { read_ref: readRef(state.index), cpu_address: 0x8101, file_offset: 769 },
    {
      read_ref: readRef(state.index, 1),
      cpu_address: 0x8102,
      file_offset: 770,
    },
  ]);
  expect(state.data_reads.map((read) => read.value)).toEqual([0x34, 0x12]);
});

it("retains both historical index bytes for a byte load even after X is overwritten", async () => {
  const sample = await fixture(
      [
        0xc2, 0x30, 0xa9, 0, 1, 0x8d, 0, 9, 0xee, 0, 9, 0xe2, 0x20, 0xae, 0, 9,
        0xbf, 0, 0x81, 0x80, 0x8d, 2, 9, 0xa2, 0, 0, 0xc9, 0x40, 0xf0, 1, 0xdb,
        0xdb,
      ],
      { table: 0x201, values: [0x40] },
    ),
    chosen = selection(sample),
    state = lookup(sample),
    selector = sample.states.find(
      (item) => item.instruction.mnemonic === "LDX",
    )!;
  expect(state.instruction.context_before).toMatchObject({ m: true, x: false });
  expect(chosen.index_width_bits).toBe(16);
  expect(chosen.reads).toHaveLength(1);
  expect(chosen.before.map((fact) => fact.value)).toEqual([1, 1]);
  expect(chosen.sources.every((source) => source !== null)).toBe(true);
  expect(
    ancestry(sample, chosen.sources)
      .filter((node) => node.kind === "read")
      .map((node) => node.read_ref)
      .sort(),
  ).toEqual([readRef(selector.index), readRef(selector.index, 1)]);
  expect(
    sample.states.find((item) => item.instruction.mnemonic === "BEQ")?.facts
      .x_value,
  ).toBe(0);
});

it("preserves partial identity slots independently of the original known index bytes", async () => {
  const sample = await fixture(
      [
        0xc2,
        0x30,
        0xa9,
        0,
        1,
        0xe2,
        0x20,
        0xa9,
        1,
        0xaa,
        0xbf,
        0,
        0x81,
        0x80,
        ...end,
      ],
      { table: 0x201, values: [0x40] },
    ),
    chosen = selection(sample);
  expect(chosen.index_width_bits).toBe(16);
  expect(chosen.before.map((fact) => fact.value)).toEqual([1, 1]);
  expect(chosen.sources[0]).not.toBeNull();
  expect(chosen.sources[1]).not.toBeNull();
  const high = sample.states.find(
    (state) => state.instruction.mnemonic === "LDA",
  )!;
  expect(
    ancestry(sample, [chosen.sources[1]!]).filter(
      (node) => node.kind === "constant",
    ),
  ).toMatchObject([
    {
      value: 1,
      point_id: `snes-state:${high.index}`,
      source_refs: [`${ref(high.index)}/instruction/source_bytes/2`],
    },
  ]);
  expect(
    ancestry(sample, chosen.sources).some((node) => node.kind === "unknown"),
  ).toBe(false);
  const opaque = await fixture(
      [
        0xc2,
        0x30,
        0xa9,
        0,
        1,
        0x48,
        0x68,
        0xe2,
        0x20,
        0xa9,
        1,
        0xaa,
        0xbf,
        0,
        0x81,
        0x80,
        ...end,
      ],
      { table: 0x201, values: [0x40] },
    ),
    partial = selection(opaque);
  expect(partial.index_width_bits).toBe(16);
  expect(partial.before.map((fact) => fact.value)).toEqual([1, 1]);
  expect(partial.sources[0]).not.toBeNull();
  expect(partial.sources[1]).toBeNull();
  expect(
    ancestry(opaque, partial.sources).some((node) => node.kind === "unknown"),
  ).toBe(false);
});

it.each([
  ["SEP", [0xe2, 0x10]],
  ["call", [0x20, 0x80, 0x80]],
  ["ordinary branch", [0x80, 0]],
] as const)(
  "keeps %s as an existing register identity boundary",
  async (_name, corridor) => {
    const bytes = snesGameplayFixtureBytes("threshold").bytes;
    bytes[512 + 0x80] = 0x60;
    bytes.set([0x20, 0x40, 0x60], 512 + 0x100);
    const original = await snesStateChangeFixture(
      [...seed, 0xae, 0, 9, ...corridor, 0xbd, 0, 0x81, ...end],
      { bytes },
    );
    const raw = structuredClone(original.raw),
      source = adaptSnesGameplaySource(raw);
    expect(raw).toEqual(original.raw);
    expect(source.value_provenance?.address_selections).toHaveLength(1);
    expect(selection({ source }).sources).toEqual([null]);
    expect(selection({ source }).before[0]?.value).toBe(1);
  },
);

it("does not revive an index through an intermediate frontier, but admits a fresh post-frontier load", async () => {
  const sample = await fixture([
      ...seed,
      0xae,
      0,
      9,
      0xea,
      0xbd,
      0,
      0x81,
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
    message: "Explicit value frontier",
    source_bytes: [],
  });
  const snapshot = structuredClone(raw),
    source = adaptSnesGameplaySource(raw);
  expect(selection({ source }).sources).toEqual([null]);
  expect(raw).toEqual(snapshot);
  const fresh = await fixture([
      ...seed,
      0xea,
      0xae,
      0,
      9,
      0xbd,
      0,
      0x81,
      ...end,
    ]),
    frontier = fresh.states.find(
      (state) => state.instruction.mnemonic === "NOP",
    )!,
    other = structuredClone(fresh.raw);
  other.discovery.frontiers.push({
    state_index: frontier.index,
    address: frontier.address,
    reason: "dma-context",
    message: "Explicit pre-load frontier",
    source_bytes: [],
  });
  expect(
    selection({ source: adaptSnesGameplaySource(other) }).sources[0],
  ).not.toBeNull();
});

it("keeps a real unresolved DMA phase from restoring the earlier register source", async () => {
  const sample = await fixture([
    ...seed,
    0xae,
    0,
    9,
    0xa9,
    1,
    0x8d,
    0x0b,
    0x42,
    0xbd,
    0,
    0x81,
    ...end,
  ]);
  expect(
    sample.raw.discovery.states.some(
      (state) => state.status === "dma-unresolved",
    ),
  ).toBe(true);
  expect(selection(sample).sources).toEqual([null]);
  expect(selection(sample).before[0]?.value).toBe(1);
});

it.each([
  ["ADC", [0xd8, 0x18, 0xa9, 1, 0x7d, 0, 0x81, 0x8d, 2, 9, 0xc9, 0x41]],
  ["CMP", [0xa9, 0x40, 0xdd, 0, 0x81]],
] as const)(
  "retains the actual %s operand lookup without inventing a result operation",
  async (mnemonic, program) => {
    const sample = await fixture([
        ...seed,
        0xae,
        0,
        9,
        ...program,
        0xf0,
        1,
        0xdb,
        0xdb,
      ]),
      state = lookup(sample),
      chosen = selection(sample);
    expect(state.instruction.mnemonic).toBe(mnemonic);
    expect(chosen.reads[0]?.read_ref).toBe(readRef(state.index));
    expect(chosen.sources[0]).not.toBeNull();
    expect(sample.values.nodes.some((node) => node.kind === "arithmetic")).toBe(
      mnemonic === "ADC",
    );
  },
);

it("uses the original selected byte across an indexed page boundary", async () => {
  const sample = await fixture(
    [...seed, 0xae, 0, 9, 0xbd, 0xff, 0x80, ...end],
    { values: [0x40] },
  );
  expect(selection(sample).reads).toEqual([
    {
      read_ref: readRef(lookup(sample).index),
      cpu_address: 0x8100,
      file_offset: 768,
    },
  ]);
});

it("retains the current actual reload, including a same-value later writer", async () => {
  const sample = await fixture([
      ...seed,
      0xae,
      0,
      9,
      0xa9,
      1,
      0x8d,
      0,
      9,
      0xae,
      0,
      9,
      0xbd,
      0,
      0x81,
      ...end,
    ]),
    reloads = sample.states.filter(
      (state) => state.instruction.mnemonic === "LDX",
    ),
    nodes = ancestry(sample, selection(sample).sources);
  expect(nodes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "read",
        read_ref: readRef(reloads[1]!.index),
      }),
    ]),
  );
  expect(nodes).not.toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "read",
        read_ref: readRef(reloads[0]!.index),
      }),
    ]),
  );
  expect(
    sample.source.memory_flows?.find(
      (flow) => flow.read_ref === readRef(reloads[1]!.index),
    )?.write_point_id,
  ).toBe(`snes-state:${reloads[1]!.index - 1}`);
});

it("does not retain an unconsumed lookup and keeps pointer reads distinct from its selected value", async () => {
  const discarded = await fixture([
    ...seed,
    0xae,
    0,
    9,
    0xbd,
    0,
    0x81,
    0xa9,
    0x40,
    ...end,
  ]);
  expect(discarded.values.address_selections).toBeUndefined();
  const indirect = await fixture([
    0xa9,
    0,
    0x85,
    0x20,
    0xa9,
    0x81,
    0x85,
    0x21,
    0xa0,
    1,
    0xb1,
    0x20,
    ...end,
  ]);
  expect(
    indirect.states.find(
      (state) => state.instruction.addressing_mode === "direct-indirect-y",
    )?.data_pointer,
  ).not.toBeNull();
  expect(indirect.values.address_selections).toHaveLength(1);
  const chosen = indirect.values.address_selections![0]!;
  if (chosen.addressing_mode !== "indirect")
    throw new Error("Missing pointer-selected ROM read");
  expect(chosen.pointer.width_bits).toBe(16);
  expect(chosen.pointer.reads).toHaveLength(2);
  expect(chosen.reads).toHaveLength(1);
  for (const pointer of chosen.pointer.reads)
    expect(
      indirect.values.nodes.some(
        (node) => node.kind === "read" && node.read_ref === pointer.read_ref,
      ),
    ).toBe(false);
});

it("omits unknown X width and incomplete or non-ROM read metadata without guessing", async () => {
  const sample = await fixture([...seed, 0xae, 0, 9, 0xbd, 0, 0x81, ...end]),
    native = lookup(sample),
    run = (state: typeof native) =>
      snesGameplayAddressSelection(state, {
        allocation: undefined,
        source: () => null,
        before: (field) => snesGameplayRegisterValueFact(state, field, false),
      });
  const unknown = structuredClone(native);
  unknown.instruction.context_before.x = null;
  expect(run(unknown)).toBeNull();
  const partial = structuredClone(native);
  partial.instruction.context_before.m = false;
  expect(run(partial)).toBeNull();
  const other = structuredClone(native);
  other.data_reads[0] = {
    source: "unavailable",
    cpu_address: 0x8101,
    value: null,
    reason: "Original data byte unavailable",
  };
  expect(run(other)).toBeNull();
  expect(native).toEqual(lookup(sample));
});

it.each(["snes-value-identity", "snes-address-selection"])(
  "admits %s allocation before constructing retained records",
  async (phase) => {
    const sample = await fixture([...seed, 0xae, 0, 9, 0xbd, 0, 0x81, ...end]),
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

it("uses native word reads across a data-bank boundary without remapping their positions", async () => {
  const bytes = snesCartridgeFixture({
    mapping: "hirom",
    size: 0x20000,
    copierHeader: true,
  });
  const program = [0xa2, 1, 0xbd, 0xfe, 0xff, 0x8f, 0, 9, 0x7e, 0xdb];
  bytes.set(program, 512 + 0x8000);
  bytes[512 + 0xffff] = 0x34;
  bytes[512 + 0x10000] = 0x12;
  const parsed = parseSnesRom(bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const graph = await discoverSnesCode(
    (address) => {
      const mapped = mapSnesCpuAddress(parsed.value, address);
      return mapped.status === "rom"
        ? ok({
            value: bytes[mapped.file_offset]!,
            file_offset: mapped.file_offset,
          })
        : err("Outside authored HiROM");
    },
    [
      {
        address: 0x808000,
        entry_source: "caller",
        context: { e: false, m: false, x: true, c: null },
        data_bank: 0x40,
        direct_page: 0,
        stack_pointer: 0x1ff0,
        hdma_events: [],
        interrupt_events: [],
      },
    ],
    { maxWorkItems: 32 },
  );
  const raw = snesCodeDiscoveryReportSchema.parse({
      cartridge: {
        artifact: {
          path: "/synthetic/indexed-hirom.sfc",
          bytes: bytes.length,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        },
        header: parsed.value,
        address_lookup: null,
        offset_lookup: null,
        limitations: ["Authored literal source; no observed gameplay."],
      },
      discovery: { ...graph, status: "derived" },
    }),
    snapshot = structuredClone(raw),
    source = adaptSnesGameplaySource(raw);
  expect(source.value_provenance?.address_selections).toHaveLength(1);
  expect(
    source.value_provenance?.address_selections?.[0]?.reads.map((read) => [
      read.cpu_address,
      read.file_offset,
    ]),
  ).toEqual([
    [0x40ffff, 512 + 0xffff],
    [0x410000, 512 + 0x10000],
  ]);
  expect(raw).toEqual(snapshot);
});
