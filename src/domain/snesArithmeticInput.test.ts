import { expect, it } from "vitest";
import {
  snesAddBits,
  createSnesArithmeticInput,
  type SnesBits,
  type SnesQualifiedArithmeticResult,
} from "./snesByteBits.js";
import { snesDecimalBits } from "./snesArithmetic.js";
import {
  snesCurrentFlagSupportMask,
  snesFlagSupportImage,
  type SnesFlagInputTests,
} from "./snesConditionSupport.js";
import { initialSnesFlowFacts, type SnesFlowFacts } from "./snesControlFlow.js";
import { decodeSnesInstruction, type SnesCpuDecodeContext } from "./snesCpu.js";
import { snesDataAlu } from "./snesDataAlu.js";
import { applySnesDiscoveryData } from "./snesDiscoveryData.js";
import { snesRegisterBits } from "./snesRegisterBits.js";
import {
  SNES_REGISTER_BYTES,
  type SnesRegisterByte,
} from "./snesRegisterByte.js";
import {
  snesValueFlagInputTests,
  snesValuePredicateSchema,
  type SnesValuePredicate,
} from "./snesValuePredicate.js";
import { err, ok } from "./result.js";

const bits = (known_mask: number, value = 0): SnesBits => ({
  known_mask,
  value,
});
const unknown = bits(0);
const tests = (
  definite = 0x0f,
  possible = definite,
  outside: readonly [number, number] = [1, 1],
  negative_mask = 0x80,
): SnesFlagInputTests => ({
  known: unknown,
  negative_mask,
  negative_values: 3,
  zero: { definite_mask: definite, possible_mask: possible, outside },
});
type Model = {
  name: string;
  left: SnesBits;
  right: SnesBits;
  count: 8 | 16;
  carry: boolean | null;
  subtract: boolean;
  decimal: boolean;
  tests: SnesFlagInputTests;
  previous: number;
  source: "old" | "argument";
};
type Scalar = {
  value: number;
  carry: boolean;
  negative: boolean;
  zero: boolean;
  overflow: boolean;
};

/** Whole-width concrete arithmetic, independent of partial digit/carry states. */
const scalar = (
  a: number,
  operand: number,
  carry: boolean,
  subtract: boolean,
  decimal: boolean,
  count: 8 | 16,
): Scalar => {
  const full = 2 ** count - 1,
    sign = 2 ** (count - 1);
  if (!decimal) {
    const signedA = a >= sign ? a - full - 1 : a,
      signedB = operand >= sign ? operand - full - 1 : operand,
      raw = subtract
        ? a - operand - Number(!carry)
        : a + operand + Number(carry),
      signed = subtract
        ? signedA - signedB - Number(!carry)
        : signedA + signedB + Number(carry),
      value = raw & full;
    return {
      value,
      carry: subtract ? raw >= 0 : raw > full,
      negative: Boolean(value & sign),
      zero: value === 0,
      overflow: signed < -sign || signed >= sign,
    };
  }
  const b = subtract ? operand ^ full : operand;
  let value = (a & 15) + (b & 15) + Number(carry);
  if (subtract ? value <= 15 : value > 9) value += subtract ? -6 : 6;
  value = (a & 0xf0) + (b & 0xf0) + (value > 15 ? 16 : 0) + (value & 15);
  if (count === 16) {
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
  if (subtract ? value <= full : value > (count === 8 ? 0x9f : 0x9fff))
    value += subtract
      ? count === 8
        ? -0x60
        : -0x6000
      : count === 8
        ? 0x60
        : 0x6000;
  return {
    value: value & full,
    carry: value > full,
    negative: Boolean(value & sign),
    zero: (value & full) === 0,
    overflow,
  };
};
const row = (flags: Omit<Scalar, "value">) =>
  Number(flags.carry) +
  2 * Number(flags.zero) +
  4 * Number(flags.negative) +
  8 * Number(flags.overflow);
const values = (bound: SnesBits, count: 8 | 16, same = false) =>
  Array.from({ length: count === 16 && same ? 256 : 2 ** count }, (_, value) =>
    count === 16 && same ? value * 257 : value,
  ).filter(
    (value) =>
      (value & bound.known_mask) ===
      (bound.value & bound.known_mask & (2 ** count - 1)),
  );
const selected = (mask: number) =>
  mask === 1 ? false : mask === 2 ? true : null;
const aggregate = (count: 8 | 16) => {
  const full = 2 ** count - 1,
    transition = Array<number>(16).fill(0);
  let ones = full,
    zeros = full,
    support = 0,
    tuples = 0;
  return {
    add(old: number, fresh: Scalar) {
      transition[old]! |= 1 << row(fresh);
      support |= 1 << row(fresh);
      ones &= fresh.value;
      zeros &= ~fresh.value & full;
      tuples++;
    },
    finish() {
      const flag = (bit: number) => {
        let choices = 0;
        for (let fresh = 0; fresh < 16; fresh++)
          if (support & (1 << fresh))
            choices |= 1 << Number(Boolean(fresh & bit));
        return selected(choices);
      };
      return {
        tuples,
        result: {
          bits: tuples ? bits(ones | zeros, ones) : unknown,
          carry: flag(1),
          conditions: { negative: flag(4), zero: flag(2), overflow: flag(8) },
          flag_support: support,
          flag_transition: transition,
        },
      };
    },
  };
};

/** An existential predicate over a whole original input, before any arithmetic. */
const admitted = (value: number, old: number, input: SnesFlagInputTests) => {
  const n = Number(Boolean(old & 4));
  if (!(input.negative_values & (1 << n))) return false;
  if ((value & input.known.known_mask) !== input.known.value) return false;
  if ((value & input.negative_mask) !== (n ? input.negative_mask : 0))
    return false;
  const zero = input.zero;
  if (zero === null) return true;
  if ("kind" in zero)
    throw new Error("Legacy integer oracle requires linear input tests");
  const local =
    value & zero.definite_mask
      ? [true]
      : value & zero.possible_mask
        ? [false, true]
        : [false];
  return local.some((inside) =>
    [false, true].some(
      (outside) =>
        Boolean(zero.outside[n]! & (1 << Number(outside))) &&
        Boolean(old & 2) === !(inside || outside),
    ),
  );
};
const integerOracle = (model: Model) => {
  const result = aggregate(model.count),
    left = values(model.left, model.count, model.tests.equal_input_bytes),
    right = values(model.right, model.count);
  for (let old = 0; old < 16; old++) {
    if (!(model.previous & (1 << old))) continue;
    if (
      model.source === "old" &&
      model.carry !== null &&
      model.carry !== Boolean(old & 1)
    )
      continue;
    const carries =
      model.source === "old"
        ? [Boolean(old & 1)]
        : model.carry === null
          ? [false, true]
          : [model.carry];
    for (const a of left) {
      if (!admitted(a, old, model.tests)) continue;
      for (const b of right)
        for (const carry of carries)
          result.add(
            old,
            scalar(a, b, carry, model.subtract, model.decimal, model.count),
          );
    }
  }
  return result.finish();
};
const actual = (model: Model): SnesQualifiedArithmeticResult => {
  const options = {
    input: createSnesArithmeticInput(model.tests, model.previous, model.source),
  };
  return model.decimal
    ? snesDecimalBits(
        model.left,
        model.right,
        model.carry,
        model.subtract,
        model.count,
        options,
      )
    : snesAddBits(
        model.left,
        model.right,
        model.carry,
        model.subtract,
        model.count,
        options,
      );
};
const check = (model: Model) => {
  const expected = integerOracle(model);
  expect(actual(model), model.name).toEqual(expected.result);
  return expected;
};
const baseModel = (name: string): Model => ({
  name,
  left: unknown,
  right: bits(255, 0x10),
  count: 8,
  carry: false,
  subtract: false,
  decimal: false,
  tests: tests(),
  previous: 65535,
  source: "old",
});

it("matches whole-byte input predicates before binary and decimal ADC/SBC with all carry choices", () => {
  const inputs = [
    tests(255),
    tests(),
    tests(15, 15, [1, 1], 0),
    tests(1, 0xf1, [1, 1], 0),
    tests(15, 15, [3, 3], 0),
    { ...tests(3, 3, [1, 1], 0), known: bits(0xfc) },
  ];
  let models = 0,
    tuples = 0;
  for (const [index, input] of inputs.entries())
    for (const subtract of [false, true])
      for (const decimal of [false, true])
        for (const carry of [false, true, null]) {
          const expected = check({
            ...baseModel(`byte ${index}/${subtract}/${decimal}/${carry}`),
            tests: input,
            subtract,
            decimal,
            carry,
          });
          models++;
          tuples += expected.tuples;
        }
  expect(models).toBe(72);
  expect(tuples).toBeGreaterThan(50_000);
});

it("filters result payload by supported old rows and distinguishes architectural carry from internal carry", () => {
  let models = 0;
  for (const old of [0, 1, 2, 4, 6, 9, 13, 15])
    for (const source of ["old", "argument"] as const) {
      const model: Model = {
        ...baseModel(`old row ${old}/${source}`),
        left: bits(0xfe, 0x7e),
        right: bits(255),
        carry: true,
        tests: { ...tests(), negative_mask: 0, zero: null },
        previous: 1 << old,
        source,
      };
      check(model);
      if (source === "old" && !(old & 1))
        expect(actual(model).flag_support).toBe(0);
      else expect(actual(model).flag_support).not.toBe(0);
      models++;
    }
  for (const decimal of [false, true]) {
    const model: Model = {
      ...baseModel(`accepted payload ${decimal}`),
      left: bits(0xfc),
      right: bits(255),
      tests: tests(3, 3, [1, 1], 0),
      previous: 1,
      subtract: true,
      decimal,
    };
    const expected = check(model);
    expect(expected.result.bits).toEqual(bits(0xfc));
    expect(expected.result.flag_support).toBe(0x0a);
    expect(expected.tuples).toBe(3);
    models++;
  }
  const empty = [
    {
      ...baseModel("conflicting known bits"),
      left: bits(1),
      tests: { ...tests(), known: bits(1, 1) },
    },
    {
      ...baseModel("no historical N choice"),
      tests: { ...tests(), negative_values: 0 },
    },
    { ...baseModel("impossible outside"), tests: tests(15, 15, [0, 0]) },
    { ...baseModel("no supported old row"), previous: 0 },
  ];
  for (const model of empty) {
    expect(check(model).result).toEqual({
      bits: unknown,
      carry: null,
      conditions: { negative: null, zero: null, overflow: null },
      flag_support: 0,
      flag_transition: Array<number>(16).fill(0),
    });
    models++;
  }
  expect(models).toBe(22);
});

it("keeps word byte equality, historical outside bounds and independent partial operands in one input model", () => {
  const shared = {
      ...tests(0x0f0f, 0x0f0f, [1, 1], 0x8000),
      equal_input_bytes: true as const,
    },
    models: Model[] = [];
  for (const subtract of [false, true])
    for (const decimal of [false, true])
      models.push({
        ...baseModel(`shared word ${subtract}/${decimal}`),
        count: 16,
        right: bits(65535, subtract ? 0x1010 : 0x0f10),
        carry: subtract,
        subtract,
        decimal,
        tests: shared,
        previous: 0x3333,
      });
  for (const [label, outside, high, constant] of [
    ["snapshot old high zero", [1, 1], 0x4000, 0xbff0],
    ["lost old high unknown", [3, 3], 0, 0xff10],
    ["old high nonzero", [2, 2], 0x4000, 0xbff0],
  ] as const)
    models.push({
      ...baseModel(label),
      count: 16,
      left: bits(0xff00, high),
      right: bits(65535, constant),
      tests: tests(15, 15, outside, 0),
      previous: 1,
    });
  models.push(
    {
      ...baseModel("partial RHS bytes remain independent"),
      count: 16,
      left: bits(0x7e7e),
      right: bits(0xff7f),
      tests: shared,
      previous: 0x3333,
    },
    {
      ...baseModel("conflicting actual byte alias bounds"),
      count: 16,
      left: bits(0x8080, 0x80),
      right: bits(65535),
      tests: shared,
    },
    {
      ...baseModel("supported word zero input fixes result"),
      count: 16,
      right: bits(65535, 1),
      tests: tests(65535, 65535, [1, 1], 0x8000),
      previous: 1 << 2,
    },
  );
  for (const decimal of [false, true])
    models.push({
      ...baseModel(`byte ignores outside word class ${decimal}`),
      left: bits(0xff80, 0x4080),
      decimal,
      tests: {
        ...tests(),
        negative_mask: 0,
        zero: null,
        equal_input_bytes: true,
      },
    });
  const results = new Map(
    models.map((model) => [model.name, check(model).result]),
  );
  expect(models).toHaveLength(12);
  expect(results.get("snapshot old high zero")!.flag_support).toBe(0x12);
  expect(results.get("lost old high unknown")!.flag_support & 8).not.toBe(0);
  expect(results.get("old high nonzero")!.flag_support & 8).not.toBe(0);
  expect(results.get("supported word zero input fixes result")!.bits).toEqual(
    bits(65535, 1),
  );
});

type Expression = {
  bytes: readonly string[];
  mask?: number | readonly string[];
};
type PhysicalModel = {
  name: string;
  symbols: Readonly<Record<string, SnesBits>>;
  fields: Readonly<Partial<Record<SnesRegisterByte, string>>>;
  input: readonly string[];
  owner: SnesValuePredicate;
  negative?: Expression;
  zero?: Expression;
  constant: number;
};
const owner = (width = true): Exclude<SnesValuePredicate, null> => ({
  register: "a",
  width,
  origin_state: 7,
  negative: false,
  zero: {
    kind: "bit-test",
    known_mask: width ? 255 : 65535,
    value: width ? 15 : 0x0f0f,
  },
});
const assignments = (
  symbols: PhysicalModel["symbols"],
  visit: (value: Readonly<Record<string, number>>) => void,
) => {
  const entries = Object.entries(symbols),
    value: Record<string, number> = {};
  let count = 0;
  const next = (index: number) => {
    const entry = entries[index];
    if (entry === undefined) {
      visit(value);
      count++;
      return;
    }
    for (const candidate of values(entry[1], 8)) {
      value[entry[0]] = candidate;
      next(index + 1);
    }
  };
  next(0);
  return count;
};
const packed = (
  names: readonly string[],
  value: Readonly<Record<string, number>>,
) => names.reduce((result, name, i) => result + value[name]! * 256 ** i, 0);
const expression = (
  test: Expression,
  value: Readonly<Record<string, number>>,
) =>
  packed(test.bytes, value) &
  (test.mask === undefined
    ? 2 ** (test.bytes.length * 8) - 1
    : typeof test.mask === "number"
      ? test.mask
      : packed(test.mask, value));
const physicalFacts = (model: PhysicalModel): SnesFlowFacts => {
  const facts = initialSnesFlowFacts(),
    first = new Map<string, SnesRegisterByte>();
  facts.condition_value = snesValuePredicateSchema.parse(model.owner);
  facts.register_byte_facts = {
    a_low: null,
    a_high: null,
    x_low: null,
    x_high: null,
    y_low: null,
    y_high: null,
    d_low: null,
    d_high: null,
    dbr: null,
  };
  for (const field of SNES_REGISTER_BYTES) {
    const symbol = model.fields[field];
    if (symbol === undefined) continue;
    const bound = model.symbols[symbol]!;
    if (bound.known_mask)
      facts.register_byte_facts[field] = {
        known_mask: bound.known_mask,
        value: bound.value,
        origin_state: 5,
        origin_byte: field.endsWith("high") ? 1 : 0,
      };
    const previous = first.get(symbol);
    if (previous === undefined) first.set(symbol, field);
    else (facts.register_aliases ??= {})[field] = previous;
  }
  return facts;
};
const physicalOracle = (model: PhysicalModel) => {
  const count = model.input.length === 1 ? 8 : 16,
    result = aggregate(count);
  const examined = assignments(model.symbols, (value) => {
    const a = packed(model.input, value),
      negatives =
        model.negative === undefined
          ? [false, true]
          : [
              Boolean(
                expression(model.negative, value) &
                (2 ** (8 * model.negative.bytes.length - 1)),
              ),
            ],
      zeros =
        model.zero === undefined
          ? [false, true]
          : [expression(model.zero, value) === 0];
    for (const carry of [false, true])
      for (const overflow of [false, true])
        for (const negative of negatives)
          for (const zero of zeros) {
            const old = row({ carry, negative, zero, overflow });
            result.add(
              old,
              scalar(a, model.constant, carry, false, false, count),
            );
          }
  });
  return { examined, ...result.finish() };
};
const four = bits(0x7e),
  base: PhysicalModel = {
    name: "actual byte",
    symbols: { low: unknown },
    fields: { a_low: "low" },
    input: ["low"],
    owner: owner(),
    zero: { bytes: ["low"], mask: 15 },
    constant: 0x10,
  },
  partial = {
    register: null,
    width: false,
    origin_state: 7,
    byte_sources: { low: "a_low", high: null },
    negative: false,
    zero: { kind: "bit-test", known_mask: 65535, value: 0x0f0f },
  } as const;
const physicalBaseModels = (): PhysicalModel[] => [
  {
    ...base,
    owner: {
      ...owner(),
      negative_source: { register: "a", width: true, origin_state: 6 },
    },
    negative: { bytes: ["low"] },
  },
  {
    ...base,
    name: "same-origin independent N",
    symbols: { low: unknown, other: bits(127) },
    fields: { a_low: "low", x_low: "other" },
    owner: {
      ...owner(),
      negative_source: { register: "x", width: true, origin_state: 7 },
    },
    negative: { bytes: ["other"] },
  },
  {
    name: "split actual word carriers",
    symbols: { low: four, high: four },
    input: ["low", "high"],
    fields: { a_low: "low", a_high: "high", dbr: "low", x_low: "high" },
    owner: {
      register: null,
      width: false,
      origin_state: 7,
      byte_sources: { low: "dbr", high: "x_low" },
      negative: true,
      zero: { known_mask: 65535, value: 0 },
    },
    negative: { bytes: ["low", "high"] },
    zero: { bytes: ["low", "high"] },
    constant: 0xff10,
  },
  {
    name: "swapped logical bytes",
    symbols: { low: four, high: four },
    input: ["low", "high"],
    fields: { a_low: "low", a_high: "high" },
    owner: {
      register: "a",
      width: false,
      byte_swap: true,
      origin_state: 7,
      negative: true,
      zero: { known_mask: 65535, value: 0 },
    },
    negative: { bytes: ["high", "low"] },
    zero: { bytes: ["high", "low"] },
    constant: 0xff10,
  },
  {
    ...base,
    name: "current A replaced; original on X",
    symbols: { low: unknown, old: four },
    fields: { a_low: "low", x_low: "old" },
    owner: {
      register: "x",
      width: true,
      origin_state: 7,
      negative: true,
      zero: { known_mask: 65535, value: 0 },
    },
    negative: { bytes: ["old"] },
    zero: { bytes: ["old"] },
  },
  {
    ...base,
    name: "hidden original byte; real word N",
    symbols: { low: unknown, hidden: bits(0xfe) },
    fields: { a_low: "low", a_high: "hidden" },
    owner: {
      register: "a",
      width: true,
      byte_swap: true,
      origin_state: 7,
      negative: false,
      zero: { kind: "bit-test", known_mask: 255, value: 15 },
      negative_source: {
        register: "a",
        width: false,
        byte_swap: true,
        origin_state: 6,
      },
    },
    negative: { bytes: ["hidden", "low"] },
    zero: { bytes: ["hidden"], mask: 15 },
  },
  {
    ...base,
    name: "partial original BIT operand",
    symbols: { low: unknown, operand: bits(15, 1) },
    owner: {
      register: "a",
      width: true,
      origin_state: 7,
      negative: false,
      zero: { kind: "bit-test", known_mask: 15, value: 1 },
    },
    zero: { bytes: ["low"], mask: ["operand"] },
  },
];
const physicalModels = (): PhysicalModel[] => {
  const models = physicalBaseModels();
  for (const [label, bound, snapshot] of [
    ["unknown", bits(0xfe), undefined],
    ["zero", bits(255), { known_mask: 0xff00, value: 0 }],
    ["nonzero", bits(255, 1), { known_mask: 0xff00, value: 0x100 }],
  ] as const)
    models.push({
      name: `lost high ${label}, replacement40`,
      symbols: { low: unknown, lost: bound, replacement: bits(255, 0x40) },
      input: ["low", "replacement"],
      fields: { a_low: "low", a_high: "replacement" },
      owner: {
        ...partial,
        ...(snapshot === undefined ? {} : { value_snapshot: snapshot }),
      },
      zero: { bytes: ["low", "lost"], mask: 0x0f0f },
      constant: 0xbff0,
    });
  models.push(
    {
      name: "N-only snapshot ignores untested low",
      symbols: { low: four, high: four },
      input: ["low", "high"],
      fields: { a_low: "low", a_high: "high" },
      owner: {
        register: "a",
        width: false,
        origin_state: 7,
        negative: true,
        zero: null,
        value_snapshot: { known_mask: 255, value: 0 },
      },
      negative: { bytes: ["low", "high"] },
      constant: 1,
    },
    {
      name: "tested sign snapshot ignores untested low",
      symbols: { low: four, high: four },
      input: ["low", "high"],
      fields: { a_low: "low", a_high: "high" },
      owner: {
        register: "a",
        width: false,
        origin_state: 7,
        negative: false,
        zero: { kind: "bit-test", known_mask: 65535, value: 0x8000 },
        value_snapshot: { known_mask: 255, value: 0 },
      },
      zero: { bytes: ["low", "high"], mask: 0x8000 },
      constant: 1,
    },
  );
  return models;
};

it("projects actual physical expressions without borrowing lost, hidden, replaced or independently tested bytes", () => {
  let examined = 0,
    tuples = 0;
  for (const model of physicalModels()) {
    const expected = physicalOracle(model),
      facts = physicalFacts(model),
      before = structuredClone(facts),
      count = model.input.length === 1 ? 8 : 16,
      low = model.symbols[model.input[0]!]!,
      high = count === 8 ? bits(255) : model.symbols[model.input[1]!]!,
      actualModel: Model = {
        ...baseModel(model.name),
        count,
        left: bits(
          low.known_mask | (high.known_mask << 8),
          low.value | (high.value << 8),
        ),
        right: bits(2 ** count - 1, model.constant),
        carry: null,
        tests: snesValueFlagInputTests(facts, "a", count === 8),
      };
    expect(actual(actualModel), model.name).toEqual(expected.result);
    expect(facts).toEqual(before);
    examined += expected.examined;
    tuples += expected.tuples;
  }
  expect(physicalModels()).toHaveLength(12);
  expect(examined).toBeGreaterThan(5_000);
  expect(tuples).toBeGreaterThan(30_000);
});

const instruction = (
  program: readonly number[],
  context: SnesCpuDecodeContext,
) => {
  const decoded = decodeSnesInstruction(
    (address) => {
      const value = program[address - 0x8000];
      return value === undefined
        ? err("Outside arithmetic input instruction")
        : ok({ file_offset: address - 0x8000, value });
    },
    0x8000,
    context,
  );
  if (!decoded.ok) throw new Error(decoded.error.message);
  return decoded.value;
};
const registerFacts = (register: "a" | "x" | "y", count: 8 | 16, mask = 15) => {
  const facts = initialSnesFlowFacts();
  facts.condition_flags = { negative: null, zero: false, overflow: false };
  facts.condition_value = {
    register,
    width: count === 8,
    origin_state: 7,
    negative: false,
    zero: { kind: "bit-test", known_mask: 2 ** count - 1, value: mask },
    negative_source: { register, width: count === 8, origin_state: 6 },
  };
  return facts;
};
const split = (value: number, count: 8 | 16) => [
  bits(255, value & 255),
  bits(255, count === 8 ? 0 : value >>> 8),
];
const word = (parts: readonly SnesBits[], count: 8 | 16) =>
  bits(
    parts[0]!.known_mask | (count === 8 ? 0 : parts[1]!.known_mask << 8),
    parts[0]!.value | (count === 8 ? 0 : parts[1]!.value << 8),
  );
type Operation = "ADC" | "SBC" | "CMP" | "CPX" | "CPY" | "INC" | "DEC";
const architecture = (
  inputs: readonly number[],
  operation: Operation,
  operand: number,
  carry: boolean | null,
  decimal: boolean | null,
  count: 8 | 16,
  overflow = false,
) => {
  const result = aggregate(count),
    compare = operation.startsWith("CP") || operation === "CMP",
    modify = operation === "INC" || operation === "DEC",
    subtract = operation === "SBC" || operation === "DEC" || compare;
  for (const a of inputs)
    for (const c of carry === null ? [false, true] : [carry])
      for (const d of decimal === null ? [false, true] : [decimal]) {
        const fresh = scalar(
          a,
          operand,
          compare || modify ? subtract : c,
          subtract,
          !compare && !modify && d,
          count,
        );
        if (compare || modify) fresh.overflow = overflow;
        if (modify) fresh.carry = c;
        result.add(0, fresh);
      }
  return result.finish();
};

const actualProducerCases = [
  {
    operation: "ADC",
    code: [0x69, 0x10],
    constant: 16,
    carry: false,
    decimal: false,
  },
  {
    operation: "ADC",
    code: [0x69, 0x10],
    constant: 16,
    carry: null,
    decimal: null,
  },
  {
    operation: "SBC",
    code: [0xe9, 0x10],
    constant: 16,
    carry: true,
    decimal: true,
  },
  {
    operation: "CMP",
    code: [0xc9, 0x10],
    constant: 16,
    carry: false,
    decimal: true,
  },
  {
    operation: "CPX",
    code: [0xe0, 0x10],
    constant: 16,
    carry: false,
    decimal: false,
    register: "x",
  },
  {
    operation: "CPY",
    code: [0xc0, 0x10],
    constant: 16,
    carry: false,
    decimal: false,
    register: "y",
  },
  {
    operation: "INC",
    code: [0x1a],
    constant: 1,
    carry: true,
    decimal: true,
    overflow: true,
  },
  {
    operation: "DEC",
    code: [0x3a],
    constant: 1,
    carry: false,
    decimal: true,
    mask: 14,
  },
  {
    operation: "DEC",
    code: [0xce, 0, 9],
    constant: 1,
    carry: false,
    decimal: false,
    memory: true,
  },
  {
    operation: "ADC",
    code: [0x69, 0x10],
    constant: 16,
    carry: false,
    decimal: false,
    replacement: true,
  },
  {
    operation: "ADC",
    code: [0x69, 0],
    constant: 0,
    carry: false,
    decimal: false,
    independentN: true,
  },
] as const;

it("qualifies actual A/X/Y producers and preserves independent N, current replacements, modes and memory lhs boundaries", () => {
  for (const specimen of actualProducerCases) {
    const register = "register" in specimen ? specimen.register : "a",
      mask = "mask" in specimen ? specimen.mask : 15,
      memory = "memory" in specimen,
      replacement = "replacement" in specimen,
      independentN = "independentN" in specimen,
      overflow = "overflow" in specimen,
      facts = registerFacts(replacement ? "x" : register, 8, mask);
    facts.condition_flags.overflow = overflow;
    facts.decimal_mode = specimen.decimal;
    if (register !== "a" || replacement) facts.a_low = 0xf0;
    if (independentN) {
      facts.condition_flags.negative = false;
      facts.condition_value = {
        register: "a",
        width: true,
        origin_state: 7,
        negative: false,
        zero: { kind: "bit-test", known_mask: 255, value: 15 },
      };
    }
    const before = structuredClone(facts),
      decoded = instruction(specimen.code, {
        e: false,
        m: true,
        x: true,
        c: specimen.carry,
      }),
      produced = snesDataAlu(
        decoded,
        facts,
        memory ? split(1, 8) : split(specimen.constant, 8),
      ),
      input = memory
        ? [1]
        : replacement
          ? [0xf0]
          : values(unknown, 8).filter((a) => (a & mask) !== 0),
      expected = architecture(
        input,
        specimen.operation,
        specimen.constant,
        specimen.carry,
        specimen.decimal,
        8,
        overflow,
      ).result,
      written = ["ADC", "SBC"].includes(specimen.operation)
        ? 15
        : ["CMP", "CPX", "CPY"].includes(specimen.operation)
          ? 7
          : 6;
    expect(produced).not.toBeNull();
    expect(word(produced!.bits, 8), JSON.stringify(specimen)).toEqual(
      expected.bits,
    );
    expect(produced!.conditions).toEqual(expected.conditions);
    expect(produced!.carry).toBe(expected.carry);
    expect(
      snesFlagSupportImage(
        snesCurrentFlagSupportMask(facts, specimen.carry),
        written,
        produced!.flag_transition,
      ),
    ).toBe(expected.flag_support);
    expect(facts).toEqual(before);
  }
  expect(actualProducerCases).toHaveLength(11);
});

const noMemory: Parameters<typeof applySnesDiscoveryData>[2] = {
  read() {
    throw new Error("Register arithmetic cannot read data memory");
  },
  write() {
    throw new Error("Register arithmetic cannot write data memory");
  },
  copy() {
    throw new Error("Register arithmetic cannot copy data memory");
  },
  unknownWrite() {
    throw new Error("Unexpected unknown write");
  },
  writeUnlocatedBank() {
    throw new Error("Unexpected unlocated write");
  },
  invalidate() {
    throw new Error("Unexpected invalidation");
  },
  knownByte() {
    throw new Error("Unexpected data value");
  },
};

it("steps actual X/Y input predicates at both widths while keeping architectural C/V", () => {
  let models = 0;
  for (const register of ["x", "y"] as const)
    for (const decrement of [false, true])
      for (const count of [8, 16] as const) {
        const mask = decrement ? 14 : 15,
          facts = registerFacts(register, count, mask),
          carry = !decrement;
        facts.condition_flags.overflow = true;
        facts.decimal_mode = true;
        facts.register_aliases = { a_high: "a_low" };
        const opcode =
            register === "x"
              ? decrement
                ? 0xca
                : 0xe8
              : decrement
                ? 0x88
                : 0xc8,
          decoded = instruction([opcode], {
            e: false,
            m: true,
            x: count === 8,
            c: carry,
          }),
          before = structuredClone(facts),
          produced = applySnesDiscoveryData(decoded, facts, noMemory, 37),
          expected = architecture(
            values(unknown, count).filter((a) => (a & mask) !== 0),
            decrement ? "DEC" : "INC",
            1,
            carry,
            false,
            count,
            true,
          ).result,
          output = [
            snesRegisterBits(
              produced.facts,
              `${register}_low`,
              decoded.context_after,
            ),
            snesRegisterBits(
              produced.facts,
              `${register}_high`,
              decoded.context_after,
            ),
          ];
        expect(word(output, count)).toEqual(expected.bits);
        expect(produced.carry).toBe(carry);
        expect(produced.facts.condition_flags).toEqual(expected.conditions);
        expect(snesCurrentFlagSupportMask(produced.facts, produced.carry)).toBe(
          expected.flag_support,
        );
        expect(produced.facts.condition_value?.origin_state).toBe(37);
        expect(facts).toEqual(before);
        models++;
      }
  expect(models).toBe(8);
});

it("binds the actual fresh result instead of attaching old masked nonzero to a new zero", () => {
  for (const constant of [1, 16]) {
    const facts = registerFacts("a", 8);
    facts.decimal_mode = false;
    const before = structuredClone(facts),
      decoded = instruction([0x69, constant], {
        e: false,
        m: true,
        x: true,
        c: false,
      }),
      produced = applySnesDiscoveryData(decoded, facts, noMemory, 41);
    expect(produced.facts.condition_value).toMatchObject({
      origin_state: 41,
      register: "a",
      width: true,
      negative: true,
      zero: { known_mask: 65535, value: 0 },
    });
    expect(produced.facts.condition_value!.zero).not.toHaveProperty("kind");
    expect(snesCurrentFlagSupportMask(produced.facts, produced.carry)).toBe(
      constant === 1 ? 0x1019 : 0x1013,
    );
    expect(produced.facts.frame_index).toBe(before.frame_index);
    expect(produced.facts.stack_index).toBe(before.stack_index);
    expect(facts).toEqual(before);
  }
});

it("keeps block-move internal counter arithmetic outside the P-writing input-producer path", () => {
  for (const opcode of [0x54, 0x44]) {
    const facts = registerFacts("a", 16, 3);
    facts.a_low = 1;
    facts.a_high = 0;
    facts.x_value = 0;
    facts.y_value = 0;
    facts.condition_flags = { negative: false, zero: false, overflow: true };
    const before = structuredClone(facts),
      decoded = instruction([opcode, 0x7e, 0x80], {
        e: false,
        m: false,
        x: false,
        c: true,
      }),
      memory: Parameters<typeof applySnesDiscoveryData>[2] = {
        ...noMemory,
        read: (address) => ({
          source: "rom",
          cpu_address: address,
          file_offset: 0,
          value: 0xea,
        }),
        copy: () => undefined,
      },
      produced = applySnesDiscoveryData(decoded, facts, memory, 51);
    expect(produced.facts.a_low).toBe(0);
    expect(produced.facts.a_high).toBe(0);
    expect(produced.carry).toBe(true);
    expect(produced.facts.condition_flags).toEqual(before.condition_flags);
    expect(snesCurrentFlagSupportMask(produced.facts, true)).toBe(1 << 9);
    expect(produced.facts.frame_index).toBe(before.frame_index);
    expect(produced.facts.stack_index).toBe(before.stack_index);
    expect(facts).toEqual(before);
  }
});
