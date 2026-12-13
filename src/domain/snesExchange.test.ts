import { expect, it } from "vitest";
import { discoverSnesCode } from "./snesCodeDiscoveryDerivation.js";
import { snesCodeDiscoverySchema } from "./snesCodeDiscovery.js";
import { err, ok } from "./result.js";

it("qualifies original E before C without exchanging modes, projecting SP, reading another byte or executing pending children", async () => {
  for (const [e, c, m, x, flag] of [
    [false, null, true, true, "c"],
    [false, null, false, false, "c"],
    [null, false, true, true, "e"],
    [null, null, true, true, "e"],
    [false, false, true, true, null],
  ] as const) {
    const reads: number[] = [];
    const graph = snesCodeDiscoverySchema.parse(
      await discoverSnesCode(
        (address) => {
          reads.push(address);
          return address === 0x808000
            ? ok({ file_offset: 0, value: 0xfb })
            : err("No later CPU fetch allowed");
        },
        [
          {
            address: 0x808000,
            entry_source: "caller",
            context: { e, m, x, c },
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
    if (flag === null) {
      expect(s?.status).toBe("decoded");
      continue;
    }
    if (s?.status !== "mode-condition")
      throw new Error("Missing original input checkpoint");
    expect(s.cause).toBe("xce");
    expect(s.flag).toBe(flag);
    expect(s.source_bytes.map((b) => b.value)).toEqual([0xfb]);
    expect(s.facts_after).toEqual(s.facts);
    expect(s.data_reads).toEqual([]);
    expect(s.ram_writes).toEqual([]);
    expect(graph.states.slice(1).every((s) => s.status === "pending")).toBe(
      true,
    );
  }
});
