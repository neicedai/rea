import { expect, it } from "vitest";
import {
  snesCompareBits,
  type SnesCompareFlags,
} from "./snesComparePredicate.js";
import type { SnesBits } from "./snesByteBits.js";

const values = (bits: SnesBits) =>
  Array.from({ length: 65536 }, (_, v) => v).filter(
    (v) => (v & bits.known_mask) === bits.value,
  );
const check = (base: SnesBits, operand: SnesBits, narrow: boolean) => {
  const inputs = values(base),
    operands = values(operand),
    full = narrow ? 255 : 65535;
  for (const negative of [null, false, true])
    for (const zero of [null, false, true])
      for (const carry of [null, false, true]) {
        const expected = new Set<number>(),
          ns = new Set<boolean>(),
          zs = new Set<boolean>(),
          cs = new Set<boolean>();
        for (const a of inputs)
          for (const b of operands) {
            const result = ((a & full) - (b & full)) & full,
              n = (result & (narrow ? 128 : 32768)) !== 0,
              z = result === 0,
              c = (a & full) >= (b & full);
            if (
              (negative !== null && negative !== n) ||
              (zero !== null && zero !== z) ||
              (carry !== null && carry !== c)
            )
              continue;
            expected.add(a);
            ns.add(n);
            zs.add(z);
            cs.add(c);
          }
        const flags: SnesCompareFlags = {
          negative,
          zero,
          carry,
          overflow: true,
        };
        const actual = snesCompareBits(
          base,
          {
            register: "a",
            origin_state: 0,
            width: narrow,
            operand,
            active_flags: { negative: true, zero: true, carry: true },
          },
          flags,
        );
        if (expected.size === 0) {
          expect(actual.possible).toBe(false);
          continue;
        }
        if (!actual.possible)
          throw new Error(
            `Missing concrete comparison values ${JSON.stringify({ base, operand, narrow, flags })}`,
          );
        let ones = 65535,
          zeros = 65535;
        for (const v of expected) {
          ones &= v;
          zeros &= ~v;
        }
        expect(actual.bits).toEqual({
          known_mask: (ones | zeros) & 65535,
          value: ones & 65535,
        });
        expect(actual.flags).toEqual({
          negative: ns.size === 1 ? ns.has(true) : null,
          zero: zs.size === 1 ? zs.has(true) : null,
          carry: cs.size === 1 ? cs.has(true) : null,
          overflow: true,
        });
      }
};
it("matches independent byte subtraction truth sets with jointly constrained C/N/Z", () => {
  for (const base of [
    { known_mask: 0xff00, value: 0 },
    { known_mask: 0xfffe, value: 0x6a },
    { known_mask: 0xff7f, value: 0 },
    { known_mask: 65535, value: 0x80 },
  ])
    for (const operand of [
      { known_mask: 65535, value: 0 },
      { known_mask: 65535, value: 0x80 },
      { known_mask: 65535, value: 0x6b },
      { known_mask: 0xfffe, value: 0x6a },
      { known_mask: 0xff00, value: 0 },
    ])
      check(base, operand, true);
});
it("matches word sign, borrow and partial-operand truth sets without enumerating in production", () => {
  for (const base of [
    { known_mask: 0xfffe, value: 0x8000 },
    { known_mask: 0xff7e, value: 0x100 },
    { known_mask: 0xfff0, value: 0x7ff0 },
    { known_mask: 65535, value: 0 },
    { known_mask: 65535, value: 65535 },
  ])
    for (const operand of [
      { known_mask: 65535, value: 0x8000 },
      { known_mask: 65535, value: 0x100 },
      { known_mask: 65535, value: 65535 },
      { known_mask: 0xfffe, value: 0x7ffe },
      { known_mask: 0xfff0, value: 0x100 },
    ])
      check(base, operand, false);
});
