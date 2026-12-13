import { expect, it } from "vitest";
import {
  snesAddBits,
  type SnesBits,
  type SnesArithmeticEndpointPartition,
} from "./snesByteBits.js";
import { snesDecimalBits } from "./snesArithmetic.js";
import type { SnesFlagInputTests } from "./snesConditionSupport.js";
import type { SnesZeroTable } from "./snesZeroPredicate.js";

const bits = (known_mask: number, value = 0): SnesBits => ({
  known_mask,
  value,
});
const entries = (table: number): SnesZeroTable => [
  table,
  table,
  table,
  table,
  table,
  table,
  table,
  table,
];
const inputTests = (guarded = false): SnesFlagInputTests => {
  const variants: [SnesZeroTable, SnesZeroTable, SnesZeroTable, SnesZeroTable] =
    [entries(0x95), entries(0x95), entries(0x95), entries(0x95)];
  if (guarded)
    for (let row = 0; row < 4; row++) {
      variants[row] = entries(0x55);
      variants[row]![6] = (row & 2) !== 0 ? 0x84 : 0x11;
      variants[row]![7] = (row & 1) !== 0 ? 0x84 : 0x11;
    }
  return {
    known: bits(0),
    negative_mask: 0,
    negative_values: 3,
    zero: { kind: "joint", tables: variants, paired: true },
  };
};
const values = (bound: SnesBits): number[] => {
  const unknown = Array.from({ length: 16 }, (_, bit) => bit).filter(
    (bit) => (bound.known_mask & (1 << bit)) === 0,
  );
  return Array.from({ length: 2 ** unknown.length }, (_, choice) => {
    let value = bound.value;
    for (const [index, bit] of unknown.entries())
      if (choice & (1 << index)) value |= 1 << bit;
    return value;
  });
};
/** Whole-word decimal correction, independent of the production digit/carry DP. */
const integer = (
  a: number,
  b: number,
  carry: number,
  subtract: boolean,
  decimal: boolean,
) => {
  if (!decimal) {
    const raw = subtract ? a - b - (1 - carry) : a + b + carry,
      signedA = a & 32768 ? a - 65536 : a,
      signedB = b & 32768 ? b - 65536 : b,
      signed = subtract
        ? signedA - signedB - (1 - carry)
        : signedA + signedB + carry,
      value = raw & 65535;
    return {
      value,
      row:
        Number(subtract ? raw >= 0 : raw > 65535) +
        2 * Number(value === 0) +
        4 * Number(Boolean(value & 32768)) +
        8 * Number(signed < -32768 || signed >= 32768),
    };
  }
  const right = subtract ? b ^ 65535 : b;
  let raw = (a & 15) + (right & 15) + carry;
  if (subtract ? raw <= 15 : raw > 9) raw += subtract ? -6 : 6;
  raw = (a & 0xf0) + (right & 0xf0) + (raw > 15 ? 16 : 0) + (raw & 15);
  if (subtract ? raw <= 255 : raw > 0x9f) raw += subtract ? -0x60 : 0x60;
  raw = (a & 0xf00) + (right & 0xf00) + (raw > 255 ? 256 : 0) + (raw & 255);
  if (subtract ? raw <= 0xfff : raw > 0x9ff) raw += subtract ? -0x600 : 0x600;
  raw =
    (a & 0xf000) + (right & 0xf000) + (raw > 0xfff ? 4096 : 0) + (raw & 0xfff);
  const overflow =
    Boolean(a & 32768) === Boolean(right & 32768) &&
    Boolean(a & 32768) !== Boolean(raw & 32768);
  if (subtract ? raw <= 65535 : raw > 0x9fff)
    raw += subtract ? -0x6000 : 0x6000;
  const value = raw & 65535;
  return {
    value,
    row:
      Number(raw > 65535) +
      2 * Number(value === 0) +
      4 * Number(Boolean(value & 32768)) +
      8 * Number(overflow),
  };
};
type Model = {
  left: SnesBits;
  right: SnesBits;
  subtract: boolean;
  decimal: boolean;
  previous: number;
  carry: boolean | null;
  guarded?: true;
  partition?: SnesArithmeticEndpointPartition;
};
const check = (model: Model) => {
  const transition = Array<number>(16).fill(0),
    left = values(model.left),
    right = values(model.right);
  let ones = 65535,
    zeros = 65535,
    support = 0,
    tuples = 0,
    physical = 0;
  for (const a of left)
    for (const b of right) {
      const endpoints = [a & 255, a >>> 8, b & 255, b >>> 8],
        p = model.partition;
      if (
        p !== undefined &&
        endpoints.some((value, i) =>
          endpoints.some((other, j) => p[i] === p[j] && value !== other),
        )
      )
        continue;
      let admitted = false;
      for (let old = 0; old < 16; old++) {
        if ((model.previous & (1 << old)) === 0) continue;
        const oldZero = (a & (((a & 255) << 8) | (a >>> 8))) === 0;
        if (Boolean(old & 2) !== oldZero) continue;
        if (
          model.guarded &&
          (Boolean(old & 4) !== Boolean(a & 0x80) ||
            Boolean(old & 8) !== Boolean(a & 0x40))
        )
          continue;
        if (model.carry !== null && Boolean(old & 1) !== model.carry) continue;
        const fresh = integer(a, b, old & 1, model.subtract, model.decimal);
        transition[old]! |= 1 << fresh.row;
        support |= 1 << fresh.row;
        ones &= fresh.value;
        zeros &= ~fresh.value;
        tuples++;
        admitted = true;
      }
      if (admitted) physical++;
    }
  const flag = (bit: number) => {
      const set = new Set(
        Array.from({ length: 16 }, (_, row) => row)
          .filter((row) => support & (1 << row))
          .map((row) => Boolean(row & bit)),
      );
      return set.size === 1 ? [...set][0]! : null;
    },
    expected = {
      bits: tuples ? bits((ones | zeros) & 65535, ones) : bits(0),
      carry: flag(1),
      conditions: { negative: flag(4), zero: flag(2), overflow: flag(8) },
      flag_support: support,
      flag_transition: transition,
    },
    tests = inputTests(Boolean(model.guarded)),
    options = {
      input: {
        tests,
        previous_mask: model.previous,
        carry_source: "old" as const,
        ...(model.partition === undefined
          ? {}
          : { endpoint_partition: model.partition }),
      },
    },
    actual = model.decimal
      ? snesDecimalBits(
          model.left,
          model.right,
          model.carry,
          model.subtract,
          16,
          options,
        )
      : snesAddBits(
          model.left,
          model.right,
          model.carry,
          model.subtract,
          16,
          options,
        );
  expect(actual, JSON.stringify(model)).toEqual(expected);
  return { physical, tuples };
};

it("matches the frozen full-word joint-zero ADC/SBC binary and invalid-BCD truth domains", () => {
  let models = 0,
    physical = 0,
    tuples = 0;
  for (const zero of [false, true])
    for (const subtract of [false, true])
      for (const decimal of [false, true])
        for (const carry of [false, true])
          for (const operand of [0x9899, 0x0101]) {
            let previous = 0;
            for (let row = 0; row < 16; row++)
              if (Boolean(row & 1) === carry && Boolean(row & 2) === zero)
                previous |= 1 << row;
            const result = check({
              left: bits(0),
              right: bits(65535, operand),
              subtract,
              decimal,
              carry,
              previous,
            });
            physical += result.physical;
            tuples += result.tuples;
            models++;
          }
  expect({ models, physical, tuples }).toEqual({
    models: 32,
    physical: 1048576,
    tuples: 4194304,
  });
});

it("separates old N/V guarded domains and consumes unknown carry in the actual old row", () => {
  let models = 0,
    tuples = 0;
  for (const subtract of [false, true])
    for (const decimal of [false, true]) {
      const result = check({
        left: bits(0x3f3f),
        right: bits(0xfffe, 0x0080),
        subtract,
        decimal,
        carry: null,
        previous: 65535,
        guarded: true,
      });
      tuples += result.tuples;
      models++;
    }
  expect({ models, tuples }).toEqual({ models: 4, tuples: 256 });
});

it("combines joint old-zero qualification with independent, self and swapped current RHS variables", () => {
  let models = 0;
  for (const partition of [
    [0, 1, 2, 3],
    [0, 1, 0, 1],
    [0, 1, 1, 0],
  ] as const)
    for (const subtract of [false, true])
      for (const decimal of [false, true])
        for (const zero of [false, true]) {
          let previous = 0;
          for (let row = 0; row < 16; row++)
            if (Boolean(row & 2) === zero) previous |= 1 << row;
          check({
            left: bits(0x7e7e),
            right: bits(0x7e7e),
            subtract,
            decimal,
            carry: null,
            previous,
            partition,
          });
          models++;
        }
  expect(models).toBe(24);
});
