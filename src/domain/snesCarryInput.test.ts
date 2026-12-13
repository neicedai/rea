import { expect, it } from "vitest";
import { discoverSnesCode } from "./snesCodeDiscoveryDerivation.js";
import { snesCodeDiscoverySchema } from "./snesCodeDiscovery.js";
import { err, ok } from "./result.js";

it("qualifies incoming C after instruction/operand width and D, authenticating full encoding without operand bus reads", async () => {
  for (const [bytes, m, decimal, cause, flag] of [
    [[0x69, 1], true, false, "carry-input", "c"],
    [[0xe9, 1, 0], false, false, "carry-input", "c"],
    [[0x2a], true, null, "carry-input", "c"],
    [[0x6a], false, null, "carry-input", "c"],
    [[0x2e, 0, 0x92], false, null, "carry-input", "c"],
    [[0x6f, 0, 0x92, 0x80], true, false, "carry-input", "c"],
    [[0x69, 1], null, null, "instruction-width", "m"],
    [[0x6f, 0, 0x92, 0x80], true, null, "decimal-mode", "d"],
    [[0x2e, 0, 0x92], null, null, "operand-width", "m"],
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
            context: { e: false, m, x: true, c: null },
            stack_pointer: 0x1f0,
            direct_page: 0,
            data_bank: 0,
            decimal_mode: decimal,
            hdma_events: [],
            interrupt_events: [],
          },
        ],
        { maxWorkItems: 1 },
      ),
    );
    expect(reads).toEqual(
      Array.from(
        { length: cause === "instruction-width" ? 1 : bytes.length },
        (_, i) => 0x808000 + i,
      ),
    );
    const s = graph.states[0];
    if (s?.status !== "mode-condition")
      throw new Error("Missing width/status checkpoint");
    expect(s.cause).toBe(cause);
    expect(s.flag).toBe(flag);
    expect(s.facts_after).toEqual(s.facts);
    expect(s.data_reads).toEqual([]);
    expect(s.ram_writes).toEqual([]);
    expect(graph.states.slice(1).every((s) => s.status === "pending")).toBe(
      true,
    );
  }
});
