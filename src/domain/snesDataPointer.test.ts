import { expect, it } from "vitest";
import { discoverSnesCode } from "./snesCodeDiscoveryDerivation.js";
import {
  snesCodeDiscoverySchema,
  type SnesCodeDiscovery,
} from "./snesCodeDiscovery.js";
import { err, ok } from "./result.js";

const selfStore = (value: number) => {
  const program = [
    0xa9,
    0x20,
    0,
    0x85,
    0x20,
    0xa9,
    value & 255,
    value >>> 8,
    0x92,
    0x20,
    0x6c,
    0x20,
    0,
  ];
  const source = new Map(
    program.map((value, offset) => [0x8000 + offset, value]),
  );
  if (value >= 0x8000) source.set(value, 0xdb);
  return discoverSnesCode(
    (address) => {
      const value = source.get(address);
      return value === undefined
        ? err("Not ROM")
        : ok({ value, file_offset: address });
    },
    [
      {
        address: 0x8000,
        entry_source: "caller",
        context: { e: false, m: false, x: true, c: null },
        stack_pointer: 0x1ff0,
        direct_page: 0,
        data_bank: 0,
      },
    ],
    { maxWorkItems: 100 },
  );
};

it("rejects forged data-indirection addresses, incoming RAM witnesses and omitted pointer evidence without throwing", async () => {
  const graph = await selfStore(0x8100);
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
  const selected = graph.states.findIndex(
    (state) => state.status === "decoded" && state.address === 0x8008,
  );
  const pointer = (graph: SnesCodeDiscovery) => {
    const state = graph.states[selected]!;
    if (state.status !== "decoded" || state.data_pointer === null)
      throw new Error("Missing pointer fixture");
    return state.data_pointer;
  };
  const edits: ((graph: SnesCodeDiscovery) => void)[] = [
    (graph) => {
      pointer(graph).base_address = 0x21;
    },
    (graph) => {
      pointer(graph).value = 0x21;
    },
    (graph) => {
      pointer(graph).data_address = 0x30;
    },
    (graph) => {
      pointer(graph).reason = "Invented uncertainty";
    },
    (graph) => {
      pointer(graph).source_bytes.length = 1;
    },
    (graph) => {
      pointer(graph).source_bytes[1]!.cpu_address = 0x22;
    },
    (graph) => {
      const byte = pointer(graph).source_bytes[0]!;
      if (byte.source === "ram") byte.ram_offset = 0x30;
    },
    (graph) => {
      const state = graph.states[selected]!,
        byte = pointer(graph).source_bytes[0]!;
      if (state.status === "decoded" && byte.source === "ram") {
        byte.write_index = state.ram_writes[0]!;
        byte.value = graph.ram_writes[byte.write_index]!.value;
        pointer(graph).value = pointer(graph).data_address = 0;
      }
    },
    (graph) => {
      pointer(graph).source_bytes[0] = {
        source: "rom",
        cpu_address: 0x20,
        file_offset: 0x20,
        value: 0x20,
      };
    },
    (graph) => {
      const state = graph.states[selected]!;
      if (state.status === "decoded") state.data_pointer = null;
    },
    (graph) => {
      const state = graph.states.at(-1)!;
      if (state.status === "decoded") state.data_pointer = pointer(graph);
    },
  ];
  for (const edit of edits) {
    const forged = structuredClone(graph);
    edit(forged);
    expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
  }
});

it("rejects post-write pointer origins even when the written value is unchanged", async () => {
  const graph = await selfStore(0);
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
  const state = graph.states.find(
    (state) => state.status === "decoded" && state.address === 0x8008,
  );
  if (state?.status !== "decoded" || state.data_pointer === null)
    throw new Error("Missing pointer fixture");
  const byte = state.data_pointer.source_bytes[1]!;
  const write = graph.ram_writes[state.ram_writes[1]!]!;
  expect(byte.value).toBe(write.value);
  expect(byte.source === "ram" && byte.ram_offset).toBe(write.ram_offset);
  expect(byte.source === "ram" && byte.write_index).not.toBe(write.index);
  if (byte.source === "ram") byte.write_index = write.index;
  expect(snesCodeDiscoverySchema.safeParse(graph).success).toBe(false);
});
