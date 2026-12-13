import { expect, it } from "vitest";
import {
  snesAddBits,
  type SnesBits,
  type SnesArithmeticEndpointPartition,
  type SnesQualifiedArithmeticResult,
} from "./snesByteBits.js";
import type { SnesFlagInputTests } from "./snesConditionSupport.js";
import {
  snesValueDomainFromPredicate,
  snesUniversalValueDomain,
  snesEmptyValueDomain,
} from "./snesValueDomain.js";

const unknown = { known_mask: 0, value: 0 };
const emptyTests = (): SnesFlagInputTests => ({
  known: unknown,
  negative_mask: 0,
  negative_values: 3,
  zero: null,
});
type Model = {
  count: 8 | 16;
  values: readonly number[];
  left?: SnesBits;
  right: SnesBits;
  carry: boolean | null;
  subtract: boolean;
  decimal: boolean;
  partition?: SnesArithmeticEndpointPartition;
  tests?: SnesFlagInputTests;
  previous?: number;
  carrySource?: "old" | "argument";
  admits?: (value: number, old: number) => boolean;
};

/** Complete-width integer WDC sequence, independent of the digit/cursor DP. */
const concrete = (
  a: number,
  operand: number,
  carry: boolean,
  subtract: boolean,
  decimal: boolean,
  count: 8 | 16,
) => {
  const full = 2 ** count - 1,
    sign = 2 ** (count - 1),
    b = subtract ? operand ^ full : operand;
  let raw = a + b + Number(carry),
    result: number,
    overflow: boolean;
  if (!decimal) {
    result = raw;
    overflow = (~(a ^ b) & (a ^ raw) & sign) !== 0;
  } else {
    raw = (a & 15) + (b & 15) + Number(carry);
    if (subtract ? raw <= 15 : raw > 9) raw += subtract ? -6 : 6;
    raw = (a & 0xf0) + (b & 0xf0) + (Number(raw > 15) << 4) + (raw & 15);
    if (count === 16) {
      if (subtract ? raw <= 255 : raw > 0x9f) raw += subtract ? -0x60 : 0x60;
      raw = (a & 0xf00) + (b & 0xf00) + (Number(raw > 255) << 8) + (raw & 255);
      if (subtract ? raw <= 0xfff : raw > 0x9ff)
        raw += subtract ? -0x600 : 0x600;
      raw =
        (a & 0xf000) +
        (b & 0xf000) +
        (Number(raw > 0xfff) << 12) +
        (raw & 0xfff);
    }
    overflow = (~(a ^ b) & (a ^ raw) & sign) !== 0;
    if (subtract ? raw <= full : raw > (count === 8 ? 0x9f : 0x9fff))
      raw += subtract
        ? count === 8
          ? -0x60
          : -0x6000
        : count === 8
          ? 0x60
          : 0x6000;
    result = raw;
  }
  result &= full;
  return {
    result,
    row:
      Number(raw > full) |
      (result === 0 ? 2 : 0) |
      ((result & sign) !== 0 ? 4 : 0) |
      (overflow ? 8 : 0),
  };
};
const cubeValues = (bits: SnesBits, count: 8 | 16) => {
  let values = [bits.value & bits.known_mask & (2 ** count - 1)];
  for (let bit = 0; bit < count; bit++)
    if (!(bits.known_mask & (1 << bit)))
      values = values.flatMap((value) => [value, value | (1 << bit)]);
  return values;
};
const equalClasses = (
  a: number,
  b: number,
  partition: SnesArithmeticEndpointPartition,
  count: 8 | 16,
) => {
  const bytes = [a & 255, a >>> 8, b & 255, b >>> 8],
    active = count === 8 ? [0, 2] : [0, 1, 2, 3];
  return active.every((x) =>
    active.every((y) => partition[x] !== partition[y] || bytes[x] === bytes[y]),
  );
};
const scalarFlag = (support: number, bit: number) => {
  let values = 0;
  for (let row = 0; row < 16; row++)
    if (support & (1 << row)) values |= row & bit ? 2 : 1;
  return values === 1 ? false : values === 2 ? true : null;
};
const oracle = (model: Model): SnesQualifiedArithmeticResult => {
  const full = 2 ** model.count - 1,
    left = model.left ?? unknown,
    transition = Array<number>(16).fill(0),
    previous = model.previous ?? 65535,
    source = model.carrySource ?? "old",
    right = cubeValues(model.right, model.count);
  let ones = full,
    zeros = full,
    support = 0,
    tuples = 0;
  for (let old = 0; old < 16; old++) {
    if (!(previous & (1 << old))) continue;
    if (
      source === "old" &&
      model.carry !== null &&
      model.carry !== Boolean(old & 1)
    )
      continue;
    for (const a of model.values) {
      if ((a & left.known_mask) !== (left.value & left.known_mask)) continue;
      if (model.admits !== undefined && !model.admits(a, old)) continue;
      for (const b of right) {
        if (
          model.partition !== undefined &&
          !equalClasses(a, b, model.partition, model.count)
        )
          continue;
        for (const carry of source === "old"
          ? [Boolean(old & 1)]
          : model.carry === null
            ? [false, true]
            : [model.carry]) {
          const value = concrete(
            a,
            b,
            carry,
            model.subtract,
            model.decimal,
            model.count,
          );
          transition[old] = transition[old]! | (1 << value.row);
          support |= 1 << value.row;
          ones &= value.result;
          zeros &= ~value.result;
          tuples++;
        }
      }
    }
  }
  return {
    bits: tuples
      ? { known_mask: (ones | zeros) & full, value: ones & full }
      : unknown,
    carry: scalarFlag(support, 1),
    conditions: {
      negative: scalarFlag(support, 4),
      zero: scalarFlag(support, 2),
      overflow: scalarFlag(support, 8),
    },
    flag_support: support,
    flag_transition: transition,
  };
};
const actual = (model: Model) =>
  snesAddBits(
    model.left ?? unknown,
    model.right,
    model.carry,
    model.subtract,
    model.count,
    {
      ...(model.decimal ? { decimal: true as const } : {}),
      input: {
        tests: model.tests ?? emptyTests(),
        previous_mask: model.previous ?? 65535,
        carry_source: model.carrySource ?? "old",
        value_domain: snesValueDomainFromPredicate(model.count, (value) =>
          model.values.includes(value),
        ),
        ...(model.partition === undefined
          ? {}
          : { endpoint_partition: model.partition }),
      },
    },
  );
const partitions: SnesArithmeticEndpointPartition[] = [];
const addPartitions = (prefix: number[]) => {
  if (prefix.length === 4) {
    partitions.push(prefix as unknown as SnesArithmeticEndpointPartition);
    return;
  }
  for (let next = 0; next <= Math.max(...prefix) + 1; next++)
    addPartitions([...prefix, next]);
};
addPartitions([0]);

it("uses the same admitted finite inputs for binary/decimal result bits and complete flags across all endpoint classes", () => {
  expect(partitions).toHaveLength(15);
  for (const count of [8, 16] as const)
    for (const decimal of [false, true])
      for (const subtract of [false, true])
        for (const partition of partitions) {
          const low = [0, 1, 128, 255],
            model: Model = {
              count,
              decimal,
              subtract,
              partition,
              carry: null,
              values:
                count === 8
                  ? low
                  : low.flatMap((a) => low.map((b) => a | (b << 8))),
              right: { known_mask: count === 8 ? 126 : 0x7e7e, value: 0 },
            };
          expect(actual(model)).toEqual(oracle(model));
        }
});

it("keeps old sign, masked zero and outside input qualification through current-domain cursor merging", () => {
  for (const decimal of [false, true])
    for (const subtract of [false, true]) {
      const model: Model = {
        count: 8,
        decimal,
        subtract,
        carry: null,
        values: [0, 1, 2, 15, 16, 128, 129, 255],
        right: { known_mask: 254, value: 128 },
        tests: {
          known: { known_mask: 16, value: 0 },
          negative_mask: 128,
          negative_values: 3,
          zero: { definite_mask: 15, possible_mask: 15, outside: [1, 1] },
        },
        admits: (a, old) =>
          !(a & 16) &&
          Boolean(a & 128) === Boolean(old & 4) &&
          ((a & 15) === 0) === Boolean(old & 2),
      };
      expect(actual(model)).toEqual(oracle(model));
      const outside: Model = {
        ...model,
        tests: {
          ...model.tests!,
          zero: { definite_mask: 1, possible_mask: 3, outside: [3, 1] },
        },
        admits: (a, old) =>
          !(a & 16) &&
          Boolean(a & 128) === Boolean(old & 4) &&
          (Boolean(old & 2) ? !(a & 1) : Boolean(a & 3) || !(old & 4)),
      };
      expect(actual(outside)).toEqual(oracle(outside));
    }
});

it("retains a paired historical zero test while admitting only the finite original word values", () => {
  for (const decimal of [false, true])
    for (const subtract of [false, true]) {
      const table = [149, 149, 149, 149, 149, 149, 149, 149] as [
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
        ],
        model: Model = {
          count: 16,
          decimal,
          subtract,
          carry: null,
          values: [0, 1, 256, 257, 0x8080, 0x8000, 128, 0x8181],
          right: { known_mask: 65534, value: 1 & 65534 },
          tests: {
            ...emptyTests(),
            zero: {
              kind: "joint",
              tables: [table, table, table, table],
              paired: true,
            },
          },
          admits: (a, old) =>
            ((a & 255 & (a >>> 8)) === 0) === Boolean(old & 2),
        };
      expect(actual(model)).toEqual(oracle(model));
    }
});

it("distinguishes architectural incoming carry from an internal constant across all old P rows", () => {
  for (const carrySource of ["old", "argument"] as const)
    for (const carry of [false, true, null])
      for (const decimal of [false, true]) {
        const model: Model = {
          count: 8,
          carrySource,
          carry,
          decimal,
          subtract: true,
          values: [0, 1, 15, 16, 127, 128, 255],
          right: { known_mask: 255, value: 1 },
          previous: 0xa55a,
        };
        expect(actual(model)).toEqual(oracle(model));
      }
});

it("filters result payload and flags at the same terminal cursor, old-Z and carry closure", () => {
  for (const count of [8, 16] as const)
    for (const decimal of [false, true]) {
      const model: Model = {
        count,
        decimal,
        subtract: false,
        carry: false,
        values: [0, 1],
        right: { known_mask: 65535, value: 1 },
        previous: 1,
        tests: {
          ...emptyTests(),
          zero: { definite_mask: 1, possible_mask: 1, outside: [1, 1] },
        },
        admits: (a) => a === 1,
      };
      const result = actual(model);
      expect(result).toEqual(oracle(model));
      expect(result.bits).toEqual({ known_mask: 2 ** count - 1, value: 2 });
    }
});

it("rejects mismatched widths and preserves empty/conflicting input semantics without granting vacuous facts", () => {
  const input = {
    tests: emptyTests(),
    previous_mask: 65535,
    carry_source: "old" as const,
  };
  expect(() =>
    snesAddBits(unknown, unknown, null, false, 8, {
      input: { ...input, value_domain: snesUniversalValueDomain(16) },
    }),
  ).toThrow(RangeError);
  expect(() =>
    snesAddBits(unknown, unknown, null, false, 16, {
      input: { ...input, value_domain: snesUniversalValueDomain(8) },
    }),
  ).toThrow(RangeError);
  expect(
    snesAddBits(unknown, unknown, null, false, 16, {
      input: { ...input, value_domain: snesEmptyValueDomain(16) },
    }),
  ).toEqual({
    bits: unknown,
    carry: null,
    conditions: { negative: null, zero: null, overflow: null },
    flag_support: 0,
    flag_transition: Array<number>(16).fill(0),
  });
  const model: Model = {
    count: 16,
    decimal: true,
    subtract: true,
    carry: true,
    values: [0x8080, 0x8181],
    left: { known_mask: 0xffff, value: 0 },
    right: { known_mask: 0, value: 0 },
  };
  expect(actual(model)).toEqual(oracle(model));
});

it("does not change the ordinary result shape when no value domain is supplied", () => {
  const ordinary = snesAddBits(
    { known_mask: 255, value: 1 },
    { known_mask: 255, value: 1 },
    false,
    false,
    8,
  );
  expect(ordinary).toEqual({
    bits: { known_mask: 255, value: 2 },
    carry: false,
    conditions: { negative: false, zero: false, overflow: false },
    flag_support: 1,
  });
  expect(ordinary).not.toHaveProperty("flag_transition");
});
