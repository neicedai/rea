import { expect, it } from "vitest";
import { initialSnesFlowFacts, type SnesFlowFacts } from "./snesControlFlow.js";
import { constrainSnesRegisterValue } from "./snesRegisterConstraints.js";
import {
  snesRegisterBits,
  snesRegisterConstraintsPossible,
} from "./snesRegisterBits.js";
import {
  snesComparePredicateSchema,
  snesComparePredicateKey,
} from "./snesComparePredicate.js";
import { copySnesRegisterValueRelations } from "./snesValuePredicate.js";
const mode = { e: false, m: true, x: true, c: null };
const comparison = {
  register: null,
  width: false as const,
  origin_state: 7,
  byte_sources: { low: "x_low" as const, high: null },
  input_snapshot: { known_mask: 0x7f7f, value: 1 },
  operand: { known_mask: 65535, value: 0x8081 },
  active_flags: { negative: true, zero: true, carry: true },
};
const facts = (highOnly = false, replacement = 0): SnesFlowFacts => ({
  ...initialSnesFlowFacts(),
  condition_compare: highOnly
    ? {
        register: "dbr",
        width: false,
        origin_state: 7,
        byte_swap: true,
        input_snapshot: comparison.input_snapshot,
        operand: comparison.operand,
        active_flags: comparison.active_flags,
      }
    : structuredClone(comparison),
  x_value: highOnly ? replacement : null,
  dbr_value: highOnly ? null : replacement,
  register_byte_facts: {
    a_low: null,
    a_high: null,
    x_low: highOnly
      ? null
      : { known_mask: 127, value: 1, origin_state: 0, origin_byte: 0 },
    x_high: null,
    y_low: null,
    y_high: null,
    d_low: null,
    d_high: null,
    dbr: highOnly
      ? { known_mask: 127, value: 0, origin_state: 0, origin_byte: 1 }
      : null,
  },
});
const common = (values: number[]) => ({
  known_mask:
    (values.reduce((m, v) => m & v, 65535) |
      values.reduce((m, v) => m & ~v, 65535)) &
    65535,
  value: values.reduce((m, v) => m & v, 65535),
});
it("matches original word truth sets for either surviving byte while replacements remain independent", () => {
  for (const highOnly of [false, true])
    for (const replacement of [0, 1, 0x81, 255])
      for (const operand of [1, 0x8001, 0x8081])
        for (const negative of [null, false, true])
          for (const zero of [null, false, true])
            for (const carry of [null, false, true]) {
              const f = facts(highOnly, replacement);
              f.condition_compare!.operand = {
                known_mask: 65535,
                value: operand,
              };
              f.condition_flags = { negative, zero, overflow: true };
              const snapshot = structuredClone(f),
                rows = [];
              for (const input of [1, 0x81, 0x8001, 0x8081]) {
                const result = (input - operand) & 65535,
                  n = (result & 32768) !== 0,
                  z = result === 0,
                  c = input >= operand;
                if (
                  (negative === null || negative === n) &&
                  (zero === null || zero === z) &&
                  (carry === null || carry === c)
                )
                  rows.push({ input, n, z, c });
              }
              const actual = constrainSnesRegisterValue(
                highOnly ? "dbr" : "x",
                { known_mask: 0xff7f, value: highOnly ? 0 : 1 },
                f,
                { ...mode, c: carry },
              );
              expect(actual.possible).toBe(rows.length > 0);
              expect(
                snesRegisterConstraintsPossible(f, { ...mode, c: carry }),
              ).toBe(rows.length > 0);
              if (actual.possible) {
                const projected = common(
                  rows.map((r) => (highOnly ? r.input >>> 8 : r.input & 255)),
                );
                expect(actual.bits).toEqual({
                  known_mask: projected.known_mask | 0xff00,
                  value: projected.value,
                });
                for (const [key, flag] of [
                  ["negative", "n"],
                  ["zero", "z"],
                ] as const) {
                  const values = new Set(rows.map((r) => r[flag]));
                  expect(actual.flags[key]).toBe(
                    values.size === 1 ? rows[0]![flag] : null,
                  );
                }
                const cs = new Set(rows.map((r) => r.c));
                expect(actual.carry).toBe(cs.size === 1 ? rows[0]!.c : null);
                expect(
                  snesRegisterBits(f, highOnly ? "x_low" : "dbr", {
                    ...mode,
                    c: carry,
                  }).value,
                ).toBe(replacement);
              }
              expect(f).toEqual(snapshot);
            }
});
it("uses the original high-byte bound for carry without borrowing the replacement or assuming an omitted bound", () => {
  const f = facts(false, 0x40),
    ctx = { ...mode, c: true };
  expect(
    constrainSnesRegisterValue("x", { known_mask: 0xff7f, value: 1 }, f, ctx),
  ).toMatchObject({ possible: true, bits: { known_mask: 65535, value: 0x81 } });
  expect(snesRegisterBits(f, "dbr", ctx).value).toBe(0x40);
  delete f.condition_compare!.input_snapshot;
  expect(
    constrainSnesRegisterValue("x", { known_mask: 0xff7f, value: 1 }, f, ctx),
  ).toMatchObject({ possible: true, bits: { known_mask: 0xff7f, value: 1 } });
});
it("does not give an unknown comparison operand the literal right-hand value", () => {
  const f = facts();
  f.condition_compare!.operand = { known_mask: 0, value: 0 };
  f.condition_flags.zero = true;
  expect(
    constrainSnesRegisterValue("x", { known_mask: 0xff7f, value: 1 }, f, mode),
  ).toMatchObject({ possible: true, bits: { known_mask: 0xff7f, value: 1 } });
});
it("matches simultaneous XBA copies against pre-instruction identities when a DBR alias contains the other byte", () => {
  const before = facts();
  before.condition_compare = {
    ...comparison,
    byte_sources: { low: "a_low", high: null },
    active_flags: { negative: false, zero: false, carry: true },
  };
  before.register_aliases = { dbr: "a_high" };
  const after = structuredClone(before);
  copySnesRegisterValueRelations(
    after,
    before,
    [
      ["a_low", "a_high"],
      ["a_high", "a_low"],
    ],
    ["a_low", "a_high"],
  );
  expect(after.condition_compare).toEqual({
    ...before.condition_compare,
    byte_sources: { low: "a_high", high: null },
  });
  expect(before.condition_compare.byte_sources).toEqual({
    low: "a_low",
    high: null,
  });
});
it("rejects empty carriers and malformed original input snapshots without changing the producer width", () => {
  expect(snesComparePredicateSchema.safeParse(comparison).success).toBe(true);
  for (const edit of [
    { byte_sources: { low: null, high: null } },
    { width: true },
    { input_snapshot: { known_mask: 0, value: 0 } },
    { input_snapshot: { known_mask: 127, value: 128 } },
  ])
    expect(
      snesComparePredicateSchema.safeParse({ ...comparison, ...edit }).success,
    ).toBe(false);
  expect(
    snesComparePredicateSchema.safeParse({
      register: "dbr",
      width: false,
      origin_state: 7,
      byte_swap: true,
      input_snapshot: { known_mask: 0x7f7f, value: 1 },
      operand: comparison.operand,
      active_flags: comparison.active_flags,
    }).success,
  ).toBe(true);
  expect(
    snesComparePredicateSchema.safeParse({
      register: "a",
      width: true,
      origin_state: 7,
      input_snapshot: { known_mask: 0x7f7f, value: 1 },
      operand: comparison.operand,
      active_flags: comparison.active_flags,
    }).success,
  ).toBe(false);
});
it("includes original input bounds in semantic identity while keeping the snapshot fixed through retargeting", () => {
  const f = facts();
  expect(snesComparePredicateKey(f.condition_compare)).not.toEqual(
    snesComparePredicateKey({
      ...comparison,
      input_snapshot: { known_mask: 127, value: 1 },
    }),
  );
  const before = structuredClone(f);
  copySnesRegisterValueRelations(f, before, [["x_low", "a_high"]], ["a_high"]);
  expect(f.condition_compare!.input_snapshot).toEqual(
    comparison.input_snapshot,
  );
  expect(before.condition_compare!.input_snapshot).toEqual(
    comparison.input_snapshot,
  );
});
