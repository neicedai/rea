import { expect, it } from "vitest";
import { discoverSnesCode } from "./snesCodeDiscoveryDerivation.js";
import {
  snesCodeDiscoverySchema,
  type SnesCodeDiscovery,
} from "./snesCodeDiscovery.js";
import { err, ok } from "./result.js";
import { initialSnesFlowFacts } from "./snesControlFlow.js";
import { decodeSnesDiscoveryInstruction } from "./snesDiscoveryFetch.js";
import type { SnesCpuByte, SnesCpuByteReader } from "./snesCpu.js";

const graphFor = (program: number[], maxWorkItems = 100) => {
  const bytes = new Map(
    program.map((value, offset) => [0x8000 + offset, value]),
  );
  return discoverSnesCode(
    (address) => {
      const value = bytes.get(address);
      return value === undefined
        ? err("Not ROM")
        : ok({ value, file_offset: address });
    },
    [
      {
        address: 0x8000,
        entry_source: "caller",
        context: { e: false, m: true, x: true, c: null },
        stack_pointer: 0x1ff0,
      },
    ],
    { maxWorkItems },
  );
};

it("admits index width from one opcode before operands, late call pushes or DMA while reusing a known-index opcode once", () => {
  for (const opcode of [0xbf, 0xfc]) {
    const fetched: number[] = [];
    const result = decodeSnesDiscoveryInstruction(
      (address) => {
        fetched.push(address);
        if (address !== 0x7e0b00)
          throw new Error("Fetched operands before index qualification");
        return ok({
          source: "ram",
          value: opcode,
          ram_offset: 0x0b00,
          write_index: 0,
        });
      },
      0x7e0b00,
      { e: false, m: true, x: null, c: false },
      initialSnesFlowFacts(0x420b),
    );
    expect(result).toMatchObject({
      ok: false,
      error: {
        reason: "unknown-index-width",
        required_flag: "x",
        source_bytes: [{ cpu_address: 0x7e0b00, value: opcode }],
      },
    });
    expect(fetched).toEqual([0x7e0b00]);
  }
  const fetched: number[] = [],
    bytes = [0xbf, 0, 0x12, 0x7e];
  const result = decodeSnesDiscoveryInstruction(
    (address) => {
      fetched.push(address);
      const value = bytes[address - 0x808000];
      return value === undefined
        ? err("Missing byte")
        : ok({ file_offset: address, value });
    },
    0x808000,
    { e: false, m: true, x: null, c: false },
    { ...initialSnesFlowFacts(0x1ff0), x_value: 0 },
  );
  if (!result.ok) throw new Error(result.error.message);
  expect(result.value.context_before.x).toBe(null);
  expect(fetched).toEqual([0x808000, 0x808001, 0x808002, 0x808003]);
});

it("rejects forged RAM instruction origins, stale versions and copied frontier witnesses without throwing", async () => {
  const graph = await graphFor([
    0xa9, 0xea, 0x8f, 0, 4, 0x7e, 0xa9, 0x5c, 0x8f, 1, 4, 0x7e, 0xa9, 0, 0x8f,
    2, 4, 0x7e, 0x5c, 0, 4, 0x7e,
  ]);
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
  const code = graph.states.findIndex(
    (state) => state.status === "decoded" && state.address === 0x7e0400,
  );
  const blocked = graph.states.findIndex(
    (state) => state.status === "frontier",
  );
  const source = (graph: SnesCodeDiscovery) => {
    const state = graph.states[code]!;
    if (state.status !== "decoded") throw new Error("Missing RAM instruction");
    const byte = state.instruction.source_bytes[0]!;
    if (!("source" in byte) || byte.source !== "ram")
      throw new Error("Missing RAM instruction origin");
    return byte;
  };
  const edits: ((graph: SnesCodeDiscovery) => void)[] = [
    (graph) => {
      source(graph).write_index = 9999;
    },
    (graph) => {
      source(graph).write_index = 1;
    },
    (graph) => {
      source(graph).ram_offset = 0x401;
    },
    (graph) => {
      source(graph).value = 256;
    },
    (graph) => {
      graph.states[code]!.facts.ram_version = null;
    },
    (graph) => {
      const state = graph.states[code]!;
      if (state.status === "decoded")
        state.instruction.source_bytes[0] = {
          cpu_address: state.address,
          file_offset: 0x8001,
          value: 0xea,
        };
    },
    (graph) => {
      const state = graph.states[blocked]!;
      if (state.status === "frontier") state.source_bytes[0]!.cpu_address++;
    },
    (graph) => {
      const state = graph.states[blocked]!;
      if (state.status === "frontier") state.source_bytes[0]!.value = 256;
    },
    (graph) => {
      const byte = graph.frontiers[0]!.source_bytes[0]!;
      if ("source" in byte && byte.source === "ram") byte.write_index = 0;
    },
    (graph) => {
      const state = graph.states[blocked]!;
      if (state.status === "frontier")
        Object.assign(state, { reason: "unknown-width" });
    },
  ];
  for (const edit of edits) {
    const forged = structuredClone(graph);
    edit(forged);
    expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
  }
});

it("rejects forged block-move read provenance, counter effects and missing/retyped repeat edges", async () => {
  const graph = await graphFor([
    0xc2, 0x30, 0xa9, 1, 0, 0xa2, 0, 0x80, 0xa0, 0, 4, 0x54, 0x7e, 0, 0xdb,
  ]);
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
  const step = graph.states.findIndex(
    (state) =>
      state.status === "decoded" && state.instruction.mnemonic === "MVN",
  );
  const edits: ((graph: SnesCodeDiscovery) => void)[] = [
    (graph) => {
      const state = graph.states[step]!;
      if (state.status === "decoded") state.facts_after.a_high = 255;
    },
    (graph) => {
      graph.ram_writes[0]!.source = { kind: "data", read_index: 1 };
    },
    (graph) => {
      const state = graph.states[step]!;
      if (state.status === "decoded") state.data_reads.length = 0;
    },
    (graph) => {
      graph.edges.find((edge) => edge.kind === "block-repeat")!.kind =
        "fallthrough";
    },
    (graph) => {
      const edge = graph.edges.find((edge) => edge.kind === "block-repeat")!;
      edge.target_address = edge.target_address! + 3;
    },
    (graph) => {
      const state = graph.states[step]!;
      if (state.status === "decoded") {
        state.instruction.source_bytes.length = 1;
        state.instruction.length = 1;
      }
    },
  ];
  for (const edit of edits) {
    const forged = structuredClone(graph);
    edit(forged);
    expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
  }
});

it("does not read a pending transfer source or a call operand that aliases an earlier stack push", async () => {
  const reads: number[] = [];
  const bytes = [
    0xc2, 0x30, 0xa9, 1, 0, 0xa2, 0, 0x90, 0xa0, 0, 4, 0x54, 0x7e, 0,
  ];
  const graph = await discoverSnesCode(
    (address) => {
      reads.push(address);
      const value = bytes[address - 0x8000];
      if (value === undefined)
        throw new Error("Fetched a pending transfer's operand data");
      return ok({ value, file_offset: address });
    },
    [
      {
        address: 0x8000,
        entry_source: "caller",
        context: { e: false, m: true, x: true, c: null },
      },
    ],
    { maxWorkItems: 4 },
  );
  expect(reads).toEqual(
    Array.from({ length: 11 }, (_, offset) => 0x8000 + offset),
  );
  expect(graph.states.at(-1)).toMatchObject({
    status: "pending",
    address: 0x800b,
  });
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);

  for (const [address, prefix] of [
    [0x7e1fed, [0x22, 0, 0x90]],
    [0x7e1fee, [0xfc, 0]],
  ] as const) {
    const fetched: number[] = [];
    const read: SnesCpuByteReader<SnesCpuByte> = (at) => {
      fetched.push(at);
      const value = prefix[at - address];
      if (value === undefined)
        throw new Error("Read a late call operand before its stack write");
      return ok({
        source: "ram",
        value,
        ram_offset: at & 65535,
        write_index: 0,
      });
    };
    const context = { e: false, m: true, x: true, c: null } as const;
    const facts = initialSnesFlowFacts(0x1ff0);
    if (prefix[0] === 0xfc) {
      expect(
        decodeSnesDiscoveryInstruction(read, address, context, facts),
      ).toMatchObject({
        ok: false,
        error: {
          reason: "unknown-index-value",
          source_bytes: [{ cpu_address: address, value: 0xfc }],
        },
      });
      expect(fetched).toEqual([address]);
      fetched.length = 0;
      facts.x_value = 0;
    }
    const alias = decodeSnesDiscoveryInstruction(read, address, context, facts);
    expect(alias).toMatchObject({
      ok: false,
      error: {
        reason: "stack-bus-start",
        source_bytes: prefix.map((value, offset) => ({
          cpu_address: address + offset,
          value,
        })),
      },
    });
    expect(fetched).toEqual(prefix.map((_, offset) => address + offset));
  }
});
