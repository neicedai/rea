import { expect, it } from "vitest";
import {
  snesBitOperation,
  snesFlagSupportImage,
  snesCurrentFlagSupportMask,
  writeSnesConditionSupport,
} from "./snesConditionSupport.js";
import { initialSnesFlowFacts, type SnesFlowFacts } from "./snesControlFlow.js";
import {
  snesValueFlagInputTests,
  snesValuePredicateSchema,
  type SnesValuePredicate,
} from "./snesValuePredicate.js";
import {
  SNES_REGISTER_BYTES,
  type SnesRegisterByte,
} from "./snesRegisterByte.js";
import type { SnesBits } from "./snesByteBits.js";
import { decodeSnesInstruction } from "./snesCpu.js";
import { snesDataAlu } from "./snesDataAlu.js";
import { err, ok } from "./result.js";

type Operation = Exclude<Parameters<typeof snesBitOperation>[0], "TSB" | "TRB">;
type Expression = {
  kind: "negative" | "zero";
  bytes: readonly string[];
  operand?: number | readonly string[];
};
type Model = {
  name: string;
  operation: Operation;
  symbols: Readonly<Record<string, SnesBits>>;
  input: readonly string[];
  fields: Readonly<Partial<Record<SnesRegisterByte, string>>>;
  owner: SnesValuePredicate;
  negative?: Expression | undefined;
  zero?: Expression | undefined;
  operand?: SnesBits;
  operandBytes?: readonly string[];
};
const bits = (known_mask: number, value = 0): SnesBits => ({
  known_mask,
  value,
});
const unknown = bits(0),
  four = bits(0x7e),
  zero = bits(255);
const negative = (bytes: readonly string[]): Expression => ({
  kind: "negative",
  bytes,
});
const testedZero = (
  bytes: readonly string[],
  operand?: Expression["operand"],
): Expression => ({
  kind: "zero",
  bytes,
  ...(operand === undefined ? {} : { operand }),
});
const owner = (
  width = true,
): Extract<
  NonNullable<SnesValuePredicate>,
  { register: "a" | "x" | "y" | "d" | "dbr" }
> => ({
  register: "a",
  width,
  origin_state: 7,
  negative: true,
  zero: { known_mask: 65535, value: 0 },
});
const packed = (
  names: readonly string[],
  assignment: Readonly<Record<string, number>>,
) =>
  names.reduce(
    (value, name, index) => value + assignment[name]! * 256 ** index,
    0,
  );
const evaluate = (
  expression: Expression,
  assignment: Readonly<Record<string, number>>,
) => {
  const value = packed(expression.bytes, assignment);
  if (expression.kind === "negative")
    return Boolean(value & (2 ** (expression.bytes.length * 8 - 1)));
  const mask = expression.operand;
  return (
    (mask === undefined
      ? value
      : value &
        (typeof mask === "number" ? mask : packed(mask, assignment))) === 0
  );
};
const assignments = (
  symbols: Model["symbols"],
  visit: (assignment: Readonly<Record<string, number>>) => void,
) => {
  const entries = Object.entries(symbols),
    assignment: Record<string, number> = {};
  let count = 0;
  const next = (index: number) => {
    const entry = entries[index];
    if (entry === undefined) {
      visit(assignment);
      count++;
      return;
    }
    const [name, bound] = entry;
    for (let value = 0; value < 256; value++)
      if ((value & bound.known_mask) === bound.value) {
        assignment[name] = value;
        next(index + 1);
      }
  };
  next(0);
  return count;
};
const concreteTransition = (model: Model) => {
  const table = Array<number>(16).fill(0),
    count = model.input.length * 8,
    full = 2 ** count - 1,
    sign = 2 ** (count - 1);
  let tuples = 0;
  const examined = assignments(model.symbols, (assignment) => {
    const input = packed(model.input, assignment),
      operand =
        model.operandBytes === undefined
          ? (model.operand?.value ?? 0)
          : packed(model.operandBytes, assignment),
      negatives =
        model.negative === undefined
          ? [false, true]
          : [evaluate(model.negative, assignment)],
      zeros =
        model.zero === undefined
          ? [false, true]
          : [evaluate(model.zero, assignment)];
    for (const carry of [false, true])
      for (const overflow of [false, true])
        for (const oldN of negatives)
          for (const oldZ of zeros) {
            let result: number,
              nextCarry = carry,
              nextOverflow = overflow;
            switch (model.operation) {
              case "AND":
              case "BIT":
                result = input & operand;
                break;
              case "ORA":
                result = input | operand;
                break;
              case "EOR":
                result = input ^ operand;
                break;
              case "ASL":
              case "ROL":
                result =
                  (input * 2 +
                    (model.operation === "ROL" ? Number(carry) : 0)) &
                  full;
                nextCarry = Boolean(input & sign);
                break;
              case "LSR":
              case "ROR":
                result =
                  (input >>> 1) +
                  (model.operation === "ROR" && carry ? sign : 0);
                nextCarry = Boolean(input & 1);
                break;
            }
            const nextN =
              model.operation === "BIT"
                ? Boolean(operand & sign)
                : Boolean(result & sign);
            if (model.operation === "BIT")
              nextOverflow = Boolean(operand & (sign >>> 1));
            const old =
                Number(carry) +
                2 * Number(oldZ) +
                4 * Number(oldN) +
                8 * Number(overflow),
              fresh =
                Number(nextCarry) +
                2 * Number(result === 0) +
                4 * Number(nextN) +
                8 * Number(nextOverflow);
            table[old]! |= 1 << fresh;
            tuples++;
          }
  });
  return { table, examined, tuples };
};
const factsFor = (model: Model): SnesFlowFacts => {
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
    if (bound.known_mask !== 0)
      facts.register_byte_facts[field] = {
        ...bound,
        origin_state: 0,
        origin_byte: 0,
      };
    const representative = first.get(symbol);
    if (representative === undefined) first.set(symbol, field);
    else (facts.register_aliases ??= {})[field] = representative;
  }
  return facts;
};
const actualTransition = (model: Model) => {
  const facts = factsFor(model),
    before = structuredClone(facts),
    width = model.input.length === 1,
    low = model.symbols[model.input[0]!]!,
    high = width ? zero : model.symbols[model.input[1]!]!,
    input = {
      known_mask: low.known_mask | (width ? 0 : high.known_mask << 8),
      value: low.value | (width ? 0 : high.value << 8),
    };
  const actual = snesBitOperation(
    model.operation,
    input,
    model.operand ?? bits(width ? 255 : 65535),
    width ? 8 : 16,
    { tests: snesValueFlagInputTests(facts, "a", width), previous_mask: 65535 },
  ).flag_transition;
  expect(facts, `${model.name} is a pure producer query`).toEqual(before);
  return actual;
};
const check = (model: Model) => {
  const expected = concreteTransition(model),
    actual = actualTransition(model);
  expect(actual, model.name).toEqual(expected.table);
  return expected;
};
const byteModel = (
  operation: Operation,
  operand = bits(255),
  suffix = "ordinary",
): Model => ({
  name: `byte ${operation} ${suffix}`,
  operation,
  operand,
  symbols: { a: unknown },
  input: ["a"],
  fields: { a_low: "a" },
  owner: owner(),
  negative: negative(["a"]),
  zero: testedZero(["a"]),
});

it("matches complete byte input/operand truth sets for actual logical, shift, rotate and BIT producers", () => {
  const models: Model[] = [];
  for (const operation of ["ASL", "LSR", "ROL", "ROR"] as const)
    models.push(byteModel(operation));
  for (const operation of ["AND", "ORA", "EOR", "BIT"] as const)
    for (const operand of [0, 1, 3, 0x80, 0x81, 255])
      models.push(
        byteModel(operation, bits(255, operand), `constant ${operand}`),
      );
  for (const operation of ["AND", "ORA", "EOR", "BIT"] as const)
    for (const operand of [bits(128), bits(128, 128), bits(127), unknown])
      models.push({
        ...byteModel(
          operation,
          operand,
          `partial ${operand.known_mask}/${operand.value}`,
        ),
        symbols: { a: unknown, m: operand },
        operandBytes: ["m"],
      });
  let tuples = 0;
  for (const model of models) tuples += check(model).tuples;
  expect(models).toHaveLength(44);
  expect(tuples).toBeGreaterThan(1_000_000);
});

it("uses full word semantics at purposefully different sign, byte and mask boundaries", () => {
  const base: Model = {
      name: "word",
      operation: "ASL",
      symbols: { low: unknown, high: unknown },
      input: ["low", "high"],
      fields: { a_low: "low", a_high: "high" },
      owner: owner(false),
      negative: negative(["low", "high"]),
      zero: testedZero(["low", "high"]),
    },
    models: Model[] = [];
  for (const operation of ["ASL", "LSR", "ROL", "ROR"] as const)
    models.push({ ...base, operation, name: `word ${operation}` });
  for (const operand of [
    0, 1, 0x80, 0x100, 0x7fff, 0x8000, 0x8080, 0xff00, 0xffff,
  ])
    models.push({
      ...base,
      operation: "EOR",
      operand: bits(65535, operand),
      name: `word EOR ${operand}`,
    });
  for (const model of models) expect(check(model).examined).toBe(65536);
  expect(models).toHaveLength(13);
});

const qualificationModels = (): Model[] => {
  const word: Model = {
      name: "bounded word",
      operation: "ASL",
      symbols: { low: four, high: four },
      input: ["low", "high"],
      fields: { a_low: "low", a_high: "high" },
      owner: owner(false),
      negative: negative(["low", "high"]),
      zero: testedZero(["low", "high"]),
    },
    partial = {
      register: null,
      width: false,
      origin_state: 7,
      byte_sources: { low: "x_low", high: null },
      negative: true,
      zero: { known_mask: 65535, value: 0 },
    } as const,
    models: Model[] = [
      word,
      {
        ...word,
        name: "split current aliases",
        fields: { a_low: "low", a_high: "high", dbr: "low", x_low: "high" },
        owner: {
          register: null,
          width: false,
          origin_state: 7,
          byte_sources: { low: "dbr", high: "x_low" },
          negative: true,
          zero: { known_mask: 65535, value: 0 },
        },
      },
      {
        ...word,
        name: "swapped original logical bytes",
        owner: { ...owner(false), byte_swap: true },
        negative: negative(["high", "low"]),
      },
      {
        ...word,
        name: "byte owner does not define word sign or whole zero",
        owner: owner(),
        negative: negative(["low"]),
        zero: testedZero(["low"]),
      },
      {
        ...word,
        name: "N-only snapshot cannot zero replacement low",
        owner: {
          ...owner(false),
          zero: null,
          value_snapshot: { known_mask: 255, value: 0 },
        },
        zero: undefined,
      },
      {
        ...word,
        name: "BIT-sign snapshot cannot zero replacement low",
        owner: {
          ...owner(false),
          negative: false,
          zero: { kind: "bit-test", known_mask: 65535, value: 0x8000 },
          value_snapshot: { known_mask: 255, value: 0 },
        },
        negative: undefined,
        zero: testedZero(["low", "high"], 0x8000),
      },
    ];
  for (const [label, bound, snapshot] of [
    ["unknown", unknown, undefined],
    ["zero", zero, { known_mask: 0xff00, value: 0 }],
    ["nonzero", bits(255, 1), { known_mask: 0xff00, value: 0x100 }],
  ] as const)
    models.push({
      name: `lost original high ${label}`,
      operation: "ASL",
      symbols: { low: four, lost: bound },
      input: ["low"],
      fields: { a_low: "low", x_low: "low" },
      owner: {
        ...partial,
        ...(snapshot === undefined ? {} : { value_snapshot: snapshot }),
      },
      negative: negative(["low", "lost"]),
      zero: testedZero(["low", "lost"]),
    });
  return models;
};

it("qualifies historical widths, split and swapped carriers, lost bytes and owner-relevant snapshots without replacing missing bytes", () => {
  const models = qualificationModels(),
    tables = new Map<string, readonly number[]>();
  for (const model of models) tables.set(model.name, check(model).table);
  expect(tables.get("split current aliases")).toEqual(
    tables.get("bounded word"),
  );
  expect(
    tables.get("swapped original logical bytes")![9]! & (1 << 11),
  ).not.toBe(0);
  expect(tables.get("lost original high nonzero")![9]! & (1 << 10)).not.toBe(0);
  for (const name of [
    "byte owner does not define word sign or whole zero",
    "N-only snapshot cannot zero replacement low",
    "BIT-sign snapshot cannot zero replacement low",
  ])
    expect(tables.get(name)![2]! & 1).not.toBe(0);
  expect(models).toHaveLength(9);
});

it("keeps independent N/Z origins and unknown BIT operands existential while mapping only real current input aliases", () => {
  const models: Model[] = [];
  for (const [label, bound, mask] of [
    ["sign only", unknown, 128],
    ["extra bit", unknown, 129],
    ["extra known zero", bits(1), 129],
    ["extra known one", bits(1, 1), 129],
  ] as const)
    models.push({
      name: label,
      operation: "ASL",
      symbols: { a: bound, other: four },
      input: ["a"],
      fields: { a_low: "a", x_low: "other" },
      owner: {
        ...owner(),
        origin_state: 8,
        negative: false,
        zero: { kind: "bit-test", known_mask: 255, value: mask },
        negative_source: { register: "x", width: true, origin_state: 7 },
      },
      negative: negative(["other"]),
      zero: testedZero(["a"], mask),
    });
  for (const operand of [bits(127), bits(0xfe, 128), unknown])
    models.push({
      name: `historical unknown BIT ${operand.known_mask}`,
      operation: "ASL",
      symbols: { a: unknown, oldMask: operand },
      input: ["a"],
      fields: { a_low: "a" },
      owner: {
        ...owner(),
        negative: false,
        zero: { kind: "bit-test", ...operand },
      },
      zero: testedZero(["a"], ["oldMask"]),
    });
  models.push({
    name: "equal masks and origin without current alias",
    operation: "EOR",
    symbols: { a: unknown, old: unknown },
    input: ["a"],
    fields: { a_low: "a", x_low: "old" },
    operand: bits(255, 128),
    owner: { ...owner(), register: "x", origin_state: 7 },
    negative: negative(["old"]),
    zero: testedZero(["old"]),
  });
  for (const model of models) check(model);
  expect(models).toHaveLength(8);
});

it("maps current architectural carry through ROR without a value owner and permits arbitrary raw old N1/Z1", () => {
  const model: Model = {
      ...byteModel("ROR"),
      owner: null,
      negative: undefined,
      zero: undefined,
    },
    table = check(model).table;
  for (let old = 0; old < 16; old++) {
    expect(table[old]).not.toBe(0);
    for (let fresh = 0; fresh < 16; fresh++)
      if (table[old]! & (1 << fresh))
        expect(Boolean(fresh & 4)).toBe(Boolean(old & 1));
  }
});

it("retains compound old N/Z qualification that every independent flag-pair projection loses", () => {
  const asl = actualTransition(byteModel("ASL")),
    rol = actualTransition(byteModel("ROL"));
  expect(asl).toEqual([
    17, 17, 4, 4, 42, 42, 0, 0, 4352, 4352, 1024, 1024, 10752, 10752, 0, 0,
  ]);
  expect(asl[0]! & (1 << 2)).toBe(0);
  expect(rol[2]! & 1).toBe(0);
  // Independent ADC #$ff enumeration gives these old rows. V=true only
  // has old N=false,Z=false, so subsequent ASL cannot set Z=true.
  const oldSupport = [1, 3, 4, 5, 9].reduce(
      (mask, row) => mask | (1 << row),
      0,
    ),
    image = snesFlagSupportImage(oldSupport, 7, asl);
  expect(image).toBe(0x113f);
  expect(image & ((1 << 10) | (1 << 11) | (1 << 14) | (1 << 15))).toBe(0);
  // The exact whole program has mask $103f. Extra row8 is permitted here:
  // the existing owner does not represent prior V's relation to value bit6.
  expect(image & 0x103f).toBe(0x103f);
});

it("uses explicit pre-P support instead of already rewritten current flags or a replaced current support", () => {
  const facts = initialSnesFlowFacts();
  facts.condition_flags = { negative: null, zero: null, overflow: null };
  facts.condition_support = { origin_state: 3, allowed_mask: 0x0a10 };
  const previous = snesCurrentFlagSupportMask(facts, null),
    transition = actualTransition(byteModel("ASL"));
  expect(previous).toBe(0x0a10);
  facts.condition_flags = { negative: false, zero: true, overflow: true };
  facts.condition_support = { origin_state: 8, allowed_mask: 1 << 6 };
  writeSnesConditionSupport(facts, previous, 7, transition, 9);
  expect(facts.condition_support).toEqual({
    origin_state: 9,
    allowed_mask: 0x152a,
  });
});

const aliasedWordModel = (
  operation: Operation,
  operand = bits(65535),
): Model => ({
  name: `current duplicated byte ${operation} ${operand.known_mask}/${operand.value}`,
  operation,
  operand,
  symbols: { byte: unknown },
  input: ["byte", "byte"],
  fields: { a_low: "byte", a_high: "byte" },
  owner: null,
});

it("matches every actual repeated-byte word input against full old/fresh T rows with independent partial operand bytes", () => {
  const models: Model[] = [];
  for (const operation of ["ASL", "ROL", "LSR", "ROR"] as const)
    models.push(aliasedWordModel(operation));
  for (const operation of ["AND", "ORA", "EOR", "BIT"] as const)
    for (const operand of [
      0, 1, 0x80, 0x100, 0x7f7f, 0x8000, 0x8080, 0xff00, 0xffff, 0x4080, 0xc080,
    ])
      models.push(aliasedWordModel(operation, bits(65535, operand)));
  for (const operation of ["AND", "ORA", "EOR", "BIT"] as const)
    for (const operand of [
      bits(0x7f7f),
      bits(0xfefe),
      bits(0x3f7e),
      bits(0xfffe),
    ])
      models.push({
        ...aliasedWordModel(operation, operand),
        symbols: {
          byte: unknown,
          operandLow: bits(operand.known_mask & 255),
          operandHigh: bits(operand.known_mask >>> 8),
        },
        operandBytes: ["operandLow", "operandHigh"],
      });
  let tuples = 0;
  for (const model of models) tuples += check(model).tuples;
  expect(models).toHaveLength(64);
  expect(tuples).toBe(622592);
  const asl = actualTransition(aliasedWordModel("ASL")),
    rol = actualTransition(aliasedWordModel("ROL")),
    lsr = actualTransition(aliasedWordModel("LSR")),
    ror = actualTransition(aliasedWordModel("ROR")),
    eorDifferent = actualTransition(aliasedWordModel("EOR", bits(65535, 0x80))),
    eorSame = actualTransition(aliasedWordModel("EOR", bits(65535, 0x8080))),
    andSame = actualTransition(aliasedWordModel("AND", bits(65535, 0x8080)));
  for (let old = 0; old < 8; old++) {
    expect(asl[old]).toBe(0x37);
    expect(rol[old]).toBe(old & 1 ? 0x33 : 0x37);
    expect(lsr[old]).toBe(0x07);
    expect(ror[old]).toBe(old & 1 ? 0x30 : 0x07);
    expect(eorDifferent[old]! & (1 << ((old & 1) | 2))).toBe(0);
    expect(eorSame[old]! & (1 << ((old & 1) | 2))).not.toBe(0);
    expect(andSame[old]! & (1 << (old & 1))).toBe(0);
  }
});

it("shares only current duplicate input bits while retaining independent historical N/Z tests, lost-byte bounds and snapshots", () => {
  const ordinary = aliasedWordModel("ASL"),
    joint = {
      ...ordinary,
      owner: owner(false),
      negative: negative(["byte", "byte"]),
      zero: testedZero(["byte", "byte"]),
    },
    models: Model[] = [
      { ...joint, name: "joint word tests on duplicate current A" },
      {
        ...joint,
        name: "historical byte tests on duplicate current word",
        owner: owner(),
        negative: negative(["byte"]),
        zero: testedZero(["byte"]),
      },
      {
        ...joint,
        name: "swapped historical duplicate bytes",
        owner: { ...owner(false), byte_swap: true },
      },
      {
        ...joint,
        name: "split historical duplicate bytes",
        fields: {
          ...ordinary.fields,
          dbr: "byte",
          x_low: "byte",
        },
        owner: {
          register: null,
          width: false,
          origin_state: 7,
          byte_sources: { low: "dbr", high: "x_low" },
          negative: true,
          zero: { known_mask: 65535, value: 0 },
        },
      },
      {
        ...joint,
        name: "same-origin independent N on X",
        symbols: { byte: unknown, other: bits(127) },
        fields: { ...ordinary.fields, x_low: "other" },
        owner: {
          ...owner(false),
          negative: false,
          negative_source: { register: "x", width: true, origin_state: 7 },
        },
        negative: negative(["other"]),
      },
      {
        ...joint,
        name: "independent zero on D and current negative on A",
        symbols: { byte: unknown, other: bits(254), high: zero },
        fields: { ...ordinary.fields, d_low: "other", d_high: "high" },
        owner: {
          ...owner(false),
          register: "d",
          negative: false,
          negative_source: { register: "a", width: true, origin_state: 7 },
        },
        zero: testedZero(["other", "high"]),
      },
      {
        ...joint,
        name: "N-only snapshot does not constrain duplicate current low",
        owner: {
          ...owner(false),
          zero: null,
          value_snapshot: { known_mask: 255, value: 0 },
        },
        zero: undefined,
      },
      {
        ...ordinary,
        name: "BIT-sign snapshot does not constrain duplicate current low",
        owner: {
          ...owner(false),
          negative: false,
          zero: { kind: "bit-test", known_mask: 65535, value: 0x8000 },
          value_snapshot: { known_mask: 255, value: 0 },
        },
        zero: testedZero(["byte", "byte"], 0x8000),
      },
    ];
  for (const mask of [0x80, 0x8080, 0x8081, 0x8001, 1, 0x101])
    models.push({
      ...ordinary,
      name: `historical BIT ${mask} on duplicate current A`,
      owner: {
        ...owner(false),
        negative: false,
        zero: { kind: "bit-test", known_mask: 65535, value: mask },
      },
      zero: testedZero(["byte", "byte"], mask),
    });
  for (const mask of [0x7f7f, 0xfefe, 0x3f7e])
    models.push({
      ...ordinary,
      name: `historical unknown BIT ${mask} on duplicate current A`,
      symbols: {
        byte: unknown,
        oldMaskLow: bits(mask & 255),
        oldMaskHigh: bits(mask >>> 8),
      },
      owner: {
        ...owner(false),
        negative: false,
        zero: { kind: "bit-test", known_mask: mask, value: 0 },
      },
      zero: testedZero(["byte", "byte"], ["oldMaskLow", "oldMaskHigh"]),
    });
  for (const [label, bound, snapshot] of [
    ["unknown", unknown, undefined],
    ["zero", zero, { known_mask: 0xff00, value: 0 }],
    ["nonzero", bits(255, 1), { known_mask: 0xff00, value: 0x100 }],
  ] as const)
    models.push({
      ...ordinary,
      name: `lost historical high ${label} beside duplicate current A`,
      symbols: { byte: unknown, lost: bound },
      fields: { ...ordinary.fields, dbr: "byte" },
      owner: {
        register: null,
        width: false,
        origin_state: 7,
        byte_sources: { low: "dbr", high: null },
        negative: true,
        zero: { known_mask: 65535, value: 0 },
        ...(snapshot === undefined ? {} : { value_snapshot: snapshot }),
      },
      negative: negative(["byte", "lost"]),
      zero: testedZero(["byte", "lost"]),
    });
  let tuples = 0;
  for (const model of models) tuples += check(model).tuples;
  expect(models).toHaveLength(20);
  expect(tuples).toBe(337920);
});

it("does not manufacture current byte identity from equal bounds, source origins or a replaced low byte", () => {
  const models: Model[] = [
    {
      name: "equal raw masks and origins but independent actual word bytes",
      operation: "ASL",
      symbols: { low: bits(127), high: bits(127) },
      input: ["low", "high"],
      fields: { a_low: "low", a_high: "high" },
      owner: null,
    },
    {
      name: "historical duplicate word has replaced current low",
      operation: "ASL",
      symbols: { replacement: zero, byte: unknown },
      input: ["replacement", "byte"],
      fields: { a_low: "replacement", a_high: "byte", x_low: "byte" },
      owner: {
        register: null,
        width: false,
        origin_state: 7,
        byte_sources: { low: "x_low", high: "a_high" },
        negative: true,
        zero: { known_mask: 65535, value: 0 },
      },
      negative: negative(["byte", "byte"]),
      zero: testedZero(["byte", "byte"]),
    },
  ];
  let tuples = 0;
  for (const model of models) {
    const expected = check(model),
      table = expected.table;
    tuples += expected.tuples;
    expect(table[4]! & (1 << 3)).not.toBe(0);
  }
  expect(tuples).toBe(1088);
  // One shared physical bit cannot simultaneously satisfy these two bounds.
  // This is an empty input set, rather than permission to invent a word value.
  expect(
    snesBitOperation("ASL", bits(0x8080, 0x80), bits(65535), 16, {
      tests: {
        known: unknown,
        negative_mask: 0,
        negative_values: 3,
        zero: null,
        equal_input_bytes: true,
      },
      previous_mask: 65535,
    }).flag_transition,
  ).toEqual(Array<number>(16).fill(0));
});

it("selects actual ALU operand ownership before applying A alias proof and ignores high-byte equality for byte arithmetic", () => {
  const aliased = aliasedWordModel("ASL"),
    facts = factsFor(aliased),
    before = structuredClone(facts);
  let tuples = 0;
  for (const [name, program, narrow, input, symbols, expected] of [
    [
      "memory word remains independent of aliased A",
      [0x0e, 0x10, 0],
      false,
      ["memoryLow", "memoryHigh"],
      { memoryLow: unknown, memoryHigh: unknown },
      "memory",
    ],
    [
      "accumulator byte ignores aliased out-of-width high",
      [0x0a],
      true,
      ["byte"],
      { byte: unknown },
      "byte",
    ],
  ] as const) {
    const context = { e: false, m: narrow, x: true, c: false },
      decoded = decodeSnesInstruction(
        (address) => {
          const value = program[address - 0x8000];
          return value === undefined
            ? err("Outside independent ALU specimen")
            : ok({ file_offset: address - 0x8000, value });
        },
        0x8000,
        context,
      );
    if (!decoded.ok) throw new Error(decoded.error.message);
    const actual = snesDataAlu(decoded.value, facts, [unknown, unknown]);
    expect(actual, name).not.toBeNull();
    const expectedTransition = concreteTransition({
        name,
        operation: "ASL",
        symbols,
        input,
        fields: {},
        owner: null,
      }),
      table = expectedTransition.table;
    tuples += expectedTransition.tuples;
    const admitted = snesCurrentFlagSupportMask(facts, context.c);
    expect(
      Array.from({ length: 16 }, (_, row) => row).filter(
        (row) => (admitted & (1 << row)) !== 0,
      ),
    ).toHaveLength(8);
    expect(actual!.flag_transition, name).toEqual(
      table.map((mask, row) => ((admitted & (1 << row)) !== 0 ? mask : 0)),
    );
    expect(table[2]! & (1 << 3), name).not.toBe(0);
    if (expected === "byte")
      expect(
        snesBitOperation("ASL", unknown, bits(255), 8, {
          tests: {
            ...snesValueFlagInputTests(facts, "a", true),
            equal_input_bytes: true,
          },
          previous_mask: 65535,
        }).flag_transition,
      ).toEqual(table);
  }
  expect(tuples).toBe(1052672);
  expect(facts).toEqual(before);
});
