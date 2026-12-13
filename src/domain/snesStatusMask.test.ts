import { expect, it } from "vitest";
import { discoverSnesCode } from "./snesCodeDiscoveryDerivation.js";
import { snesCodeDiscoverySchema } from "./snesCodeDiscovery.js";
import { err, ok } from "./result.js";

it("authenticates the complete REP mask before E qualification without status, stack, event or pending-child effects", async () => {
  for (const [opcode, mask, e, checkpoint] of [
    [0xc2, 0x30, null, true],
    [0xc2, 0x20, null, true],
    [0xc2, 0x10, null, true],
    [0xc2, 0xff, null, true],
    [0xc2, 0, null, false],
    [0xc2, 0xcf, null, false],
    [0xe2, 0x30, null, false],
    [0xc2, 0x30, false, false],
    [0xc2, 0x30, true, false],
    [0xc2, null, null, false],
  ] as const) {
    const reads: number[] = [];
    const roots = [
      {
        address: 0x808000,
        entry_source: "caller" as const,
        context: { e, m: true, x: true, c: true },
        stack_pointer: 0x1f0,
        direct_page: 0,
        data_bank: 0,
        decimal_mode: true,
        interrupt_disable: true,
        hdma_events: [],
        interrupt_events: [],
      },
    ];
    const original = structuredClone(roots);
    const g = snesCodeDiscoverySchema.parse(
      await discoverSnesCode(
        (address) => {
          reads.push(address);
          return address === 0x808000
            ? ok({ file_offset: 0, value: opcode })
            : address === 0x808001 && mask !== null
              ? ok({ file_offset: 1, value: mask })
              : err("Unmapped operand");
        },
        roots,
        { maxWorkItems: 1 },
      ),
    );
    expect(roots).toEqual(original);
    expect(reads).toEqual([0x808000, 0x808001]);
    const s = g.states[0]!;
    expect(s.status).toBe(
      checkpoint ? "mode-condition" : mask === null ? "frontier" : "decoded",
    );
    if (s.status === "mode-condition") {
      expect(s.cause).toBe("status-mask");
      expect(s.flag).toBe("e");
      expect(s.source_bytes.map((b) => b.value)).toEqual([opcode, mask]);
      expect(s.facts_after).toEqual(s.facts);
      expect(s.data_reads).toEqual([]);
      expect(s.ram_writes).toEqual([]);
      expect(s.effects).toEqual([]);
      expect(
        g.states.slice(1).every((child) => child.status === "pending"),
      ).toBe(true);
    }
    if (s.status === "frontier")
      expect(s.source_bytes.map((b) => b.value)).toEqual([opcode]);
    expect(g.call_frames).toEqual([]);
    expect(g.stack_bytes).toEqual([]);
  }
});
