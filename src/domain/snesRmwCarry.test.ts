import { expect, it } from "vitest";
import { discoverSnesCode } from "./snesCodeDiscoveryDerivation.js";
import {
  snesCodeDiscoverySchema,
  type SnesCodeDiscovery,
} from "./snesCodeDiscovery.js";
import { snesRegisterBits } from "./snesRegisterBits.js";
import { err, ok } from "./result.js";

const run = async (program: readonly number[]) =>
  snesCodeDiscoverySchema.parse(
    await discoverSnesCode(
      (address) => {
        const value = program[address - 0x8000];
        return value === undefined
          ? err("Outside authored source")
          : ok({ value, file_offset: address });
      },
      [
        {
          address: 0x8000,
          entry_source: "caller",
          context: { e: false, m: true, x: true, c: null },
          stack_pointer: 0x1ff0,
          direct_page: 0,
          data_bank: 0,
          decimal_mode: false,
        },
      ],
      { maxWorkItems: 100 },
    ),
  );
const instructions = (graph: SnesCodeDiscovery, mnemonic: string) =>
  graph.states.filter(
    (state) =>
      state.status === "decoded" && state.instruction.mnemonic === mnemonic,
  );

it("retains an unchanged comparison carry across memory INC/DEC while replacing their N/Z owners", async () => {
  for (const [mnemonic, opcode] of [
    ["INC", 0xee],
    ["DEC", 0xce],
  ] as const) {
    for (const [branch, expected] of [
      [0xb0, 0x80],
      [0x90, 0],
    ] as const) {
      const graph = await run([
          0xaf,
          0x40,
          0x21,
          0, // Unmodeled input leaves A wholly unknown.
          0xc9,
          0x80,
          opcode,
          0,
          9, // Unknown memory input produces independent N/Z.
          branch,
          1,
          0xdb,
          0x29,
          0x80,
          0x8f,
          0,
          0x0c,
          0x7e,
          0xdb,
        ]),
        compared = instructions(graph, "CMP"),
        modified = instructions(graph, mnemonic),
        stores = instructions(graph, "STA");
      expect(graph.termination).toBe("queue-exhausted");
      expect(compared).toHaveLength(1);
      expect(modified).toHaveLength(1);
      expect(stores).toHaveLength(1);
      const compare = compared[0]!,
        rmw = modified[0]!,
        store = stores[0]!;
      if (
        compare.status !== "decoded" ||
        rmw.status !== "decoded" ||
        store.status !== "decoded"
      )
        throw new Error("Missing decoded producer or consumer");
      expect(rmw.facts.condition_compare?.active_flags.carry).toBe(true);
      expect(rmw.facts_after.condition_compare).toMatchObject({
        origin_state: compare.index,
        register: "a",
        width: true,
        active_flags: { negative: false, zero: false, carry: true },
      });
      expect(rmw.facts_after.condition_value).toBe(null);
      expect(rmw.facts_after.condition_support).toEqual({
        origin_state: rmw.index,
        allowed_mask: 0x3f3f,
      });
      // Carry qualifies the old A, independently of the memory result's flags.
      expect(store.facts.a_low).toBe(expected);
      expect(store.data_reads).toEqual([]);
      expect(graph.ram_writes.at(-1)?.value).toBe(expected);
    }
  }
});

it("retires comparison carry at real memory shift/rotate carry writers without losing earlier acquired input bits", async () => {
  for (const [mnemonic, opcode] of [
    ["ASL", 0x0e],
    ["LSR", 0x4e],
    ["ROL", 0x2e],
    ["ROR", 0x6e],
  ] as const) {
    const graph = await run([
        0xa9,
        0,
        0x8d,
        0,
        9, // A real zero memory input produces C=false.
        0xaf,
        0x40,
        0x21,
        0,
        0xc9,
        0x40,
        opcode,
        0,
        9,
        0xdb,
      ]),
      modified = instructions(graph, mnemonic),
      rotates = mnemonic === "ROL" || mnemonic === "ROR";
    expect(graph.termination).toBe("queue-exhausted");
    expect(modified).toHaveLength(rotates ? 2 : 1);
    for (const rmw of modified) {
      if (rmw.status !== "decoded") throw new Error("Missing RMW state");
      expect(rmw.facts.condition_compare?.active_flags.carry).toBe(true);
      expect(rmw.instruction.context_after.c).toBe(false);
      expect(rmw.facts_after.condition_compare).toBe(null);
      expect(rmw.facts_after.condition_value).toBe(null);
      const acquired =
          rotates && rmw.context.c === false
            ? { known_mask: 0xc0, value: 0 }
            : { known_mask: 0, value: 0 },
        before = snesRegisterBits(rmw.facts, "a_low", rmw.context),
        after = snesRegisterBits(
          rmw.facts_after,
          "a_low",
          rmw.instruction.context_after,
        );
      expect({ known_mask: before.known_mask, value: before.value }).toEqual(
        acquired,
      );
      expect({ known_mask: after.known_mask, value: after.value }).toEqual(
        acquired,
      );
    }
  }
});
