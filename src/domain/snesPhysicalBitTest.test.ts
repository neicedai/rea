import { expect, it } from "vitest";
import {
  snesBitOperation,
  type SnesBitOperationResult,
  type SnesFlagInputTests,
} from "./snesConditionSupport.js";
import type {
  SnesArithmeticEndpointPartition,
  SnesBits,
} from "./snesByteBits.js";
import type { SnesZeroPredicate, SnesZeroTable } from "./snesZeroPredicate.js";

type Variant = { operation: "BIT" | "TSB" | "TRB"; immediate: boolean };
const variants: Variant[] = [
  { operation: "BIT", immediate: false },
  { operation: "BIT", immediate: true },
  { operation: "TSB", immediate: false },
  { operation: "TRB", immediate: false },
];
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
const noTests = (): SnesFlagInputTests => ({
  known: { known_mask: 0, value: 0 },
  negative_mask: 0,
  negative_values: 3,
  zero: null,
});
const guardedTable = (flags: number): SnesZeroTable => [
  0x95,
  0x95,
  0x95,
  0x95,
  0x95,
  0x95,
  flags & 2 ? 0x90 : 0x05,
  flags & 1 ? 0x90 : 0x05,
];
const values = (bound: SnesBits, count: 8 | 16) => {
  const choices = [0];
  for (let bit = 0; bit < count; bit++) {
    const mask = 1 << bit;
    if ((bound.known_mask & mask) === 0)
      choices.push(...choices.map((word) => word | mask));
    else if (bound.value & mask)
      for (let i = 0; i < choices.length; i++) choices[i]! |= mask;
  }
  return choices;
};
const equalEndpoints = (
  a: number,
  b: number,
  partition: SnesArithmeticEndpointPartition,
) => {
  const bytes = [a & 255, a >>> 8, b];
  return bytes.every((value, position) =>
    bytes.every(
      (other, index) =>
        partition[position] !== partition[index] || value === other,
    ),
  );
};
type Model = {
  variant: Variant;
  input: SnesBits;
  operand: SnesBits;
  partition: SnesArithmeticEndpointPartition;
  tests: SnesFlagInputTests;
  previous: number;
  accepts: (word: number, old: number) => boolean;
};
const resultOf = (variant: Variant, a: number, b: number, old: number) => {
  const low = a & 255,
    tested = low & b,
    value =
      variant.operation === "TSB"
        ? low | b
        : variant.operation === "TRB"
          ? b & ~low & 255
          : tested,
    preserves = variant.operation !== "BIT" || variant.immediate,
    row =
      (old & (preserves ? 13 : 1)) |
      (2 * Number(tested === 0)) |
      (preserves
        ? 0
        : 4 * Number(Boolean(b & 128)) + 8 * Number(Boolean(b & 64)));
  return { value, row };
};
const oracle = (model: Model) => {
  const transition = Array<number>(16).fill(0),
    freshByInput = new Map<number, number>();
  let ones = 255,
    zeros = 255,
    copyInput = 1,
    copyOperand = 1,
    tuples = 0;
  for (const a of values(model.input, 16))
    for (const b of values(model.operand, 8)) {
      if (!equalEndpoints(a, b, model.partition)) continue;
      for (let old = 0; old < 16; old++) {
        if (!(model.previous & (1 << old)) || !model.accepts(a, old)) continue;
        const result = resultOf(model.variant, a, b, old);
        transition[old]! |= 1 << result.row;
        freshByInput.set(a, (freshByInput.get(a) ?? 0) | (1 << result.row));
        ones &= result.value;
        zeros &= ~result.value;
        if (result.value !== (a & 255)) copyInput = 0;
        if (result.value !== b) copyOperand = 0;
        tuples++;
      }
    }
  return {
    bits: {
      known_mask: tuples ? (ones | zeros) & 255 : 0,
      value: tuples ? ones : 0,
    },
    flag_transition: transition,
    unchanged: {
      input: tuples ? copyInput : 0,
      operand: tuples ? copyOperand : 0,
    },
    freshByInput,
    tuples,
  };
};
const run = (model: Model) =>
  snesBitOperation(model.variant.operation, model.input, model.operand, 8, {
    tests: model.tests,
    previous_mask: model.previous,
    endpoint_partition: model.partition,
    retain_input_high: true,
    ...(model.variant.immediate ? { preserve_bit_nv: true as const } : {}),
  });
const payload = (result: SnesBitOperationResult) => ({
  bits: result.bits,
  flag_transition: result.flag_transition,
  unchanged: result.unchanged,
});

/** Interpret serialized zero expressions directly, with whole original words.
 * This reads a truth table, rather than using the production projection solver.
 */
const acceptsZero = (zero: SnesZeroPredicate, word: number, flags: number) => {
  const wanted = flags & 2 ? 1 : 2;
  if (!("kind" in zero))
    return Number(word === 0) === Number(Boolean(flags & 2));
  if (zero.kind === "bit-test") {
    const definite = word & zero.value,
      possible = word & (zero.value | ~zero.known_mask) & 65535;
    return flags & 2 ? definite === 0 : possible !== 0;
  }
  let contributions = 1;
  for (let bit = 0; bit < 8; bit++) {
    const entry = zero.tables[bit]!,
      table =
        typeof entry === "number"
          ? entry
          : entry[Number(Boolean(flags & (bit === 6 ? 8 : 4)))]!,
      row = ((word >>> bit) & 1) | (((word >>> (bit + 8)) & 1) << 1),
      local = (table >>> (2 * row)) & 3;
    let next = 0;
    for (let previous = 0; previous < 2; previous++)
      for (let added = 0; added < 2; added++)
        if (contributions & (1 << previous) && local & (1 << added))
          next |= 1 << (previous | added);
    contributions = next;
  }
  return Boolean(contributions & wanted);
};
const checkZero = (
  model: Model,
  actual: SnesBitOperationResult,
  expected: ReturnType<typeof oracle>,
  exact: boolean,
) => {
  if (expected.tuples === 0) {
    expect(actual.zero_test).toBeUndefined();
    expect(actual.zero_test_width).toBeUndefined();
    return 0;
  }
  expect(actual.zero_test_width).toBe(false);
  if (actual.zero_test === undefined)
    throw new Error("Missing physical original zero expression");
  const support = expected.flag_transition.reduce(
    (mask, next) => mask | next,
    0,
  );
  let checks = 0;
  for (const word of values(model.input, 16))
    for (let fresh = 0; fresh < 16; fresh++) {
      const admitted = Boolean(
          (expected.freshByInput.get(word) ?? 0) & (1 << fresh),
        ),
        described =
          Boolean(support & (1 << fresh)) &&
          acceptsZero(actual.zero_test, word, fresh);
      if ((exact && described !== admitted) || (admitted && !described))
        throw new Error(
          `Physical zero mismatch ${JSON.stringify({ word, fresh, exact, admitted, described, model })}`,
        );
      checks++;
    }
  return checks;
};

it("keeps byte payload/flags/copies and an exact physical zero relation for all fifteen endpoint partitions and partial bounds", () => {
  const bounds = [
    {
      input: { known_mask: 0xfefe, value: 0 },
      operand: { known_mask: 0xfffe, value: 0xff00 },
    },
    {
      input: { known_mask: 0x3f3f, value: 0x101 },
      operand: { known_mask: 0xff3f, value: 0xaa01 },
    },
    {
      input: { known_mask: 0xff00, value: 0x8000 },
      operand: { known_mask: 0xff7f, value: 0xff00 },
    },
  ];
  let models = 0,
    tuples = 0,
    zeroQueries = 0;
  for (const bound of bounds)
    for (const partition of partitions)
      for (const variant of variants) {
        const model: Model = {
            ...bound,
            partition,
            variant,
            tests: noTests(),
            previous: 65535,
            accepts: () => true,
          },
          expected = oracle(model),
          actual = run(model);
        expect(payload(actual)).toEqual({
          bits: expected.bits,
          flag_transition: expected.flag_transition,
          unchanged: expected.unchanged,
        });
        zeroQueries += checkZero(model, actual, expected, true);
        tuples += expected.tuples;
        models++;
      }
  expect(models).toBe(180);
  expect(tuples).toBeGreaterThan(10000);
  expect(zeroQueries).toBe(264960);
});

it("represents original AL AND AH over every word, with memory BIT N/V guards on original AH and actual byte results", () => {
  let tuples = 0,
    queries = 0;
  for (const variant of variants) {
    const model: Model = {
        variant,
        input: { known_mask: 0, value: 0 },
        operand: { known_mask: 0, value: 0 },
        partition: [0, 1, 1, 2],
        tests: noTests(),
        previous: 65535,
        accepts: () => true,
      },
      actual = run(model),
      transition = Array<number>(16).fill(0);
    let ones = 255,
      zeros = 255;
    for (let word = 0; word < 65536; word++) {
      const b = word >>> 8;
      for (let old = 0; old < 16; old++) {
        const result = resultOf(variant, word, b, old);
        transition[old]! |= 1 << result.row;
        ones &= result.value;
        zeros &= ~result.value;
        if (
          actual.zero_test === undefined ||
          !acceptsZero(actual.zero_test, word, result.row)
        )
          throw new Error(
            `Original word zero rejected ${word}/${old}/${JSON.stringify(variant)}`,
          );
        tuples++;
      }
      for (let flags = 0; flags < 16; flags++) {
        const correct = (word & 255 & b) === 0,
          expected =
            correct === Boolean(flags & 2) &&
            (variant.operation !== "BIT" ||
              variant.immediate ||
              (Boolean(b & 128) === Boolean(flags & 4) &&
                Boolean(b & 64) === Boolean(flags & 8)));
        if (
          actual.zero_test === undefined ||
          acceptsZero(actual.zero_test, word, flags) !== expected
        )
          throw new Error(
            `Original word/guard truth mismatch ${word}/${flags}`,
          );
        queries++;
      }
    }
    expect(payload(actual)).toEqual({
      bits: { known_mask: (ones | zeros) & 255, value: ones },
      flag_transition: transition,
      unchanged: { input: 0, operand: 0 },
    });
    expect(actual.zero_test_width).toBe(false);
    const tables = Array<number | [number, number]>(8).fill(0x95);
    if (variant.operation === "BIT" && !variant.immediate) {
      tables[6] = [0x05, 0x90];
      tables[7] = [0x05, 0x90];
    }
    expect(actual.zero_test).toEqual({ kind: "bit-joint", tables });
  }
  expect({ tuples, queries }).toEqual({ tuples: 4194304, queries: 4194304 });
});

it("qualifies original physical N and linear or guarded joint Z before aggregating byte results and fresh flags", () => {
  const selected = [
    partitions[6]!,
    partitions[8]!,
    partitions[10]!,
    partitions[14]!,
  ];
  let models = 0,
    tuples = 0;
  for (const joint of [false, true])
    for (const partition of selected)
      for (const variant of variants) {
        const zero: SnesFlagInputTests["zero"] = joint
            ? {
                kind: "joint",
                paired: true,
                tables: [
                  guardedTable(0),
                  guardedTable(1),
                  guardedTable(2),
                  guardedTable(3),
                ],
              }
            : {
                definite_mask: 0x4040,
                possible_mask: 0x4040,
                outside: [1, 1] as const,
              },
          model: Model = {
            variant,
            partition,
            input: { known_mask: 0x3f3f, value: 0 },
            operand: { known_mask: 0xff3f, value: 0xff00 },
            previous: 0x8421,
            tests: {
              known: { known_mask: 0, value: 0 },
              negative_mask: joint ? 0 : 0x8000,
              negative_values: 3,
              zero,
            },
            accepts: (a, old) => {
              const oldZero = joint
                ? (a & 255 & (a >>> 8)) === 0
                : (a & 0x4040) === 0;
              return (
                oldZero === Boolean(old & 2) &&
                Boolean(a & 0x8000) === Boolean(old & 4) &&
                (!joint || Boolean(a & 0x4000) === Boolean(old & 8))
              );
            },
          },
          expected = oracle(model),
          actual = run(model);
        expect(payload(actual)).toEqual({
          bits: expected.bits,
          flag_transition: expected.flag_transition,
          unchanged: expected.unchanged,
        });
        // Per-bit expressions need not archive an arbitrary old-P value domain;
        // every admitted original tuple must remain representable.
        checkZero(model, actual, expected, false);
        tuples += expected.tuples;
        models++;
      }
  expect(models).toBe(32);
  expect(tuples).toBeGreaterThan(0);
});

it("ignores unread BH evidence, omits metadata for empty models, and leaves legacy and non-BIT call shapes unchanged", () => {
  const base: Model = {
      variant: variants[0]!,
      input: { known_mask: 0xff00, value: 0x8000 },
      operand: { known_mask: 0xff7f, value: 0 },
      partition: [0, 1, 1, 0],
      tests: noTests(),
      previous: 65535,
      accepts: () => true,
    },
    before = JSON.stringify(base),
    low = run(base),
    high = run({ ...base, operand: { ...base.operand, value: 0xff00 } });
  expect(high).toEqual(low);
  expect(JSON.stringify(base)).toBe(before);
  for (const model of [
    {
      ...base,
      input: { known_mask: 65535, value: 1 },
      operand: { known_mask: 255, value: 1 },
    },
    {
      ...base,
      tests: { ...noTests(), known: { known_mask: 0x8000, value: 0 } },
    },
    { ...base, previous: 0 },
  ]) {
    const actual = run(model);
    expect(payload(actual)).toEqual({
      bits: { known_mask: 0, value: 0 },
      flag_transition: Array<number>(16).fill(0),
      unchanged: { input: 0, operand: 0 },
    });
    expect(actual.zero_test).toBeUndefined();
    expect(actual.zero_test_width).toBeUndefined();
  }
  const legacyOptions = {
      tests: noTests(),
      previous_mask: 65535,
      endpoint_partition: [0, 1, 1, 2] as const,
    },
    legacy = snesBitOperation(
      "BIT",
      { known_mask: 0, value: 0 },
      { known_mask: 254, value: 0 },
      8,
      legacyOptions,
    );
  expect(Object.keys(legacy).sort()).toEqual([
    "bits",
    "flag_transition",
    "unchanged",
    "zero_test",
  ]);
  expect(legacy.zero_test).toEqual({
    kind: "bit-test",
    known_mask: 254,
    value: 0,
  });
  for (const operation of ["AND", "BIT"] as const) {
    const count = operation === "AND" ? 8 : 16,
      args = [
        { known_mask: 0xffff, value: 0x101 },
        { known_mask: 0xffff, value: 0x101 },
      ] as const;
    expect(
      snesBitOperation(operation, ...args, count, {
        ...legacyOptions,
        retain_input_high: true,
      }),
    ).toEqual(snesBitOperation(operation, ...args, count, legacyOptions));
  }
});
