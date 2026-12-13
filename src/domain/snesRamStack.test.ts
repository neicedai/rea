import { expect, it } from "vitest";
import {
  discoverSnesCode,
  type SnesDiscoveryRoot,
} from "./snesCodeDiscoveryDerivation.js";
import {
  snesCodeDiscoverySchema,
  type SnesCodeDiscovery,
} from "./snesCodeDiscovery.js";
import { err, ok } from "./result.js";

const store = (address: number, value: number) => [
  0xa9,
  value,
  0x8f,
  address & 255,
  (address >>> 8) & 255,
  address >>> 16,
];
const run = async (
  pieces: readonly (readonly [number, readonly number[]])[],
  extra: Partial<SnesDiscoveryRoot> = {},
) => {
  const rom = new Map<number, number>();
  for (const [address, code] of pieces)
    code.forEach((value, offset) => rom.set(address + offset, value));
  return snesCodeDiscoverySchema.parse(
    await discoverSnesCode(
      (address) => {
        const value = rom.get(address);
        return value === undefined
          ? err("Outside authored ROM")
          : ok({ value, file_offset: address });
      },
      [
        {
          address: 0x808000,
          entry_source: "caller",
          context: { e: false, m: true, x: true, c: null },
          stack_pointer: 0x1ff0,
          ...extra,
        },
      ],
      { maxWorkItems: 100 },
    ),
  );
};
const named = (graph: SnesCodeDiscovery, mnemonic: string) => {
  const state = graph.states.find(
    (state) =>
      state.status === "decoded" && state.instruction.mnemonic === mnemonic,
  );
  if (state?.status !== "decoded") throw new Error(`Missing ${mnemonic}`);
  return state;
};

it("clears a saved M bit with AND and uses the restored word width for a RAM call", async () => {
  const graph = await run(
    [
      [
        0x808000,
        [
          0x08, 0x68, 0x29, 0xdf, 0x48, 0x28, 0xa9, 0x6b, 0, 0x8f, 0, 4, 0x7e,
          0x22, 0, 4, 0x7e, 0xdb,
        ],
      ],
    ],
    {
      context: { e: false, m: true, x: false, c: null },
      interrupt_disable: true,
      decimal_mode: true,
      condition_flags: { negative: true, zero: null, overflow: false },
    },
  );
  expect(named(graph, "PLP").instruction.context_after.m).toBe(false);
  expect(
    named(graph, "LDA").instruction.source_bytes.map((byte) => byte.value),
  ).toEqual([0xa9, 0x6b, 0]);
  const returned = named(graph, "RTL");
  expect(graph.edges).toContainEqual(
    expect.objectContaining({
      from_state: returned.index,
      kind: "return",
      target_address: 0x808011,
      admission: "followed",
    }),
  );
});

it("uses a known sign bit of an otherwise unknown byte to exclude an impossible branch", async () => {
  const graph = await run([
    [0x808000, [0xaf, 0, 9, 0x7e, 0x29, 0x7f, 0x30, 2, 0xdb, 0xea, 0xdb]],
  ]);
  const branch = named(graph, "BMI");
  expect(branch.facts.condition_flags.negative).toBe(false);
  expect(graph.edges).toContainEqual(
    expect.objectContaining({
      from_state: branch.index,
      kind: "branch-taken",
      admission: "excluded",
    }),
  );
  expect(graph.states.some((state) => state.address === 0x80800a)).toBe(false);
});

it("converges equal known-bit contexts while retaining each examined producer witness", async () => {
  const graph = await run([
    [0x808000, [0xaf, 0, 9, 0x7e, 0x29, 0x7f, 0x80, 0xfc]],
  ]);
  expect(graph.termination).toBe("queue-exhausted");
  expect(graph.coverage.examined_states).toBe(4);
  const ands = graph.states.filter(
    (state) =>
      state.status === "decoded" && state.instruction.mnemonic === "AND",
  );
  expect(ands).toHaveLength(2);
  for (const state of ands)
    if (state.status === "decoded")
      expect(state.facts_after.register_byte_facts?.a_low?.origin_state).toBe(
        state.index,
      );
  const forged = structuredClone(graph);
  const branch = named(forged, "BRA");
  branch.facts = structuredClone(branch.facts);
  branch.facts_after = structuredClone(branch.facts_after);
  branch.facts.register_byte_facts!.a_low!.origin_state = 0;
  branch.facts_after.register_byte_facts!.a_low!.origin_state = 0;
  const parsed = snesCodeDiscoverySchema.safeParse(forged);
  expect(parsed.success).toBe(false);
  if (!parsed.success)
    expect(parsed.error.issues).toContainEqual(
      expect.objectContaining({
        path: ["states", branch.index, "facts"],
      }),
    );
});

it("retains an index value shared by both unknown X widths when its high byte is zero", async () => {
  const graph = await run(
    [
      [0x808000, [0xa9, 0x34, 0, 0xaa, 0x7c, 0, 0x90]],
      [0x809034, [0, 0x81]],
      [0x808100, [0xdb]],
    ],
    {
      context: { e: false, m: false, x: null, c: null },
    },
  );
  expect(named(graph, "TAX").facts_after.x_value).toBe(0x34);
  expect(graph.indirect_pointers[0]?.target_address).toBe(0x808100);
});

it("keeps low index bits and common zero high bits after PLP makes X width unknown", async () => {
  const graph = await run(
    [
      [
        0x808000,
        [
          0xa2, 0x34, 0x12, 0xaf, 0, 9, 0x7e, 0x48, 0x28, 0xe2, 0x20, 0x8a,
          0xdb,
        ],
      ],
    ],
    {
      context: { e: false, m: true, x: false, c: null },
    },
  );
  expect(named(graph, "TXA").facts_after.a_low).toBe(0x34);
  expect(
    named(graph, "PLP").facts_after.register_byte_facts?.x_high,
  ).toMatchObject({ known_mask: 0xed, value: 0 });
});

it("preserves a partial saved status through PLA and a register store before a stack pivot", async () => {
  const graph = await run(
    [
      [
        0x808000,
        [
          0x08, 0x68, 0x8f, 0, 4, 0x7e, 0xc2, 0x20, 0xa9, 0xff, 3, 0x1b, 0xe2,
          0x20, 0xd8, 0x58, 0xb8, 0xc2, 0x82, 0x28, 0xdb,
        ],
      ],
    ],
    {
      context: { e: false, m: true, x: false, c: null },
      interrupt_disable: true,
      decimal_mode: true,
      condition_flags: { negative: true, zero: null, overflow: false },
    },
  );
  const pull = named(graph, "PLP");
  expect(pull.instruction.context_after).toEqual({
    e: false,
    m: true,
    x: false,
    c: null,
  });
  expect(pull.facts_after.condition_flags).toEqual({
    negative: true,
    zero: null,
    overflow: false,
  });
  expect(pull.facts_after.interrupt_disable).toBe(true);
  expect(pull.facts_after.decimal_mode).toBe(true);
  const forged = structuredClone(graph);
  named(forged, "STA").facts.register_byte_facts!.a_low!.origin_state = 999;
  expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
});

it("preserves a partial status as a data value through PLA and PHA without recreating its frame", async () => {
  const graph = await run(
    [[0x808000, [0x08, 0x68, 0x48, 0xd8, 0x58, 0xb8, 0xc2, 0x82, 0x28, 0xdb]]],
    {
      context: { e: false, m: true, x: false, c: null },
      interrupt_disable: true,
      decimal_mode: true,
      condition_flags: { negative: true, zero: null, overflow: false },
    },
  );
  const pull = named(graph, "PLP");
  expect(pull.instruction.context_after).toEqual({
    e: false,
    m: true,
    x: false,
    c: null,
  });
  expect(pull.facts_after.decimal_mode).toBe(true);
  expect(graph.stack_bytes.at(-1)?.role).toBe("data");
  expect(graph.stack_bytes.at(-1)?.frame_index).toBe(null);
  const forged = structuredClone(graph);
  forged.stack_bytes.at(-1)!.status_decimal_mode = false;
  expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
});

it("preserves partial PHP flags through a WRAM-port stack read instead of keeping the current flags", async () => {
  const graph = await run(
    [
      [
        0x808000,
        [
          0x08,
          ...store(0x2181, 0xf0),
          ...store(0x2182, 0x1f),
          ...store(0x2183, 0),
          0xc2,
          0x20,
          0xa9,
          0x7f,
          0x21,
          0x1b,
          0xe2,
          0x20,
          0xd8,
          0x18,
          0x58,
          0xb8,
          0xc2,
          0x82,
          0x28,
          0xdb,
        ],
      ],
    ],
    {
      context: { e: false, m: true, x: false, c: null },
      interrupt_disable: true,
      decimal_mode: true,
      condition_flags: { negative: true, zero: null, overflow: false },
    },
  );
  const pull = named(graph, "PLP");
  expect(pull.data_reads).toMatchObject([
    { source: "wram-port", ram_offset: 0x1ff0, value: null },
  ]);
  expect(pull.instruction.context_after).toEqual({
    e: false,
    m: true,
    x: false,
    c: null,
  });
  expect(pull.facts_after.condition_flags).toEqual({
    negative: true,
    zero: null,
    overflow: false,
  });
  expect(pull.facts_after.interrupt_disable).toBe(true);
  expect(pull.facts_after.decimal_mode).toBe(true);
  expect(pull.facts_after.wram_address_low).toBe(0xf1);
  const forged = structuredClone(graph);
  const read = named(forged, "PLP").data_reads[0]!;
  if (read.source !== "wram-port") throw new Error("Missing WMDATA witness");
  read.write_index = null;
  expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
});

it("retains a partial saved status through an actual block-copy read/write witness", async () => {
  const graph = await run(
    [
      [
        0x808000,
        [
          0x08, 0xc2, 0x30, 0xa2, 0xf0, 0x1f, 0xa0, 0, 4, 0xa9, 0, 0, 0x54,
          0x7e, 0x7e, 0xc2, 0x20, 0xa9, 0xff, 3, 0x1b, 0xe2, 0x20, 0xd8, 0x18,
          0x58, 0xb8, 0xc2, 0x82, 0x28, 0xdb,
        ],
      ],
    ],
    {
      context: { e: false, m: true, x: false, c: null },
      interrupt_disable: true,
      decimal_mode: true,
      condition_flags: { negative: true, zero: null, overflow: false },
    },
  );
  const pull = named(graph, "PLP");
  expect(pull.instruction.context_after).toEqual({
    e: false,
    m: true,
    x: false,
    c: null,
  });
  expect(pull.facts_after.decimal_mode).toBe(true);
  const read = pull.data_reads[0]!;
  if (read.source !== "ram" || read.write_index === null)
    throw new Error("Missing copied RAM witness");
  expect(graph.ram_writes[read.write_index]!.source).toEqual({
    kind: "data",
    read_index: 0,
  });
  const forged = structuredClone(graph);
  forged.ram_writes[read.write_index]!.source = {
    kind: "register",
    register: "a",
    part: "low",
  };
  expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
});

it("reads an RTL target from the current RAM after TXS without inventing saved-frame identities", async () => {
  const graph = await run([
    [
      0x808000,
      [
        ...store(0x7e0400, 255),
        ...store(0x7e0401, 0x80),
        ...store(0x7e0402, 0x80),
        0xc2,
        0x10,
        0xa2,
        0xff,
        3,
        0x9a,
        0x6b,
      ],
    ],
    [0x808100, [0xdb]],
  ]);
  expect(graph.edges.find((edge) => edge.kind === "return")).toMatchObject({
    admission: "followed",
    target_address: 0x808100,
    frame_index: null,
    stack_reads: [],
  });
  expect(
    named(graph, "RTL").data_reads.map((byte) => byte.cpu_address),
  ).toEqual([0x400, 0x401, 0x402]);
  expect(named(graph, "RTL").data_reads.map((byte) => byte.value)).toEqual([
    255, 0x80, 0x80,
  ]);
  const forged = structuredClone(graph);
  const read = named(forged, "RTL").data_reads[0]!;
  if (read.source !== "ram") throw new Error("Missing RAM witness");
  read.write_index = 1;
  expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
});

it("loads a RAM stack byte through PLA and discovers copied code with a new matched call", async () => {
  const graph = await run([
    [
      0x808000,
      [
        ...store(0x7e0400, 0x6b),
        0xc2,
        0x20,
        0xa9,
        0xff,
        3,
        0x1b,
        0xe2,
        0x20,
        0x68,
        0x8f,
        0,
        0x30,
        0x7e,
        0x22,
        0,
        0x30,
        0x7e,
        0xdb,
      ],
    ],
  ]);
  expect(named(graph, "PLA").facts_after.a_low).toBe(0x6b);
  expect(named(graph, "PLA").data_reads).toMatchObject([
    { source: "ram", cpu_address: 0x400, value: 0x6b },
  ]);
  expect(graph.edges.find((edge) => edge.kind === "return")).toMatchObject({
    admission: "followed",
    frame_index: 0,
  });
  const forged = structuredClone(graph);
  named(forged, "PLA").data_reads = [];
  expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
});

it("restores an RTI status byte from RAM while leaving unavailable PC/PBR bytes unknown", async () => {
  const graph = await run([
    [
      0x808000,
      [
        ...store(0x7e0400, 0x31),
        0xc2,
        0x20,
        0xa9,
        0xff,
        3,
        0x1b,
        0xe2,
        0x20,
        0x40,
      ],
    ],
  ]);
  const state = named(graph, "RTI");
  expect(state.data_reads.map((byte) => byte.value)).toEqual([
    0x31,
    null,
    null,
    null,
  ]);
  expect(state.instruction.context_after).toEqual({
    e: false,
    m: true,
    x: true,
    c: true,
  });
  expect(state.facts_after.sp_value).toBe(0x403);
  expect(graph.edges.find((edge) => edge.kind === "return")).toMatchObject({
    admission: "unresolved",
    target_address: null,
    frame_index: null,
  });
});

it("preserves a saved partial emulation B bit through RAM after changing to native mode", async () => {
  for (const hardware of [false, true]) {
    const graph = await run(
      [
        [0x8000, hardware ? [0xdb] : [2, 0xa5, 0xdb]],
        [hardware ? 0xfffa : 0xfff4, [0, 0x90]],
        [0x9000, [0x18, 0xfb, 0x28, 0xdb]],
      ],
      {
        address: 0x8000,
        context: { e: true, m: true, x: true, c: null },
        stack_pointer: 0x1f0,
        interrupt_events: hardware
          ? [{ before_address: 0x8000, kind: "nmi" }]
          : [],
      },
    );
    expect(named(graph, "PLP").instruction.context_after).toEqual({
      e: false,
      m: true,
      x: !hardware,
      c: null,
    });
    expect(named(graph, "PLP").data_reads).toMatchObject([
      { source: "ram", cpu_address: 0x1ee, value: null },
    ]);
    const forged = structuredClone(graph);
    named(forged, "PLP").instruction.context_after = {
      e: false,
      m: true,
      x: hardware,
      c: null,
    };
    expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
  }
});
