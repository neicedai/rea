import { expect, it } from "vitest";
import { constrainSnesRegisterValue } from "./snesRegisterConstraints.js";
import { snesValuePredicateSchema } from "./snesValuePredicate.js";
import { initialSnesFlowFacts } from "./snesControlFlow.js";
import {
  snesRegisterBits,
  snesRegisterConstraintsPossible,
} from "./snesRegisterBits.js";
import { restoreSnesStatusPredicates } from "./snesStatus.js";

it("computes subtraction flags in original byte coordinates without changing physical known bits", () => {
  for (const [physical, width, operand, negative, zero, carry] of [
    [0x0180, false, 0x8001, false, true, true],
    [0x0080, false, 0x8001, true, false, false],
    [0x8040, true, 0x80, false, true, true],
    [0x0040, true, 0x80, true, false, false],
  ] as const) {
    expect(
      constrainSnesRegisterValue(
        "a",
        { known_mask: 65535, value: physical },
        {
          condition_compare: {
            register: "a",
            width,
            byte_swap: true,
            origin_state: 0,
            operand: { known_mask: 65535, value: operand },
            active_flags: { negative: true, zero: true, carry: true },
          },
          condition_value: null,
          condition_flags: { negative: null, zero: null, overflow: null },
        },
        { e: false, m: false, x: false, c: null },
      ),
    ).toEqual({
      possible: true,
      bits: { known_mask: 65535, value: physical },
      flags: { negative, zero, overflow: null },
      carry,
    });
  }
});

it("projects comparison branch constraints back to the actual current byte positions", () => {
  for (const [width, base, operand, value] of [
    [false, { known_mask: 0x7f, value: 0 }, 0x8001, 0x0180],
    [true, { known_mask: 0x7fff, value: 0x40 }, 0x80, 0x8040],
  ] as const) {
    const selected = constrainSnesRegisterValue(
      "a",
      base,
      {
        condition_compare: {
          register: "a",
          width,
          byte_swap: true,
          origin_state: 0,
          operand: { known_mask: 65535, value: operand },
          active_flags: { negative: true, zero: true, carry: true },
        },
        condition_value: null,
        condition_flags: { negative: false, zero: true, overflow: null },
      },
      { e: false, m: false, x: false, c: true },
    );
    expect(selected).toMatchObject({
      possible: true,
      bits: { known_mask: 65535, value },
    });
  }
});

it("qualifies a historical byte in the current high byte while preserving a nonzero current low byte", () => {
  const facts = {
    ...initialSnesFlowFacts(),
    a_low: 0x40,
    condition_flags: { negative: false, zero: true, overflow: null },
    condition_value: {
      register: "a" as const,
      width: true,
      byte_swap: true as const,
      origin_state: 0,
      negative: true,
      zero: { known_mask: 65535 as const, value: 0 as const },
    },
  };
  const context = { e: false, m: true, x: true, c: false };
  expect(snesRegisterConstraintsPossible(facts, context)).toBe(true);
  expect(snesRegisterBits(facts, "a_high", context)).toMatchObject({
    known_mask: 255,
    value: 0,
  });
  expect(snesRegisterBits(facts, "a_low", context)).toMatchObject({
    known_mask: 255,
    value: 0x40,
  });
});

it("requires only real projected DBR bytes and retains original word BIT operand masks", () => {
  const source = {
    register: "dbr" as const,
    width: false,
    byte_swap: true as const,
    origin_state: 0,
    negative: true,
    zero: null,
  };
  expect(snesValuePredicateSchema.safeParse(source).success).toBe(true);
  expect(
    snesValuePredicateSchema.safeParse({ ...source, byte_swap: undefined })
      .success,
  ).toBe(false);
  expect(
    snesValuePredicateSchema.safeParse({
      ...source,
      negative: false,
      zero: { known_mask: 65535, value: 0 },
    }).success,
  ).toBe(true);
  expect(
    snesValuePredicateSchema.safeParse({
      ...source,
      negative: false,
      zero: { kind: "bit-test", known_mask: 65535, value: 0x8000 },
    }).success,
  ).toBe(true);
  expect(
    snesValuePredicateSchema.safeParse({
      ...source,
      negative: false,
      zero: { kind: "bit-test", known_mask: 0xff00, value: 0x8000 },
    }).success,
  ).toBe(true);
  const predicate = {
    register: "a" as const,
    width: false,
    byte_swap: true as const,
    origin_state: 0,
    negative: false,
    zero: { kind: "bit-test" as const, known_mask: 65535, value: 0x8000 },
  };
  const facts = {
      ...initialSnesFlowFacts(),
      a_high: 0x40,
      condition_flags: { negative: null, zero: true, overflow: null },
      condition_value: predicate,
    },
    context = { e: false, m: true, x: true, c: false };
  expect(snesRegisterBits(facts, "a_low", context)).toMatchObject({
    known_mask: 0x80,
    value: 0,
  });
  expect(snesRegisterBits(facts, "a_high", context)).toMatchObject({
    known_mask: 255,
    value: 0x40,
  });
  expect(predicate.zero).toEqual({
    kind: "bit-test",
    known_mask: 65535,
    value: 0x8000,
  });
});

it("composes a previously exchanged saved view with a second exchange without changing producer width", () => {
  const saved = {
    condition_compare: null,
    condition_value: {
      register: "a" as const,
      width: false,
      byte_swap: true as const,
      origin_state: 3,
      negative: true,
      zero: null,
    },
  };
  const current = {
    register_continuity: {
      head: 12,
      floor: 12,
      a_low: { save_index: 12, register_byte: "a_high" as const },
      a_high: { save_index: 12, register_byte: "a_low" as const },
    },
  };
  expect(
    restoreSnesStatusPredicates(saved, current, 12).condition_value,
  ).toEqual({
    register: "a",
    width: false,
    origin_state: 3,
    negative: true,
    zero: null,
  });
});
