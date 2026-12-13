import { expect, it } from "vitest";
import { discoverSnesCode } from "./snesCodeDiscoveryDerivation.js";
import { snesCodeDiscoverySchema } from "./snesCodeDiscovery.js";
import { err, ok } from "./result.js";

it("qualifies E before divergent stack buses and late call operands, while retaining common movement and prior width selection", async () => {
  for (const [
    code,
    sp,
    m,
    expected,
    cause,
    operationOffset = 0,
    budget = 1,
  ] of [
    [[0x48], 0x100, true, [0x48], "stack-mode"],
    [[0x68], 0x1ff, true, [0x68], "stack-mode"],
    [[0x0b], 0x100, true, [0x0b], "stack-mode"],
    [[0x2b], 0x1fe, true, [0x2b], "stack-mode"],
    [[0xd4, 0x20], 0x100, true, [0xd4, 0x20], "stack-mode"],
    [[0x20, 0, 7], 0x100, true, [0x20, 0, 7], "stack-mode"],
    [[0x22, 0, 7, 0x7e], 0x100, true, [0x22, 0, 7], "stack-mode"],
    [[0xfc, 0, 0x0c], 0x100, true, [0xfc], "index-value"],
    [
      [0xa2, 0, 0xfc, 0, 0x0c],
      0x100,
      true,
      [0xa2, 0, 0xfc, 0],
      "stack-mode",
      2,
      2,
    ],
    [[0x60], 0x1fe, true, [0x60], "stack-mode"],
    [[0x6b], 0x1fe, true, [0x6b], "stack-mode"],
    [[0x48], 0x100, null, [0x48], "stack-width"],
    [[0x22, 0, 7, 0x7e], 0x1f0, true, [0x22, 0, 7, 0x7e], null],
  ] as const) {
    const reads: number[] = [];
    const graph = snesCodeDiscoverySchema.parse(
      await discoverSnesCode(
        (address) => {
          reads.push(address);
          const value = code[address - 0x808000];
          return value === undefined
            ? err("No later CPU or data read allowed")
            : ok({ file_offset: address - 0x808000, value });
        },
        [
          {
            address: 0x808000,
            entry_source: "caller",
            context: { e: null, m, x: true, c: false },
            stack_pointer: sp,
            direct_page: 0,
            data_bank: 0,
            decimal_mode: false,
            interrupt_disable: false,
            hdma_events: [],
            interrupt_events: [],
          },
        ],
        { maxWorkItems: budget },
      ),
    );
    expect(reads).toEqual(expected.map((_, i) => 0x808000 + i));
    const s = graph.states.find(
      (state) => state.address === 0x808000 + operationOffset,
    );
    if (cause === null) {
      expect(s?.status).toBe("decoded");
      continue;
    }
    if (cause === "index-value") {
      expect(s).toMatchObject({
        status: "index-value-condition",
        register: "x",
        bit_index: 0,
      });
      if (s?.status !== "index-value-condition")
        throw new Error("Missing numeric checkpoint");
      expect(s.source_bytes.map((b) => b.value)).toEqual([0xfc]);
      expect(s.facts_after).toEqual(s.facts);
      expect(s.effects).toEqual([]);
      expect(s.data_reads).toEqual([]);
      expect(s.ram_writes).toEqual([]);
      expect(graph.stack_bus_cursors).toEqual([]);
      expect(graph.call_frames).toEqual([]);
      expect(graph.coverage.examined_states).toBe(1);
      expect(graph.coverage.pending_states).toBe(2);
      expect(
        graph.states.slice(1).every((state) => state.status === "pending"),
      ).toBe(true);
      expect(graph.edges.map((edge) => [edge.kind, edge.admission])).toEqual([
        ["index-bit-clear", "followed"],
        ["index-bit-set", "followed"],
      ]);
      continue;
    }
    if (s?.status !== "mode-condition")
      throw new Error("Missing stack checkpoint");
    expect(s.cause).toBe(cause);
    expect(s.flag).toBe(cause === "stack-width" ? "m" : "e");
    expect(s.source_bytes.map((b) => b.value)).toEqual(
      expected.slice(operationOffset),
    );
    expect(s.facts_after).toEqual(s.facts);
    expect(s.data_reads).toEqual([]);
    expect(s.ram_writes).toEqual([]);
    expect(graph.call_frames).toEqual([]);
    expect(
      graph.states.slice(s.index + 1).every((s) => s.status === "pending"),
    ).toBe(true);
  }
});
