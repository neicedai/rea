import { expect, it } from "vitest";
import { initialSnesFlowFacts, type SnesFlowFacts } from "./snesControlFlow.js";
import type { SnesCpuDecodeContext } from "./snesCpu.js";
import type {
  SnesArithmeticEndpointPartition,
  SnesQualifiedArithmeticResult,
} from "./snesByteBits.js";
import { snesRegisterArithmeticResult } from "./snesRegisterArithmeticResult.js";
import { snesValueDomainFromPredicate } from "./snesValueDomain.js";

type Spec = Parameters<typeof snesRegisterArithmeticResult>[2];
const context: SnesCpuDecodeContext = {
  e: false,
  m: true,
  x: false,
  c: null,
};
const required = (
  facts: SnesFlowFacts,
  mode: SnesCpuDecodeContext,
  spec: Spec,
) => {
  const result = snesRegisterArithmeticResult(facts, mode, spec);
  expect(result).not.toBeNull();
  if (result === null) throw new Error("Missing finite arithmetic result");
  return result;
};
const finite = (words: readonly number[]) => {
  const facts = initialSnesFlowFacts(),
    admitted = new Set(words);
  facts.current_value_domains = [
    {
      fields: ["a_low", "a_high"],
      domain: snesValueDomainFromPredicate(16, (word) => admitted.has(word)),
    },
  ];
  return facts;
};

/** Whole-integer WDC operations, including the corrections for invalid digits.
 * Overflow precedes the last decimal correction; N/Z use the corrected result.
 */
const scalar = (
  a: number,
  input: number,
  carry: boolean,
  subtract: boolean,
  decimal: boolean,
  count: 8 | 16,
) => {
  const full = 2 ** count - 1,
    sign = 2 ** (count - 1);
  if (!decimal) {
    const integer = subtract
        ? a - input - Number(!carry)
        : a + input + Number(carry),
      signedA = a >= sign ? a - full - 1 : a,
      signedB = input >= sign ? input - full - 1 : input,
      signed = subtract
        ? signedA - signedB - Number(!carry)
        : signedA + signedB + Number(carry),
      value = integer & full;
    return {
      value,
      carry: subtract ? integer >= 0 : integer > full,
      zero: value === 0,
      negative: value >= sign,
      overflow: signed < -sign || signed >= sign,
    };
  }
  const b = subtract ? input ^ full : input;
  let raw = (a & 15) + (b & 15) + Number(carry);
  if (subtract ? raw <= 15 : raw > 9) raw += subtract ? -6 : 6;
  raw = (a & 0xf0) + (b & 0xf0) + (raw > 15 ? 16 : 0) + (raw & 15);
  if (count === 16) {
    if (subtract ? raw <= 255 : raw > 0x9f) raw += subtract ? -0x60 : 0x60;
    raw = (a & 0xf00) + (b & 0xf00) + (raw > 255 ? 256 : 0) + (raw & 255);
    if (subtract ? raw <= 0xfff : raw > 0x9ff) raw += subtract ? -0x600 : 0x600;
    raw =
      (a & 0xf000) + (b & 0xf000) + (raw > 0xfff ? 4096 : 0) + (raw & 0xfff);
  }
  const overflow =
    Boolean(a & sign) === Boolean(b & sign) &&
    Boolean(a & sign) !== Boolean(raw & sign);
  if (subtract ? raw <= full : raw > (count === 8 ? 0x9f : 0x9fff))
    raw += subtract
      ? count === 8
        ? -0x60
        : -0x6000
      : count === 8
        ? 0x60
        : 0x6000;
  const value = raw & full;
  return {
    value,
    carry: raw > full,
    zero: value === 0,
    negative: value >= sign,
    overflow,
  };
};
const equalEndpoints = (
  a: number,
  b: number,
  partition: SnesArithmeticEndpointPartition | undefined,
  narrow: boolean,
) => {
  if (partition === undefined) return true;
  const bytes = [a & 255, a >>> 8, b & 255, b >>> 8],
    active = narrow ? [0, 2] : [0, 1, 2, 3];
  return active.every((left) =>
    active.every(
      (right) =>
        partition[left] !== partition[right] || bytes[left] === bytes[right],
    ),
  );
};
const nullable = (support: number, bit: number) => {
  let possibilities = 0;
  for (let row = 0; row < 16; row++)
    if (support & (1 << row)) possibilities |= 1 << Number(Boolean(row & bit));
  return possibilities === 1 ? false : possibilities === 2 ? true : null;
};
const literal = (
  words: readonly number[],
  rhs: readonly number[],
  spec: Spec,
  rows: (word: number) => readonly number[],
) => {
  const count = spec.narrow ? 8 : 16,
    full = 2 ** count - 1,
    transition = Array<number>(16).fill(0);
  let ones = full,
    zeros = full,
    support = 0,
    tuples = 0;
  for (const word of words)
    for (const b of rhs) {
      if (!equalEndpoints(word, b, spec.partition, spec.narrow)) continue;
      for (const old of rows(word)) {
        const result = scalar(
            word & full,
            b & full,
            Boolean(old & 1),
            spec.subtract,
            spec.decimal,
            count,
          ),
          next =
            Number(result.carry) +
            2 * Number(result.zero) +
            4 * Number(result.negative) +
            8 * Number(result.overflow);
        transition[old]! |= 1 << next;
        support |= 1 << next;
        ones &= result.value;
        zeros &= ~result.value;
        tuples++;
      }
    }
  const result: SnesQualifiedArithmeticResult = {
    bits: {
      known_mask: tuples ? (ones | zeros) & full : 0,
      value: tuples ? ones & full : 0,
    },
    carry: nullable(support, 1),
    conditions: {
      negative: nullable(support, 4),
      zero: nullable(support, 2),
      overflow: nullable(support, 8),
    },
    flag_support: support,
    flag_transition: transition,
  };
  return { result, tuples };
};
const rowsForCarry = (carry: boolean | null, overflow: boolean | null = null) =>
  Array.from({ length: 16 }, (_, row) => row).filter(
    (row) =>
      (carry === null || Boolean(row & 1) === carry) &&
      (overflow === null || Boolean(row & 8) === overflow),
  );

it("matches complete result bits and all fresh flag rows for the eight width/mode/operation combinations and unknown incoming C", () => {
  let models = 0,
    tuples = 0;
  for (const narrow of [false, true]) {
    const words = Array.from({ length: 28 }, (_, n) =>
        n < 14
          ? (narrow ? 0x8001 : 1) + n
          : (narrow ? 0xff81 : 0x8001) + n - 14,
      ),
      facts = finite(words);
    for (const decimal of [false, true])
      for (const subtract of [false, true])
        for (const carry of [false, true, null]) {
          const first = narrow
              ? decimal
                ? 0x1a
                : 0x70
              : decimal
                ? 0x199a
                : 0x7ffe,
            spec: Spec = {
              narrow,
              decimal,
              subtract,
              operand: { known_mask: 65534, value: first },
            },
            expected = literal(words, [first, first + 1], spec, () =>
              rowsForCarry(carry),
            );
          expect(
            required(facts, { ...context, m: narrow, c: carry }, spec),
          ).toEqual(expected.result);
          models++;
          tuples += expected.tuples;
        }
  }
  expect({ models, tuples }).toEqual({ models: 24, tuples: 14336 });
});

it("consumes C from the same admitted historical comparison row instead of mixing independent A and C choices", () => {
  const facts = initialSnesFlowFacts(),
    words = Array.from({ length: 256 }, (_, a) => a),
    oldRow = (a: number) => {
      const difference = (a - 128) & 255;
      return (
        Number(a >= 128) +
        2 * Number(difference === 0) +
        4 * Number(difference >= 128) +
        8 * Number(difference >= 128)
      );
    };
  facts.a_high = 0;
  facts.condition_compare = {
    register: "a",
    width: true,
    origin_state: 1,
    operand: { known_mask: 65535, value: 128 },
    active_flags: { negative: true, zero: true, carry: true },
  };
  facts.condition_support = {
    origin_state: 1,
    allowed_mask: words.reduce((mask, a) => mask | (1 << oldRow(a)), 0),
  };
  let tuples = 0;
  for (const decimal of [false, true])
    for (const subtract of [false, true]) {
      const spec: Spec = {
          narrow: true,
          decimal,
          subtract,
          operand: { known_mask: 65535, value: 0 },
        },
        expected = literal(words, [0], spec, (a) => [oldRow(a)]),
        actual = required(facts, context, spec);
      expect(actual).toEqual(expected.result);
      if (!decimal && !subtract) expect(actual.conditions.overflow).toBe(false);
      tuples += expected.tuples;
    }
  expect(facts.condition_support.allowed_mask).toBe(0x100a);
  expect(tuples).toBe(1024);
});

const partitions: SnesArithmeticEndpointPartition[] = [
  [0, 0, 0, 0],
  [0, 0, 0, 1],
  [0, 0, 1, 0],
  [0, 0, 1, 1],
  [0, 0, 1, 2],
  [0, 1, 0, 0],
  [0, 1, 0, 1],
  [0, 1, 0, 2],
  [0, 1, 1, 0],
  [0, 1, 1, 1],
  [0, 1, 1, 2],
  [0, 1, 2, 0],
  [0, 1, 2, 1],
  [0, 1, 2, 2],
  [0, 1, 2, 3],
];
it("passes every actual four-endpoint class to binary and invalid-digit decimal arithmetic without inventing RHS independence", () => {
  const words = [0, 1, 0x100, 0x101, 0x8080, 0xff01],
    facts = finite(words),
    rhs = [0, 1, 0x100, 0x101];
  facts.condition_flags.overflow = false;
  let models = 0,
    tuples = 0;
  for (const partition of partitions)
    for (const decimal of [false, true])
      for (const subtract of [false, true])
        for (const carry of [false, true]) {
          const spec: Spec = {
              narrow: false,
              decimal,
              subtract,
              partition,
              operand: { known_mask: 0xfefe, value: 0 },
            },
            expected = literal(words, rhs, spec, () =>
              rowsForCarry(carry, false),
            );
          expect(
            required(facts, { ...context, m: false, c: carry }, spec),
          ).toEqual(expected.result);
          models++;
          tuples += expected.tuples;
        }
  expect(models).toBe(120);
  expect(tuples).toBeGreaterThan(1000);
});

it("uses active byte bounds and flags while leaving hidden AH and inactive endpoint evidence outside the result", () => {
  const words = [0x8001, 0x8002, 0x8101, 0xff02],
    facts = finite(words);
  for (const partition of [
    [0, 0, 1, 1],
    [0, 1, 2, 0],
  ] as const) {
    const spec: Spec = {
        narrow: true,
        subtract: false,
        decimal: false,
        partition,
        operand: { known_mask: 0xffff, value: 0xff7e },
      },
      expected = literal(words, [0x7e], spec, () => rowsForCarry(false));
    expect(required(facts, { ...context, c: false }, spec)).toEqual(
      expected.result,
    );
    expect(expected.result.bits.known_mask).toBeLessThanOrEqual(255);
    expect(expected.result.conditions.zero).toBe(false);
  }
});

it("keeps alias conflicts empty and returns facts, saved authority, and actual byte identities untouched", () => {
  const facts = finite([0x101, 0x202, 0x303]);
  facts.register_aliases = { x_low: "a_low", x_high: "a_high" };
  facts.frame_index = 7;
  facts.condition_flags.overflow = true;
  const before = structuredClone(facts),
    mode = { ...context, m: false, c: true },
    spec: Spec = {
      narrow: false,
      subtract: true,
      decimal: false,
      partition: [0, 1, 0, 1],
      operand: { known_mask: 65535, value: 0x404 },
    },
    modeBefore = structuredClone(mode),
    specBefore = structuredClone(spec),
    expected = literal([0x101, 0x202, 0x303], [0x404], spec, () =>
      rowsForCarry(true, true),
    ),
    result = required(facts, mode, spec);
  expect(result).toEqual(expected.result);
  expect(result.flag_support).toBe(0);
  expect(facts).toEqual(before);
  expect(mode).toEqual(modeBefore);
  expect(spec).toEqual(specBefore);
  expect(Object.keys(result).sort()).toEqual([
    "bits",
    "carry",
    "conditions",
    "flag_support",
    "flag_transition",
  ]);
  expect(
    snesRegisterArithmeticResult(initialSnesFlowFacts(), context, {
      narrow: true,
      subtract: false,
      decimal: false,
      operand: { known_mask: 255, value: 1 },
    }),
  ).toBeNull();
});
