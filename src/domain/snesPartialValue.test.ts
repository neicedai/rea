import { expect, it } from "vitest";
import { initialSnesFlowFacts, type SnesFlowFacts } from "./snesControlFlow.js";
import { constrainSnesRegisterValue } from "./snesRegisterConstraints.js";
import {
  snesRegisterBits,
  snesRegisterConstraintsPossible,
} from "./snesRegisterBits.js";
import {
  bindSnesBitTestPredicate,
  copySnesRegisterValueRelations,
  retireSnesRegisterValuePredicates,
  snesValuePredicateSchema,
  type SnesValuePredicate,
} from "./snesValuePredicate.js";
import { restoreSnesStatusPredicates } from "./snesStatus.js";
import type { SnesBits } from "./snesByteBits.js";
import { snesCurrentFlagSupportMask } from "./snesConditionSupport.js";

const mode = { e: false, m: true, x: true, c: null };
const equality = { known_mask: 65535 as const, value: 0 as const };
type Zero = Exclude<
  NonNullable<NonNullable<SnesValuePredicate>["zero"]>,
  { kind: "bit-joint" }
>;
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
  zero: Zero,
  replacement: number,
): SnesFlowFacts => ({
  ...initialSnesFlowFacts(),
  condition_value: {
    ...source(high),
    width: false,
    origin_state: 7,
    negative: false,
    zero,
  },
  x_value: high ? replacement : null,
  dbr_value: high ? null : replacement,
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

it("projects concrete original word Z/BIT truth sets only onto the surviving byte", () => {
  const tests: readonly Zero[] = [
    equality,
    { kind: "bit-test", known_mask: 65535, value: 0x8080 },
    { kind: "bit-test", known_mask: 65535, value: 0x80 },
    { kind: "bit-test", known_mask: 65535, value: 0x8000 },
    { kind: "bit-test", known_mask: 0xff7f, value: 0x8000 },
    { kind: "bit-test", known_mask: 0x7fff, value: 0x80 },
  ];
  let cases = 0;
  for (const high of [false, true])
    for (const base of [
      { known_mask: 0x7f, value: 0 },
      { known_mask: 0x7f, value: 1 },
      { known_mask: 0xfe, value: 0 },
    ])
      for (const zero of tests) {
        const tested = "kind" in zero ? zero.value | ~zero.known_mask : 65535;
        if ((tested & (high ? 0xff00 : 255)) === 0) continue;
        const operands =
            "kind" in zero
              ? Array.from({ length: 65536 }, (_, value) => value).filter(
                  (value) => (value & zero.known_mask) === zero.value,
                )
              : [0],
          rows = new Set<number>();
        // Every missing original byte is admitted, independent of any current replacement.
        for (let retained = 0; retained < 256; retained++) {
          if ((retained & base.known_mask) !== base.value) continue;
          for (let missing = 0; missing < 256; missing++) {
            const original = high
              ? (retained << 8) | missing
              : (missing << 8) | retained;
            for (const operand of operands) {
              const z = ("kind" in zero ? original & operand : original) === 0;
              rows.add(retained | (z ? 256 : 0));
            }
          }
        }
        for (const replacement of [0, 0x40, 255])
          for (const selectedZero of [null, false, true]) {
            const f = facts(high, base, zero, replacement);
            f.condition_flags = {
              negative: null,
              zero: selectedZero,
              overflow: true,
            };
            const before = structuredClone(f),
              selected = [...rows].filter(
                (row) => selectedZero === null || row >= 256 === selectedZero,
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
                zs = new Set(selected.map((row) => row >= 256));
              expect(actual.bits).toEqual({
                known_mask: projected.known_mask | 0xff00,
                value: projected.value,
              });
              expect(actual.flags).toEqual({
                negative: null,
                zero: zs.size === 1 ? [...zs][0] : null,
                overflow: true,
              });
              expect(
                snesRegisterBits(f, high ? "x_low" : "dbr", mode).value,
              ).toBe(replacement);
            }
            expect(f).toEqual(before);
            cases++;
          }
      }
  expect(cases).toBe(270);
});

it("does not use a fully unknown BIT operand or an unrelated replacement to select a surviving bit", () => {
  for (const high of [false, true])
    for (const zero of [false, true]) {
      const base = { known_mask: 0x7f, value: 0 },
        f = facts(
          high,
          base,
          { kind: "bit-test", known_mask: 0, value: 0 },
          255,
        );
      f.condition_flags.zero = zero;
      expect(
        constrainSnesRegisterValue(
          high ? "dbr" : "x",
          { known_mask: 0xff7f, value: 0 },
          f,
          mode,
        ),
      ).toMatchObject({
        possible: true,
        bits: { known_mask: 0xff7f, value: 0 },
      });
    }
});

it("restores joint ordinary flags while requiring a real sign for an independent N owner", () => {
  const saved = {
      condition_compare: null,
      condition_value: {
        register: "a" as const,
        width: false,
        origin_state: 7,
        negative: true,
        zero: equality,
      },
    },
    low = {
      register_continuity: {
        head: 9,
        floor: 9,
        x_low: { save_index: 9, register_byte: "a_low" as const },
      },
    },
    high = {
      register_continuity: {
        head: 9,
        floor: 9,
        dbr: { save_index: 9, register_byte: "a_high" as const },
      },
    };
  expect(restoreSnesStatusPredicates(saved, low, 9).condition_value).toEqual({
    ...source(false),
    width: false,
    origin_state: 7,
    negative: true,
    zero: equality,
  });
  expect(restoreSnesStatusPredicates(saved, high, 9).condition_value).toEqual({
    ...source(true),
    width: false,
    origin_state: 7,
    negative: true,
    zero: equality,
  });
  const bit = {
    ...saved,
    condition_value: {
      ...saved.condition_value,
      origin_state: 8,
      negative: false,
      zero: { kind: "bit-test" as const, known_mask: 65535, value: 0x8080 },
      negative_source: {
        register: "a" as const,
        width: false,
        origin_state: 7,
      },
    },
  };
  expect(restoreSnesStatusPredicates(bit, high, 9).condition_value).toEqual({
    ...source(true),
    width: false,
    origin_state: 8,
    negative: false,
    zero: bit.condition_value.zero,
    negative_source: { ...source(true), width: false, origin_state: 7 },
  });
  expect(restoreSnesStatusPredicates(bit, low, 9).condition_value).toEqual({
    ...source(false),
    width: false,
    origin_state: 8,
    negative: false,
    zero: bit.condition_value.zero,
  });
  expect(
    restoreSnesStatusPredicates(saved, low, undefined).condition_value,
  ).toBe(null);
  expect(restoreSnesStatusPredicates(saved, low, 8).condition_value).toBe(null);
  expect(
    restoreSnesStatusPredicates(
      saved,
      {
        register_continuity: {
          head: 9,
          floor: 9,
          x_low: { save_index: 9, register_byte: "y_low" },
        },
      },
      9,
    ).condition_value,
  ).toBe(null);
});

it("keeps joint ordinary flags through simultaneous byte copies and drops their last original carrier", () => {
  const f = initialSnesFlowFacts();
  f.condition_value = {
    register: "a",
    width: false,
    origin_state: 7,
    negative: true,
    zero: equality,
  };
  retireSnesRegisterValuePredicates(f, ["a_high"]);
  expect(f.condition_value).toEqual({
    register: null,
    width: false,
    origin_state: 7,
    byte_sources: { low: "a_low", high: null },
    negative: true,
    zero: equality,
  });
  const before = structuredClone(f);
  copySnesRegisterValueRelations(
    f,
    before,
    [
      ["a_low", "a_high"],
      ["a_high", "a_low"],
    ],
    ["a_low", "a_high"],
  );
  expect(f.condition_value).toEqual({
    ...before.condition_value,
    byte_sources: { low: "a_high", high: null },
  });
  expect(before.condition_value?.byte_sources).toEqual({
    low: "a_low",
    high: null,
  });
  retireSnesRegisterValuePredicates(f, ["a_high"]);
  expect(f.condition_value).toBe(null);
});

it("does not create an empty BIT carrier for a zero mask while preserving an independent N owner", () => {
  const f = initialSnesFlowFacts(),
    n = {
      register: "a" as const,
      width: false,
      origin_state: 7,
      negative: true,
      zero: null,
    };
  f.condition_value = { ...n, zero: equality };
  bindSnesBitTestPredicate(
    f,
    { known_mask: 65535, value: 0 },
    false,
    8,
    true,
    snesCurrentFlagSupportMask(f, mode.c),
  );
  expect(f.condition_value).toEqual(n);
  bindSnesBitTestPredicate(
    f,
    { known_mask: 65535, value: 0 },
    false,
    9,
    false,
    snesCurrentFlagSupportMask(f, mode.c),
  );
  expect(f.condition_value).toBe(null);
  expect(
    restoreSnesStatusPredicates(
      {
        condition_compare: null,
        condition_value: {
          ...n,
          negative: false,
          zero: { kind: "bit-test", known_mask: 65535, value: 0 },
        },
      },
      { register_continuity: { head: 9, floor: 9 } },
      9,
    ).condition_value,
  ).toBe(null);
});

it("requires a real Z carrier and reserves missing signs for joint ordinary flags", () => {
  const low = {
    ...source(false),
    width: false,
    origin_state: 7,
    negative: false,
    zero: equality,
  };
  expect(snesValuePredicateSchema.safeParse(low).success).toBe(true);
  expect(
    snesValuePredicateSchema.safeParse({ ...low, negative: true }).success,
  ).toBe(true);
  for (const zero of [
    null,
    { kind: "bit-test", known_mask: 65535, value: 0x80 },
  ])
    expect(
      snesValuePredicateSchema.safeParse({ ...low, negative: true, zero })
        .success,
    ).toBe(false);
  expect(
    snesValuePredicateSchema.safeParse({
      ...low,
      negative_source: { register: "dbr", width: false, origin_state: 6 },
    }).success,
  ).toBe(false);
  for (const zero of [
    { kind: "bit-test", known_mask: 65535, value: 0 },
    { kind: "bit-test", known_mask: 65535, value: 0x8000 },
  ])
    expect(snesValuePredicateSchema.safeParse({ ...low, zero }).success).toBe(
      false,
    );
  expect(
    snesValuePredicateSchema.safeParse({
      ...low,
      zero: { kind: "bit-test", known_mask: 0xff7f, value: 0 },
    }).success,
  ).toBe(true);
  expect(
    snesValuePredicateSchema.safeParse({
      ...low,
      byte_sources: { low: null, high: null },
    }).success,
  ).toBe(false);
});
