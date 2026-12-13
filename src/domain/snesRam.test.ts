import { expect, it } from "vitest";
import {
  discoverSnesCode,
  type SnesDiscoveryRoot,
} from "./snesCodeDiscoveryDerivation.js";
import {
  discoverSnesCodeInputSchema,
  snesCodeDiscoverySchema,
  type SnesCodeDiscovery,
} from "./snesCodeDiscovery.js";
import { err, ok } from "./result.js";
import { snesRamInvalidationSchema } from "./snesRam.js";
import { SnesDiscoveryRam } from "./snesDiscoveryRam.js";
import { initialSnesFlowFacts } from "./snesControlFlow.js";

it("bounds unchanged partial value versions while retaining every physical producer", () => {
  const context = { e: false, m: true, x: true, c: false };
  for (const count of [128, 256, 512]) {
    const ram = new SnesDiscoveryRam(() => err("No ROM"), {
      bytes: [],
      frames: [],
    });
    const source = { kind: "register", register: "a", part: "low" } as const;
    const bits = { known_mask: 0x7f, value: 0x6b };
    const first = ram.begin(0, initialSnesFlowFacts(), context);
    first.write(0x7e0600, null, source, true, 0, bits);
    const original = first.commit(initialSnesFlowFacts());
    let facts = original;
    for (let state = 1; state <= count; state++) {
      const repeated = ram.begin(state, facts, context);
      repeated.write(0x7e0600, null, source, true, 0, bits);
      facts = repeated.commit(facts);
      expect(facts.ram_version).toBe(original.ram_version);
      const physical = ram.writes[repeated.write_indices[0]!]!;
      expect(physical.state_index).toBe(state);
      expect(physical.byte_facts?.origin_state).toBe(state);
    }
    expect(ram.writes.length).toBe(count + 1);
    expect(ram.versions.length).toBe(1);
    const read = ram.read(ram.root(facts.ram_version), 0x7e0600);
    expect(read).toMatchObject({ value: null, write_index: 0 });
    expect(first.knownByte(read)).toMatchObject({ ...bits, origin_state: 0 });
    for (const next of [
      { known_mask: 0x7f, value: 0x6a },
      { known_mask: 0x3f, value: 0x2a },
      null,
      null,
    ]) {
      const changed = ram.begin(ram.writes.length, facts, context);
      changed.write(0x7e0600, null, source, true, 0, next);
      const after = changed.commit(facts);
      expect(after.ram_version).not.toBe(facts.ram_version);
      facts = after;
    }
    expect(ram.read(ram.root(original.ram_version), 0x7e0600)).toMatchObject({
      value: null,
      write_index: 0,
    });
  }
});

it("preserves bus-ordered repeated full clobbers and fresh writes in one persistent RAM transaction", () => {
  const context = { e: false, m: true, x: true, c: false };
  const ram = new SnesDiscoveryRam(() => err("No ROM"), {
    bytes: [],
    frames: [],
  });
  const initial = ram.begin(0, initialSnesFlowFacts(), context);
  initial.write(0x7e0400, 0, { kind: "zero" });
  const before = initial.commit(initialSnesFlowFacts());
  const changed = ram.begin(1, before, context);
  changed.unknownWrite("First unmodeled bus write");
  changed.write(0x7f0000, 0, { kind: "zero" });
  changed.unknownWrite("Second unmodeled bus write");
  changed.unknownWrite("Third unmodeled bus write");
  changed.write(0x7e1fff, 0, { kind: "zero" });
  const after = changed.commit(before);
  expect(changed.invalidations.map((i) => i.write_position)).toEqual([0, 1, 1]);
  expect(ram.read(ram.root(after.ram_version), 0x7e1fff)).toMatchObject({
    value: 0,
    write_index: changed.write_indices[1],
  });
  expect(ram.read(ram.root(after.ram_version), 0x7e0400)).toMatchObject({
    value: null,
    write_index: null,
  });
  expect(ram.read(ram.root(after.ram_version), 0x7f0000)).toMatchObject({
    value: null,
    write_index: null,
  });
  expect(ram.read(ram.root(before.ram_version), 0x7e0400)).toMatchObject({
    value: 0,
    write_index: initial.write_indices[0],
  });
});

it("requires a physical write position within the four-write instruction limit", () => {
  for (const write_position of [-1, 0.5, 5, null, undefined])
    expect(
      snesRamInvalidationSchema.safeParse({
        start: 0,
        end: 0x20000,
        write_position,
        reason: "Ordered clobber",
      }).success,
    ).toBe(false);
});

it("rejects ambiguous physical invalidation encodings and unknown value bits", () => {
  for (const invalidation of [
    { start: 1, end: 1, reason: "empty" },
    { start: -1, end: 1, reason: "outside physical WRAM" },
    { known_mask: 0x100f0, value: 1, reason: "unknown value bit" },
    { known_mask: 0x20000, value: 0, reason: "outside physical WRAM" },
    { known_mask: 0x10000, value: 0x10000, reason: "contiguous bank" },
    { known_mask: 0x1ffff, value: 0x40e0, reason: "single byte range" },
    {
      domain: { known_mask: 0x1ff00, offset: 0x3000, span: 0 },
      reason: "product must use a range",
    },
    { domain: { known_mask: 0, offset: 0, span: 0 }, reason: "full range" },
    {
      domain: { known_mask: 0x1ff00, offset: 0x3001, span: 256 },
      reason: "filled low hole",
    },
    {
      known_mask: 0x100f0,
      value: 0,
      start: 0,
      end: 0x10000,
      reason: "two forms",
    },
  ])
    expect(
      snesRamInvalidationSchema.safeParse({
        ...invalidation,
        write_position: 0,
      }).success,
    ).toBe(false);
  expect(
    snesRamInvalidationSchema.parse({
      known_mask: 0x100f0,
      value: 0,
      reason: "sparse Y",
      write_position: 0,
    }),
  ).toEqual({
    known_mask: 0x100f0,
    value: 0,
    reason: "sparse Y",
    write_position: 0,
  });
});

const programGraph = (
  program: readonly number[],
  assumptions: Partial<SnesDiscoveryRoot> = {},
) => {
  const source = new Map(
    program.map((value, offset) => [0x8000 + offset, value]),
  );
  return discoverSnesCode(
    (address) => {
      const value = source.get(address);
      return value === undefined
        ? err("Not source ROM")
        : ok({ value, file_offset: address });
    },
    [
      {
        address: 0x8000,
        entry_source: "caller",
        context: { e: false, m: true, x: true, c: null },
        stack_pointer: 0x1ff0,
        ...assumptions,
      },
    ],
    { maxWorkItems: 50 },
  );
};

it("rejects invented CPU/PPU/APU register write footprints, preserving unknown device boundaries", async () => {
  for (const address of [0x4200, 0x420e, 0x2140, 0xbf217f]) {
    const graph = await programGraph([
      0xa9,
      0x80,
      0x8f,
      address & 255,
      (address >>> 8) & 255,
      address >>> 16,
      0xdb,
    ]);
    expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
    const selected = graph.states.findIndex(
      (state) => state.status === "decoded" && state.other_writes.length !== 0,
    );
    for (const admission of address === 0x4200
      ? (["ppu-register", "apu-register", "rom-ignored", "unmodeled"] as const)
      : address === 0x420e
        ? (["cpu-register", "ppu-register", "apu-register"] as const)
        : ([
            "cpu-register",
            "ppu-register",
            "rom-ignored",
            "unmodeled",
          ] as const)) {
      const forged = structuredClone(graph);
      const state = forged.states[selected]!;
      if (state.status !== "decoded")
        throw new Error("Missing I/O fixture state");
      state.other_writes[0]!.admission = admission;
      expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
    }
  }
});

it.each([
  {
    mnemonic: "PLB",
    program: [0xa9, 0x7e, 0x48, 0xab, 0xdb],
    field: "dbr_value",
    value: 0x7e,
  },
  {
    mnemonic: "PLA",
    program: [0xa9, 0x55, 0x48, 0xa9, 0x33, 0x68, 0xdb],
    field: "a_low",
    value: 0x55,
  },
  {
    mnemonic: "PLX",
    program: [0xa2, 0x55, 0xda, 0xa2, 0x33, 0xfa, 0xdb],
    field: "x_value",
    value: 0x55,
  },
  {
    mnemonic: "PLY",
    program: [0xa0, 0x55, 0x5a, 0xa0, 0x33, 0x7a, 0xdb],
    field: "y_value",
    value: 0x55,
  },
  {
    mnemonic: "PLD",
    program: [0xa9, 0x34, 0x12, 0x5b, 0x0b, 0xa9, 0x78, 0x56, 0x5b, 0x2b, 0xdb],
    field: "d_value",
    value: 0x1234,
  },
] as const)(
  "rejects forged $mnemonic restoration even when its successor agrees",
  async ({ mnemonic, program, field, value }) => {
    const graph = await programGraph(program, {
      context: { e: false, m: mnemonic !== "PLD", x: true, c: null },
    });
    expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
    const pulled = graph.states.find(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === mnemonic,
    );
    expect(pulled?.status === "decoded" && pulled.facts_after[field]).toBe(
      value,
    );
    const forged = structuredClone(graph);
    const pop = forged.states[pulled!.index]!;
    const next = forged.states.find(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === "STP",
    );
    if (pop.status !== "decoded" || next?.status !== "decoded")
      throw new Error("Missing fixture states");
    pop.facts_after[field] = 0x12;
    next.facts[field] = next.facts_after[field] = 0x12;
    expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
  },
);

it.each([
  ["PHA", [0xa9, 0x55, 0x48, 0xdb]],
  ["PHX", [0xa2, 0x55, 0xda, 0xdb]],
  ["PHY", [0xa0, 0x55, 0x5a, 0xdb]],
  ["PHB", [0x8b, 0xdb]],
  ["PHD", [0x0b, 0xdb]],
  ["PHK", [0x4b, 0xdb]],
  ["PEA", [0xf4, 0x34, 0x12, 0xdb]],
  ["PER", [0x62, 0x34, 0x12, 0xdb]],
  ["PEI", [0xd4, 0x10, 0xdb]],
] as const)(
  "rejects forged %s source bytes despite matching RAM writers",
  async (_mnemonic, program) => {
    const graph = await programGraph(program, {
      data_bank: 0x7e,
      direct_page: 0x1234,
    });
    expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
    const forged = structuredClone(graph);
    forged.stack_bytes[0]!.value = 0x99;
    const write = forged.ram_writes.find(
      (write) =>
        write.source.kind === "stack" && write.source.stack_index === 0,
    )!;
    write.value = 0x99;
    expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
    const push = graph.states[graph.stack_bytes[0]!.origin_state]!;
    if (push.status === "decoded" && push.instruction.source_bytes.length > 1) {
      const incomplete = structuredClone(graph);
      const state = incomplete.states[push.index]!;
      if (state.status === "decoded") state.instruction.source_bytes.length = 1;
      expect(snesCodeDiscoverySchema.safeParse(incomplete).success).toBe(false);
    }
  },
);

it.each([
  { program: [0xab, 0xdb], field: "dbr_value", expected: null, m: true },
  { program: [0x68, 0xdb], field: "a_low", expected: null, m: null },
  {
    program: [0xa9, 0x34, 0x12, 0xe2, 0x20, 0x68, 0xdb],
    field: "a_high",
    expected: 0x12,
    m: false,
  },
  {
    program: [0xa9, 0x34, 0x12, 0x48, 0xe2, 0x20, 0x68, 0xc2, 0x20, 0x68, 0xdb],
    field: "a_low",
    expected: 0x12,
    m: false,
  },
] as const)(
  "rejects invented values after a partial or unqualified pull ($field, $m)",
  async ({ program, field, expected, m }) => {
    const graph = await programGraph(program, {
      context: { e: false, m, x: true, c: null },
      data_bank: 0,
    });
    expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
    const next = graph.states.find(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === "STP",
    )!;
    expect(next.facts[field]).toBe(expected);
    const forged = structuredClone(graph);
    const stop = forged.states[next.index]!;
    const edge = forged.edges.find((edge) => edge.to_state === stop.index)!;
    const pop = forged.states[edge.from_state]!;
    if (pop.status !== "decoded" || stop.status !== "decoded")
      throw new Error("Missing fixture states");
    pop.facts_after[field] = stop.facts[field] = stop.facts_after[field] = 0x13;
    expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
  },
);

it("rejects forged RAM value witnesses, path versions and byte provenance without throwing", async () => {
  const source = new Map<number, number>();
  [0xa9, 0x10, 0x85, 0x20, 0xa9, 0x81, 0x85, 0x21, 0x6c, 0x20, 0].forEach(
    (value, offset) => source.set(0x8000 + offset, value),
  );
  source.set(0x8110, 0xdb);
  const graph = await discoverSnesCode(
    (address) => {
      const value = source.get(address);
      return value === undefined
        ? err("Not source ROM")
        : ok({ value, file_offset: address });
    },
    [
      {
        address: 0x8000,
        entry_source: "caller",
        context: { e: true, m: true, x: true, c: null },
        direct_page: 0,
      },
    ],
    { maxWorkItems: 50 },
  );
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
  const edits: ((graph: SnesCodeDiscovery) => void)[] = [
    (graph) => {
      graph.ram_versions[0]!.parent_index = 0;
    },
    (graph) => {
      graph.ram_versions[0]!.origin_state = 0;
    },
    (graph) => {
      graph.ram_writes[0]!.value = 0x20;
    },
    (graph) => {
      graph.ram_writes[0]!.ram_offset = 0x21;
    },
    (graph) => {
      graph.ram_writes[0]!.cpu_address = 0x400020;
    },
    (graph) => {
      graph.ram_writes[0]!.source = { kind: "zero" };
    },
    (graph) => {
      graph.ram_writes[0]!.definite = false;
    },
    (graph) => {
      graph.indirect_pointers[0]!.ram_version = null;
    },
    (graph) => {
      const byte = graph.indirect_pointers[0]!.source_bytes[0]!;
      if (byte.source === "ram") byte.write_index = 1;
    },
    (graph) => {
      const byte = graph.indirect_pointers[0]!.source_bytes[0]!;
      if (byte.source === "ram") byte.write_index = 9000;
    },
    (graph) => {
      graph.indirect_pointers[0]!.source_bytes[0] = {
        source: "rom",
        cpu_address: 0x20,
        file_offset: 100,
        value: 0x10,
      };
    },
    (graph) => {
      const state = graph.states[1]!;
      if (state.status === "decoded") state.ram_writes = [];
    },
    (graph) => {
      const state = graph.states[0]!;
      if (state.status === "decoded") state.instruction.source_bytes.length = 1;
    },
  ];
  for (const edit of edits) {
    const forged = structuredClone(graph);
    edit(forged);
    expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
  }
  for (const field of ["initial_direct_page", "initial_data_bank"])
    for (const value of [
      -1,
      1.5,
      field === "initial_direct_page" ? 65536 : 256,
    ])
      expect(
        discoverSnesCodeInputSchema.safeParse({
          path: "/game.sfc",
          roots: [{ address: "reset", [field]: value }],
        }).success,
      ).toBe(false);
  expect(
    discoverSnesCodeInputSchema.parse({
      path: "/game.sfc",
      roots: [
        {
          address: "reset",
          initial_direct_page: null,
          initial_data_bank: null,
        },
      ],
    }).roots[0],
  ).toMatchObject({ initial_direct_page: null, initial_data_bank: null });
});
