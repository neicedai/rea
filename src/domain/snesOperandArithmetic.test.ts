import { expect, it } from "vitest";
import {
  createSnesArithmeticInput,
  snesAddBits,
  type SnesArithmeticEndpointPartition,
  type SnesBits,
  type SnesQualifiedArithmeticResult,
} from "./snesByteBits.js";
import { snesDecimalBits } from "./snesArithmetic.js";
import {
  snesCurrentFlagSupportMask,
  snesFlagSupportImage,
  type SnesFlagInputTests,
} from "./snesConditionSupport.js";
import { initialSnesFlowFacts } from "./snesControlFlow.js";
import { decodeSnesInstruction, type SnesCpuDecodeContext } from "./snesCpu.js";
import { snesDataAlu } from "./snesDataAlu.js";
import { err, ok } from "./result.js";

const bits = (known_mask: number, value = 0): SnesBits => ({
  known_mask,
  value,
});
const unknown = bits(0);
const neutral: SnesFlagInputTests = {
  known: unknown,
  negative_mask: 0,
  negative_values: 3,
  zero: null,
};
const partitions: readonly SnesArithmeticEndpointPartition[] = [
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
type Point = readonly [number, number];
type Model = {
  partition: SnesArithmeticEndpointPartition;
  width: 8 | 16;
  carry: boolean | null;
  decimal: boolean | null;
  subtract: boolean;
  tests?: SnesFlagInputTests;
  previous?: number;
  source?: "old" | "argument";
};
const assignments = (
  partition: SnesArithmeticEndpointPartition,
  width: 8 | 16,
  domain: readonly number[] = [0, 1, 128, 129],
): Point[] => {
  const active = width === 8 ? [0, 2] : [0, 1, 2, 3];
  const labels = [...new Set(active.map((position) => partition[position]!))];
  const values: number[] = [],
    result: Point[] = [];
  const visit = (index: number) => {
    if (index === labels.length) {
      const slots = partition.map((label, position) =>
        active.includes(position) ? values[label]! : 0,
      );
      result.push([slots[0]! | (slots[1]! << 8), slots[2]! | (slots[3]! << 8)]);
      return;
    }
    for (const value of domain) {
      values[labels[index]!] = value;
      visit(index + 1);
    }
  };
  visit(0);
  return result;
};

/** Whole-width integer correction; no partial digit/carry states are modeled. */
const concrete = (
  a: number,
  operand: number,
  carry: boolean,
  subtract: boolean,
  decimal: boolean,
  width: 8 | 16,
) => {
  const full = 2 ** width - 1,
    sign = 2 ** (width - 1);
  if (!decimal) {
    const raw = subtract
      ? a - operand - Number(!carry)
      : a + operand + Number(carry);
    const signedA = a >= sign ? a - full - 1 : a,
      signedB = operand >= sign ? operand - full - 1 : operand;
    const signed = subtract
        ? signedA - signedB - Number(!carry)
        : signedA + signedB + Number(carry),
      value = raw & full;
    return {
      value,
      row:
        Number(subtract ? raw >= 0 : raw > full) +
        2 * Number(value === 0) +
        4 * Number(Boolean(value & sign)) +
        8 * Number(signed < -sign || signed >= sign),
    };
  }
  const b = subtract ? operand ^ full : operand;
  let value = (a & 15) + (b & 15) + Number(carry);
  if (subtract ? value <= 15 : value > 9) value += subtract ? -6 : 6;
  value = (a & 0xf0) + (b & 0xf0) + (value > 15 ? 16 : 0) + (value & 15);
  if (width === 16) {
    if (subtract ? value <= 255 : value > 0x9f)
      value += subtract ? -0x60 : 0x60;
    value = (a & 0xf00) + (b & 0xf00) + (value > 255 ? 256 : 0) + (value & 255);
    if (subtract ? value <= 0xfff : value > 0x9ff)
      value += subtract ? -0x600 : 0x600;
    value =
      (a & 0xf000) +
      (b & 0xf000) +
      (value > 0xfff ? 4096 : 0) +
      (value & 0xfff);
  }
  const overflow =
    Boolean(a & sign) === Boolean(b & sign) &&
    Boolean(a & sign) !== Boolean(value & sign);
  if (subtract ? value <= full : value > (width === 8 ? 0x9f : 0x9fff))
    value += subtract
      ? width === 8
        ? -0x60
        : -0x6000
      : width === 8
        ? 0x60
        : 0x6000;
  return {
    value: value & full,
    row:
      Number(value > full) +
      2 * Number((value & full) === 0) +
      4 * Number(Boolean(value & sign)) +
      8 * Number(overflow),
  };
};
const admitted = (a: number, old: number, tests: SnesFlagInputTests) => {
  const n = Number(Boolean(old & 4));
  if (
    !(tests.negative_values & (1 << n)) ||
    (a & tests.known.known_mask) !== tests.known.value ||
    (a & tests.negative_mask) !== (n ? tests.negative_mask : 0)
  )
    return false;
  if (tests.zero === null) return true;
  const zero = tests.zero;
  if ("kind" in zero)
    throw new Error("Legacy integer oracle requires linear input tests");
  const inside =
    a & zero.definite_mask
      ? [true]
      : a & zero.possible_mask
        ? [false, true]
        : [false];
  return inside.some((local) =>
    [false, true].some(
      (outside) =>
        Boolean(zero.outside[n]! & (1 << Number(outside))) &&
        Boolean(old & 2) === !(local || outside),
    ),
  );
};
const flags = (support: number) => {
  const flag = (bit: number) => {
    const values = new Set(
      Array.from({ length: 16 }, (_, row) => row)
        .filter((row) => support & (1 << row))
        .map((row) => Boolean(row & bit)),
    );
    return values.size === 1 ? [...values][0]! : null;
  };
  return {
    carry: flag(1),
    conditions: { negative: flag(4), zero: flag(2), overflow: flag(8) },
  };
};
const oracle = (model: Model, points: readonly Point[]) => {
  const full = 2 ** model.width - 1,
    transition = Array<number>(16).fill(0);
  let ones = full,
    zeros = full,
    support = 0,
    tuples = 0;
  const add = (
    a: number,
    b: number,
    carry: boolean,
    decimal: boolean,
    old: number | null,
  ) => {
    const value = concrete(a, b, carry, model.subtract, decimal, model.width);
    ones &= value.value;
    zeros &= ~value.value & full;
    support |= 1 << value.row;
    tuples++;
    if (old !== null) transition[old]! |= 1 << value.row;
  };
  for (const [a, b] of points) {
    if (model.tests === undefined) {
      for (const carry of model.carry === null ? [false, true] : [model.carry])
        for (const decimal of model.decimal === null
          ? [false, true]
          : [model.decimal])
          add(a, b, carry, decimal, null);
    } else
      for (let old = 0; old < 16; old++) {
        if (
          !((model.previous ?? 65535) & (1 << old)) ||
          !admitted(a, old, model.tests)
        )
          continue;
        for (const carry of model.source === "old"
          ? [Boolean(old & 1)]
          : model.carry === null
            ? [false, true]
            : [model.carry]) {
          if (
            model.source === "old" &&
            model.carry !== null &&
            carry !== model.carry
          )
            continue;
          for (const decimal of model.decimal === null
            ? [false, true]
            : [model.decimal])
            add(a, b, carry, decimal, old);
        }
      }
  }
  if (model.tests === undefined) transition.fill(support);
  return {
    tuples,
    result: {
      bits: tuples ? bits(ones | zeros, ones) : unknown,
      flag_support: support,
      ...flags(support),
      flag_transition: transition,
    },
  };
};
const calculate = (
  model: Model,
  left: SnesBits,
  right: SnesBits,
): SnesQualifiedArithmeticResult => {
  const input = createSnesArithmeticInput(
    model.tests ?? neutral,
    model.previous ?? 65535,
    model.source ?? "argument",
    model.partition,
  );
  const run = (decimal: boolean) =>
    (decimal ? snesDecimalBits : snesAddBits)(
      left,
      right,
      model.carry,
      model.subtract,
      model.width,
      { input },
    );
  if (model.decimal !== null) return run(model.decimal);
  const a = run(false),
    b = run(true),
    known =
      a.bits.known_mask & b.bits.known_mask & ~(a.bits.value ^ b.bits.value),
    support = a.flag_support | b.flag_support;
  return {
    bits: bits(known, a.bits.value & known),
    flag_support: support,
    ...flags(support),
    flag_transition: a.flag_transition.map(
      (mask, row) => mask | b.flag_transition[row]!,
    ),
  };
};

it("matches all fifteen endpoint partitions against whole integer byte cubes", () => {
  let models = 0;
  for (const partition of partitions)
    for (const width of [8, 16] as const)
      for (const carry of [false, true, null])
        for (const decimal of [false, true, null])
          for (const subtract of [false, true]) {
            const model = { partition, width, carry, decimal, subtract };
            expect(calculate(model, bits(0x7e7e), bits(0x7e7e))).toEqual(
              oracle(model, assignments(partition, width)).result,
            );
            models++;
          }
  expect(models).toBe(540);
});

it("keeps full self-word and repeated-byte cancellation, carry parity and invalid BCD sets exact", () => {
  let models = 0,
    tuples = 0;
  const allBytes = Array.from({ length: 256 }, (_, value) => value);
  for (const [partition, width] of [
    [[0, 1, 0, 1], 16],
    [[0, 0, 0, 0], 16],
    [[0, 1, 0, 1], 8],
  ] as const)
    for (const carry of [false, true, null])
      for (const decimal of [false, true, null])
        for (const subtract of [false, true]) {
          const model = { partition, width, carry, decimal, subtract },
            expected = oracle(model, assignments(partition, width, allBytes));
          const actual = calculate(model, unknown, unknown);
          expect(actual).toEqual(expected.result);
          if (subtract)
            expect(actual.flag_support).toBe(
              carry === null ? 0x18 : carry ? 8 : 16,
            );
          else if (carry !== null)
            expect(actual.bits).toEqual(bits(1, Number(carry)));
          tuples += expected.tuples;
          models++;
        }
  expect({ models, tuples }).toEqual({ models: 54, tuples: 2113536 });
});

it("composes shared operands with old row predicates, optional BIT contribution and internal carry", () => {
  const tests: readonly (readonly [SnesFlagInputTests, number])[] = [
    [
      {
        ...neutral,
        negative_mask: 0x8000,
        zero: { definite_mask: 65535, possible_mask: 65535, outside: [1, 1] },
      },
      65535,
    ],
    [
      {
        ...neutral,
        zero: { definite_mask: 1, possible_mask: 0x8181, outside: [1, 3] },
      },
      65535,
    ],
    [
      {
        ...neutral,
        negative_mask: 0x8000,
        zero: { definite_mask: 0x0101, possible_mask: 0x0101, outside: [1, 1] },
      },
      0x9009,
    ],
  ];
  let models = 0,
    tuples = 0;
  for (const partition of partitions)
    for (const [input, previous] of tests)
      for (const subtract of [false, true])
        for (const decimal of [false, true, null])
          for (const source of ["old", "argument"] as const) {
            const model: Model = {
              partition,
              width: 16,
              carry: source === "old" ? null : true,
              decimal,
              subtract,
              tests: input,
              previous,
              source,
            };
            const expected = oracle(model, assignments(partition, 16));
            expect(calculate(model, bits(0x7e7e), bits(0x7e7e))).toEqual(
              expected.result,
            );
            models++;
            tuples += expected.tuples;
          }
  expect({ models, tuples }).toEqual({ models: 540, tuples: 201216 });
});

it("lowers and joins the actual lhs proof once without preserving a second arithmetic authority", () => {
  const input = createSnesArithmeticInput(
    { ...neutral, equal_input_bytes: true },
    1,
    "argument",
    [0, 1, 0, 2],
  );
  expect(input.endpoint_partition).toEqual([0, 0, 0, 1]);
  expect(Object.hasOwn(input.tests, "equal_input_bytes")).toBe(false);
  const model: Model = {
    partition: [0, 0, 0, 1],
    width: 16,
    carry: true,
    subtract: true,
    decimal: null,
    tests: neutral,
    previous: 1,
    source: "argument",
  };
  const a = snesAddBits(unknown, unknown, true, true, 16, { input }),
    b = snesDecimalBits(unknown, unknown, true, true, 16, { input });
  const expected = oracle(
    model,
    assignments(
      model.partition,
      16,
      Array.from({ length: 256 }, (_, value) => value),
    ),
  );
  const support = a.flag_support | b.flag_support,
    known =
      a.bits.known_mask & b.bits.known_mask & ~(a.bits.value ^ b.bits.value);
  expect({
    bits: bits(known, a.bits.value & known),
    flag_support: support,
    ...flags(support),
    flag_transition: a.flag_transition.map(
      (mask, row) => mask | b.flag_transition[row]!,
    ),
  }).toEqual(expected.result);
  expect({ bits: a.bits, support }).toEqual({
    bits: bits(255),
    support: 0x1b3f,
  });
  expect(expected.result.flag_transition[0]).toBe(support);
  expect(a.flag_transition.slice(1)).toEqual(Array<number>(15).fill(0));
  expect(b.flag_transition.slice(1)).toEqual(Array<number>(15).fill(0));
  expect(expected.tuples).toBe(131072);
});

it("rejects conflicting active class bounds after old-N qualification while leaving unrelated bytes possible", () => {
  const empty = {
    bits: unknown,
    flag_support: 0,
    ...flags(0),
    flag_transition: Array<number>(16).fill(0),
  };
  let conflicts = 0;
  for (const partition of partitions) {
    const pair = [0, 1, 2, 3].flatMap((a) =>
      [a + 1, a + 2, a + 3]
        .filter((b) => b < 4 && partition[a] === partition[b])
        .map((b) => [a, b]),
    )[0];
    if (pair === undefined) continue;
    const bounds = Array.from({ length: 4 }, () => unknown);
    bounds[pair[0]!] = bits(128, 128);
    bounds[pair[1]!] = bits(128);
    const left = bits(
      bounds[0]!.known_mask | (bounds[1]!.known_mask << 8),
      bounds[0]!.value | (bounds[1]!.value << 8),
    );
    const right = bits(
      bounds[2]!.known_mask | (bounds[3]!.known_mask << 8),
      bounds[2]!.value | (bounds[3]!.value << 8),
    );
    for (const decimal of [false, true]) {
      expect(
        calculate(
          { partition, width: 16, carry: true, subtract: true, decimal },
          left,
          right,
        ),
      ).toEqual(empty);
      conflicts++;
    }
  }
  for (const decimal of [false, true]) {
    const model: Model = {
      partition: [0, 1, 2, 1],
      width: 16,
      carry: true,
      subtract: true,
      decimal,
      tests: { ...neutral, negative_mask: 32768 },
      previous: 0xf0f0,
      source: "argument",
    };
    expect(calculate(model, unknown, bits(32768))).toEqual(empty);
    expect(
      calculate({ ...model, partition: [0, 1, 2, 3] }, unknown, bits(32768))
        .flag_support,
    ).not.toBe(0);
    const byte = {
      ...model,
      width: 8 as const,
      tests: neutral,
      previous: 65535,
    };
    expect(calculate(byte, bits(0xff80, 0x8080), bits(0xff80))).toEqual(
      calculate(
        { ...byte, partition: [0, 1, 2, 3] },
        bits(0xff80, 0x8080),
        bits(0xff80),
      ),
    );
    conflicts++;
  }
  expect(conflicts).toBe(30);
});

const instruction = (
  program: readonly number[],
  context: SnesCpuDecodeContext,
) => {
  const decoded = decodeSnesInstruction(
    (address) => {
      const value = program[address - 0x8000];
      return value === undefined
        ? err("Outside operand arithmetic instruction")
        : ok({ file_offset: address - 0x8000, value });
    },
    0x8000,
    context,
  );
  if (!decoded.ok) throw new Error(decoded.error.message);
  return decoded.value;
};
const word = (value: readonly SnesBits[]) =>
  bits(
    value[0]!.known_mask | (value[1]!.known_mask << 8),
    value[0]!.value | (value[1]!.value << 8),
  );

it("uses the actual A/X/Y register operand, preserves the default lhs proof and never lends it to memory-left arithmetic", () => {
  for (const [opcode, compare, carry] of [
    [0x6d, false, true],
    [0xed, false, true],
    [0xcd, true, false],
    [0xec, true, false],
    [0xcc, true, false],
  ] as const) {
    const facts = initialSnesFlowFacts();
    facts.decimal_mode = null;
    facts.condition_flags.overflow = false;
    const context = { e: false, m: false, x: false, c: carry },
      decoded = instruction([opcode, 0, 9], context);
    const actual = snesDataAlu(
      decoded,
      facts,
      [unknown, unknown],
      [0, 1, 0, 1],
    );
    expect(actual).not.toBeNull();
    const support = snesFlagSupportImage(
      snesCurrentFlagSupportMask(facts, carry),
      compare ? 7 : 15,
      actual!.flag_transition,
    );
    expect(support).toBe(opcode === 0x6d ? 0x3223 : 8);
    if (!compare)
      expect(word(actual!.bits)).toEqual(
        opcode === 0x6d ? bits(1, 1) : bits(65535),
      );
    expect(actual!.accumulator).toBe(!compare);
  }
  const facts = initialSnesFlowFacts();
  facts.register_aliases = { a_high: "a_low" };
  facts.decimal_mode = false;
  facts.condition_flags.overflow = false;
  const context = { e: false, m: false, x: true, c: false },
    previous = snesCurrentFlagSupportMask(facts, false);
  const immediate = snesDataAlu(instruction([0x69, 0x80, 0], context), facts, [
    bits(255, 128),
    bits(255),
  ]);
  expect(snesFlagSupportImage(previous, 15, immediate!.flag_transition)).toBe(
    0x13,
  );
  const memory = snesDataAlu(
    instruction([0xce, 0, 9], context),
    facts,
    [bits(255), bits(255)],
    [0, 1, 0, 1],
  );
  expect(word(memory!.bits)).toEqual(bits(65535, 65535));
  expect(snesFlagSupportImage(previous, 6, memory!.flag_transition)).toBe(0x10);
  for (const [opcode, register] of [
    [0xec, "x"],
    [0xcc, "y"],
  ] as const) {
    const selected = initialSnesFlowFacts();
    selected.a_low = 0;
    selected.a_high = 0;
    selected[`${register}_value`] = 0x8000;
    selected.condition_flags.overflow = false;
    const compared = snesDataAlu(
      instruction([opcode, 0, 9], { ...context, x: false }),
      selected,
      [bits(255), bits(255)],
      [0, 1, 0, 2],
    );
    expect(word(compared!.bits)).toEqual(bits(65535, 0x8000));
    expect(
      snesFlagSupportImage(
        snesCurrentFlagSupportMask(selected, false),
        7,
        compared!.flag_transition,
      ),
    ).toBe(0x20);
  }
});
