import { expect, it } from "vitest";
import {
  constrainSnesConditionSupport,
  snesFlagSupportForBits,
  snesFlagSupportImage,
  snesFlagSupportForFlags,
  snesBitOperation,
  snesConditionSupportKey,
  snesConditionSupportSchema,
  snesIndependentFlagTransition,
} from "./snesConditionSupport.js";
import {
  initialSnesFlowFacts,
  snesFlowFactsKey,
  snesFlowFactsSchema,
  snesFlowValueProvenanceKey,
  type SnesFlowFacts,
} from "./snesControlFlow.js";
import { snesValueContinuation } from "./snesRegisterBits.js";
import { decodeSnesInstruction, type SnesCpuDecodeContext } from "./snesCpu.js";
import { snesBranchCondition } from "./snesConditionFlags.js";
import {
  restoreSnesStatusPredicates,
  snesStatusAfterInstruction,
} from "./snesStatus.js";
import {
  discoverSnesCode,
  type SnesDiscoveryRoot,
} from "./snesCodeDiscoveryDerivation.js";
import {
  snesCodeDiscoverySchema,
  type SnesCodeDiscovery,
} from "./snesCodeDiscovery.js";
import { snesValuePredicateSchema } from "./snesValuePredicate.js";
import { snesComparePredicateSchema } from "./snesComparePredicate.js";
import { err, ok } from "./result.js";
import type { SnesBits } from "./snesByteBits.js";
import { snesAddBits } from "./snesByteBits.js";
import { snesDecimalBits } from "./snesArithmetic.js";

const mode = { e: false, m: true, x: true, c: null };
const choices = [null, false, true] as const;
const concreteRows = (bits: SnesBits, width: boolean) => {
  const rows = new Set<number>(),
    full = width ? 255 : 65535,
    sign = width ? 128 : 32768;
  for (let result = 0; result <= full; result++)
    if ((result & bits.known_mask & full) === (bits.value & full))
      rows.add((result & sign ? 2 : 0) + Number(result === 0));
  return [...rows];
};
const allRows = Array.from({ length: 16 }, (_, row) => row);
const maskOf = (rows: readonly number[]) =>
  rows.reduce((mask, row) => mask | (1 << row), 0);
const equalTransition = (produced: number, equal: number) =>
  allRows.map((old) =>
    maskOf(
      allRows.filter(
        (fresh) =>
          (produced & (1 << fresh)) !== 0 && (old & equal) === (fresh & equal),
      ),
    ),
  );
// Independent tuple enumeration: an ordinary result writes N/Z, leaving C/V free.
const liftNz = (mask: number) =>
  maskOf(
    allRows.filter((row) =>
      Boolean(
        mask & (1 << (Number(Boolean(row & 4)) * 2 + Number(Boolean(row & 2)))),
      ),
    ),
  );
const ordinary = (mask: number, origin_state = 7) => ({
  origin_state,
  allowed_mask: liftNz(mask),
});
type Flags = {
  negative: boolean | null;
  zero: boolean | null;
  overflow: boolean | null;
  carry: boolean | null;
};
const matchingRows = (flags: Flags) =>
  allRows.filter(
    (row) =>
      (flags.carry === null || Boolean(row & 1) === flags.carry) &&
      (flags.zero === null || Boolean(row & 2) === flags.zero) &&
      (flags.negative === null || Boolean(row & 4) === flags.negative) &&
      (flags.overflow === null || Boolean(row & 8) === flags.overflow),
  );
const expectedClosure = (selected: number) => {
  const rows = allRows.filter((row) => (selected & (1 << row)) !== 0);
  if (rows.length === 0) return undefined;
  const field = (bit: number) => {
    const choices = new Set(rows.map((row) => Boolean(row & bit)));
    return choices.size === 1 ? Boolean(rows[0]! & bit) : null;
  };
  const flags: Flags = {
    carry: field(1),
    zero: field(2),
    negative: field(4),
    overflow: field(8),
  };
  return { flags, retained: maskOf(matchingRows(flags)) !== selected };
};
const assertSupportClosure = (
  support: number,
  flags: Flags,
  expected: ReturnType<typeof expectedClosure>,
  witness: { origin: number; label: string },
) => {
  const actual = constrainSnesConditionSupport(
    { origin_state: witness.origin, allowed_mask: support },
    flags,
  );
  if (expected === undefined) {
    if (actual.possible)
      throw new Error(`Admitted impossible tuple ${witness.label}`);
    return false;
  }
  const selected = support & maskOf(matchingRows(flags));
  if (
    !actual.possible ||
    actual.flags.negative !== expected.flags.negative ||
    actual.flags.zero !== expected.flags.zero ||
    actual.flags.overflow !== expected.flags.overflow ||
    actual.carry !== expected.flags.carry ||
    actual.support?.allowed_mask !==
      (expected.retained ? selected : undefined) ||
    actual.support?.origin_state !==
      (expected.retained ? witness.origin : undefined)
  )
    throw new Error(
      `Wrong tuple closure ${witness.label}: ${JSON.stringify({ actual, expected, selected })}`,
    );
  return true;
};
const assertClosure = (
  rows: readonly number[],
  negative: boolean | null,
  zero: boolean | null,
  origin: number,
  label: string,
) => {
  const support = liftNz(maskOf(rows)),
    flags = { negative, zero, overflow: true, carry: null },
    selected = support & maskOf(matchingRows(flags));
  return assertSupportClosure(support, flags, expectedClosure(selected), {
    origin,
    label,
  });
};
const statusInstruction = (
  program: readonly number[],
  context: SnesCpuDecodeContext = mode,
) => {
  const result = decodeSnesInstruction(
    (address) =>
      program[address - 0x8000] === undefined
        ? err("Outside status instruction")
        : ok({ value: program[address - 0x8000]!, file_offset: address }),
    0x8000,
    context,
  );
  if (!result.ok) throw result.error;
  return result.value;
};
const applyStatus = (program: readonly number[], before: SnesFlowFacts) => {
  const instruction = statusInstruction(program);
  return snesValueContinuation(
    { ...before, ...snesStatusAfterInstruction(instruction, before, 9) },
    instruction.context_after,
  );
};
const run = async (
  program: readonly number[],
  root: Partial<SnesDiscoveryRoot> = {},
  pieces: readonly (readonly [number, readonly number[]])[] = [],
) => {
  const bytes = new Map<number, number>();
  for (const [address, code] of [[0x8000, program] as const, ...pieces])
    code.forEach((value, offset) => bytes.set(address + offset, value));
  return snesCodeDiscoverySchema.parse(
    await discoverSnesCode(
      (address) => {
        const value = bytes.get(address);
        return value === undefined
          ? err("Outside authored source")
          : ok({ value, file_offset: address });
      },
      [
        {
          address: 0x8000,
          entry_source: "caller",
          context: { ...mode, c: false },
          stack_pointer: 0x1ff0,
          direct_page: 0,
          data_bank: 0,
          decimal_mode: false,
          ...root,
        },
      ],
      { maxWorkItems: 100 },
    ),
  );
};
const decoded = (graph: SnesCodeDiscovery, mnemonic: string) => {
  const state = graph.states.find(
    (state) =>
      state.status === "decoded" && state.instruction.mnemonic === mnemonic,
  );
  if (state?.status !== "decoded") throw new Error(`Missing ${mnemonic}`);
  return state;
};

it("matches all 65535 nonempty tuple supports and 81 nullable C/N/Z/V choices against independent finite sets", () => {
  const canonical = Array.from({ length: 65536 }, (_, mask) =>
      expectedClosure(mask),
    ),
    inputs: { flags: Flags; mask: number }[] = [];
  for (const carry of choices)
    for (const zero of choices)
      for (const negative of choices)
        for (const overflow of choices) {
          const flags = { carry, zero, negative, overflow };
          expect(snesFlagSupportForFlags(flags)).toBe(
            maskOf(matchingRows(flags)),
          );
          inputs.push({ flags, mask: maskOf(matchingRows(flags)) });
        }
  let possible = 0,
    retained = 0,
    collapsed = 0;
  for (let support = 1; support <= 65535; support++)
    for (const input of inputs) {
      const selected = support & input.mask,
        expected = canonical[selected],
        actual = constrainSnesConditionSupport(
          { origin_state: 7, allowed_mask: support },
          input.flags,
        );
      if (expected === undefined) {
        if (actual.possible)
          throw new Error(`Admitted empty support ${support}/${input.mask}`);
        continue;
      }
      possible++;
      if (expected.retained) retained++;
      else collapsed++;
      if (
        !actual.possible ||
        actual.flags.negative !== expected.flags.negative ||
        actual.flags.zero !== expected.flags.zero ||
        actual.flags.overflow !== expected.flags.overflow ||
        actual.carry !== expected.flags.carry ||
        actual.support?.allowed_mask !==
          (expected.retained ? selected : undefined) ||
        actual.support?.origin_state !== (expected.retained ? 7 : undefined)
      )
        throw new Error(
          `Wrong closure ${support}/${input.mask}: ${JSON.stringify({ actual, expected })}`,
        );
    }
  expect({
    cases: 65535 * inputs.length,
    possible,
    impossible: 65535 * inputs.length - possible,
    retained,
    collapsed,
  }).toEqual({
    cases: 5308335,
    possible: 4159487,
    impossible: 1148848,
    retained: 1122222,
    collapsed: 3037265,
  });
}, 30_000);

it("computes the image of every concrete tuple and flag-write set without filtering overwritten flags", () => {
  let examined = 0;
  for (let written = 0; written < 16; written++)
    for (const old of allRows)
      for (const produced of allRows) {
        const source = {
            carry: Boolean(old & 1),
            zero: Boolean(old & 2),
            negative: Boolean(old & 4),
            overflow: Boolean(old & 8),
          },
          replacement = {
            carry: Boolean(produced & 1),
            zero: Boolean(produced & 2),
            negative: Boolean(produced & 4),
            overflow: Boolean(produced & 8),
          },
          final = { ...source };
        for (const [name, bit] of [
          ["carry", 1],
          ["zero", 2],
          ["negative", 4],
          ["overflow", 8],
        ] as const)
          if (written & bit) final[name] = replacement[name];
        const row =
          Number(final.carry) +
          2 * Number(final.zero) +
          4 * Number(final.negative) +
          8 * Number(final.overflow);
        expect(
          snesFlagSupportImage(
            1 << old,
            written,
            snesIndependentFlagTransition(1 << produced),
          ),
        ).toBe(1 << row);
        examined++;
      }
  expect(examined).toBe(4096);
  const arithmetic = maskOf([4, 9, 11]);
  for (const [written, produced, expected] of [
    [6, maskOf([0, 1, 8, 9]), [0, 9]],
    [8, maskOf(allRows.filter((row) => !(row & 8))), [1, 3, 4]],
    [1, maskOf(allRows.filter((row) => !(row & 1))), [4, 8, 10]],
    [4, maskOf(allRows.filter((row) => Boolean(row & 4))), [4, 13, 15]],
    [2, maskOf(allRows.filter((row) => Boolean(row & 2))), [6, 11]],
  ] as const)
    expect(
      snesFlagSupportImage(
        arithmetic,
        written,
        snesIndependentFlagTransition(produced),
      ),
    ).toBe(maskOf(expected));
});

it("joins every concrete old/fresh row on each claimed equal subset of the written flags", () => {
  let examined = 0,
    rejected = 0;
  for (let written = 0; written < 16; written++)
    for (let equal = 0; equal < 16; equal++) {
      if ((equal & written) !== equal) continue;
      for (const old of allRows)
        for (const fresh of allRows) {
          const previous = [1, 2, 4, 8].map((bit) => Boolean(old & bit)),
            replacement = [1, 2, 4, 8].map((bit) => Boolean(fresh & bit)),
            compatible = [1, 2, 4, 8].every(
              (bit, index) =>
                !(equal & bit) || previous[index] === replacement[index],
            );
          let expected = 0;
          if (compatible) {
            const result = previous.map((value, index) =>
              written & (1 << index) ? replacement[index]! : value,
            );
            expected =
              1 <<
              result.reduce(
                (row, value, index) => row + Number(value) * 2 ** index,
                0,
              );
          } else rejected++;
          expect(
            snesFlagSupportImage(
              1 << old,
              written,
              equalTransition(1 << fresh, equal),
            ),
            `${old}/${fresh}/written${written}/equal${equal}`,
          ).toBe(expected);
          examined++;
        }
    }
  expect({ examined, rejected }).toEqual({ examined: 20736, rejected: 10736 });

  const old = maskOf([4, 9, 11]),
    ordinaryResult = maskOf([0, 1, 2, 3, 4, 5, 8, 9, 10, 11, 12, 13]);
  // Joining the equal N excludes fresh Z=true on the old N=true row. Simply
  // deleting N from the write set would incorrectly add row 6 (N=true,Z=true).
  expect(snesFlagSupportImage(old, 6, equalTransition(ordinaryResult, 4))).toBe(
    maskOf([4, 9, 11]),
  );
  expect(
    snesFlagSupportImage(old, 2, snesIndependentFlagTransition(ordinaryResult)),
  ).toBe(maskOf([4, 6, 9, 11]));
  // The mirrored Z-only join must reject fresh N=true when old Z=true.
  expect(snesFlagSupportImage(old, 6, equalTransition(ordinaryResult, 2))).toBe(
    maskOf([0, 4, 9, 11, 13]),
  );
  expect(
    snesFlagSupportImage(old, 4, snesIndependentFlagTransition(ordinaryResult)),
  ).toBe(maskOf([0, 4, 9, 11, 13, 15]));
  expect(snesFlagSupportImage(old, 6, equalTransition(ordinaryResult, 6))).toBe(
    old,
  );
});

it("retains independently enumerated binary and decimal joint result supports across byte and word sign boundaries", () => {
  // These literal row sets were independently enumerated with full-width integer
  // arithmetic/WDC correction, separately from production bit/nibble transitions.
  const profiles = [
    [false, false, false, [4, 9, 11]],
    [false, false, true, [3, 4, 5, 9]],
    [false, true, false, [0, 1, 3, 4, 12]],
    [false, true, true, [1, 3, 12]],
    [true, false, false, [1, 3, 4, 5, 9, 13]],
    [true, false, true, [1, 3, 4, 5, 9, 13]],
    [true, true, false, [0, 1, 3, 4, 8, 12]],
    [true, true, true, [1, 3, 8, 12]],
  ] as const;
  for (const width of [8, 16] as const)
    for (const [decimal, subtract, carry, rows] of profiles) {
      const actual = (decimal ? snesDecimalBits : snesAddBits)(
        { known_mask: 0, value: 0 },
        { known_mask: 2 ** width - 1, value: 2 ** (width - 1) },
        carry,
        subtract,
        width,
      );
      expect(
        actual.flag_support,
        `${width}/${decimal}/${subtract}/${carry}`,
      ).toBe(maskOf(rows));
    }
  for (const [decimal, subtract, rows] of [
    [false, false, [0, 1, 2, 3, 4, 5, 9, 11, 12]],
    [false, true, [0, 1, 2, 3, 4, 5, 9, 11, 12]],
    [true, false, [0, 1, 2, 3, 4, 5, 9, 11, 12, 13]],
    [true, true, [0, 1, 2, 3, 4, 5, 8, 9, 11, 12]],
  ] as const)
    expect(
      (decimal ? snesDecimalBits : snesAddBits)(
        { known_mask: 0, value: 0 },
        { known_mask: 0, value: 0 },
        null,
        subtract,
        8,
      ).flag_support,
    ).toBe(maskOf(rows));
});

it("projects BIT sign, overflow and tested-A zero from the same independently enumerated operand", () => {
  const inputs: SnesBits[] = [
    { known_mask: 255, value: 0 },
    { known_mask: 255, value: 0x80 },
    { known_mask: 255, value: 0xc0 },
    { known_mask: 0, value: 0 },
    { known_mask: 0x3f, value: 0 },
    { known_mask: 0xf0, value: 0x80 },
  ];
  const values = (bits: SnesBits) =>
    Array.from({ length: 256 }, (_, value) => value).filter(
      (value) => (value & bits.known_mask) === bits.value,
    );
  for (const a of inputs)
    for (const operand of inputs) {
      let expected = 0;
      for (const tested of values(a))
        for (const data of values(operand)) {
          const row =
            2 * Number((tested & data) === 0) +
            4 * Number(Boolean(data & 0x80)) +
            8 * Number(Boolean(data & 0x40));
          expected |= (1 << row) | (1 << (row + 1));
        }
      expect(
        snesBitOperation("BIT", a, operand, 8, {
          tests: {
            known: { known_mask: 0, value: 0 },
            negative_mask: 0,
            negative_values: 3,
            zero: null,
          },
          previous_mask: 65535,
        }).flag_transition.reduce((mask, row) => mask | row, 0),
      ).toBe(expected);
    }
  expect(
    snesBitOperation(
      "BIT",
      { known_mask: 255, value: 0 },
      { known_mask: 0, value: 0 },
      8,
      {
        tests: {
          known: { known_mask: 0, value: 0 },
          negative_mask: 0,
          negative_values: 3,
          zero: null,
        },
        previous_mask: 65535,
      },
    ).flag_transition.reduce((mask, row) => mask | row, 0),
  ).toBe(maskOf([2, 3, 6, 7, 10, 11, 14, 15]));
});

it("matches every byte bit product and all nine nullable flag choices against concrete results", () => {
  const counts: Record<number, number> = {};
  let products = 0,
    cases = 0,
    possible = 0;
  for (let mask = 0; mask < 256; mask++)
    for (let value = mask; ; value = (value - 1) & mask) {
      const bits = { known_mask: mask, value },
        rows = concreteRows(bits, true),
        support = rows.reduce((m, row) => m | (1 << row), 0),
        actual = snesFlagSupportForBits(bits, true);
      if (actual !== liftNz(support))
        throw new Error(
          `Wrong byte support ${JSON.stringify({ bits, actual, support })}`,
        );
      counts[support] = (counts[support] ?? 0) + 1;
      for (const negative of choices)
        for (const zero of choices) {
          if (
            assertClosure(
              rows,
              negative,
              zero,
              7,
              `${mask}/${value}/${negative}/${zero}`,
            )
          )
            possible++;
          cases++;
        }
      products++;
      if (value === 0) break;
    }
  expect({ products, cases, possible, impossible: cases - possible }).toEqual({
    products: 6561,
    cases: 59049,
    possible: 31127,
    impossible: 27922,
  });
  expect(counts).toEqual({
    1: 2059,
    2: 1,
    3: 127,
    4: 2187,
    5: 2059,
    6: 1,
    7: 127,
  });
});

it("projects representative word products independently at every nonsign bit and honors only producer width", () => {
  const products: SnesBits[] = [
    { known_mask: 65535, value: 1 },
    { known_mask: 65535, value: 0 },
    { known_mask: 32768, value: 0 },
    { known_mask: 32768, value: 32768 },
    { known_mask: 1, value: 1 },
    { known_mask: 32767, value: 0 },
    { known_mask: 0, value: 0 },
  ];
  for (let position = 0; position < 15; position++) {
    const bit = 1 << position;
    products.push(
      { known_mask: 0x8000 | bit, value: bit },
      { known_mask: bit, value: bit },
      { known_mask: 65535 ^ bit, value: 0 },
      { known_mask: 32767 ^ bit, value: 0 },
    );
  }
  let cases = 0;
  for (const bits of products) {
    const rows = concreteRows(bits, false),
      support = rows.reduce((mask, row) => mask | (1 << row), 0);
    expect(snesFlagSupportForBits(bits, false)).toBe(liftNz(support));
    for (const negative of choices)
      for (const zero of choices) {
        assertClosure(rows, negative, zero, 11, JSON.stringify(bits));
        cases++;
      }
  }
  expect({ products: products.length, cases }).toEqual({
    products: 67,
    cases: 603,
  });
  const hiddenHigh = { known_mask: 65535, value: 0x8000 };
  expect(snesFlagSupportForBits(hiddenHigh, true)).toBe(liftNz(2));
  expect(snesFlagSupportForBits(hiddenHigh, false)).toBe(liftNz(4));
});

it("materializes mask6 branch consequences while mask7 admits positive nonzero and neither changes current values or modes", () => {
  for (const allowed_mask of [6, 7]) {
    const f: SnesFlowFacts = {
      ...initialSnesFlowFacts(),
      a_low: 0x40,
      a_high: 0x40,
      x_value: 0x40,
      y_value: 0x20,
      d_value: 0x1234,
      dbr_value: 0x40,
      condition_support: ordinary(allowed_mask),
      condition_flags: { negative: false, zero: null, overflow: true },
    };
    const before = structuredClone(f),
      context = { ...mode, m: null, x: null },
      bpl = snesValueContinuation(f, context);
    expect(bpl.possible).toBe(true);
    expect(bpl.context).toEqual(context);
    expect(bpl.facts.condition_flags).toEqual({
      negative: false,
      zero: allowed_mask === 6 ? true : null,
      overflow: true,
    });
    expect(bpl.facts.condition_support).toBe(undefined);
    for (const field of [
      "a_low",
      "a_high",
      "x_value",
      "y_value",
      "d_value",
      "dbr_value",
    ] as const)
      expect(bpl.facts[field]).toBe(before[field]);
    expect(bpl.facts.condition_value).toBe(null);
    expect(bpl.facts.register_aliases).toBe(undefined);
    expect(bpl.facts.register_continuity).toBe(undefined);
    expect(bpl.facts.frame_index).toBe(null);
    expect(bpl.facts.stack_height).toBe(0);
    const bne = snesBranchCondition(
      statusInstruction([0xd0, 0], bpl.context),
      bpl.facts,
      true,
    );
    expect(bne.admitted).toBe(allowed_mask === 7);
    expect(f).toEqual(before);
  }
  const closed = constrainSnesConditionSupport(ordinary(6), {
    negative: false,
    zero: false,
    overflow: null,
    carry: null,
  });
  expect(closed.possible).toBe(false);
});

it("retires independently overwritten pairs without deleting already materialized unmodified scalar facts", () => {
  for (const [selected, opcode, operand] of [
    [{ negative: false, zero: null, overflow: null }, 0xe2, 0x80],
    [{ negative: null, zero: false, overflow: null }, 0xe2, 2],
  ] as const) {
    const f: SnesFlowFacts = {
      ...initialSnesFlowFacts(),
      condition_support: ordinary(6),
      condition_flags: selected,
    };
    const closed = snesValueContinuation(f, mode);
    expect(closed.possible).toBe(true);
    const after = applyStatus([opcode, operand], closed.facts).facts;
    expect(after.condition_flags).toEqual({
      negative: true,
      zero: true,
      overflow: null,
    });
    expect(after.condition_support).toBe(undefined);
  }
  for (const [opcode, operand, negative, zero] of [
    [0xe2, 0x80, true, null],
    [0xe2, 2, null, true],
    [0xc2, 0x80, false, null],
    [0xc2, 2, null, false],
  ] as const) {
    const f = {
      ...initialSnesFlowFacts(),
      condition_support: ordinary(6),
    };
    const after = applyStatus([opcode, operand], f).facts;
    expect(after.condition_support).toBe(undefined);
    expect(after.condition_flags).toMatchObject({ negative, zero });
  }
  for (const program of [
    [0xb8],
    [0x18],
    [0x38],
    [0x58],
    [0x78],
    [0xd8],
    [0xf8],
    [0xc2, 0x10],
    [0xe2, 0x20],
  ]) {
    const relation = ordinary(6),
      f = { ...initialSnesFlowFacts(), condition_support: relation },
      after = applyStatus(program, f).facts,
      nz = new Set(
        allRows
          .filter((row) =>
            Boolean(after.condition_support!.allowed_mask & (1 << row)),
          )
          .map(
            (row) => Number(Boolean(row & 4)) * 2 + Number(Boolean(row & 2)),
          ),
      );
    expect([...nz].sort()).toEqual([1, 2]);
    if (![0xb8, 0x18, 0x38].includes(program[0]!))
      expect(after.condition_support).toEqual(relation);
  }
});

it("keeps relation semantics in flow keys and producer witnesses only in provenance keys", () => {
  const first = ordinary(6),
    same = ordinary(6, 8),
    wider = ordinary(7),
    f = { ...initialSnesFlowFacts(), condition_support: first };
  expect(snesConditionSupportKey(first)).toEqual(snesConditionSupportKey(same));
  expect(snesConditionSupportKey(first, true)).not.toEqual(
    snesConditionSupportKey(same, true),
  );
  expect(snesConditionSupportKey(first)).not.toEqual(
    snesConditionSupportKey(wider),
  );
  expect(snesFlowFactsKey(f)).toBe(
    snesFlowFactsKey({ ...f, condition_support: same }),
  );
  expect(snesFlowFactsKey(f)).not.toBe(
    snesFlowFactsKey({ ...f, condition_support: wider }),
  );
  expect(snesFlowFactsKey(f)).not.toBe(
    snesFlowFactsKey(initialSnesFlowFacts()),
  );
  expect(snesFlowValueProvenanceKey(f)).not.toBe(
    snesFlowValueProvenanceKey({ ...f, condition_support: same }),
  );
});

it("keeps a strict flag-only schema and permits arbitrary caller/raw scalar N1/Z1 without a producer relation", () => {
  for (let allowed_mask = 1; allowed_mask <= 65535; allowed_mask++)
    expect(
      snesConditionSupportSchema.safeParse({ origin_state: 7, allowed_mask })
        .success,
    ).toBe(true);
  for (const edit of [
    { allowed_mask: 0 },
    { allowed_mask: 65536 },
    { allowed_mask: -1 },
    { allowed_mask: 1.5 },
    { allowed_mask: "6" },
    { origin_state: -1 },
    { origin_state: 1.5 },
    { origin_state: "7" },
    { register: "a" },
    { byte_sources: { low: null, high: null } },
    { value_snapshot: { known_mask: 255, value: 0 } },
    { width: true },
    { frame_index: 0 },
    { register_continuity: {} },
  ])
    expect(
      snesConditionSupportSchema.safeParse({
        origin_state: 7,
        allowed_mask: 6,
        ...edit,
      }).success,
    ).toBe(false);
  for (const value of [
    null,
    undefined,
    { allowed_mask: 6 },
    { origin_state: 7 },
  ])
    expect(snesConditionSupportSchema.safeParse(value).success).toBe(false);
  const initial = initialSnesFlowFacts();
  expect(initial.condition_support).toBe(undefined);
  expect(snesFlowFactsSchema.safeParse(initial).success).toBe(true);
  expect(
    snesFlowFactsSchema.safeParse({ ...initial, condition_support: null })
      .success,
  ).toBe(false);
  for (const negative of choices)
    for (const zero of choices) {
      const flags = { negative, zero, overflow: true };
      for (const carry of choices)
        expect(
          constrainSnesConditionSupport(undefined, { ...flags, carry }),
        ).toEqual({
          possible: true,
          flags,
          carry,
          support: undefined,
        });
    }
  expect(
    snesValuePredicateSchema.safeParse({
      register: null,
      width: false,
      origin_state: 7,
      byte_sources: { low: null, high: null },
      negative: true,
      zero: { known_mask: 65535, value: 0 },
    }).success,
  ).toBe(false);
  expect(
    snesComparePredicateSchema.safeParse({
      register: null,
      width: false,
      origin_state: 7,
      byte_sources: { low: null, high: null },
      operand: { known_mask: 255, value: 0 },
      active_flags: { negative: true, zero: true, carry: true },
    }).success,
  ).toBe(false);
});

it("restores flag-only facts from owned status without requiring or inventing any current value identity", () => {
  const relation = { origin_state: 7, allowed_mask: maskOf([4, 9, 11]) },
    saved = {
      condition_value: null,
      condition_compare: null,
      condition_support: relation,
    };
  expect(restoreSnesStatusPredicates(saved, {}, 9).condition_support).toEqual(
    relation,
  );
  for (const status of [null, undefined])
    expect(
      restoreSnesStatusPredicates(saved, {}, status).condition_support,
    ).toBe(undefined);
  expect(restoreSnesStatusPredicates(undefined, {}, 9).condition_support).toBe(
    undefined,
  );
  expect(
    restoreSnesStatusPredicates(
      { condition_value: null, condition_compare: null },
      {},
      9,
    ).condition_support,
  ).toBe(undefined);
});

it("captures mask6/7 from real results and restores original P after every original accumulator byte is replaced", async () => {
  for (const [program, allowed_mask, replacement] of [
    [[0xaf, 0x40, 0x21, 0, 0x29, 0x80, 8, 0xa9, 0x40, 0x28, 0xdb], 6, 0x40],
    [
      [
        0xc2, 0x20, 0xaf, 0x40, 0x21, 0, 0x29, 0, 0x80, 8, 0xa9, 0x40, 0x40,
        0x28, 0xdb,
      ],
      6,
      0x4040,
    ],
    [
      [
        0xc2, 0x20, 0xaf, 0x40, 0x21, 0, 0x29, 0x80, 0x80, 8, 0xa9, 0x40, 0x40,
        0x28, 0xdb,
      ],
      7,
      0x4040,
    ],
  ] as const) {
    const graph = await run(program),
      producer = decoded(graph, "AND"),
      pull = decoded(graph, "PLP");
    expect(producer.facts_after.condition_support).toEqual({
      origin_state: producer.index,
      allowed_mask: liftNz(allowed_mask) & 0x5555,
    });
    expect(pull.facts_after.condition_support).toEqual({
      origin_state: producer.index,
      allowed_mask: liftNz(allowed_mask) & 0x5555,
    });
    expect(pull.facts_after.condition_value).toBe(null);
    expect(pull.facts_after.condition_compare).toBe(null);
    expect(pull.facts_after.a_low).toBe(replacement & 255);
    if (replacement > 255)
      expect(pull.facts_after.a_high).toBe(replacement >>> 8);
    expect(pull.facts_after.frame_index).toBe(null);
  }
});

it("uses actual pull/XBA widths and wrapped comparison results rather than the current mode or lhs", async () => {
  for (const [mnemonic, program] of [
    ["PLA", [0xaf, 0x40, 0x21, 0, 0x29, 0x80, 0x48, 0xa9, 0x40, 0x68, 0xdb]],
    ["PLX", [0xaf, 0x40, 0x21, 0, 0x29, 0x80, 0x48, 0xa2, 0x40, 0xfa, 0xdb]],
    [
      "PLD",
      [
        0xc2, 0x20, 0xaf, 0x40, 0x21, 0, 0x29, 0, 0x80, 0x48, 0xe2, 0x20, 0x2b,
        0xdb,
      ],
    ],
    [
      "PLB",
      [
        0xaf, 0x40, 0x21, 0, 0x29, 0x80, 0x48, 0xc2, 0x20, 0xa9, 0x40, 0x40,
        0xab, 0xdb,
      ],
    ],
    ["XBA", [0xc2, 0x20, 0xaf, 0x40, 0x21, 0, 0x29, 255, 0x80, 0xeb, 0xdb]],
    ["CMP", [0xaf, 0x40, 0x21, 0, 0x29, 0x80, 0x09, 1, 0xc9, 1, 0xdb]],
    ["CPX", [0xaf, 0x40, 0x21, 0, 0x29, 0x80, 0x09, 1, 0xaa, 0xe0, 1, 0xdb]],
    ["CPY", [0xaf, 0x40, 0x21, 0, 0x29, 0x80, 0x09, 1, 0xa8, 0xc0, 1, 0xdb]],
  ] as const) {
    const graph = await run(program),
      state = decoded(graph, mnemonic);
    expect(state.facts_after.condition_support).toEqual({
      origin_state: state.index,
      allowed_mask:
        liftNz(6) &
        (["CMP", "CPX", "CPY"].includes(mnemonic) ? 0xaaaa : 0x5555),
    });
  }
  const graph = await run([0xa9, 0, 0xc9, 0x80, 0xdb]),
    compared = decoded(graph, "CMP");
  expect(compared.facts_after.condition_support).toBe(undefined);
  expect(compared.facts_after.condition_flags).toMatchObject({
    negative: true,
    zero: false,
  });
});

it("projects memory RMW result flags without attaching them to the unchanged accumulator input", async () => {
  for (const [mnemonic, preparation, opcode, allowed_mask, carry] of [
    ["INC", [0xaf, 0x40, 0x21, 0, 0x29, 0x80, 0x09, 0x7f], 0xee, 6, false],
    ["DEC", [0xaf, 0x40, 0x21, 0, 0x29, 0x80], 0xce, undefined, false],
    ["ASL", [0xaf, 0x40, 0x21, 0, 0x29, 0x40], 0x0e, 6, false],
    ["ROL", [0xaf, 0x40, 0x21, 0, 0x29, 0x40], 0x2e, 6, false],
    ["LSR", [0xaf, 0x40, 0x21, 0, 0x29, 1], 0x4e, undefined, false],
  ] as const) {
    const graph = await run([...preparation, 0x8d, 0, 9, opcode, 0, 9, 0xdb], {
        context: { ...mode, c: carry },
      }),
      state = decoded(graph, mnemonic);
    expect(state.facts_after.condition_support, mnemonic).toEqual(
      allowed_mask === undefined
        ? undefined
        : {
            origin_state: state.index,
            allowed_mask: liftNz(allowed_mask) & 0x5555,
          },
    );
    expect(state.facts_after.condition_value).toBe(null);
    if (mnemonic === "DEC")
      expect(state.facts_after.condition_flags.zero).toBe(false);
    if (mnemonic === "LSR")
      expect(state.facts_after.condition_flags).toMatchObject({
        negative: false,
        zero: true,
      });
  }
  const rotated = await run([0xa9, 0, 0x8d, 0, 9, 0x6e, 0, 9, 0xdb], {
      context: { ...mode, c: null },
    }),
    paths = rotated.states.filter(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === "ROR",
    );
  expect(paths).toHaveLength(2);
  expect(
    paths.map((state) => {
      if (state.status !== "decoded") throw new Error("Missing decoded ROR");
      expect(state.facts_after.condition_support).toBe(undefined);
      expect(state.facts_after.condition_value).toBe(null);
      return {
        inputCarry: state.context.c,
        negative: state.facts_after.condition_flags.negative,
        zero: state.facts_after.condition_flags.zero,
        accumulator: state.facts_after.a_low,
      };
    }),
  ).toEqual(
    expect.arrayContaining([
      { inputCarry: false, negative: false, zero: true, accumulator: 0 },
      { inputCarry: true, negative: true, zero: false, accumulator: 0 },
    ]),
  );
});

it("allows N1/Z1 from raw P, initial assumptions, independent BIT and TSB/TRB instead of applying an old result law", async () => {
  const arbitrary = await run([0xea, 0xdb], {
    condition_flags: { negative: true, zero: true },
  });
  expect(decoded(arbitrary, "NOP").facts.condition_support).toBe(undefined);
  const raw = await run([0xa9, 0xb2, 0x48, 0x28, 0xdb]);
  expect(decoded(raw, "PLP").facts_after.condition_flags).toMatchObject({
    negative: true,
    zero: true,
  });
  expect(decoded(raw, "PLP").facts_after.condition_support).toBe(undefined);
  const bit = await run([0xaf, 0x40, 0x21, 0, 0x29, 0x80, 0x89, 1, 0xdb]);
  expect(decoded(bit, "BIT").facts_after.condition_support).toBe(undefined);
  expect(decoded(bit, "BIT").facts_after.condition_flags).toMatchObject({
    negative: null,
    zero: true,
  });
  for (const opcode of [0x0c, 0x1c]) {
    const graph = await run([
        0xa9,
        0,
        0x8d,
        0,
        9,
        0xaf,
        0x40,
        0x21,
        0,
        0x29,
        0x80,
        opcode,
        0,
        9,
        0xdb,
      ]),
      state = decoded(graph, opcode === 0x0c ? "TSB" : "TRB");
    expect(state.facts_after.condition_support).toBe(undefined);
    expect(state.facts_after.condition_flags).toMatchObject({
      negative: null,
      zero: true,
    });
  }
});

it("restores a carrier-free relation only through the original RTI status and never credits a rewritten frame", async () => {
  for (const rewritten of [false, true]) {
    const handler = rewritten
        ? [
            0xaf, 0x40, 0x21, 0, 0x29, 0x82, 0x09, 0x30, 0x8f, 0xed, 0x1f, 0,
            0x40,
          ]
        : [0xa9, 0x40, 0x40],
      graph = await run(
        [0xaf, 0x40, 0x21, 0, 0x29, 0x80, 0xea, 0xdb],
        {
          interrupt_disable: false,
          interrupt_events: [{ before_address: 0x8006, kind: "nmi" }],
          hdma_events: [],
        },
        [
          [0xffea, [0, 0x90]],
          [0x9000, handler],
        ],
      ),
      rti = decoded(graph, "RTI"),
      producer = decoded(graph, "AND"),
      edge = graph.edges.find(
        (edge) => edge.kind === "return" && edge.from_state === rti.index,
      );
    expect(rti.facts_after.condition_support).toEqual(
      rewritten
        ? undefined
        : {
            origin_state: producer.index,
            allowed_mask: liftNz(6) & 0x5555,
          },
    );
    expect(rti.facts_after.condition_value).toBe(null);
    expect(edge?.frame_index === null).toBe(rewritten);
  }
});

it("projects independently written status bits while retaining correlations among all untouched flags", () => {
  const before: SnesFlowFacts = {
    ...initialSnesFlowFacts(),
    a_low: 0x40,
    a_high: 0x40,
    condition_support: { origin_state: 7, allowed_mask: maskOf([4, 9, 11]) },
  };
  for (const [program, rows] of [
    [[0xb8], [1, 3, 4]],
    [[0x18], [4, 8, 10]],
    [[0x38], [5, 9, 11]],
    [
      [0xe2, 0x80],
      [4, 13, 15],
    ],
    [
      [0xc2, 0x80],
      [0, 9, 11],
    ],
    [
      [0xe2, 2],
      [6, 11],
    ],
    [
      [0xc2, 2],
      [4, 9],
    ],
  ] as const) {
    const continued = applyStatus(program, before);
    expect(continued.possible).toBe(true);
    expect(continued.facts.condition_support).toEqual({
      origin_state: 9,
      allowed_mask: maskOf(rows),
    });
    expect(continued.facts.a_low).toBe(0x40);
    expect(continued.facts.a_high).toBe(0x40);
    expect(continued.facts.condition_value).toBe(null);
    expect(continued.facts.condition_compare).toBe(null);
    expect(continued.facts.frame_index).toBe(null);
  }
  const projected = applyStatus([0xe2, 0x80], before);
  const allSet = snesBranchCondition(
    statusInstruction([0xf0, 0], projected.context),
    projected.facts,
    true,
  );
  expect(allSet.admitted).toBe(true);
  expect(allSet.facts.condition_flags).toEqual({
    negative: true,
    zero: true,
    overflow: true,
  });
  expect(allSet.context.c).toBe(true);
  expect(before.condition_support).toEqual({
    origin_state: 7,
    allowed_mask: maskOf([4, 9, 11]),
  });
});

it("keeps old C/V or C/N/V relations across real LDA, immediate BIT and TSB/TRB writes", async () => {
  const prefix = [0xaf, 0x40, 0x21, 0, 0x18, 0x69, 0x80];
  const loaded = await run(
      [
        ...prefix,
        0xa9,
        0x40,
        0x90,
        1,
        0xdb,
        0x70,
        1,
        0xdb,
        0x20,
        0,
        0x92,
        0xdb,
      ],
      {},
      [[0x9200, [0x60]]],
    ),
    replacement = loaded.states.find(
      (state) =>
        state.status === "decoded" && state.instruction.address === 0x8007,
    ),
    overflow = decoded(loaded, "BVS");
  if (replacement?.status !== "decoded")
    throw new Error("Missing replacement LDA");
  expect(replacement.facts_after.condition_support).toEqual({
    origin_state: replacement.index,
    allowed_mask: maskOf([0, 9]),
  });
  expect(replacement.facts_after.a_low).toBe(0x40);
  expect(overflow.facts.condition_flags.overflow).toBe(false);
  expect(
    loaded.edges.find(
      (edge) =>
        edge.from_state === overflow.index && edge.kind === "branch-taken",
    )?.admission,
  ).toBe("excluded");
  expect(loaded.states.some((state) => state.address === 0x9200)).toBe(false);
  for (const [mnemonic, preparation, operation] of [
    ["BIT", [], [0x89, 0]],
    ["TSB", [0xa9, 0, 0x8d, 0, 9], [0x0c, 0, 9]],
    ["TRB", [0xa9, 0, 0x8d, 0, 9], [0x1c, 0, 9]],
  ] as const) {
    const graph = await run([...preparation, ...prefix, ...operation, 0xdb]),
      state = decoded(graph, mnemonic);
    expect(state.facts_after.condition_support).toEqual({
      origin_state: state.index,
      allowed_mask: maskOf([6, 11]),
    });
    expect(state.facts_after.condition_flags.zero).toBe(true);
    const negative = snesBranchCondition(
      statusInstruction([0x30, 0], state.instruction.context_after),
      state.facts_after,
      true,
    );
    expect(negative.admitted).toBe(true);
    expect(negative.facts.condition_flags).toEqual({
      negative: true,
      zero: true,
      overflow: false,
    });
    expect(negative.context.c).toBe(false);
  }
});

it("excludes carrier-free C/V contradictions after byte/word NMI/IRQ RTI while retaining decimal controls", async () => {
  let impossible = 0,
    controls = 0;
  for (const width of [8, 16])
    for (const kind of ["nmi", "irq"] as const)
      for (const [op, branch, decimal] of [
        ["CMP", 0x90, false],
        ["ADC", 0x90, false],
        ["ADC", 0x50, false],
        ["ADC", 0x50, true],
        ["SBC", 0x90, true],
      ] as const) {
        const operand = width === 8 ? [0x80] : [0, 0x80],
          prefix = [
            0xaf,
            0x40,
            0x21,
            0,
            ...(op === "CMP" ? [] : [op === "SBC" ? 0x38 : 0x18]),
            op === "CMP" ? 0xc9 : op === "ADC" ? 0x69 : 0xe9,
            ...operand,
          ],
          program = [
            ...prefix,
            0xea,
            0x10,
            1,
            0xdb,
            branch,
            1,
            0xdb,
            0x20,
            0,
            0x92,
            0xdb,
          ],
          graph = await run(
            program,
            {
              context: { ...mode, m: width === 8, c: false },
              decimal_mode: decimal,
              condition_flags: { overflow: false },
              interrupt_disable: false,
              interrupt_events: [
                { before_address: 0x8000 + prefix.length, kind },
              ],
              hdma_events: [],
            },
            [
              [kind === "nmi" ? 0xffea : 0xffee, [0, 0x90]],
              [
                0x9000,
                width === 8 ? [0xa9, 0x40, 0x40] : [0xa9, 0x40, 0x40, 0x40],
              ],
              [0x9200, [0x60]],
            ],
          ),
          restored = decoded(graph, "RTI"),
          second = decoded(graph, branch === 0x90 ? "BCC" : "BVC");
        expect(restored.facts_after.condition_value).toBe(null);
        expect(restored.facts_after.condition_compare).toBe(null);
        expect(restored.facts_after.a_low).toBe(0x40);
        if (width === 16) expect(restored.facts_after.a_high).toBe(0x40);
        const taken = graph.edges.find(
          (edge) =>
            edge.from_state === second.index && edge.kind === "branch-taken",
        );
        expect(taken?.admission).toBe(decimal ? "followed" : "excluded");
        expect(graph.states.some((state) => state.address === 0x9200)).toBe(
          decimal,
        );
        if (decimal) controls++;
        else impossible++;
      }
  expect({ impossible, controls }).toEqual({ impossible: 12, controls: 8 });
});
