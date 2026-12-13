import { expect, it } from "vitest";
import { snesDecimalBits } from "./snesArithmetic.js";
import type { SnesBits } from "./snesByteBits.js";

/** Scalar full-width WDC sequence, independently assembling the entire result before final correction.
 * This is a concrete oracle, not the production partial-nibble state machine.
 */
const reference = (
  a: number,
  input: number,
  carry: boolean,
  subtract: boolean,
  width: 8 | 16,
) => {
  const mask = width === 8 ? 255 : 65535,
    sign = width === 8 ? 128 : 32768;
  const b = subtract ? input ^ mask : input;
  let result = (a & 15) + (b & 15) + Number(carry);
  if (subtract ? result <= 15 : result > 9) result += subtract ? -6 : 6;
  result = (a & 0xf0) + (b & 0xf0) + (Number(result > 15) << 4) + (result & 15);
  if (width === 16) {
    if (subtract ? result <= 255 : result > 0x9f)
      result += subtract ? -0x60 : 0x60;
    result =
      (a & 0xf00) + (b & 0xf00) + (Number(result > 255) << 8) + (result & 255);
    if (subtract ? result <= 0xfff : result > 0x9ff)
      result += subtract ? -0x600 : 0x600;
    result =
      (a & 0xf000) +
      (b & 0xf000) +
      (Number(result > 0xfff) << 12) +
      (result & 0xfff);
  }
  const overflow = (~(a ^ b) & (a ^ result) & sign) !== 0;
  if (subtract ? result <= mask : result > (width === 8 ? 0x9f : 0x9fff))
    result += subtract
      ? width === 8
        ? -0x60
        : -0x6000
      : width === 8
        ? 0x60
        : 0x6000;
  return {
    value: result & mask,
    carry: result > mask,
    negative: (result & sign) !== 0,
    zero: (result & mask) === 0,
    overflow,
  };
};
const values = (bits: SnesBits, width: 8 | 16) =>
  Array.from({ length: 2 ** width }, (_, value) => value).filter(
    (value) => (value & bits.known_mask) === bits.value,
  );
const selected = (possible: number) =>
  possible === 1 ? false : possible === 2 ? true : null;
const check = (left: SnesBits, right: SnesBits, width: 8 | 16) => {
  const leftValues = values(left, width),
    rightValues = values(right, width),
    mask = 2 ** width - 1;
  for (const subtract of [false, true])
    for (const carry of [false, true, null]) {
      let ones = mask,
        zeros = mask,
        cs = 0,
        ns = 0,
        zs = 0,
        vs = 0,
        flag_support = 0;
      for (const a of leftValues)
        for (const b of rightValues)
          for (const c of carry === null ? [false, true] : [carry]) {
            const result = reference(a, b, c, subtract, width);
            ones &= result.value;
            zeros &= ~result.value;
            cs |= 1 << Number(result.carry);
            ns |= 1 << Number(result.negative);
            zs |= 1 << Number(result.zero);
            vs |= 1 << Number(result.overflow);
            flag_support |=
              1 <<
              (Number(result.carry) +
                2 * Number(result.zero) +
                4 * Number(result.negative) +
                8 * Number(result.overflow));
          }
      expect(snesDecimalBits(left, right, carry, subtract, width)).toEqual({
        bits: { known_mask: (ones | zeros) & mask, value: ones & mask },
        carry: selected(cs),
        flag_support,
        conditions: {
          negative: selected(ns),
          zero: selected(zs),
          overflow: selected(vs),
        },
      });
    }
};

it("matches every concrete byte ADC/SBC input, both carry values and invalid BCD digits", () => {
  let examined = 0;
  for (const subtract of [false, true])
    for (const carry of [false, true])
      for (let a = 0; a < 256; a++)
        for (let b = 0; b < 256; b++) {
          const expected = reference(a, b, carry, subtract, 8);
          const actual = snesDecimalBits(
            { known_mask: 255, value: a },
            { known_mask: 255, value: b },
            carry,
            subtract,
            8,
          );
          if (
            actual.bits.known_mask !== 255 ||
            actual.bits.value !== expected.value ||
            actual.carry !== expected.carry ||
            actual.conditions.negative !== expected.negative ||
            actual.conditions.zero !== expected.zero ||
            actual.conditions.overflow !== expected.overflow ||
            actual.flag_support !==
              1 <<
                (Number(expected.carry) +
                  2 * Number(expected.zero) +
                  4 * Number(expected.negative) +
                  8 * Number(expected.overflow))
          )
            throw new Error(
              `Decimal byte mismatch ${JSON.stringify({ a, b, carry, subtract, expected, actual })}`,
            );
          examined++;
        }
  expect(examined).toBe(262144);
}, 30_000);

it("matches concrete truth sets for partial byte masks and correlated carry/zero prefixes", () => {
  const patterns = [
    { known_mask: 0, value: 0 },
    { known_mask: 0xf0, value: 0x80 },
    { known_mask: 0x0f, value: 0x0a },
    { known_mask: 0x55, value: 0x11 },
    { known_mask: 0xfe, value: 0x9a },
    { known_mask: 255, value: 0 },
    { known_mask: 255, value: 0x99 },
    { known_mask: 255, value: 255 },
  ];
  for (const left of patterns)
    for (const right of patterns) check(left, right, 8);
});

it("matches word truth sets across byte boundaries and pre-correction signed overflow", () => {
  for (const [left, right] of [
    [
      { known_mask: 0, value: 0 },
      { known_mask: 65535, value: 1 },
    ],
    [
      { known_mask: 0xff00, value: 0x7900 },
      { known_mask: 65535, value: 1 },
    ],
    [
      { known_mask: 0xfff0, value: 0x9990 },
      { known_mask: 65535, value: 1 },
    ],
    [
      { known_mask: 0xf0f0, value: 0x8080 },
      { known_mask: 65535, value: 0x0199 },
    ],
    [
      { known_mask: 0xff0f, value: 0x9a0a },
      { known_mask: 0xfffe, value: 0 },
    ],
    [
      { known_mask: 65535, value: 0x4999 },
      { known_mask: 65535, value: 0x5001 },
    ],
  ] as const)
    check(left, right, 16);
});
