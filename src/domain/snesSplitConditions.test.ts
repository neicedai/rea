import { expect, it } from "vitest";
import { initialSnesFlowFacts, type SnesFlowFacts } from "./snesControlFlow.js";
import { constrainSnesRegisterValue } from "./snesRegisterConstraints.js";
import {
  snesRegisterBits,
  snesRegisterConstraintsPossible,
} from "./snesRegisterBits.js";
import { snesComparePredicateSchema } from "./snesComparePredicate.js";
import { overwriteSnesRegisterAliases } from "./snesRegisterAliases.js";
import { restoreSnesStatusPredicates } from "./snesStatus.js";
import {
  copySnesRegisterValueRelations,
  retireSnesRegisterValuePredicates,
} from "./snesValuePredicate.js";
const mode = { e: false, m: true, x: true, c: null };
const comparison = {
  register: null,
  width: false as const,
  origin_state: 7,
  byte_sources: { low: "x_low" as const, high: "dbr" as const },
  operand: { known_mask: 65535, value: 0x8081 },
  active_flags: { negative: true, zero: true, carry: true },
};
const common = (values: number[]) => ({
  known_mask:
    values.reduce((m, v) => m & v, 65535) |
    values.reduce((m, v) => m & ~v, 65535),
  value: values.reduce((m, v) => m & v, 65535),
});
const facts = (): SnesFlowFacts => ({
  ...initialSnesFlowFacts(),
  condition_compare: structuredClone(comparison),
  register_byte_facts: {
    a_low: null,
    a_high: null,
    x_low: { known_mask: 127, value: 1, origin_state: 0, origin_byte: 0 },
    x_high: null,
    y_low: null,
    y_high: null,
    d_low: null,
    d_high: null,
    dbr: { known_mask: 127, value: 0, origin_state: 0, origin_byte: 1 },
  },
});
it("matches concrete coupled word comparisons across X.low and DBR without reinterpreting the operand", () => {
  const inputs = [1, 0x81, 0x8001, 0x8081];
  for (const operand of [
    { known_mask: 65535, value: 0x8081 },
    { known_mask: 65535, value: 0x8001 },
    { known_mask: 0xff7f, value: 0x8001 },
    { known_mask: 0x7fff, value: 0x81 },
  ])
    for (const negative of [null, false, true])
      for (const zero of [null, false, true])
        for (const carry of [null, false, true]) {
          const f = facts();
          f.condition_compare!.operand = operand;
          f.condition_flags = { negative, zero, overflow: true };
          const snapshot = structuredClone(f),
            rows = [];
          for (const input of inputs)
            for (const rhs of [
              operand.value,
              operand.value | (~operand.known_mask & 65535),
            ]) {
              const result = (input - rhs) & 65535,
                n = (result & 32768) !== 0,
                z = result === 0,
                c = input >= rhs;
              if (
                (negative === null || negative === n) &&
                (zero === null || zero === z) &&
                (carry === null || carry === c)
              )
                rows.push({ input, n, z, c });
            }
          const actual = constrainSnesRegisterValue(
            "x",
            { known_mask: 0xff7f, value: 1 },
            f,
            { ...mode, c: carry },
          );
          expect(actual.possible).toBe(rows.length > 0);
          expect(
            snesRegisterConstraintsPossible(f, { ...mode, c: carry }),
          ).toBe(rows.length > 0);
          if (actual.possible) {
            const lo = common(rows.map((r) => r.input & 255)),
              hi = common(rows.map((r) => r.input >>> 8));
            expect(actual.bits).toEqual({
              known_mask: lo.known_mask | 0xff00,
              value: lo.value,
            });
            const high = snesRegisterBits(f, "dbr", { ...mode, c: carry });
            expect({ known_mask: high.known_mask, value: high.value }).toEqual({
              known_mask: hi.known_mask & 255,
              value: hi.value,
            });
            if (high.known_mask === 127 && high.value === 0)
              expect(high).toMatchObject({ origin_state: 0, origin_byte: 1 });
            for (const [key, flag] of [
              ["negative", "n"],
              ["zero", "z"],
            ] as const) {
              const values = new Set(rows.map((r) => r[flag]));
              expect(actual.flags[key]).toBe(
                values.size === 1 ? rows[0]![flag] : null,
              );
            }
            const values = new Set(rows.map((r) => r.c));
            expect(actual.carry).toBe(values.size === 1 ? rows[0]!.c : null);
          }
          expect(f).toEqual(snapshot);
        }
});
it("rejects contradictory constraints when both logical bytes share one explicit physical carrier", () => {
  const f = facts();
  f.condition_compare = {
    ...comparison,
    byte_sources: { low: "x_low", high: "x_low" },
    operand: { known_mask: 65535, value: 0x8001 },
  };
  f.condition_flags.zero = true;
  expect(snesRegisterConstraintsPossible(f, mode)).toBe(false);
});
it("retargets surviving real byte copies and drops a comparison after its final original byte is lost", () => {
  const f = facts();
  f.register_aliases = { dbr: "y_low" };
  retireSnesRegisterValuePredicates(f, ["dbr"]);
  expect(f.condition_compare).toEqual({
    ...comparison,
    byte_sources: { low: "x_low", high: "y_low" },
  });
  overwriteSnesRegisterAliases(f, ["dbr"]);
  retireSnesRegisterValuePredicates(f, ["x_low"]);
  expect(f.condition_compare).toEqual({
    ...comparison,
    byte_sources: { low: null, high: "y_low" },
  });
  overwriteSnesRegisterAliases(f, ["x_low"]);
  retireSnesRegisterValuePredicates(f, ["y_low"]);
  expect(f.condition_compare).toBeNull();
});
it("rejoins an explicit pair into a complete current register without changing historical fields", () => {
  const before = facts(),
    after = structuredClone(before);
  copySnesRegisterValueRelations(
    after,
    before,
    [
      ["x_low", "a_low"],
      ["dbr", "a_high"],
    ],
    ["a_low", "a_high"],
  );
  const { byte_sources: _, ...rest } = comparison;
  expect(after.condition_compare).toEqual({ ...rest, register: "a" });
  expect(before.condition_compare).toEqual(comparison);
});
it("requires original saved identities for each byte when restoring comparison and joint ordinary N/Z", () => {
  const saved = {
    condition_compare: {
      register: "a" as const,
      width: false,
      origin_state: 7,
      operand: comparison.operand,
      active_flags: comparison.active_flags,
    },
    condition_value: null,
  };
  const current = {
    register_continuity: {
      head: 9,
      floor: 9,
      x_low: { save_index: 9, register_byte: "a_low" as const },
      dbr: { save_index: 9, register_byte: "a_high" as const },
    },
  };
  expect(
    restoreSnesStatusPredicates(saved, current, 9).condition_compare,
  ).toEqual(comparison);
  const value = {
    condition_compare: null,
    condition_value: {
      register: "a" as const,
      width: false,
      origin_state: 7,
      negative: true,
      zero: { known_mask: 65535 as const, value: 0 as const },
    },
  };
  expect(
    restoreSnesStatusPredicates(value, current, 9).condition_value,
  ).toEqual({
    register: null,
    width: false,
    origin_state: 7,
    byte_sources: comparison.byte_sources,
    negative: true,
    zero: { known_mask: 65535, value: 0 },
  });
  const reloaded = {
    register_continuity: {
      ...current.register_continuity,
      dbr: { save_index: 9, register_byte: "y_low" as const },
    },
  };
  expect(
    restoreSnesStatusPredicates(saved, reloaded, 9).condition_compare,
  ).toEqual({ ...comparison, byte_sources: { low: "x_low", high: null } });
});
it("keeps incompatible split/register fields and nonexistent physical bytes structurally invalid", () => {
  expect(snesComparePredicateSchema.safeParse(comparison).success).toBe(true);
  for (const edit of [
    { width: true },
    { byte_swap: true },
    { register: "a" },
    { byte_sources: { low: "x_low" } },
    { byte_sources: { low: "x_low", high: "dbr_high" } },
  ])
    expect(
      snesComparePredicateSchema.safeParse({ ...comparison, ...edit }).success,
    ).toBe(false);
});
