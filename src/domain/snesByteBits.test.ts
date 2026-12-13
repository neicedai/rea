import { expect, it } from "vitest";
import { snesLogicalBits, snesAddBits, type SnesBits } from "./snesByteBits.js";

const values = (bits: SnesBits, width: number) =>
  Array.from({ length: 2 ** width }, (_, value) => value).filter(
    (value) => (value & bits.known_mask) === bits.value,
  );
const patterns = [
  { known_mask: 0, value: 0 },
  { known_mask: 0xf0, value: 0x80 },
  { known_mask: 0xf0, value: 0 },
  { known_mask: 0x55, value: 0x11 },
  { known_mask: 0xfe, value: 0x7e },
  { known_mask: 255, value: 0 },
  { known_mask: 255, value: 1 },
  { known_mask: 255, value: 255 },
];
const commonBits = (results: readonly number[], mask: number) => {
  let ones = mask,
    zeros = mask;
  for (const value of results) {
    ones &= value;
    zeros &= ~value;
  }
  return { known_mask: (ones | zeros) & mask, value: ones & mask };
};

it("matches the concrete byte truth sets for every admitted value of representative partial operands", () => {
  for (const left of patterns)
    for (const right of patterns)
      for (const operation of ["AND", "ORA", "EOR"] as const) {
        const results = values(left, 8).flatMap((a) =>
          values(right, 8).map((b) =>
            operation === "AND" ? a & b : operation === "ORA" ? a | b : a ^ b,
          ),
        );
        expect(snesLogicalBits(operation, left, right)).toEqual(
          commonBits(results, 255),
        );
      }
});

it("matches independently enumerated binary bits and all flags, including nonzero without a fixed one bit", () => {
  const cases: { left: SnesBits; right: SnesBits; width: 8 | 16 }[] =
    patterns.flatMap((left) =>
      patterns.map((right) => ({ left, right, width: 8 as const })),
    );
  cases.push({
    left: { known_mask: 0xff00, value: 0x7f00 },
    right: { known_mask: 65535, value: 0x80 },
    width: 16,
  });
  cases.push(
    {
      left: { known_mask: 0xff00, value: 0 },
      right: { known_mask: 65535, value: 1 },
      width: 16,
    },
    {
      left: { known_mask: 0, value: 0 },
      right: { known_mask: 65535, value: 1 },
      width: 16,
    },
  );
  for (const { left, right, width } of cases)
    for (const subtract of [false, true])
      for (const carry of [false, true, null]) {
        const mask = 2 ** width - 1,
          sign = 1 << (width - 1);
        const output: number[] = [],
          carries = new Set<boolean>(),
          negatives = new Set<boolean>(),
          zeroes = new Set<boolean>(),
          overflows = new Set<boolean>();
        let flag_support = 0;
        const leftValues = values(left, width),
          rightValues = values(right, width);
        for (const a of leftValues)
          for (const b of rightValues)
            for (const c of carry === null ? [0, 1] : [Number(carry)]) {
              const sum = subtract ? a - b - (1 - c) : a + b + c,
                result = sum & mask,
                nextCarry = subtract ? sum >= 0 : sum > mask,
                negative = (result & sign) !== 0,
                zero = result === 0,
                overflow =
                  ((subtract ? a ^ b : ~(a ^ b)) & (a ^ result) & sign) !== 0;
              output.push(result);
              carries.add(nextCarry);
              negatives.add(negative);
              zeroes.add(zero);
              overflows.add(overflow);
              flag_support |=
                1 <<
                (Number(nextCarry) +
                  2 * Number(zero) +
                  4 * Number(negative) +
                  8 * Number(overflow));
            }
        expect(snesAddBits(left, right, carry, subtract, width)).toEqual({
          bits: commonBits(output, mask),
          carry: carries.size === 1 ? carries.has(true) : null,
          flag_support,
          conditions: {
            negative: negatives.size === 1 ? negatives.has(true) : null,
            zero: zeroes.size === 1 ? zeroes.has(true) : null,
            overflow: overflows.size === 1 ? overflows.has(true) : null,
          },
        });
      }
});

it("matches all 262144 concrete byte addition/subtraction operand and carry combinations", () => {
  let examined = 0;
  for (const subtract of [false, true])
    for (const carry of [false, true])
      for (let a = 0; a < 256; a++)
        for (let b = 0; b < 256; b++) {
          const sum = subtract ? a - b - Number(!carry) : a + b + Number(carry),
            result = sum & 255,
            expectedCarry = subtract ? sum >= 0 : sum > 255,
            overflow =
              ((subtract ? a ^ b : ~(a ^ b)) & (a ^ result) & 128) !== 0;
          const actual = snesAddBits(
            { known_mask: 255, value: a },
            { known_mask: 255, value: b },
            carry,
            subtract,
            8,
          );
          if (
            actual.bits.known_mask !== 255 ||
            actual.bits.value !== result ||
            actual.carry !== expectedCarry ||
            actual.conditions.negative !== ((result & 128) !== 0) ||
            actual.conditions.zero !== (result === 0) ||
            actual.conditions.overflow !== overflow ||
            actual.flag_support !==
              1 <<
                (Number(expectedCarry) +
                  2 * Number(result === 0) +
                  4 * Number((result & 128) !== 0) +
                  8 * Number(overflow))
          )
            throw new Error(
              `Binary mismatch ${JSON.stringify({ a, b, carry, subtract, actual })}`,
            );
          examined++;
        }
  expect(examined).toBe(262144);
});
