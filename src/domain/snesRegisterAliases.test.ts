import { expect, it } from "vitest";
import { initialSnesFlowFacts, type SnesFlowFacts } from "./snesControlFlow.js";
import {
  snesRegisterBits,
  snesRegisterConstraintsPossible,
  setSnesRegisterBits,
} from "./snesRegisterBits.js";
import { snesValueBits } from "./snesByteBits.js";

const context = { e: false, m: true, x: true, c: true };
const compared = (
  register: "a" | "d",
  width: boolean,
  operand: number,
): SnesFlowFacts => ({
  ...initialSnesFlowFacts(),
  condition_flags: { negative: null, zero: true, overflow: null },
  condition_compare: {
    register,
    width,
    origin_state: 2,
    operand: { known_mask: width ? 255 : 65535, value: operand },
    active_flags: { negative: false, zero: true, carry: false },
  },
});

it("keeps acquired partial bits in an untouched copy after the producer register and flag owner change", () => {
  const facts: SnesFlowFacts = {
    ...compared("a", true, 128),
    register_aliases: { x_low: "a_low" },
    condition_flags: { negative: null, zero: null, overflow: null },
  };
  facts.condition_compare!.active_flags = {
    negative: false,
    zero: false,
    carry: true,
  };
  setSnesRegisterBits(facts, "a_low", snesValueBits(0), context, 9, 0);
  facts.condition_compare = null;
  expect(facts.register_continuity).toBeUndefined();
  expect(facts.register_aliases).toBeUndefined();
  expect(snesRegisterBits(facts, "x_low", context)).toEqual({
    known_mask: 128,
    value: 128,
    origin_state: 9,
    origin_byte: 0,
  });
  expect(snesRegisterBits(facts, "a_low", context)).toMatchObject({
    known_mask: 255,
    value: 0,
  });
});

it("projects a word comparison through a shared low byte without requiring equal high bytes", () => {
  const facts: SnesFlowFacts = {
    ...compared("d", false, 32),
    register_aliases: { d_low: "a_low", dbr: "a_low" },
  };
  expect(snesRegisterConstraintsPossible(facts, context)).toBe(true);
  expect(snesRegisterBits(facts, "a_low", context)).toMatchObject({
    known_mask: 255,
    value: 32,
  });
  expect(snesRegisterBits(facts, "dbr", context)).toMatchObject({
    known_mask: 255,
    value: 32,
  });
  expect(snesRegisterBits(facts, "d_high", context)).toMatchObject({
    known_mask: 255,
    value: 0,
  });
  expect(snesRegisterBits(facts, "a_high", context)).toMatchObject({
    known_mask: 0,
    value: 0,
  });
});

it("rejects an impossible word equality when the two bytes are copies of the same unknown byte", () => {
  const facts: SnesFlowFacts = {
    ...compared("a", false, 32),
    register_aliases: { a_high: "a_low" },
  };
  expect(snesRegisterConstraintsPossible(facts, context)).toBe(false);
  expect(
    snesRegisterConstraintsPossible(
      {
        ...facts,
        register_aliases: { a_high: "a_low" },
        condition_compare: {
          ...facts.condition_compare!,
          operand: { known_mask: 65535, value: 0x2020 },
        },
      },
      context,
    ),
  ).toBe(true);
});
