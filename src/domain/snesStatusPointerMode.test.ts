import { expect, it } from "vitest";
import { discoverSnesCode } from "./snesCodeDiscoveryDerivation.js";
import { snesCodeDiscoverySchema } from "./snesCodeDiscovery.js";
import { err, ok } from "./result.js";

it("qualifies unknown E from the complete stack opcode before bus/status/SP effects or pending children", async () => {
  for (const opcode of [0x08, 0x28, 0x1b, 0x9a]) {
    const reads: number[] = [];
    const graph = snesCodeDiscoverySchema.parse(
      await discoverSnesCode(
        (address) => {
          reads.push(address);
          return address === 0x808000
            ? ok({ file_offset: 0, value: opcode })
            : err("No later fetch allowed");
        },
        [
          {
            address: 0x808000,
            entry_source: "caller",
            context: { e: null, m: true, x: true, c: false },
            stack_pointer: 0x1f0,
            direct_page: 0,
            data_bank: 0,
            decimal_mode: true,
            interrupt_disable: false,
            hdma_events: [],
            interrupt_events: [],
          },
        ],
        { maxWorkItems: 1 },
      ),
    );
    expect(reads).toEqual([0x808000]);
    const s = graph.states[0];
    if (s?.status !== "mode-condition") throw new Error("Missing checkpoint");
    expect(s.cause).toBe("stack-mode");
    expect(s.flag).toBe("e");
    expect(s.source_bytes.map((b) => b.value)).toEqual([opcode]);
    expect(s.facts_after).toEqual(s.facts);
    expect(s.data_reads).toEqual([]);
    expect(s.ram_writes).toEqual([]);
    expect(graph.states.slice(1).every((s) => s.status === "pending")).toBe(
      true,
    );
  }
});
