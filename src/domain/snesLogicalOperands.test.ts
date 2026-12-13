import { expect, it } from "vitest";
import {
  snesBitOperation,
  snesCurrentFlagSupportMask,
  type SnesBitOperation,
  type SnesFlagInputTests,
} from "./snesConditionSupport.js";
import type {
  SnesArithmeticEndpointPartition,
  SnesBits,
} from "./snesByteBits.js";
import { initialSnesFlowFacts } from "./snesControlFlow.js";
import { decodeSnesInstruction, type SnesCpuDecodeContext } from "./snesCpu.js";
import { snesDataAlu } from "./snesDataAlu.js";
import {
  snesRegisterBits,
  snesValueContinuation,
  setSnesRegisterBits,
} from "./snesRegisterBits.js";
import { bindSnesBitTestPredicate } from "./snesValuePredicate.js";
import { err, ok } from "./result.js";
import type { SnesZeroPredicate } from "./snesZeroPredicate.js";

type Model = {
  name: string;
  operation: SnesBitOperation;
  input: SnesBits;
  operand: SnesBits;
  count: 8 | 16;
  partition?: SnesArithmeticEndpointPartition;
  tests: SnesFlagInputTests;
  previous: number;
};
const bits = (known_mask: number, value = 0): SnesBits => ({
  known_mask,
  value,
});
const unconstrained = (): SnesFlagInputTests => ({
  known: bits(0),
  negative_mask: 0,
  negative_values: 3,
  zero: null,
});
const ordinary = (count: 8 | 16): SnesFlagInputTests => ({
  ...unconstrained(),
  negative_mask: 2 ** (count - 1),
  zero: {
    definite_mask: 2 ** count - 1,
    possible_mask: 2 ** count - 1,
    outside: [1, 1],
  },
});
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
const operations: readonly SnesBitOperation[] = [
  "AND",
  "ORA",
  "EOR",
  "ASL",
  "ROL",
  "LSR",
  "ROR",
  "BIT",
  "TSB",
  "TRB",
];
const shifting = (operation: SnesBitOperation) =>
  ["ASL", "ROL", "LSR", "ROR"].includes(operation);

/** Whole-byte symbols are assigned once; this does not reproduce the bit DP. */
const assignments = (model: Model, visit: (a: number, b: number) => void) => {
  const active = shifting(model.operation)
      ? model.count === 8
        ? [0]
        : [0, 1]
      : model.count === 8
        ? [0, 2]
        : [0, 1, 2, 3],
    partition = model.partition ?? [0, 1, 2, 3],
    bounds = [model.input, model.input, model.operand, model.operand].map(
      (bound, index) =>
        bits(
          (bound.known_mask >>> ((index & 1) * 8)) & 255,
          (bound.value >>> ((index & 1) * 8)) & 255,
        ),
    ),
    labels = [...new Set(active.map((index) => partition[index]!))],
    values = new Map<number, number>(),
    endpoints = [0, 0, 0, 0];
  let examined = 0;
  const next = (index: number) => {
    const label = labels[index];
    if (label === undefined) {
      for (const endpoint of active)
        endpoints[endpoint] = values.get(partition[endpoint]!)!;
      if (
        model.count === 16 &&
        model.tests.equal_input_bytes &&
        endpoints[0] !== endpoints[1]
      )
        return;
      examined++;
      visit(
        endpoints[0]! + 256 * endpoints[1]!,
        endpoints[2]! + 256 * endpoints[3]!,
      );
      return;
    }
    for (let value = 0; value < 256; value++) {
      if (
        active.some(
          (endpoint) =>
            partition[endpoint] === label &&
            (value & bounds[endpoint]!.known_mask) !== bounds[endpoint]!.value,
        )
      )
        continue;
      values.set(label, value);
      next(index + 1);
    }
  };
  next(0);
  return examined;
};

/** The old predicate is an existential Boolean expression over the original A. */
const admitted = (a: number, old: number, model: Model) => {
  const full = 2 ** model.count - 1,
    tests = model.tests,
    negative = Number(Boolean(old & 4)),
    signMask = tests.negative_mask & full,
    knownMask = tests.known.known_mask & full;
  if (!(tests.negative_values & (1 << negative))) return false;
  if ((a & knownMask) !== (tests.known.value & knownMask)) return false;
  if ((a & signMask) !== (negative ? signMask : 0)) return false;
  const zero = tests.zero;
  if (zero === null) return true;
  if ("kind" in zero)
    throw new Error("Legacy integer oracle requires linear input tests");
  const local =
    a & zero.definite_mask & full
      ? [true]
      : a & zero.possible_mask & full
        ? [false, true]
        : [false];
  return local.some((inside) =>
    [false, true].some(
      (outside) =>
        Boolean(zero.outside[negative]! & (1 << Number(outside))) &&
        Boolean(old & 2) === !(inside || outside),
    ),
  );
};

/** Native integer instructions, including the original overlap used by TRB Z. */
const instruction = (
  operation: SnesBitOperation,
  a: number,
  b: number,
  old: number,
  count: 8 | 16,
) => {
  const full = 2 ** count - 1,
    sign = 2 ** (count - 1);
  let value: number,
    carry = Boolean(old & 1),
    negative: boolean,
    overflow = Boolean(old & 8),
    zero: boolean;
  switch (operation) {
    case "AND":
    case "BIT":
      value = a & b;
      break;
    case "ORA":
    case "TSB":
      value = a | b;
      break;
    case "EOR":
      value = a ^ b;
      break;
    case "TRB":
      value = b & (~a & full);
      break;
    case "ASL":
    case "ROL":
      value = (a * 2 + (operation === "ROL" ? Number(carry) : 0)) & full;
      carry = Boolean(a & sign);
      break;
    case "LSR":
    case "ROR":
      value = (a >>> 1) + (operation === "ROR" && carry ? sign : 0);
      carry = Boolean(a & 1);
      break;
  }
  negative =
    operation === "BIT"
      ? Boolean(b & sign)
      : operation === "TSB" || operation === "TRB"
        ? Boolean(old & 4)
        : Boolean(value & sign);
  zero =
    operation === "BIT" || operation === "TSB" || operation === "TRB"
      ? (a & b) === 0
      : value === 0;
  if (operation === "BIT") overflow = Boolean(b & (sign >>> 1));
  return {
    value,
    row:
      Number(carry) +
      2 * Number(zero) +
      4 * Number(negative) +
      8 * Number(overflow),
  };
};

const integerOracle = (model: Model) => {
  const full = 2 ** model.count - 1,
    bytes = model.count === 8 ? 1 : 3,
    transition = Array<number>(16).fill(0),
    testedDomains = new Map<number, number>();
  let ones = full,
    zeros = full,
    testedZero = full,
    testedInput = full,
    inputCopy = bytes,
    operandCopy = bytes,
    tuples = 0;
  const examined = assignments(model, (a, b) => {
    for (let old = 0; old < 16; old++) {
      if (!(model.previous & (1 << old)) || !admitted(a, old, model)) continue;
      const fresh = instruction(model.operation, a, b, old, model.count);
      if (["BIT", "TSB", "TRB"].includes(model.operation)) {
        const key =
          a |
          ((fresh.row & 4) !== 0 ? 65536 : 0) |
          ((fresh.row & 8) !== 0 ? 131072 : 0);
        testedDomains.set(
          key,
          (testedDomains.get(key) ?? 0) | ((a & b) === 0 ? 1 : 2),
        );
      }
      transition[old]! |= 1 << fresh.row;
      ones &= fresh.value;
      zeros &= ~fresh.value & full;
      testedZero &= ~(a & b) & full;
      testedInput &= ~((a & b) ^ a) & full;
      for (let byte = 0; byte < model.count / 8; byte++) {
        const output = (fresh.value >>> (8 * byte)) & 255;
        if (output !== ((a >>> (8 * byte)) & 255)) inputCopy &= ~(1 << byte);
        if (output !== ((b >>> (8 * byte)) & 255)) operandCopy &= ~(1 << byte);
      }
      tuples++;
    }
  });
  return {
    examined,
    tuples,
    testedDomains,
    result: {
      bits: tuples ? bits(ones | zeros, ones) : bits(0),
      flag_transition: transition,
      unchanged: {
        input: tuples ? inputCopy : 0,
        operand: tuples ? operandCopy : 0,
      },
      ...(["BIT", "TSB", "TRB"].includes(model.operation)
        ? {
            zero_test: tuples
              ? bits(testedZero | testedInput, testedInput & ~testedZero)
              : bits(0),
          }
        : {}),
    },
  };
};
/** Decode the returned expression over a literal input/status, independently of its solver. */
const testedOutcomes = (
  zero: SnesZeroPredicate,
  a: number,
  n: boolean,
  v: boolean,
  count: 8 | 16,
): number => {
  const full = 2 ** count - 1;
  if (!("kind" in zero)) return a === 0 ? 1 : 2;
  if (zero.kind === "bit-test") {
    const definite = a & zero.value & full,
      possible = a & (zero.value | ~zero.known_mask) & full;
    return definite ? 2 : possible ? 3 : 1;
  }
  let canZero = true,
    canNonzero = false;
  for (let bit = 0; bit < 8; bit++) {
    const entry = zero.tables[bit]!,
      table =
        typeof entry === "number" ? entry : entry[Number(bit === 6 ? v : n)]!,
      row = ((a >>> bit) & 1) + 2 * ((a >>> (bit + 8)) & 1),
      local = (table >>> (2 * row)) & 3;
    if (local === 0) return 0;
    canZero &&= (local & 1) !== 0;
    canNonzero ||= (local & 2) !== 0;
  }
  return Number(canZero) | (Number(canNonzero) << 1);
};
const check = (model: Model) => {
  const expected = integerOracle(model),
    actual = snesBitOperation(
      model.operation,
      model.input,
      model.operand,
      model.count,
      {
        tests: model.tests,
        previous_mask: model.previous,
        ...(model.partition === undefined
          ? {}
          : { endpoint_partition: model.partition }),
      },
    );
  expect(actual.bits, `${model.name}: result`).toEqual(expected.result.bits);
  expect(actual.flag_transition, `${model.name}: old/fresh flags`).toEqual(
    expected.result.flag_transition,
  );
  if (expected.result.zero_test === undefined || expected.tuples === 0)
    expect(
      actual.zero_test,
      `${model.name}: absent tested expression`,
    ).toBeUndefined();
  else {
    const expression = actual.zero_test;
    if (expression === undefined)
      throw new Error(`${model.name}: Missing tested expression`);
    for (const [key, concrete] of expected.testedDomains) {
      const a = key & 65535,
        n = (key & 65536) !== 0,
        v = (key & 131072) !== 0,
        actualOutcomes = testedOutcomes(expression, a, n, v, model.count),
        oldUnary = testedOutcomes(
          { kind: "bit-test", ...expected.result.zero_test },
          a,
          n,
          v,
          model.count,
        );
      if (
        (concrete & ~actualOutcomes) !== 0 ||
        (actualOutcomes & ~oldUnary) !== 0
      ) {
        expect(
          concrete & ~actualOutcomes,
          `${model.name}: missing original A/status ${key}`,
        ).toBe(0);
        expect(
          actualOutcomes & ~oldUnary,
          `${model.name}: lost unary precision ${key}`,
        ).toBe(0);
      }
    }
  }
  if (shifting(model.operation)) {
    expect(
      actual.unchanged.input & ~expected.result.unchanged.input,
      model.name,
    ).toBe(0);
    expect(
      actual.unchanged.operand & ~expected.result.unchanged.operand,
      model.name,
    ).toBe(0);
  } else
    expect(
      actual.unchanged,
      `${model.name}: complete same-bit copy proof`,
    ).toEqual(expected.result.unchanged);
  return expected;
};
const model = (
  operation: SnesBitOperation,
  overrides: Partial<Model> = {},
): Model => ({
  name: operation,
  operation,
  input: bits(0x3e3e),
  operand: bits(0x3e3e),
  count: 16,
  tests: unconstrained(),
  previous: 65535,
  ...overrides,
});

it("matches whole-integer payload, flag transitions and copies for every endpoint partition", () => {
  let models = 0;
  for (const count of [8, 16] as const)
    for (const partition of partitions)
      for (const correlated of [false, true])
        for (const operation of operations) {
          check(
            model(operation, {
              name: `${operation}/${count}/${partition.join("")}/${correlated}`,
              count,
              partition,
              tests: correlated ? ordinary(count) : unconstrained(),
            }),
          );
          models++;
        }
  expect(models).toBe(600);
});

it("keeps independent N, optional BIT bits, lost bytes and historical bounds distinct", () => {
  const cases: readonly Partial<Model>[] = [
    {
      name: "masked nonzero",
      count: 8,
      tests: {
        ...unconstrained(),
        zero: { definite_mask: 15, possible_mask: 15, outside: [1, 1] },
      },
      previous: 0x5555,
    },
    {
      name: "independent N",
      count: 8,
      tests: {
        ...unconstrained(),
        negative_values: 2,
        zero: { definite_mask: 1, possible_mask: 1, outside: [1, 1] },
      },
    },
    {
      name: "optional BIT operand",
      count: 8,
      tests: {
        ...unconstrained(),
        zero: { definite_mask: 1, possible_mask: 0xc1, outside: [1, 1] },
      },
      previous: 0x5555,
    },
    {
      name: "lost unknown byte",
      count: 8,
      tests: {
        ...ordinary(8),
        zero: { definite_mask: 1, possible_mask: 1, outside: [3, 3] },
      },
      previous: 0x5555,
    },
    {
      name: "outside depends on historical N",
      tests: {
        ...unconstrained(),
        zero: { definite_mask: 1, possible_mask: 1, outside: [1, 2] },
      },
    },
    {
      name: "historical high zero and replacement high40",
      input: bits(0xff3e, 0x4000),
      tests: {
        ...unconstrained(),
        zero: { definite_mask: 15, possible_mask: 15, outside: [1, 1] },
      },
      previous: 0x5555,
    },
    {
      name: "only actual snapshot input bits",
      tests: { ...unconstrained(), known: bits(0x4001, 1) },
    },
    {
      name: "old sign absent but known N",
      tests: {
        ...unconstrained(),
        negative_values: 1,
        zero: { definite_mask: 0x101, possible_mask: 0x101, outside: [3, 1] },
      },
    },
  ];
  let models = 0;
  for (const specimen of cases)
    for (const operation of operations) {
      check(
        model(operation, {
          ...specimen,
          name: `${specimen.name}/${operation}`,
        }),
      );
      models++;
    }
  expect(models).toBe(80);
});

it("checks every byte pair without mistaking equal bounds for an actual shared source", () => {
  for (const operation of ["AND", "ORA", "EOR", "BIT", "TSB", "TRB"] as const) {
    const independent = check(
      model(operation, {
        name: `all independent bytes/${operation}`,
        count: 8,
        input: bits(0),
        operand: bits(0),
        previous: 0x1001,
      }),
    );
    expect(independent.examined).toBe(65536);
    const shared = check(
      model(operation, {
        name: `all shared bytes/${operation}`,
        count: 8,
        partition: [0, 1, 0, 2],
        input: bits(0),
        operand: bits(0),
        previous: 0x1001,
      }),
    );
    expect(shared.examined).toBe(256);
    if (operation === "EOR") {
      expect(independent.result.bits).toEqual(bits(0));
      expect(shared.result.bits).toEqual(bits(255));
    }
  }
});

it("enumerates every shared word including rotate carry and old BIT/TSB/TRB zero", () => {
  for (const operation of operations) {
    const result = check(
      model(operation, {
        name: `all shared words/${operation}`,
        input: bits(0),
        operand: bits(0),
        partition: [0, 1, 0, 1],
        tests: ordinary(16),
      }),
    );
    expect(result.examined).toBe(65536);
    if (operation === "TRB") {
      expect(result.result.bits).toEqual(bits(65535));
      expect(result.result.flag_transition[4]).toBe(1 << 4);
      expect(result.result.flag_transition[2]).toBe(1 << 2);
    }
  }
});

it("proves copies per byte over admitted terminals rather than from output masks", () => {
  const cases: readonly Model[] = [
    model("ORA", {
      name: "only low byte unchanged",
      operand: bits(65535, 0x8000),
    }),
    model("AND", {
      name: "only high byte unchanged",
      operand: bits(65535, 0xff00),
    }),
    model("EOR", { name: "zero input copies operand", input: bits(65535) }),
    model("TSB", { name: "zero A leaves memory", input: bits(65535) }),
    model("TRB", { name: "zero A leaves memory", input: bits(65535) }),
    model("BIT", {
      name: "full A copies tested memory",
      input: bits(65535, 65535),
    }),
    model("AND", {
      name: "crossed physical byte copies",
      partition: [0, 1, 1, 0],
    }),
    model("ORA", {
      name: "original predicate makes input zero",
      tests: ordinary(16),
      previous: 1 << 2,
    }),
  ];
  for (const specimen of cases) check(specimen);
});

it("ignores out-of-width endpoints and all fictitious shift RHS constraints", () => {
  for (const operation of operations)
    check(
      model(operation, {
        name: `hidden high conflict/${operation}`,
        count: 8,
        input: bits(0xff3e, 0x4000),
        operand: bits(0xff3e, 0x8000),
        partition: [0, 0, 0, 0],
        tests: { ...ordinary(8), known: bits(0xff00, 0x8000) },
      }),
    );
  for (const operation of ["ASL", "ROL", "LSR", "ROR"] as const)
    for (const partition of partitions)
      check(
        model(operation, {
          name: `RHS cannot constrain shift/${operation}/${partition.join("")}`,
          input: bits(0x3e3e),
          operand: bits(65535, 65535),
          partition,
          tests: ordinary(16),
        }),
      );
  for (const operation of operations)
    check(
      model(operation, {
        name: `legacy positive lhs equality/${operation}`,
        tests: { ...ordinary(16), equal_input_bytes: true },
      }),
    );
});

it("returns no payload or copy proof from impossible domains and incompatible shared bounds", () => {
  const cases: readonly Partial<Model>[] = [
    { name: "no previous row", previous: 0 },
    {
      name: "historical N contradiction",
      tests: { ...unconstrained(), negative_values: 0 },
    },
    {
      name: "input known contradiction",
      tests: { ...unconstrained(), known: bits(2, 2) },
    },
    {
      name: "shared current input bounds conflict",
      input: bits(0x0101, 1),
      partition: [0, 0, 1, 2],
    },
    {
      name: "old Z and sign impossible",
      tests: ordinary(16),
      previous: 1 << 6,
    },
  ];
  for (const specimen of cases)
    for (const operation of operations) {
      const result = check(
        model(operation, {
          ...specimen,
          name: `${specimen.name}/${operation}`,
        }),
      );
      expect(result.tuples, `${specimen.name}/${operation}`).toBe(0);
      expect(result.result.unchanged).toEqual({ input: 0, operand: 0 });
    }
});

const decode = (program: readonly number[], context: SnesCpuDecodeContext) => {
  const decoded = decodeSnesInstruction(
    (address) => {
      const value = program[address - 0x8000];
      return value === undefined
        ? err("Outside logical operand instruction")
        : ok({ file_offset: address - 0x8000, value });
    },
    0x8000,
    context,
  );
  if (!decoded.ok) throw new Error(decoded.error.message);
  return decoded.value;
};
const bitBranch = (
  operation: "BIT" | "TSB" | "TRB",
  count: 8 | 16,
  partition: SnesArithmeticEndpointPartition,
  value?: number,
) => {
  const context = { e: false, m: count === 8, x: true, c: false },
    facts = initialSnesFlowFacts(),
    operand = [bits(0), bits(0)];
  facts.condition_flags = { negative: null, zero: null, overflow: null };
  if (value !== undefined) {
    facts.a_low = value & 255;
    facts.a_high = value >>> 8;
  }
  const previous = snesCurrentFlagSupportMask(facts, context.c),
    calculated = snesDataAlu(
      decode([{ BIT: 0x2c, TSB: 0x0c, TRB: 0x1c }[operation], 0, 9], context),
      facts,
      operand,
      partition,
    );
  if (calculated === null || calculated.zero_test === undefined)
    throw new Error(
      "Bit operation must supply its tested-expression projection",
    );
  facts.condition_flags = calculated.conditions;
  bindSnesBitTestPredicate(
    facts,
    bits(0),
    count === 8,
    7,
    operation !== "BIT",
    previous,
    { transition: calculated.flag_transition, zero_test: calculated.zero_test },
  );
  // The selected edge qualifies the current A; it does not execute a new load.
  const selected = snesValueContinuation(
    { ...facts, condition_flags: { ...facts.condition_flags, zero: true } },
    context,
  );
  expect(selected.possible).toBe(true);
  expect(operand).toEqual([bits(0), bits(0)]);
  return { selected, projection: calculated.zero_test };
};
const compareZero = (selected: ReturnType<typeof snesValueContinuation>) => {
  const narrow = selected.context.m === true,
    calculated = snesDataAlu(
      decode(narrow ? [0xc9, 0] : [0xc9, 0, 0], selected.context),
      selected.facts,
      [bits(255), bits(255)],
    );
  if (calculated === null) throw new Error("CMP must have an ALU result");
  return calculated;
};
const checkRetainedExpression = (
  projection: SnesZeroPredicate,
  operation: "BIT" | "TSB" | "TRB",
  count: 8 | 16,
  expression: "self" | "partial" | "swap" | "independent",
  original?: number,
) => {
  for (const a of original === undefined
    ? Array.from({ length: 2 ** count }, (_, value) => value)
    : [original])
    for (const n of [false, true])
      for (const v of [false, true]) {
        let expected: number;
        if (expression === "self" || expression === "swap") {
          const b = expression === "self" ? a : ((a & 255) << 8) | (a >>> 8),
            sign = 2 ** (count - 1),
            flagsMatch =
              operation !== "BIT" ||
              (n === Boolean(b & sign) && v === Boolean(b & (sign >>> 1)));
          // A globally constant producer flag is materialized as a scalar;
          // its unreachable opposite need not remain in the Z expression.
          if (original !== undefined && !flagsMatch) continue;
          expected = flagsMatch ? ((a & b) === 0 ? 1 : 2) : 0;
        } else {
          const known = operation === "BIT" ? 0xc0 : 0,
            ones =
              operation === "BIT" ? Number(n) * 0x80 + Number(v) * 0x40 : 0,
            lo = expression === "partial" ? a & 255 : 0,
            variable = expression === "partial" ? a >>> 8 : a,
            definite = lo | (variable & ones),
            possible = lo | (variable & (ones | ~known) & 255);
          expected = definite ? 2 : possible ? 3 : 1;
        }
        const actual = testedOutcomes(projection, a, n, v, count);
        if (actual !== expected)
          expect(
            actual,
            JSON.stringify({ operation, count, expression, a, n, v }),
          ).toBe(expected);
      }
};

it("qualifies the actual current input after a self BIT/TSB/TRB zero edge before a later CMP", () => {
  for (const count of [8, 16] as const)
    for (const operation of ["BIT", "TSB", "TRB"] as const) {
      const { selected, projection } = bitBranch(
        operation,
        count,
        [0, 1, 0, 1],
      );
      checkRetainedExpression(projection, operation, count, "self");
      expect(
        snesRegisterBits(selected.facts, "a_low", selected.context),
      ).toEqual(bits(255));
      if (count === 16)
        expect(
          snesRegisterBits(selected.facts, "a_high", selected.context),
        ).toEqual(bits(255));
      expect(compareZero(selected).conditions.zero).toBe(true);
    }
});

it("keeps partial and crossed tested products conservative instead of inventing an observed full mask", () => {
  for (const operation of ["BIT", "TSB", "TRB"] as const) {
    const partial = bitBranch(operation, 16, [0, 1, 0, 2]);
    checkRetainedExpression(partial.projection, operation, 16, "partial");
    expect(
      snesRegisterBits(
        partial.selected.facts,
        "a_low",
        partial.selected.context,
      ),
    ).toEqual(bits(255));
    expect(
      snesRegisterBits(
        partial.selected.facts,
        "a_high",
        partial.selected.context,
      ),
    ).toEqual(bits(0));
    expect(compareZero(partial.selected).conditions.zero).toBe(null);
    const crossed = bitBranch(operation, 16, [0, 1, 1, 0]);
    checkRetainedExpression(crossed.projection, operation, 16, "swap");
    expect(compareZero(crossed.selected).conditions.zero).toBe(null);
    // Actual crossed B=0001 and A=0100 overlap nowhere; A remains nonzero.
    const witness = bitBranch(operation, 16, [0, 1, 1, 0], 0x0100);
    checkRetainedExpression(witness.projection, operation, 16, "swap", 0x0100);
    expect(compareZero(witness.selected).conditions.zero).toBe(false);
    const independent = bitBranch(operation, 8, [0, 1, 2, 3]);
    checkRetainedExpression(
      independent.projection,
      operation,
      8,
      "independent",
    );
    expect(compareZero(independent.selected).conditions.zero).toBe(null);
  }
});

const rhsCopySpecimens = [
  model("AND", {
    name: "byte FF copies RHS",
    count: 8,
    input: bits(255, 255),
    operand: bits(0),
  }),
  model("ORA", {
    name: "word zero copies RHS",
    input: bits(65535),
    operand: bits(0),
  }),
  model("EOR", {
    name: "byte zero copies RHS",
    count: 8,
    input: bits(255),
    operand: bits(0),
  }),
  model("AND", {
    name: "partial independent input covers RHS ones",
    count: 8,
    input: bits(15, 15),
    operand: bits(240),
  }),
  model("ORA", {
    name: "partial independent RHS covers input ones",
    count: 8,
    input: bits(240),
    operand: bits(15, 15),
  }),
  model("AND", {
    name: "word only low copied from RHS",
    input: bits(65535, 255),
    operand: bits(0),
  }),
  model("AND", {
    name: "word only high copied from RHS",
    input: bits(65535, 65280),
    operand: bits(0),
  }),
  model("ORA", {
    name: "byte copy preserves hidden A high",
    count: 8,
    input: bits(65535, 0xa500),
    operand: bits(65280, 0x5a00),
  }),
  model("ORA", {
    name: "noncopy result may differ from RHS",
    count: 8,
    input: bits(255, 128),
    operand: bits(0),
  }),
  model("BIT", {
    name: "byte tested copy grants no A assignment",
    count: 8,
    input: bits(255, 255),
    operand: bits(0),
  }),
  model("BIT", {
    name: "word tested copy grants no A assignment",
    input: bits(65535, 65535),
    operand: bits(0),
  }),
  model("TSB", {
    name: "existing TSB memory copy",
    count: 8,
    input: bits(255),
    operand: bits(0),
  }),
  model("TRB", {
    name: "existing TRB word memory copy",
    input: bits(65535),
    operand: bits(0),
  }),
  model("ASL", {
    name: "accumulator shift grants no RHS copy",
    count: 8,
    input: bits(255),
    operand: bits(255),
  }),
  model("ASL", {
    name: "memory shift ignores unrelated A",
    input: bits(65535, 65535),
    operand: bits(65535),
  }),
];
it("carries proved RHS byte copies through the logical ALU destination boundary", () => {
  for (const specimen of rhsCopySpecimens) {
    const memoryShift = specimen.name === "memory shift ignores unrelated A",
      context = { e: false, m: specimen.count === 8, x: true, c: false },
      facts = initialSnesFlowFacts(),
      split = (value: SnesBits, position: number) =>
        bits(
          (value.known_mask >>> (8 * position)) & 255,
          (value.value >>> (8 * position)) & 255,
        );
    setSnesRegisterBits(
      facts,
      "a_low",
      split(specimen.input, 0),
      context,
      3,
      0,
    );
    setSnesRegisterBits(
      facts,
      "a_high",
      split(specimen.input, 1),
      context,
      3,
      1,
    );
    facts.condition_flags = { negative: false, zero: false, overflow: false };
    const reference = integerOracle({
        ...specimen,
        input: memoryShift ? specimen.operand : specimen.input,
        tests: unconstrained(),
        previous: 1,
      }),
      opcode = {
        AND: 0x2d,
        ORA: 0x0d,
        EOR: 0x4d,
        BIT: 0x2c,
        TSB: 0x0c,
        TRB: 0x1c,
        ASL: memoryShift ? 0x0e : 0x0a,
        LSR: 0x4a,
        ROL: 0x2a,
        ROR: 0x6a,
      }[specimen.operation],
      calculated = snesDataAlu(
        decode(
          specimen.operation === "ASL" && !memoryShift
            ? [opcode]
            : [opcode, 0, 9],
          context,
        ),
        facts,
        [split(specimen.operand, 0), split(specimen.operand, 1)],
      );
    if (calculated === null) throw new Error("Expected logical ALU producer");
    const full = 2 ** specimen.count - 1,
      actualBits = bits(
        (calculated.bits[0].known_mask | (calculated.bits[1].known_mask << 8)) &
          full,
        (calculated.bits[0].value | (calculated.bits[1].value << 8)) & full,
      ),
      copyDestination = ["AND", "ORA", "EOR", "TSB", "TRB"].includes(
        specimen.operation,
      ),
      expectedCopies = copyDestination ? reference.result.unchanged.operand : 0;
    expect(actualBits, specimen.name).toEqual(reference.result.bits);
    expect(calculated.operand_copies ?? 0, specimen.name).toBe(expectedCopies);
    expect(calculated.accumulator, specimen.name).toBe(
      ["AND", "ORA", "EOR"].includes(specimen.operation) ||
        (specimen.operation === "ASL" && !memoryShift),
    );
    if (calculated.accumulator && specimen.count === 8)
      expect(calculated.bits[1], specimen.name).toEqual(
        split(specimen.input, 1),
      );
  }
});
