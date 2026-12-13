import { expect, it } from "vitest";
import { initialSnesFlowFacts, type SnesFlowFacts } from "./snesControlFlow.js";
import { constrainSnesRegisterValue } from "./snesRegisterConstraints.js";
import {
  snesRegisterBits,
  snesRegisterConstraintsPossible,
  snesValueContinuation,
} from "./snesRegisterBits.js";
import {
  bindSnesBitTestPredicate,
  copySnesRegisterValueRelations,
  invalidateSnesRegisterPredicates,
  retireSnesRegisterValuePredicates,
  snesValuePredicateSchema,
} from "./snesValuePredicate.js";
import { restoreSnesStatusPredicates } from "./snesStatus.js";
import type { SnesBits } from "./snesByteBits.js";
import { snesCurrentFlagSupportMask } from "./snesConditionSupport.js";

const mode = { e: false, m: true, x: true, c: null };
const equality = { known_mask: 65535 as const, value: 0 as const };
const snapshot = { known_mask: 0x7f7f, value: 0 };
const source = (high: boolean) =>
  high
    ? { register: "dbr" as const, byte_swap: true as const }
    : {
        register: null,
        byte_sources: { low: "x_low" as const, high: null },
      };
const facts = (
  high: boolean,
  base: SnesBits,
  old: SnesBits | undefined,
  replacement: number,
): SnesFlowFacts => ({
  ...initialSnesFlowFacts(),
  x_value: high ? replacement : null,
  dbr_value: high ? null : replacement,
  condition_value: {
    ...source(high),
    width: false,
    origin_state: 7,
    negative: true,
    zero: equality,
    ...(old === undefined ? {} : { value_snapshot: old }),
  },
  register_byte_facts: {
    a_low: null,
    a_high: null,
    x_low: high ? null : { ...base, origin_state: 0, origin_byte: 0 },
    x_high: null,
    y_low: null,
    y_high: null,
    d_low: null,
    d_high: null,
    dbr: high ? { ...base, origin_state: 0, origin_byte: 1 } : null,
  },
});
const common = (values: readonly number[]) => {
  let ones = 255,
    zeros = 255;
  for (const value of values) {
    ones &= value;
    zeros &= ~value;
  }
  return { known_mask: (ones | zeros) & 255, value: ones };
};

it("matches concrete word N/Z truth sets with a missing or surviving original sign and independent replacements", () => {
  let cases = 0;
  for (const high of [false, true])
    for (const old of [
      undefined,
      { known_mask: 0x7f, value: 0 },
      snapshot,
      { known_mask: 0x7f7f, value: 0x100 },
      { known_mask: 0xff7f, value: 0 },
      { known_mask: 0xff7f, value: 0x8000 },
    ])
      for (const base of [
        { known_mask: 0x7f, value: 0 },
        { known_mask: 255, value: 0 },
        { known_mask: 255, value: 0x80 },
      ]) {
        const rows = new Set<number>();
        for (let original = 0; original < 65536; original++) {
          if (old !== undefined && (original & old.known_mask) !== old.value)
            continue;
          const retained = high ? original >>> 8 : original & 255;
          if ((retained & base.known_mask) !== base.value) continue;
          rows.add(
            retained |
              (original & 0x8000 ? 256 : 0) |
              (original === 0 ? 512 : 0),
          );
        }
        for (const replacement of [0, 0x80, 255])
          for (const negative of [null, false, true])
            for (const zero of [null, false, true]) {
              const f = facts(high, base, old, replacement);
              f.condition_flags = { negative, zero, overflow: true };
              const before = structuredClone(f),
                selected = [...rows].filter(
                  (row) =>
                    (negative === null || ((row & 256) !== 0) === negative) &&
                    (zero === null || ((row & 512) !== 0) === zero),
                ),
                actual = constrainSnesRegisterValue(
                  high ? "dbr" : "x",
                  { known_mask: 0xff00 | base.known_mask, value: base.value },
                  f,
                  mode,
                );
              expect(actual.possible).toBe(selected.length > 0);
              expect(snesRegisterConstraintsPossible(f, mode)).toBe(
                selected.length > 0,
              );
              if (actual.possible) {
                const projected = common(selected.map((row) => row & 255)),
                  ns = new Set(selected.map((row) => (row & 256) !== 0)),
                  zs = new Set(selected.map((row) => (row & 512) !== 0));
                expect(actual.bits).toEqual({
                  known_mask: projected.known_mask | 0xff00,
                  value: projected.value,
                });
                expect(actual.flags).toEqual({
                  negative: ns.size === 1 ? [...ns][0] : null,
                  zero: zs.size === 1 ? [...zs][0] : null,
                  overflow: true,
                });
                expect(
                  constrainSnesRegisterValue(
                    high ? "x" : "dbr",
                    { known_mask: 65535, value: replacement },
                    f,
                    mode,
                  ),
                ).toMatchObject({
                  possible: true,
                  bits: { known_mask: 65535, value: replacement },
                });
              }
              expect(f).toEqual(before);
              cases++;
            }
      }
  expect(cases).toBe(972);
});

it("keeps the joint owner after BPL so a later BNE can qualify the real original low byte", () => {
  const saved = {
      condition_compare: null,
      condition_value: {
        register: "a" as const,
        width: false,
        origin_state: 7,
        negative: true,
        zero: equality,
        value_snapshot: snapshot,
      },
    },
    restored = restoreSnesStatusPredicates(
      saved,
      {
        register_continuity: {
          head: 9,
          floor: 9,
          x_low: { save_index: 9, register_byte: "a_low" },
        },
      },
      9,
    );
  const f = facts(false, { known_mask: 0x7f, value: 0 }, snapshot, 0x40);
  f.condition_value = restored.condition_value;
  f.condition_flags.negative = false;
  const bpl = snesValueContinuation(f, mode);
  expect(bpl.possible).toBe(true);
  expect(bpl.facts.condition_value).toMatchObject({
    width: false,
    origin_state: 7,
    negative: true,
    zero: equality,
    byte_sources: { low: "x_low", high: null },
    value_snapshot: snapshot,
  });
  expect(snesRegisterBits(bpl.facts, "x_low", bpl.context)).toMatchObject({
    known_mask: 0x7f,
    value: 0,
  });
  const bne = snesValueContinuation(
    {
      ...bpl.facts,
      condition_flags: { ...bpl.facts.condition_flags, zero: false },
    },
    bpl.context,
  );
  expect(bne.possible).toBe(true);
  expect(snesRegisterBits(bne.facts, "x_low", bne.context)).toMatchObject({
    known_mask: 255,
    value: 0x80,
  });
  expect(bne.facts.dbr_value).toBe(0x40);
  expect(bne.facts.condition_value).toBe(null);
});

it("preserves a joint logical sign across byte exchange but retires it with Z or its final real carrier", () => {
  const f = initialSnesFlowFacts();
  f.condition_value = {
    register: "a",
    width: false,
    origin_state: 7,
    negative: true,
    zero: equality,
    value_snapshot: snapshot,
  };
  retireSnesRegisterValuePredicates(f, ["a_high"]);
  expect(f.condition_value).toMatchObject({
    negative: true,
    width: false,
    byte_sources: { low: "a_low", high: null },
    value_snapshot: snapshot,
  });
  copySnesRegisterValueRelations(
    f,
    structuredClone(f),
    [
      ["a_low", "a_high"],
      ["a_high", "a_low"],
    ],
    ["a_low", "a_high"],
  );
  expect(f.condition_value).toMatchObject({
    negative: true,
    width: false,
    origin_state: 7,
    byte_sources: { low: "a_high", high: null },
    value_snapshot: snapshot,
  });
  const covered = structuredClone(f),
    lost = structuredClone(f);
  invalidateSnesRegisterPredicates(covered, undefined, ["zero"]);
  expect(covered.condition_value).toBe(null);
  retireSnesRegisterValuePredicates(lost, ["a_high"]);
  expect(lost.condition_value).toBe(null);
  const realSign = facts(true, { known_mask: 0x7f, value: 0 }, snapshot, 0x40);
  invalidateSnesRegisterPredicates(realSign, undefined, ["zero"]);
  expect(realSign.condition_value).toMatchObject({
    register: "dbr",
    width: false,
    byte_swap: true,
    negative: true,
    zero: null,
  });
});

it("does not transfer a missing joint sign to a new BIT producer or restore a covered N owner", () => {
  const f = facts(false, { known_mask: 0x7f, value: 0 }, snapshot, 0x40),
    covered = structuredClone(f);
  bindSnesBitTestPredicate(
    f,
    { known_mask: 65535, value: 0x8080 },
    false,
    8,
    true,
    snesCurrentFlagSupportMask(f, mode.c),
  );
  expect(f.condition_value).toMatchObject({
    origin_state: 8,
    negative: false,
    zero: { kind: "bit-test", known_mask: 65535, value: 0x8080 },
  });
  expect(f.condition_value?.negative_source).toBe(undefined);
  invalidateSnesRegisterPredicates(covered, undefined, ["negative"]);
  covered.condition_flags = { negative: null, zero: true, overflow: null };
  const actual = constrainSnesRegisterValue(
    "x",
    { known_mask: 0xff7f, value: 0 },
    covered,
    mode,
  );
  expect(actual).toMatchObject({
    possible: true,
    bits: { known_mask: 65535, value: 0 },
    flags: { negative: null, zero: true },
  });
  expect(covered.condition_value?.negative).toBe(false);
});

it("keeps independent BIT Z and another producer's real N compatible without joining their origins", () => {
  const f = facts(false, { known_mask: 0x7f, value: 0 }, snapshot, 0x40);
  f.condition_value = {
    ...source(false),
    width: false,
    origin_state: 8,
    negative: false,
    zero: { kind: "bit-test", known_mask: 65535, value: 0x8080 },
    value_snapshot: snapshot,
    negative_source: {
      register: "y",
      width: false,
      origin_state: 7,
      value_snapshot: { known_mask: 0x7fff, value: 0 },
    },
  };
  f.condition_flags = { negative: true, zero: true, overflow: null };
  const context = { ...mode, x: false };
  expect(
    constrainSnesRegisterValue(
      "x",
      { known_mask: 0xff7f, value: 0 },
      f,
      context,
    ),
  ).toMatchObject({
    possible: true,
    bits: { known_mask: 65535, value: 0 },
    flags: { negative: true, zero: true },
  });
  expect(snesRegisterBits(f, "y_high", context)).toMatchObject({
    known_mask: 0x80,
    value: 0x80,
  });
  retireSnesRegisterValuePredicates(f, ["y_high"]);
  expect(f.condition_value?.negative).toBe(false);
  expect(f.condition_value?.negative_source).toBe(undefined);
  expect(
    constrainSnesRegisterValue(
      "x",
      { known_mask: 0xff7f, value: 0 },
      f,
      context,
    ),
  ).toMatchObject({
    possible: true,
    flags: { negative: true, zero: true },
  });
});

it("resaves an existing joint relation without rewriting its producer or manufacturing raw P identity", () => {
  const saved = {
      condition_compare: null,
      condition_value: {
        register: "a" as const,
        width: false,
        origin_state: 7,
        negative: true,
        zero: equality,
        value_snapshot: snapshot,
      },
    },
    current = {
      register_continuity: {
        head: 9,
        floor: 9,
        x_low: { save_index: 9, register_byte: "a_low" as const },
      },
    },
    first = restoreSnesStatusPredicates(saved, current, 9),
    second = restoreSnesStatusPredicates(
      first,
      {
        register_continuity: {
          head: 12,
          floor: 12,
          dbr: { save_index: 12, register_byte: "x_low" },
        },
      },
      12,
    );
  expect(second.condition_value).toEqual({
    register: "dbr",
    width: false,
    origin_state: 7,
    negative: true,
    zero: equality,
    value_snapshot: snapshot,
  });
  for (const sourceState of [undefined, saved])
    expect(
      restoreSnesStatusPredicates(sourceState, current, undefined)
        .condition_value,
    ).toBe(null);
  for (const identity of [
    { save_index: 8, register_byte: "a_low" as const },
    { save_index: 9, register_byte: "y_low" as const },
  ])
    expect(
      restoreSnesStatusPredicates(
        saved,
        {
          register_continuity: { head: 9, floor: 9, x_low: identity },
        },
        9,
      ).condition_value,
    ).toBe(null);
});

it("admits a missing primary sign only with its original ordinary word Z and a real carrier", () => {
  const joint = facts(
    false,
    { known_mask: 0x7f, value: 0 },
    snapshot,
    0x40,
  ).condition_value!;
  expect(snesValuePredicateSchema.safeParse(joint).success).toBe(true);
  expect(
    snesValuePredicateSchema.safeParse({
      register: "dbr",
      width: false,
      origin_state: 7,
      negative: true,
      zero: equality,
      value_snapshot: snapshot,
    }).success,
  ).toBe(true);
  for (const edit of [
    { zero: null },
    { zero: { kind: "bit-test", known_mask: 65535, value: 0x8080 } },
    { width: true },
    { byte_sources: { low: null, high: null } },
    {
      negative: false,
      negative_source: {
        register: null,
        width: false,
        origin_state: 7,
        byte_sources: { low: "x_low", high: null },
        value_snapshot: snapshot,
      },
    },
  ])
    expect(
      snesValuePredicateSchema.safeParse({ ...joint, ...edit }).success,
    ).toBe(false);
});
