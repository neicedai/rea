import { expect, it } from "vitest";
import { snesAddBits, type SnesBits } from "./snesByteBits.js";
import { snesDecimalBits } from "./snesArithmetic.js";
import { snesDataAlu } from "./snesDataAlu.js";
import { applySnesDiscoveryData } from "./snesDiscoveryData.js";
import { initialSnesFlowFacts } from "./snesControlFlow.js";
import { decodeSnesInstruction, type SnesCpuDecodeContext } from "./snesCpu.js";
import {
  snesCurrentFlagSupportMask,
  snesFlagSupportImage,
} from "./snesConditionSupport.js";
import { snesRegisterBits } from "./snesRegisterBits.js";
import { err, ok } from "./result.js";

const bits = (known_mask: number, value = 0): SnesBits => ({
  known_mask,
  value,
});
const unknown = bits(0);
const leftBounds = [
  unknown,
  bits(0x7f7f),
  bits(0x0f0f, 0x0a0a),
  bits(0xf0f0, 0x9090),
  bits(0xff00, 0x8000),
  bits(0x5555, 0x1111),
  bits(65535, 65535),
  bits(0x8080, 0x80),
];
const rightBounds = [
  bits(65535, 0x80),
  bits(65535, 0x8080),
  bits(0xff7f),
  bits(0x3f7e, 0x1000),
  bits(0xfff0, 0x9990),
];
const values = (bound: SnesBits, count: 8 | 16, same = false) => {
  const full = 2 ** count - 1;
  return Array.from(
    { length: count === 16 && same ? 256 : 2 ** count },
    (_, n) => (count === 16 && same ? n * 257 : n),
  ).filter((value) => (value & bound.known_mask) === (bound.value & full));
};

/** Concrete whole-width WDC sequence, independent of the partial-digit DP.
 * Invalid BCD digits take the same corrections. V precedes the last correction.
 */
const concrete = (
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
    const signedA = a >= sign ? a - full - 1 : a,
      signedB = input >= sign ? input - full - 1 : input,
      integer = subtract
        ? a - input - Number(!carry)
        : a + input + Number(carry),
      signedInteger = subtract
        ? signedA - signedB - Number(!carry)
        : signedA + signedB + Number(carry),
      value = integer & full;
    return {
      value,
      carry: subtract ? integer >= 0 : integer > full,
      zero: value === 0,
      negative: Boolean(value & sign),
      overflow: signedInteger < -sign || signedInteger >= sign,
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
    negative: Boolean(value & sign),
    overflow,
  };
};
const selected = (mask: number) =>
  mask === 1 ? false : mask === 2 ? true : null;
const expected = (
  left: readonly number[],
  right: readonly number[],
  carry: boolean | null,
  subtract: boolean,
  decimal: boolean | null,
  count: 8 | 16,
  preserve: { carry?: boolean; overflow?: boolean } = {},
) => {
  const full = 2 ** count - 1;
  let ones = full,
    zeros = full,
    flag_support = 0,
    examined = 0;
  for (const a of left)
    for (const b of right)
      for (const c of carry === null ? [false, true] : [carry])
        for (const d of decimal === null ? [false, true] : [decimal]) {
          const actual = concrete(a, b, c, subtract, d, count),
            result = { ...actual, ...preserve };
          ones &= result.value;
          zeros &= ~result.value;
          flag_support |=
            1 <<
            (Number(result.carry) +
              2 * Number(result.zero) +
              4 * Number(result.negative) +
              8 * Number(result.overflow));
          examined++;
        }
  const possibilities = (bit: number) => {
    let mask = 0;
    for (let row = 0; row < 16; row++)
      if (flag_support & (1 << row)) mask |= 1 << Number(Boolean(row & bit));
    return mask;
  };
  return {
    examined,
    result: {
      bits: {
        known_mask: examined ? (ones | zeros) & full : 0,
        value: examined ? ones & full : 0,
      },
      carry: selected(possibilities(1)),
      conditions: {
        negative: selected(possibilities(4)),
        zero: selected(possibilities(2)),
        overflow: selected(possibilities(8)),
      },
      flag_support,
    },
  };
};

it("matches exact shared physical word bytes, independent operand products and conflicting bounds for binary and decimal arithmetic", () => {
  let models = 0,
    examined = 0,
    empty = 0;
  for (const left of leftBounds)
    for (const right of rightBounds)
      for (const subtract of [false, true])
        for (const carry of [false, true, null])
          for (const decimal of [false, true]) {
            const oracle = expected(
                values(left, 16, true),
                values(right, 16),
                carry,
                subtract,
                decimal,
                16,
              ),
              calculate = decimal ? snesDecimalBits : snesAddBits;
            expect(
              calculate(left, right, carry, subtract, 16, {
                equal_input_bytes: true,
              }),
              JSON.stringify({ left, right, carry, subtract, decimal }),
            ).toEqual(oracle.result);
            models++;
            examined += oracle.examined;
            if (oracle.examined === 0) empty++;
          }
  expect({ models, examined, empty }).toEqual({
    models: 480,
    examined: 177408,
    empty: 60,
  });
});

it("keeps decimal pre-correction V, mode unions and a genuinely discriminating independent-B result set", () => {
  expect(concrete(0x0101, 0x8080, true, true, false, 16)).toEqual({
    value: 0x8081,
    carry: false,
    negative: true,
    zero: false,
    overflow: true,
  });
  expect(concrete(0x0101, 0x8080, true, true, true, 16)).toEqual({
    value: 0x2021,
    carry: false,
    negative: false,
    zero: false,
    overflow: true,
  });
  const input = bits(0x7f7f),
    output = [false, true, null].map(
      (decimal) =>
        expected([0, 0x8080], [0x80], true, true, decimal, 16).result,
    );
  expect(output.map((value) => value.bits)).toEqual([
    bits(0x807f, 0x8000),
    bits(0xe6df, 0x8000),
    bits(0x805f, 0x8000),
  ]);
  expect(
    snesAddBits(input, bits(65535, 0x80), true, true, 16, {
      equal_input_bytes: true,
    }),
  ).toEqual(output[0]);
  expect(
    snesDecimalBits(input, bits(65535, 0x80), true, true, 16, {
      equal_input_bytes: true,
    }),
  ).toEqual(output[1]);
  const actual = snesDecimalBits(input, bits(0xff7f), false, false, 16, {
      equal_input_bytes: true,
    }),
    real = expected([0, 0x8080], [0, 0x80], false, false, true, 16).result,
    wronglySharedOperand = expected(
      [0, 0x8080],
      [0],
      false,
      false,
      true,
      16,
    ).result;
  expect(actual).toEqual(real);
  expect(real.bits).toEqual(bits(0x7e1f));
  expect(real.flag_support).toBe(0x15);
  expect(wronglySharedOperand.bits).toEqual(bits(0x7f7f));
  expect(wronglySharedOperand.flag_support).toBe(0x14);
  // The unrestricted public BMI/V query cannot detect this particular mistake:
  // invalid BCD A=$7a7a plus zero also adjusts to $8080 with N/V set.
  expect(concrete(0x7a7a, 0, false, false, true, 16)).toEqual({
    value: 0x8080,
    carry: false,
    negative: true,
    zero: false,
    overflow: true,
  });
});

it("retains Cartesian inputs without actual proof and ignores high-word identity or bounds for byte arithmetic", () => {
  let models = 0;
  for (const [left, count] of [
    [bits(0x7f7f), 16],
    [bits(0xff00, 0x8000), 16],
    [bits(0x8080, 0x80), 8],
    [bits(0xff00, 0x8000), 8],
  ] as const)
    for (const subtract of [false, true])
      for (const carry of [false, true, null])
        for (const decimal of [false, true]) {
          const right = bits(2 ** count - 1, 0x80),
            oracle = expected(
              values(left, count),
              [0x80],
              carry,
              subtract,
              decimal,
              count,
            ).result,
            calculate = decimal ? snesDecimalBits : snesAddBits;
          expect(calculate(left, right, carry, subtract, count)).toEqual(
            oracle,
          );
          expect(calculate(left, right, carry, subtract, count, {})).toEqual(
            oracle,
          );
          if (count === 8)
            expect(
              calculate(left, right, carry, subtract, count, {
                equal_input_bytes: true,
              }),
            ).toEqual(oracle);
          models++;
        }
  expect(models).toBe(48);
});

type Register = "a" | "x" | "y";
const factsFor = (
  register: Register,
  bound: SnesBits,
  same: boolean,
  otherAClass = false,
) => {
  const facts = initialSnesFlowFacts();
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
  for (const [position, part] of [
    [0, "low"],
    [1, "high"],
  ] as const) {
    const known_mask = (bound.known_mask >>> (8 * position)) & 255;
    if (known_mask !== 0)
      facts.register_byte_facts[`${register}_${part}`] = {
        known_mask,
        value: (bound.value >>> (8 * position)) & known_mask,
        origin_state: 5,
        origin_byte: position,
      };
  }
  if (same)
    facts.register_aliases =
      register === "a"
        ? { a_high: "a_low" }
        : register === "x"
          ? { x_high: "x_low" }
          : { y_high: "y_low" };
  if (otherAClass)
    facts.register_aliases = { ...facts.register_aliases, a_high: "a_low" };
  return facts;
};
const instruction = (
  program: readonly number[],
  context: SnesCpuDecodeContext,
) => {
  const decoded = decodeSnesInstruction(
    (address) => {
      const value = program[address - 0x8000];
      return value === undefined
        ? err("Outside independent arithmetic instruction")
        : ok({ file_offset: address - 0x8000, value });
    },
    0x8000,
    context,
  );
  if (!decoded.ok) throw new Error(decoded.error.message);
  return decoded.value;
};
const wordOf = (parts: readonly SnesBits[], count: 8 | 16): SnesBits => ({
  known_mask:
    parts[0]!.known_mask | (count === 8 ? 0 : parts[1]!.known_mask << 8),
  value: parts[0]!.value | (count === 8 ? 0 : parts[1]!.value << 8),
});
const split = (value: SnesBits): readonly [SnesBits, SnesBits] => [
  bits(value.known_mask & 255, value.value & 255),
  bits(value.known_mask >>> 8, value.value >>> 8),
];

it("uses actual A identity for ADC/SBC result bits and all flags across both widths and unknown C/D", () => {
  let models = 0,
    examined = 0;
  for (const subtract of [false, true])
    for (const carry of [false, true, null])
      for (const decimal of [false, true, null])
        for (const same of [false, true])
          for (const count of [8, 16] as const) {
            const facts = factsFor("a", unknown, same);
            facts.decimal_mode = decimal;
            const before = structuredClone(facts),
              decoded = instruction(
                [subtract ? 0xe9 : 0x69, 0x80, ...(count === 8 ? [] : [0])],
                { e: false, m: count === 8, x: true, c: carry },
              ),
              actual = snesDataAlu(decoded, facts, split(bits(65535, 0x80))),
              oracle = expected(
                values(unknown, count, same),
                [0x80],
                carry,
                subtract,
                decimal,
                count,
              );
            expect(actual).not.toBeNull();
            expect(wordOf(actual!.bits, count)).toEqual(oracle.result.bits);
            expect(actual!.carry).toBe(oracle.result.carry);
            expect(actual!.conditions).toEqual(oracle.result.conditions);
            expect(
              snesFlagSupportImage(65535, 15, actual!.flag_transition),
            ).toBe(oracle.result.flag_support);
            if (count === 8) expect(actual!.bits[1]).toEqual(unknown);
            expect(facts).toEqual(before);
            models++;
            examined += oracle.examined;
          }
  for (const decimal of [true, null]) {
    const facts = factsFor("a", bits(0x7f7f), true);
    facts.decimal_mode = decimal;
    const actual = snesDataAlu(
        instruction([0x6d, 0, 9], { e: false, m: false, x: true, c: false }),
        facts,
        split(bits(0xff7f)),
      ),
      oracle = expected([0, 0x8080], [0, 0x80], false, false, decimal, 16);
    expect(actual).not.toBeNull();
    expect(wordOf(actual!.bits, 16)).toEqual(oracle.result.bits);
    expect(snesFlagSupportImage(65535, 15, actual!.flag_transition)).toBe(0x15);
    models++;
    examined += oracle.examined;
  }
  expect({ models, examined }).toEqual({ models: 74, examined: 2121740 });
});

it("qualifies the actual A/X/Y or memory lhs and preserves unwritten flags for compare and modify producers", () => {
  const cases = [
    {
      name: "CMP A alias",
      code: [0xc9, 0x80, 0],
      register: "a",
      same: true,
      compare: true,
    },
    {
      name: "CPX X alias, A independent",
      code: [0xe0, 0x80, 0],
      register: "x",
      same: true,
      compare: true,
    },
    {
      name: "CPY Y alias, A independent",
      code: [0xc0, 0x80, 0],
      register: "y",
      same: true,
      compare: true,
    },
    {
      name: "CPX independent X cannot borrow A",
      code: [0xe0, 0x80, 0],
      register: "x",
      same: false,
      compare: true,
    },
    {
      name: "CPY independent Y cannot borrow A",
      code: [0xc0, 0x80, 0],
      register: "y",
      same: false,
      compare: true,
    },
    {
      name: "INC A alias ignores D",
      code: [0x1a],
      register: "a",
      same: true,
      compare: false,
    },
    {
      name: "DEC A alias ignores D",
      code: [0x3a],
      register: "a",
      same: true,
      compare: false,
    },
    {
      name: "memory DEC cannot borrow A",
      code: [0xce, 0, 9],
      register: "a",
      same: true,
      compare: false,
    },
  ] as const;
  for (const specimen of cases) {
    const memory = specimen.name.startsWith("memory"),
      subtract = specimen.code[0] !== 0x1a,
      facts = factsFor(
        specimen.register,
        unknown,
        specimen.same,
        specimen.register !== "a" && !specimen.same,
      );
    facts.decimal_mode = true;
    facts.condition_flags = { negative: false, zero: false, overflow: true };
    const before = structuredClone(facts),
      decoded = instruction(specimen.code, {
        e: false,
        m: false,
        x: false,
        c: true,
      }),
      operand = memory ? 1 : specimen.compare ? 0x80 : 1,
      actual = snesDataAlu(decoded, facts, split(bits(65535, operand))),
      oracle = expected(
        memory ? [1] : values(unknown, 16, specimen.same),
        [operand],
        subtract,
        subtract,
        false,
        16,
        specimen.compare ? { overflow: true } : { overflow: true, carry: true },
      ).result;
    expect(actual, specimen.name).not.toBeNull();
    expect(wordOf(actual!.bits, 16), specimen.name).toEqual(oracle.bits);
    expect(actual!.carry, specimen.name).toBe(oracle.carry);
    expect(actual!.conditions, specimen.name).toEqual(oracle.conditions);
    expect(
      snesFlagSupportImage(
        1 << 9,
        specimen.compare ? 7 : 6,
        actual!.flag_transition,
      ),
      specimen.name,
    ).toBe(oracle.flag_support);
    if (memory || (specimen.compare && !specimen.same))
      expect(oracle.flag_support & (1 << 11), specimen.name).not.toBe(0);
    expect(facts).toEqual(before);
  }
});

it("applies index arithmetic to its real register bytes, keeps C/V and admits independent or increment zero controls", () => {
  const unexpected = () => {
      throw new Error("Index arithmetic cannot touch data memory");
    },
    memory: Parameters<typeof applySnesDiscoveryData>[2] = {
      read: unexpected,
      write: unexpected,
      copy: unexpected,
      unknownWrite: unexpected,
      writeUnlocatedBank: unexpected,
      invalidate: unexpected,
      knownByte: unexpected,
    };
  let models = 0;
  for (const register of ["x", "y"] as const)
    for (const subtract of [false, true])
      for (const count of [8, 16] as const)
        for (const same of count === 8 ? [false] : [false, true]) {
          const facts = factsFor(register, unknown, same, !same);
          facts.decimal_mode = true;
          facts.condition_flags = {
            negative: false,
            zero: false,
            overflow: true,
          };
          const opcode =
              register === "x"
                ? subtract
                  ? 0xca
                  : 0xe8
                : subtract
                  ? 0x88
                  : 0xc8,
            decoded = instruction([opcode], {
              e: false,
              m: false,
              x: count === 8,
              c: true,
            }),
            actual = applySnesDiscoveryData(decoded, facts, memory, 37),
            oracle = expected(
              values(unknown, count, same),
              [1],
              subtract,
              subtract,
              false,
              count,
              { carry: true, overflow: true },
            ).result,
            output = [
              snesRegisterBits(
                actual.facts,
                `${register}_low`,
                decoded.context_after,
              ),
              snesRegisterBits(
                actual.facts,
                `${register}_high`,
                decoded.context_after,
              ),
            ];
          expect(wordOf(output, count)).toEqual(oracle.bits);
          expect(actual.carry).toBe(true);
          expect(actual.facts.condition_flags).toEqual(oracle.conditions);
          expect(snesCurrentFlagSupportMask(actual.facts, actual.carry)).toBe(
            oracle.flag_support,
          );
          if (same && subtract) expect(oracle.conditions.zero).toBe(false);
          else expect(oracle.flag_support & (1 << 11)).not.toBe(0);
          models++;
        }
  expect(models).toBe(12);
});
