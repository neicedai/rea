import { expect, it } from "vitest";
import { discoverSnesCode } from "./snesCodeDiscoveryDerivation.js";
import { snesCodeDiscoverySchema } from "./snesCodeDiscovery.js";
import { err, ok } from "./result.js";

it("authenticates arithmetic encoding before D qualification without data reads and qualifies M first when unknown", async () => {
  for (const [bytes, m] of [
    [[0x69, 1], true],
    [[0xe9, 1, 0], false],
    [[0x6f, 0, 0x92, 0x80], true],
    [[0xef, 0, 0x92, 0x80], false],
    [[0x69, 1], null],
  ] as const) {
    const reads: number[] = [];
    const graph = snesCodeDiscoverySchema.parse(
      await discoverSnesCode(
        (address) => {
          reads.push(address);
          const value = bytes[address - 0x808000];
          return value === undefined
            ? err("Outside literal encoding")
            : ok({ file_offset: address & 0x7fff, value });
        },
        [
          {
            address: 0x808000,
            entry_source: "caller",
            context: { e: false, m, x: true, c: false },
            stack_pointer: 0x1f0,
            direct_page: 0,
            data_bank: 0,
            decimal_mode: null,
            hdma_events: [],
            interrupt_events: [],
          },
        ],
        { maxWorkItems: 1 },
      ),
    );
    expect(reads).toEqual(
      Array.from(
        { length: m === null ? 1 : bytes.length },
        (_, i) => 0x808000 + i,
      ),
    );
    const s = graph.states[0];
    if (s?.status !== "mode-condition")
      throw new Error("Missing arithmetic/width checkpoint");
    expect(s.cause).toBe(m === null ? "instruction-width" : "decimal-mode");
    expect(s.flag).toBe(m === null ? "m" : "d");
    expect(s.facts_after).toEqual(s.facts);
    expect(s.data_reads).toEqual([]);
    expect(s.ram_writes).toEqual([]);
    expect(graph.states.slice(1).every((s) => s.status === "pending")).toBe(
      true,
    );
  }
});
