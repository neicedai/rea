import { expect, it } from "vitest";
import {
  snesConstrainedValueBits,
  normalizeSnesValuePredicate,
} from "./snesValuePredicate.js";
import { constrainSnesRegisterValue } from "./snesRegisterConstraints.js";
import type { SnesBits } from "./snesByteBits.js";

const admitted = (bits: SnesBits) =>
  Array.from({ length: 65536 }, (_, value) => value).filter(
    (value) => (value & bits.known_mask) === bits.value,
  );
const check = (
  base: SnesBits,
  operand: SnesBits,
  width: boolean,
  bitTest = false,
) => {
  const inputs = admitted(base),
    operands = admitted(operand);
  for (const negative of [null, false, true])
    for (const zero of [null, false, true]) {
      const values = new Set<number>(),
        ns = new Set<boolean>(),
        zs = new Set<boolean>();
      for (const a of inputs)
        for (const b of operands)
          for (const narrow of [width]) {
            const n = (a & (narrow ? 128 : 32768)) !== 0,
              z = ((bitTest ? a & b : a ^ b) & (narrow ? 255 : 65535)) === 0;
            if (
              (negative !== null && negative !== n) ||
              (zero !== null && zero !== z)
            )
              continue;
            values.add(a);
            ns.add(n);
            zs.add(z);
          }
      const actual = snesConstrainedValueBits(
        base,
        {
          register: "a",
          width,
          origin_state: 0,
          negative: true,
          zero: bitTest
            ? { kind: "bit-test", ...operand }
            : { known_mask: 65535, value: 0 },
        },
        { negative, zero, overflow: true },
      );
      if (values.size === 0) expect(actual.possible).toBe(false);
      else {
        if (!actual.possible)
          throw new Error(
            `Missing admitted values ${JSON.stringify({ base, operand, width, negative, zero })}`,
          );
        let ones = 65535,
          zeros = 65535;
        for (const value of values) {
          ones &= value;
          zeros &= ~value;
        }
        expect(actual.bits).toEqual({
          known_mask: (ones | zeros) & 65535,
          value: ones & 65535,
        });
        expect(actual.flags).toEqual({
          negative: ns.size === 1 ? ns.has(true) : null,
          zero: zs.size === 1 ? zs.has(true) : null,
          overflow: true,
        });
      }
    }
};

it("matches concrete byte truth sets for retained value N/Z and inverse zero predicates", () => {
  for (const base of [
    { known_mask: 0xff00, value: 0 },
    { known_mask: 0xfff0, value: 0x60 },
    { known_mask: 0xfffe, value: 0x6a },
    { known_mask: 0xff80, value: 0x80 },
    { known_mask: 65535, value: 0 },
    { known_mask: 65535, value: 255 },
  ])
    check(base, { known_mask: 65535, value: 0 }, true);
});

it("matches concrete masked BIT truth sets including partial/unknown operands and empty masks", () => {
  for (const base of [
    { known_mask: 0xff00, value: 0 },
    { known_mask: 0xfffe, value: 0x6a },
    { known_mask: 0xfffb, value: 0x6b },
    { known_mask: 0xff7f, value: 0 },
    { known_mask: 65535, value: 0 },
  ])
    for (const operand of [
      { known_mask: 65535, value: 0 },
      { known_mask: 65535, value: 1 },
      { known_mask: 65535, value: 3 },
      { known_mask: 0xfffc, value: 0 },
      { known_mask: 0xff00, value: 0 },
    ])
      check(base, operand, true, true);
  for (const base of [
    { known_mask: 0xfffe, value: 0x100 },
    { known_mask: 0xff7e, value: 0x100 },
    { known_mask: 65535, value: 0x8000 },
  ])
    for (const operand of [
      { known_mask: 65535, value: 0x100 },
      { known_mask: 65535, value: 0x8101 },
      { known_mask: 0xfeff, value: 1 },
    ])
      for (const width of [false, true]) check(base, operand, width, true);
});

it("matches fixed word N/Z truth sets with hidden low-byte differences", () => {
  for (const base of [
    { known_mask: 65535, value: 0x8000 },
    { known_mask: 0xff00, value: 0x8000 },
    { known_mask: 0xff00, value: 0 },
    { known_mask: 0xfffe, value: 0x6a },
  ])
    for (const width of [false, true])
      check(base, { known_mask: 65535, value: 0 }, width);
});

it("retains a fixed byte producer while preserving the full current word value", () => {
  const result = normalizeSnesValuePredicate(
    () => ({ known_mask: 65535, value: 0x8000 }),
    {
      register: "a",
      width: true,
      origin_state: 0,
      negative: true,
      zero: { known_mask: 65535, value: 0 },
    },
    { negative: null, zero: true, overflow: null },
  );
  expect(result).toEqual({
    possible: true,
    predicate: null,
    flags: {
      negative: false,
      zero: true,
      overflow: null,
    },
  });
});

it("matches independent fixed N/Z producer widths against concrete truth sets", () => {
  for (const nWidth of [true, false])
    for (const zWidth of [true, false])
      for (const base of [
        { known_mask: 0xff7e, value: 0x100 },
        { known_mask: 65535, value: 0x8000 },
        { known_mask: 65535, value: 0x80 },
      ])
        for (const negative of [null, false, true])
          for (const zero of [null, false, true]) {
            const values = new Set<number>(),
              ns = new Set<boolean>(),
              zs = new Set<boolean>();
            for (const value of admitted(base)) {
              const n = (value & (nWidth ? 128 : 32768)) !== 0,
                z = (value & 0x101 & (zWidth ? 255 : 65535)) === 0;
              if (
                (negative !== null && n !== negative) ||
                (zero !== null && z !== zero)
              )
                continue;
              values.add(value);
              ns.add(n);
              zs.add(z);
            }
            const actual = constrainSnesRegisterValue(
              "a",
              base,
              {
                condition_value: {
                  register: "a",
                  width: zWidth,
                  origin_state: 2,
                  negative: false,
                  zero: { kind: "bit-test", known_mask: 65535, value: 0x101 },
                  negative_source: {
                    register: "a",
                    width: nWidth,
                    origin_state: 1,
                  },
                },
                condition_compare: null,
                condition_flags: { negative, zero, overflow: null },
              },
              { e: false, m: false, x: false, c: null },
            );
            if (values.size === 0) {
              expect(actual.possible).toBe(false);
              continue;
            }
            if (!actual.possible) throw new Error("Missing split-flag values");
            let ones = 65535,
              zeros = 65535;
            for (const value of values) {
              ones &= value;
              zeros &= ~value;
            }
            expect(actual.bits).toEqual({
              known_mask: (ones | zeros) & 65535,
              value: ones & 65535,
            });
            expect(actual.flags).toEqual({
              negative: ns.size === 1 ? ns.has(true) : null,
              zero: zs.size === 1 ? zs.has(true) : null,
              overflow: null,
            });
          }
});
