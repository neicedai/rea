import { expect, it } from "vitest";
import { discoverSnesCode } from "./snesCodeDiscoveryDerivation.js";
import {
  snesCodeDiscoverySchema,
  type SnesCodeDiscovery,
} from "./snesCodeDiscovery.js";
import { err, ok } from "./result.js";
import {
  SnesWramPort,
  snesWramPortReadIsPossible,
  snesWramPortReadEffect,
} from "./snesWramPort.js";
import {
  normalizeSnesWramAddress,
  snesWramAddressContains,
} from "./snesWramAddress.js";

it("classifies complete read spans for every low-byte bit product without selecting a read position", () => {
  for (let pattern = 0; pattern < 6561; pattern++) {
    let code = pattern,
      mask = 0,
      value = 0;
    for (let bit = 1; bit <= 128; bit <<= 1) {
      const digit = code % 3;
      code = Math.floor(code / 3);
      if (digit !== 0) mask |= bit;
      if (digit === 2) value |= bit;
    }
    const candidates = Array.from({ length: 256 }, (_, low) => low)
      .filter((low) => (low & mask) === value)
      .map((low) => 0x2100 + low);
    for (const displacement of [0, 0x80])
      for (const [minimum, maximum] of [
        [1, 1],
        [2, 2],
        [3, 3],
        [4, 4],
        [1, 2],
        [0, 1],
      ]) {
        const counts = candidates.flatMap((sp) =>
          [minimum!, maximum!].map((count) => {
            let reads = 0;
            for (let byte = 0; byte < count; byte++)
              if (((sp + displacement + byte) & 65535) === 0x2180) reads++;
            return reads;
          }),
        );
        const expected = counts.every((c) => c === 0)
          ? "none"
          : counts.every((c) => c === 1)
            ? "definite"
            : "possible";
        const actual = snesWramPortReadEffect(
          0,
          Array.from({ length: maximum! }, (_, position) => ({
            position: displacement + position,
            mandatory: position < minimum!,
          })),
          (start, end) => candidates.some((sp) => start <= sp && sp < end),
        );
        if (actual !== expected)
          throw new Error(
            `Wrong read effect: ${pattern}/${displacement}/${minimum}/${maximum}`,
          );
      }
  }
  const positions = [
    { position: 0x2180, mandatory: true },
    { position: 0x2181, mandatory: true },
  ];
  expect(
    snesWramPortReadEffect(0, positions, (start, end) =>
      [65535, 0].some((sp) => start <= sp && sp < end),
    ),
  ).toBe("definite");
  expect(
    snesWramPortReadEffect(0x7e, positions, () => {
      throw new Error("A physical WRAM bank cannot read WMDATA");
    }),
  ).toBe("none");
});

it("retains repeated possible/definite port increments as exact correlated sets across register writes", () => {
  const port = new SnesWramPort({
    wram_address_low: null,
    wram_address_mid: 0x30,
    wram_address_high: 0,
    wram_address_domain: null,
  });
  let expected = new Set(Array.from({ length: 256 }, (_, low) => 0x3000 + low));
  for (let step = 0; step < 300; step++) {
    const optional = step % 3 === 0;
    port.unlocatedRead(null, optional ? "possible" : "definite");
    expected = new Set(
      [...expected].flatMap((value) =>
        optional ? [value, (value + 1) & 0x1ffff] : [(value + 1) & 0x1ffff],
      ),
    );
    const facts = port.facts;
    const domain =
      facts.wram_address_domain ??
      normalizeSnesWramAddress(
        (facts.wram_address_low === null ? 0 : 255) |
          (facts.wram_address_mid === null ? 0 : 0xff00) |
          (facts.wram_address_high === null ? 0 : 0x10000),
        (facts.wram_address_low ?? 0) |
          ((facts.wram_address_mid ?? 0) << 8) |
          ((facts.wram_address_high ?? 0) << 16),
      );
    for (let value = 0x3000; value < 0x3400; value++)
      if (snesWramAddressContains(domain, value) !== expected.has(value))
        throw new Error(`Stream mismatch at ${step}/${value}`);
  }
  const before = structuredClone(port.facts);
  port.write(
    {
      cpu_address: 0x2183,
      value: null,
      source: { kind: "unknown" },
      definite: false,
      byte_index: 0,
    },
    () => {
      throw new Error("Address register cannot write RAM");
    },
    () => {
      throw new Error("Address register cannot invalidate RAM");
    },
    { known_mask: 1, value: 0 },
  );
  expect(port.facts).toEqual(before);
  port.write(
    {
      cpu_address: 0x2181,
      value: null,
      source: { kind: "unknown" },
      definite: true,
      byte_index: 0,
    },
    () => 0,
    () => {},
    { known_mask: 0xf, value: 5 },
  );
  expect(port.facts.wram_address_domain).not.toBeNull();
  expect(port.facts.wram_address_low).toBeNull();
  expect(port.facts.wram_address_high).toBe(0);
});

it("matches bounded read footprints against compatible concrete 16-bit indices and literal I/O windows", () => {
  for (const mask of [0, 255, 0xff00, 0xfff0, 65535])
    for (const value of new Set([0, 0x100, 0x217f, 65535].map((v) => v & mask)))
      for (const displacement of [0, 1, 0x217f, 0x2180, 65535])
        for (const count of [1, 2, 3, 4] as const) {
          let found = false;
          for (let index = 0; index < 65536 && !found; index++) {
            if ((index & mask) !== value) continue;
            for (let position = 0; position < count; position++)
              if (((index + displacement + position) & 65535) === 0x2180)
                found = true;
          }
          for (const [bank, io] of [
            [0, true],
            [0x3f, true],
            [0x40, false],
            [0x7e, false],
            [0x80, true],
            [0xbf, true],
            [0xc0, false],
            [0xff, false],
          ] as const) {
            let probes = 0;
            const actual = snesWramPortReadIsPossible(
              bank,
              displacement,
              count,
              (index) => {
                probes++;
                return (index & mask) === value;
              },
            );
            expect(actual).toBe(io && found);
            expect(probes).toBeLessThanOrEqual(io ? count : 0);
          }
        }
});

it("matches possible single WMDATA reads against all compatible concrete 17-bit port addresses", () => {
  for (const low of [null, 0, 254, 255])
    for (const mid of [null, 0, 6, 255])
      for (const high of [null, 0, 1]) {
        const before = {
          wram_address_low: low,
          wram_address_mid: mid,
          wram_address_high: high,
          wram_address_domain: null,
        };
        let expected: (number | null)[] | null = null;
        for (let address = 0; address < 0x20000; address++) {
          if (
            (low !== null && (address & 255) !== low) ||
            (mid !== null && ((address >>> 8) & 255) !== mid) ||
            (high !== null && address >>> 16 !== high)
          )
            continue;
          for (const increment of [0, 1]) {
            const result = (address + increment) & 0x1ffff;
            const bytes = [result & 255, (result >>> 8) & 255, result >>> 16];
            if (expected === null) expected = bytes;
            else
              for (let index = 0; index < 3; index++)
                if (expected[index] !== bytes[index]) expected[index] = null;
          }
        }
        for (const access of [null, 0x2180, 0x802180]) {
          const port = new SnesWramPort(before);
          port.unlocatedRead(access, "possible");
          expect([
            port.facts.wram_address_low,
            port.facts.wram_address_mid,
            port.facts.wram_address_high,
          ]).toEqual(expected);
        }
        const ramBank = new SnesWramPort(before);
        ramBank.unlocatedRead(0x7e2180, "possible");
        expect(ramBank.facts).toEqual(before);
      }
});

const store = (address: number, value: number) => [
  0xa9,
  value,
  0x8f,
  address & 255,
  (address >>> 8) & 255,
  address >>> 16,
];
const portPrefix = [
  ...store(0x7e0600, 0x6b),
  ...store(0x2181, 0),
  ...store(0x2182, 6),
  ...store(0x2183, 0),
];
const runPortFlow = async (code: readonly number[]) => {
  const program = [...portPrefix, ...code];
  return snesCodeDiscoverySchema.parse(
    await discoverSnesCode(
      (address) => {
        const value = program[address - 0x8000];
        return value === undefined
          ? err("Outside literal ROM")
          : ok({ value, file_offset: address });
      },
      [
        {
          address: 0x8000,
          entry_source: "caller",
          context: { e: false, m: true, x: true, c: false },
          data_bank: 0,
          direct_page: 0,
          stack_pointer: 0x1ff0,
        },
      ],
      { maxWorkItems: 100 },
    ),
  );
};

it("rejects invented certainty or discarded common port bytes after unqualified reads", async () => {
  const graph = await runPortFlow([0xa9, 0x7f, 0x1b, 0x68, 0xdb]);
  const pull = graph.states.find(
    (state) =>
      state.status === "decoded" && state.instruction.mnemonic === "PLA",
  )!;
  if (pull.status !== "decoded") throw new Error("Missing literal pull");
  expect(pull.data_reads).toEqual([]);
  expect([
    pull.facts_after.wram_address_low,
    pull.facts_after.wram_address_mid,
    pull.facts_after.wram_address_high,
  ]).toEqual([null, 6, 0]);
  for (const certainty of [true, false]) {
    const changed = structuredClone(graph);
    for (const state of changed.states)
      for (const facts of [
        ...(state.index > pull.index ? [state.facts] : []),
        ...("facts_after" in state && state.index >= pull.index
          ? [state.facts_after]
          : []),
      ]) {
        if (certainty) facts.wram_address_low = 0;
        else facts.wram_address_mid = null;
      }
    expect(snesCodeDiscoverySchema.safeParse(changed).success).toBe(false);
  }
});

it("rejects forged WRAM-port register effects, read witnesses and bus-to-RAM links without throwing", async () => {
  const store = (address: number, value: number) => [
    0xa9,
    value,
    0x8f,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const program = [
    ...store(0x7e3100, 0x6b),
    ...store(0x2181, 0),
    ...store(0x2182, 0x31),
    ...store(0x2183, 0),
    0xad,
    0x80,
    0x21,
    0x8d,
    0x80,
    0x21,
    0x22,
    1,
    0x31,
    0x7e,
    0xdb,
  ];
  const graph = await discoverSnesCode(
    (address) => {
      const value = program[address - 0x8000];
      return value === undefined
        ? err("Not ROM")
        : ok({ value, file_offset: address });
    },
    [
      {
        address: 0x8000,
        entry_source: "caller",
        context: { e: false, m: true, x: true, c: null },
        data_bank: 0,
        stack_pointer: 0x1ff0,
      },
    ],
    { maxWorkItems: 100 },
  );
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
  const loadIndex = graph.states.findIndex(
    (state) =>
      state.status === "decoded" &&
      state.instruction.mnemonic === "LDA" &&
      state.data_reads[0]?.source === "wram-port",
  );
  const writeIndex = graph.states.findIndex(
    (state) =>
      state.status === "decoded" && state.io_writes[0]?.cpu_address === 0x2180,
  );
  const loaded = (graph: SnesCodeDiscovery) => {
    const state = graph.states[loadIndex]!;
    if (state.status !== "decoded") throw new Error("Missing port load");
    return state;
  };
  const written = (graph: SnesCodeDiscovery) => {
    const state = graph.states[writeIndex]!;
    if (state.status !== "decoded") throw new Error("Missing port store");
    return state;
  };
  const read = (graph: SnesCodeDiscovery) => {
    const byte = loaded(graph).data_reads[0]!;
    if (byte.source !== "wram-port") throw new Error("Missing port source");
    return byte;
  };
  const edits: ((graph: SnesCodeDiscovery) => void)[] = [
    (graph) => {
      read(graph).ram_offset = 0x3101;
    },
    (graph) => {
      read(graph).write_index = 9999;
    },
    (graph) => {
      read(graph).cpu_address = 0x7e3100;
    },
    (graph) => {
      read(graph).reason = "Invented uncertainty";
    },
    (graph) => {
      loaded(graph).facts_after.wram_address_low = 2;
    },
    (graph) => {
      written(graph).io_writes[0]!.ram_write_index = 0;
    },
    (graph) => {
      written(graph).io_writes[0]!.cpu_address = 0x2181;
    },
    (graph) => {
      written(graph).io_writes = [];
    },
    (graph) => {
      graph.states[0]!.facts.wram_address_low = 0;
    },
    (graph) => {
      written(graph).io_writes[0]!.value = 256;
    },
  ];
  for (const edit of edits) {
    const forged = structuredClone(graph);
    edit(forged);
    expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
  }
});
