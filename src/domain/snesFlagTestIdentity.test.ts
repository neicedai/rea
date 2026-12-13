import { expect, it } from "vitest";
import {
  initialSnesFlowFacts,
  snesFlowFactsSchema,
  type SnesFlowFacts,
} from "./snesControlFlow.js";
import {
  bindSnesBitTestPredicate,
  bindSnesValuePredicate,
  snesValuePredicateSchema,
  type SnesValuePredicate,
} from "./snesValuePredicate.js";
import {
  SNES_REGISTER_BYTES,
  type SnesRegisterByte,
  type SnesValueRegister,
} from "./snesRegisterByte.js";
import type { SnesBits } from "./snesByteBits.js";
import { snesCurrentFlagSupportMask } from "./snesConditionSupport.js";

type Expression = {
  kind: "negative" | "zero";
  bytes: readonly string[];
  operand?: readonly string[];
};
type Fresh =
  | {
      kind: "ordinary";
      register: SnesValueRegister;
      width: boolean;
      bytes: readonly string[];
    }
  | {
      kind: "bit";
      width: boolean;
      bytes: readonly string[];
      operand: readonly string[];
      bits: SnesBits;
      preserveNegative: boolean;
    };
type Specimen = {
  label: string;
  symbols: Readonly<Record<string, SnesBits>>;
  fields: Readonly<Partial<Record<SnesRegisterByte, string>>>;
  owner: NonNullable<SnesValuePredicate>;
  negative?: Expression;
  zero?: Expression;
  fresh: Fresh;
  equal: number;
};
const equality = { known_mask: 65535 as const, value: 0 as const };
const byte = (known_mask: number, value = 0): SnesBits => ({
  known_mask,
  value,
});
const variable = byte(0x7e),
  sign = byte(0x7f),
  zero = byte(255),
  one = byte(255, 1);
const ordinary = (
  bytes: readonly string[],
  kind: Expression["kind"],
): Expression => ({ kind, bytes });
const bitZero = (
  bytes: readonly string[],
  operand: readonly string[],
): Expression => ({ kind: "zero", bytes, operand });
const source = (
  register: SnesValueRegister,
  width = true,
): Extract<
  NonNullable<SnesValuePredicate>,
  { register: SnesValueRegister }
> => ({
  register,
  width,
  origin_state: 7,
  negative: true,
  zero: equality,
});
const packed = (
  names: readonly string[],
  assignment: Readonly<Record<string, number>>,
) =>
  names.reduce(
    (result, name, index) => result + assignment[name]! * 256 ** index,
    0,
  );
const evaluate = (
  expression: Expression,
  assignment: Readonly<Record<string, number>>,
): boolean => {
  const value = packed(expression.bytes, assignment);
  return expression.kind === "negative"
    ? Boolean(value & (2 ** (expression.bytes.length * 8 - 1)))
    : (expression.operand === undefined
        ? value
        : value & packed(expression.operand, assignment)) === 0;
};
const maskOf = (rows: Iterable<number>) => {
  let mask = 0;
  for (const row of rows) mask |= 1 << row;
  return mask;
};
const valuations = (
  symbols: Specimen["symbols"],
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
    const [name, bits] = entry;
    for (let value = 0; value < 256; value++)
      if ((value & bits.known_mask) === bits.value) {
        assignment[name] = value;
        next(index + 1);
      }
  };
  next(0);
  return count;
};
const oracle = (specimen: Specimen) => {
  let equalN = specimen.negative !== undefined,
    equalZ = specimen.zero !== undefined;
  const oldRows = new Set<number>(),
    freshRows = new Set<number>(),
    result = new Set<number>(),
    written =
      specimen.fresh.kind === "ordinary"
        ? 6
        : specimen.fresh.preserveNegative
          ? 2
          : 14;
  const count = valuations(specimen.symbols, (assignment) => {
    const freshValue = packed(specimen.fresh.bytes, assignment),
      freshOperand =
        specimen.fresh.kind === "bit"
          ? packed(specimen.fresh.operand, assignment)
          : null,
      n = Boolean(
        (freshOperand ?? freshValue) &
        (2 ** (specimen.fresh.bytes.length * 8 - 1)),
      ),
      z =
        (freshOperand === null ? freshValue : freshValue & freshOperand) === 0,
      v =
        freshOperand === null
          ? null
          : Boolean(freshOperand & (specimen.fresh.width ? 64 : 16384));
    for (const carry of [false, true])
      for (const overflow of v === null ? [false, true] : [v])
        freshRows.add(
          Number(carry) + 2 * Number(z) + 4 * Number(n) + 8 * Number(overflow),
        );
    const oldN =
        specimen.negative === undefined
          ? undefined
          : evaluate(specimen.negative, assignment),
      oldZ =
        specimen.zero === undefined
          ? undefined
          : evaluate(specimen.zero, assignment);
    if (oldN !== n) equalN = false;
    if (oldZ !== z) equalZ = false;
    for (const negative of oldN === undefined ? [false, true] : [oldN])
      for (const testedZero of oldZ === undefined ? [false, true] : [oldZ])
      // Independent historical correlations expose each identity separately:
      // C equals !N and V equals Z, including when one old flag is constant.
      {
        const old =
          Number(!negative) +
          2 * Number(testedZero) +
          4 * Number(negative) +
          8 * Number(testedZero);
        oldRows.add(old);
        const fresh =
          Number(!negative) +
          2 * Number(z) +
          4 * Number(n) +
          8 * Number(v ?? testedZero);
        result.add(
          [1, 2, 4, 8].reduce(
            (row, bit) =>
              row + Number(Boolean((written & bit ? fresh : old) & bit)) * bit,
            0,
          ),
        );
      }
  });
  const equal = ((equalN ? 4 : 0) | (equalZ ? 2 : 0)) & written;
  const legacy = new Set<number>();
  for (const old of oldRows)
    for (const fresh of freshRows)
      if (
        [1, 2, 4, 8].every(
          (bit) =>
            !(equal & bit) || Boolean(old & bit) === Boolean(fresh & bit),
        )
      )
        legacy.add(
          [1, 2, 4, 8].reduce(
            (row, bit) =>
              row + Number(Boolean((written & bit ? fresh : old) & bit)) * bit,
            0,
          ),
        );
  return {
    equal,
    oldMask: maskOf(oldRows),
    expected: maskOf(result),
    legacy: maskOf(legacy),
    count,
  };
};
const factsFor = (specimen: Specimen): SnesFlowFacts => {
  const facts = initialSnesFlowFacts(),
    first = new Map<string, SnesRegisterByte>();
  facts.condition_value = snesValuePredicateSchema.parse(specimen.owner);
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
    const symbol = specimen.fields[field];
    if (symbol === undefined) continue;
    const bits = specimen.symbols[symbol]!;
    if (bits.known_mask !== 0)
      facts.register_byte_facts[field] = {
        ...bits,
        origin_state: 0,
        origin_byte: 0,
      };
    const representative = first.get(symbol);
    if (representative === undefined) first.set(symbol, field);
    else (facts.register_aliases ??= {})[field] = representative;
  }
  return facts;
};
const check = (specimen: Specimen) => {
  const expected = oracle(specimen);
  expect(expected.count, specimen.label).toBeGreaterThan(0);
  expect(
    expected.equal,
    `Independent truth-vector equality: ${specimen.label}`,
  ).toBe(specimen.equal);
  const facts = factsFor(specimen),
    before = structuredClone(facts);
  facts.condition_support = { origin_state: 7, allowed_mask: expected.oldMask };
  if (specimen.fresh.kind === "ordinary")
    bindSnesValuePredicate(
      facts,
      specimen.fresh.register,
      specimen.fresh.width,
      19,
      snesCurrentFlagSupportMask(facts, null),
    );
  else
    bindSnesBitTestPredicate(
      facts,
      specimen.fresh.bits,
      specimen.fresh.width,
      19,
      specimen.fresh.preserveNegative,
      snesCurrentFlagSupportMask(facts, null),
    );
  const actual = facts.condition_support?.allowed_mask ?? 0;
  expect(facts.condition_support?.origin_state, specimen.label).toBe(19);
  expect(
    actual & expected.expected,
    `All concrete legal tuples survive: ${specimen.label}`,
  ).toBe(expected.expected);
  expect(
    actual & ~expected.legacy,
    `Original equality precision survives: ${specimen.label}`,
  ).toBe(0);
  expect(facts.register_byte_facts, specimen.label).toEqual(
    before.register_byte_facts,
  );
  expect(facts.register_aliases, specimen.label).toEqual(
    before.register_aliases,
  );
  expect(facts.condition_compare, specimen.label).toBeNull();
  expect(snesFlowFactsSchema.safeParse(facts).success, specimen.label).toBe(
    true,
  );
  return expected.count;
};

it("matches concrete byte aliases without treating equal masks, origins or snapshots as copied identity", () => {
  const cases: Specimen[] = [
    {
      label: "copied byte",
      symbols: { l: variable },
      fields: { a_low: "l", x_low: "l" },
      owner: source("a"),
      negative: ordinary(["l"], "negative"),
      zero: ordinary(["l"], "zero"),
      fresh: { kind: "ordinary", register: "x", width: true, bytes: ["l"] },
      equal: 6,
    },
    {
      label: "equal unknown masks with same producer origin",
      symbols: { l: variable, r: variable },
      fields: { a_low: "l", x_low: "r" },
      owner: { ...source("a"), origin_state: 19, value_snapshot: variable },
      negative: ordinary(["l"], "negative"),
      zero: ordinary(["l"], "zero"),
      fresh: { kind: "ordinary", register: "x", width: true, bytes: ["r"] },
      equal: 0,
    },
    {
      label: "equal concrete constants need no invented aliases",
      symbols: { l: byte(255, 128), r: byte(255, 128) },
      fields: { a_low: "l", x_low: "r" },
      owner: source("a"),
      negative: ordinary(["l"], "negative"),
      zero: ordinary(["l"], "zero"),
      fresh: { kind: "ordinary", register: "x", width: true, bytes: ["r"] },
      equal: 6,
    },
    {
      label: "copied whole word",
      symbols: { l: variable, h: variable },
      fields: { a_low: "l", a_high: "h", x_low: "l", x_high: "h" },
      owner: source("a", false),
      negative: ordinary(["l", "h"], "negative"),
      zero: ordinary(["l", "h"], "zero"),
      fresh: {
        kind: "ordinary",
        register: "x",
        width: false,
        bytes: ["l", "h"],
      },
      equal: 6,
    },
  ];
  expect(cases.reduce((count, specimen) => count + check(specimen), 0)).toBe(
    37,
  );
});

it("compares logical tests across historical widths, swapped bytes and split current carriers", () => {
  const cases: Specimen[] = [
    {
      label: "byte to zero-extended word",
      symbols: { l: variable, z: zero },
      fields: { a_low: "l", x_low: "l", x_high: "z" },
      owner: source("a"),
      negative: ordinary(["l"], "negative"),
      zero: ordinary(["l"], "zero"),
      fresh: {
        kind: "ordinary",
        register: "x",
        width: false,
        bytes: ["l", "z"],
      },
      equal: 2,
    },
    {
      label: "zero-high word to byte",
      symbols: { l: variable, z: zero },
      fields: { a_low: "l", a_high: "z", x_low: "l" },
      owner: source("a", false),
      negative: ordinary(["l", "z"], "negative"),
      zero: ordinary(["l", "z"], "zero"),
      fresh: { kind: "ordinary", register: "x", width: true, bytes: ["l"] },
      equal: 2,
    },
    {
      label: "zero-low word high copied into byte",
      symbols: { l: variable, z: zero },
      fields: { a_low: "z", a_high: "l", x_low: "l" },
      owner: source("a", false),
      negative: ordinary(["z", "l"], "negative"),
      zero: ordinary(["z", "l"], "zero"),
      fresh: { kind: "ordinary", register: "x", width: true, bytes: ["l"] },
      equal: 6,
    },
    {
      label: "word permutation preserves zero only",
      symbols: { l: variable, h: variable },
      fields: { a_low: "h", a_high: "l" },
      owner: { ...source("a", false), byte_swap: true },
      negative: ordinary(["l", "h"], "negative"),
      zero: ordinary(["l", "h"], "zero"),
      fresh: {
        kind: "ordinary",
        register: "a",
        width: false,
        bytes: ["h", "l"],
      },
      equal: 2,
    },
    {
      label: "XBA word old sign becomes tested byte",
      symbols: { l: variable, h: variable },
      fields: { a_low: "h", a_high: "l" },
      owner: { ...source("a", false), byte_swap: true },
      negative: ordinary(["l", "h"], "negative"),
      zero: ordinary(["l", "h"], "zero"),
      fresh: { kind: "ordinary", register: "a", width: true, bytes: ["h"] },
      equal: 4,
    },
    {
      label: "XBA byte tests the other physical byte",
      symbols: { l: variable, h: variable },
      fields: { a_low: "h", a_high: "l" },
      owner: { ...source("a"), byte_swap: true },
      negative: ordinary(["l"], "negative"),
      zero: ordinary(["l"], "zero"),
      fresh: { kind: "ordinary", register: "a", width: true, bytes: ["h"] },
      equal: 0,
    },
    {
      label: "split word rejoins whole register",
      symbols: { l: variable, h: variable },
      fields: { dbr: "l", x_low: "h", y_low: "l", y_high: "h" },
      owner: {
        register: null,
        width: false,
        byte_sources: { low: "dbr", high: "x_low" },
        origin_state: 7,
        negative: true,
        zero: equality,
      },
      negative: ordinary(["l", "h"], "negative"),
      zero: ordinary(["l", "h"], "zero"),
      fresh: {
        kind: "ordinary",
        register: "y",
        width: false,
        bytes: ["l", "h"],
      },
      equal: 6,
    },
    {
      label: "duplicate copied bytes collapse repeated zero terms",
      symbols: { l: variable },
      fields: { a_low: "l", a_high: "l", x_low: "l" },
      owner: source("a", false),
      negative: ordinary(["l", "l"], "negative"),
      zero: ordinary(["l", "l"], "zero"),
      fresh: { kind: "ordinary", register: "x", width: true, bytes: ["l"] },
      equal: 6,
    },
    {
      label: "fixed D width ignores caller byte width",
      symbols: { l: variable, h: variable },
      fields: { a_low: "l", a_high: "h", d_low: "l", d_high: "h" },
      owner: source("a", false),
      negative: ordinary(["l", "h"], "negative"),
      zero: ordinary(["l", "h"], "zero"),
      fresh: {
        kind: "ordinary",
        register: "d",
        width: true,
        bytes: ["l", "h"],
      },
      equal: 6,
    },
  ];
  expect(cases.reduce((count, specimen) => count + check(specimen), 0)).toBe(
    96,
  );
});

it("uses historical lost-byte bounds only for the old expression and never borrows replacement bytes", () => {
  const partial: NonNullable<SnesValuePredicate> = {
    register: null,
    width: false,
    byte_sources: { low: "x_low", high: null },
    origin_state: 7,
    negative: true,
    zero: equality,
  };
  const cases: Specimen[] = [
    {
      label: "lost high snapshot zero preserves only Z",
      symbols: { l: variable, lost: zero },
      fields: { x_low: "l", a_low: "l" },
      owner: { ...partial, value_snapshot: { known_mask: 0xff00, value: 0 } },
      negative: ordinary(["l", "lost"], "negative"),
      zero: ordinary(["l", "lost"], "zero"),
      fresh: { kind: "ordinary", register: "a", width: true, bytes: ["l"] },
      equal: 2,
    },
    {
      label: "lost unknown high can supply sign or nonzero",
      symbols: { l: variable, lost: byte(0) },
      fields: { x_low: "l", a_low: "l" },
      owner: partial,
      negative: ordinary(["l", "lost"], "negative"),
      zero: ordinary(["l", "lost"], "zero"),
      fresh: { kind: "ordinary", register: "a", width: true, bytes: ["l"] },
      equal: 0,
    },
    {
      label: "replacement high matching bounds has independent identity",
      symbols: { l: sign, lost: byte(0), replacement: byte(0) },
      fields: { x_low: "l", a_low: "l", a_high: "replacement" },
      owner: partial,
      negative: ordinary(["l", "lost"], "negative"),
      zero: ordinary(["l", "lost"], "zero"),
      fresh: {
        kind: "ordinary",
        register: "a",
        width: false,
        bytes: ["l", "replacement"],
      },
      equal: 0,
    },
    {
      label: "lost nonzero bounds do not force replacement high",
      symbols: { l: byte(254), lost: one, replacement: byte(254) },
      fields: { x_low: "l", a_low: "l", a_high: "replacement" },
      owner: {
        ...partial,
        value_snapshot: { known_mask: 0xff00, value: 0x100 },
      },
      negative: ordinary(["l", "lost"], "negative"),
      zero: ordinary(["l", "lost"], "zero"),
      fresh: {
        kind: "ordinary",
        register: "a",
        width: false,
        bytes: ["l", "replacement"],
      },
      equal: 4,
    },
  ];
  expect(cases.reduce((count, specimen) => count + check(specimen), 0)).toBe(
    132104,
  );
});

it("compares ordinary and masked Z tests from concrete operands, including independent unknown operand bits", () => {
  const full = byte(255, 255),
    mask = byte(255, 128);
  const cases: Specimen[] = [
    {
      label: "ordinary equals full-mask immediate BIT",
      symbols: { l: variable, m: full },
      fields: { a_low: "l" },
      owner: source("a"),
      negative: ordinary(["l"], "negative"),
      zero: ordinary(["l"], "zero"),
      fresh: {
        kind: "bit",
        width: true,
        bytes: ["l"],
        operand: ["m"],
        bits: full,
        preserveNegative: true,
      },
      equal: 2,
    },
    {
      label: "ordinary equals full-mask memory BIT Z but not operand N",
      symbols: { l: variable, m: full },
      fields: { a_low: "l" },
      owner: source("a"),
      negative: ordinary(["l"], "negative"),
      zero: ordinary(["l"], "zero"),
      fresh: {
        kind: "bit",
        width: true,
        bytes: ["l"],
        operand: ["m"],
        bits: full,
        preserveNegative: false,
      },
      equal: 2,
    },
    {
      label: "omitted unknown A bit changes Z",
      symbols: { l: variable, m: mask },
      fields: { a_low: "l" },
      owner: source("a"),
      negative: ordinary(["l"], "negative"),
      zero: ordinary(["l"], "zero"),
      fresh: {
        kind: "bit",
        width: true,
        bytes: ["l"],
        operand: ["m"],
        bits: mask,
        preserveNegative: true,
      },
      equal: 0,
    },
    {
      label: "same known masked Z through copied A",
      symbols: { l: variable, m: mask },
      fields: { a_low: "l", x_low: "l" },
      owner: {
        ...source("x"),
        negative: false,
        zero: { kind: "bit-test", known_mask: 255, value: 128 },
      },
      zero: bitZero(["l"], ["m"]),
      fresh: {
        kind: "bit",
        width: true,
        bytes: ["l"],
        operand: ["m"],
        bits: mask,
        preserveNegative: true,
      },
      equal: 2,
    },
    {
      label: "matching unknown masks are separate tested operands",
      symbols: { l: sign, oldMask: sign, freshMask: sign },
      fields: { a_low: "l" },
      owner: {
        ...source("a"),
        negative: false,
        zero: { kind: "bit-test", known_mask: 127, value: 0 },
      },
      zero: bitZero(["l"], ["oldMask"]),
      fresh: {
        kind: "bit",
        width: true,
        bytes: ["l"],
        operand: ["freshMask"],
        bits: sign,
        preserveNegative: true,
      },
      equal: 0,
    },
    {
      label: "known zero tested A makes unknown operands harmless",
      symbols: { l: zero, oldMask: sign, freshMask: sign },
      fields: { a_low: "l" },
      owner: {
        ...source("a"),
        negative: false,
        zero: { kind: "bit-test", known_mask: 127, value: 0 },
      },
      zero: bitZero(["l"], ["oldMask"]),
      fresh: {
        kind: "bit",
        width: true,
        bytes: ["l"],
        operand: ["freshMask"],
        bits: sign,
        preserveNegative: true,
      },
      equal: 2,
    },
    {
      label:
        "word full-mask BIT preserves zero through repeated physical alias byte",
      symbols: { l: variable, m: byte(255, 255) },
      fields: { a_low: "l", a_high: "l" },
      owner: source("a", false),
      negative: ordinary(["l", "l"], "negative"),
      zero: ordinary(["l", "l"], "zero"),
      fresh: {
        kind: "bit",
        width: false,
        bytes: ["l", "l"],
        operand: ["m", "m"],
        bits: { known_mask: 65535, value: 65535 },
        preserveNegative: true,
      },
      equal: 2,
    },
  ];
  expect(cases.reduce((count, specimen) => count + check(specimen), 0)).toBe(
    32,
  );
});

it("preserves masked Z equality at every logical byte and word bit when all other A contributions are known zero", () => {
  // Every bit position is tested without enumerating a 16-bit operand product.
  let casesExamined = 0,
    valuationsExamined = 0;
  for (let bit = 0; bit < 16; bit++) {
    const width = bit < 8,
      logical = bit % 8,
      active = byte(255 ^ (1 << logical)),
      operand = { known_mask: 1 << bit, value: 1 << bit },
      symbols = width
        ? { l: active, m: byte(1 << logical, 1 << logical) }
        : {
            l: zero,
            h: active,
            ml: byte(0),
            mh: byte(1 << logical, 1 << logical),
          },
      fields = width ? { a_low: "l" } : { a_low: "l", a_high: "h" },
      bytes = width ? ["l"] : ["l", "h"],
      masks = width ? ["m"] : ["ml", "mh"];
    valuationsExamined += check({
      label: `BIT known tested bit ${bit}, unknown operand bits only meet zero A`,
      symbols,
      fields,
      owner: source("a", width),
      negative: ordinary(bytes, "negative"),
      zero: ordinary(bytes, "zero"),
      fresh: {
        kind: "bit",
        width,
        bytes,
        operand: masks,
        bits: operand,
        preserveNegative: true,
      },
      equal: 2,
    });
    casesExamined++;
  }
  expect({ casesExamined, valuationsExamined }).toEqual({
    casesExamined: 16,
    valuationsExamined: 526336,
  });
});

it("keeps old N and Z owners independent when only one fresh Boolean test matches", () => {
  const owner: NonNullable<SnesValuePredicate> = {
    ...source("a"),
    negative: false,
    zero: { kind: "bit-test", known_mask: 255, value: 128 },
    negative_source: { register: "x", width: true, origin_state: 7 },
  };
  const cases: Specimen[] = [
    {
      label: "fresh ordinary value matches old independent N only",
      symbols: { l: sign, r: sign, m: byte(255, 128) },
      fields: { a_low: "l", x_low: "r", y_low: "r" },
      owner,
      negative: ordinary(["r"], "negative"),
      zero: bitZero(["l"], ["m"]),
      fresh: { kind: "ordinary", register: "y", width: true, bytes: ["r"] },
      equal: 4,
    },
    {
      label: "fresh ordinary value matches old masked Z only",
      symbols: { l: sign, r: sign, m: byte(255, 128) },
      fields: { a_low: "l", x_low: "r", y_low: "l" },
      owner,
      negative: ordinary(["r"], "negative"),
      zero: bitZero(["l"], ["m"]),
      fresh: { kind: "ordinary", register: "y", width: true, bytes: ["l"] },
      equal: 2,
    },
  ];
  expect(cases.reduce((count, specimen) => count + check(specimen), 0)).toBe(8);
});
