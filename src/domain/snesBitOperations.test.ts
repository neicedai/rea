import { expect, it } from "vitest";
import { discoverSnesCode } from "./snesCodeDiscoveryDerivation.js";
import {
  snesCodeDiscoverySchema,
  type SnesCodeDiscovery,
} from "./snesCodeDiscovery.js";
import { ok, err } from "./result.js";

const graphFor = (program: readonly number[], m: boolean | null = false) =>
  discoverSnesCode(
    (address) => {
      const value = program[address - 0x8000];
      return value === undefined
        ? err("Outside authored ROM")
        : ok({ value, file_offset: address });
    },
    [
      {
        address: 0x8000,
        entry_source: "caller",
        context: { e: false, m, x: true, c: null },
        direct_page: 0,
        data_bank: 0,
        stack_pointer: 0x1ff0,
      },
    ],
    { maxWorkItems: 100 },
  );
const decoded = (graph: SnesCodeDiscovery, mnemonic: string) => {
  const state = graph.states.find(
    (state) =>
      state.status === "decoded" && state.instruction.mnemonic === mnemonic,
  );
  if (state?.status !== "decoded") throw new Error(`Missing ${mnemonic}`);
  return state;
};

it("rejects forged RMW read provenance, write order and computed bytes without throwing", async () => {
  const graph = await graphFor([
    0xa9, 255, 0x2f, 0x85, 0x10, 0xe6, 0x10, 0xa5, 0x10, 0xdb,
  ]);
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
  const edits: ((graph: SnesCodeDiscovery) => void)[] = [
    (graph) => {
      decoded(graph, "INC").data_reads.reverse();
    },
    (graph) => {
      decoded(graph, "INC").data_reads.pop();
    },
    (graph) => {
      decoded(graph, "INC").ram_writes.reverse();
    },
    (graph) => {
      graph.ram_writes[decoded(graph, "INC").ram_writes[0]!]!.value = 0x31;
    },
    (graph) => {
      graph.ram_writes[decoded(graph, "INC").ram_writes[0]!]!.source = {
        kind: "unknown",
      };
    },
    (graph) => {
      graph.ram_writes[decoded(graph, "INC").ram_writes[0]!]!.source = {
        kind: "read-modify-write",
        read_indices: [1, 0],
      };
    },
    (graph) => {
      graph.ram_writes[decoded(graph, "INC").ram_writes[0]!]!.source = {
        kind: "read-modify-write",
        read_indices: [999],
      };
    },
  ];
  for (const edit of edits) {
    const forged = structuredClone(graph);
    edit(forged);
    expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
  }
});

it("recomputes carry from retained operands even when forged successor contexts agree", async () => {
  const graph = await graphFor([0xa9, 0x80, 0x0a, 0xea, 0xdb], true);
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
  expect(decoded(graph, "ASL").instruction.context_after.c).toBe(true);
  const forged = structuredClone(graph);
  const shift = decoded(forged, "ASL");
  shift.instruction.context_after = {
    ...shift.instruction.context_after,
    c: false,
  };
  for (const mnemonic of ["NOP", "STP"]) {
    const state = decoded(forged, mnemonic);
    state.context.c = false;
    state.instruction.context_before = {
      ...state.instruction.context_before,
      c: false,
    };
    state.instruction.context_after = {
      ...state.instruction.context_after,
      c: false,
    };
  }
  expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
});

it("retains partial accumulator bytes and rejects invented bits after unknown data", async () => {
  const graph = await graphFor([
    0xa9, 0, 0x80, 0xe2, 0x20, 0xa5, 0x40, 0xc2, 0x20, 0x4a, 0xdb,
  ]);
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
  const shift = decoded(graph, "LSR");
  expect([
    shift.facts_after.a_low,
    shift.facts_after.a_high,
    shift.instruction.context_after.c,
  ]).toEqual([null, 0x40, null]);
  const forged = structuredClone(graph);
  decoded(forged, "LSR").facts_after.a_low = 0;
  decoded(forged, "STP").facts.a_low = decoded(
    forged,
    "STP",
  ).facts_after.a_low = 0;
  expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
});
