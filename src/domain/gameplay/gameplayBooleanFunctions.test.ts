import { expect, it } from "vitest";
import { GameplayBooleanFunctions } from "./gameplayBooleanFunctions.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

it("canonically shares variables and exact equivalent functions without merging independent variables", () => {
  const functions = new GameplayBooleanFunctions(),
    later = functions.variable(100),
    first = functions.variable(0),
    second = functions.variable(1);
  expect(functions.variable(100)).toBe(later);
  expect(first).not.toBe(second);
  expect(functions.xor(first, first)).toBe(0);
  expect(functions.or(first, functions.not(first))).toBe(1);
  expect(functions.not(functions.not(first))).toBe(first);
  expect(
    functions.or(
      functions.and(first, second),
      functions.and(first, functions.not(second)),
    ),
  ).toBe(first);
  expect(functions.xor(functions.xor(first, later), later)).toBe(first);
  expect(functions.and(first, second)).toBe(functions.and(second, first));
  expect(functions.support(functions.xor(first, second))).toEqual([0, 1]);
});

it("matches independent Boolean truth tables, cofactors and witnesses", () => {
  const functions = new GameplayBooleanFunctions(),
    x = functions.variable(7),
    y = functions.variable(2),
    z = functions.variable(30),
    term = functions.xor(functions.and(x, functions.not(y)), z);
  for (const a of [false, true])
    for (const b of [false, true])
      for (const c of [false, true]) {
        const assignment = new Map([
          [7, a],
          [2, b],
          [30, c],
        ]);
        expect(functions.evaluate(term, assignment)).toBe((a && !b) !== c);
        expect(
          functions.evaluate(functions.restrict(term, 7, a), assignment),
        ).toBe((a && !b) !== c);
      }
  expect(functions.support(term)).toEqual([2, 7, 30]);
  expect(functions.restrict(term, 999, true)).toBe(term);
  expect(functions.evaluate(term, new Map())).toBeNull();
  expect(functions.evaluate(term, functions.witness(term)!)).toBe(true);
  expect(functions.witness(0)).toBeNull();
  expect([...functions.witness(1)!]).toEqual([]);
  expect(functions.support(0)).toEqual([]);
  expect(functions.support(1)).toEqual([]);
  expect(functions.evaluate(0, new Map())).toBe(false);
  expect(functions.evaluate(1, new Map())).toBe(true);
});

it("finds sensitivity through paired cofactors and preserves other variable assignments", () => {
  const functions = new GameplayBooleanFunctions(),
    target = functions.variable(0),
    other = functions.variable(1),
    term = functions.and(target, other),
    zero = functions.restrict(term, 0, false),
    one = functions.restrict(term, 0, true),
    change = functions.xor(zero, one),
    witness = functions.witness(change)!;
  expect(functions.support(change)).toEqual([1]);
  expect(witness.get(1)).toBe(true);
  expect(functions.evaluate(zero, witness)).toBe(false);
  expect(functions.evaluate(one, witness)).toBe(true);
  expect(
    functions.xor(
      functions.restrict(other, 0, false),
      functions.restrict(other, 0, true),
    ),
  ).toBe(0);
});

it("matches every three-variable truth function and its exact cofactors independently", () => {
  const functions = new GameplayBooleanFunctions(),
    orders = [10, 4, 99],
    variables = orders.map((order) => functions.variable(order)),
    assignments = Array.from(
      { length: 8 },
      (_, row) =>
        new Map(orders.map((order, bit) => [order, (row & (1 << bit)) !== 0])),
    ),
    minterms = assignments.map((assignment) =>
      variables.reduce(
        (term, variable, bit) =>
          functions.and(
            term,
            assignment.get(orders[bit]!) ? variable : functions.not(variable),
          ),
        1,
      ),
    );
  for (let truth = 0; truth < 256; truth++) {
    const selected = minterms.filter((_, row) => (truth & (1 << row)) !== 0),
      term = selected.reduce((left, right) => functions.or(left, right), 0),
      reversed = selected.reduceRight(
        (left, right) => functions.or(left, right),
        0,
      ),
      expected = (row: number) => (truth & (1 << row)) !== 0;
    expect(term).toBe(reversed);
    const support = orders
      .filter((_, bit) =>
        assignments.some(
          (_, row) => expected(row) !== expected(row ^ (1 << bit)),
        ),
      )
      .sort((left, right) => left - right);
    expect(functions.support(term)).toEqual(support);
    for (const [row, assignment] of assignments.entries()) {
      expect(functions.evaluate(term, assignment)).toBe(expected(row));
      for (const [bit, order] of orders.entries())
        for (const value of [false, true])
          expect(
            functions.evaluate(
              functions.restrict(term, order, value),
              assignment,
            ),
          ).toBe(expected((row & ~(1 << bit)) | (Number(value) << bit)));
    }
    const witness = functions.witness(term);
    if (truth === 0) expect(witness).toBeNull();
    else expect(functions.evaluate(term, witness!)).toBe(true);
  }
});

it("walks deeply nested functions iteratively in every public traversal", () => {
  const functions = new GameplayBooleanFunctions(),
    count = 12000;
  let term = 1;
  for (let order = count - 1; order >= 0; order--)
    term = functions.and(functions.variable(order), term);
  const support = functions.support(term),
    witness = functions.witness(term)!;
  expect(support).toHaveLength(count);
  expect(support[0]).toBe(0);
  expect(support[count - 1]).toBe(count - 1);
  expect(witness.size).toBe(count);
  expect(functions.evaluate(term, witness)).toBe(true);
  expect(functions.restrict(term, count - 1, false)).toBe(0);
  expect(functions.xor(term, functions.not(term))).toBe(1);
});

it("rejects malformed coordinates without selecting a missing term or variable", () => {
  const functions = new GameplayBooleanFunctions();
  for (const order of [
    -1,
    0.5,
    Number.NaN,
    Infinity,
    Number.MAX_SAFE_INTEGER + 1,
  ])
    expect(() => functions.variable(order)).toThrow(TypeError);
  for (const term of [-1, 0.5, 2, Number.NaN]) {
    expect(() => functions.not(term)).toThrow(TypeError);
    expect(() => functions.support(term)).toThrow(TypeError);
    expect(() => functions.restrict(term, 0, false)).toThrow(TypeError);
    expect(() => functions.witness(term)).toThrow(TypeError);
    expect(() => functions.evaluate(term, new Map())).toThrow(TypeError);
  }
  const high = functions.variable(Number.MAX_SAFE_INTEGER);
  expect(functions.support(high)).toEqual([Number.MAX_SAFE_INTEGER]);
});

it("precharges canonical nodes, work, caches and result collections without swallowing refusal", () => {
  const refused = new Error("Boolean representation refused"),
    phases = new Set<string>();
  let selected: string | undefined;
  const allocation: GameplayAllocation = {
      reserve(_bytes, phase) {
        phases.add(phase);
        if (phase === selected) throw refused;
      },
    },
    functions = new GameplayBooleanFunctions(allocation),
    x = functions.variable(0),
    y = functions.variable(1),
    term = functions.xor(x, y);
  for (const [phase, operation] of [
    ["boolean-function-node", () => functions.variable(20)],
    ["boolean-function-apply-frame", () => functions.and(term, x)],
    [
      "boolean-function-restrict-frame",
      () => functions.restrict(term, 1, true),
    ],
    ["boolean-function-support-result", () => functions.support(term)],
    ["boolean-function-witness-entry", () => functions.witness(term)],
    ["boolean-function-evaluate", () => functions.evaluate(term, new Map())],
  ] as const) {
    selected = phase;
    expect(operation).toThrow(refused);
  }
  selected = undefined;
  expect(
    functions.evaluate(
      term,
      new Map([
        [0, true],
        [1, false],
      ]),
    ),
  ).toBe(true);
  expect(phases.has("boolean-function-key")).toBe(true);
  expect(phases.has("boolean-function-apply-result")).toBe(true);
});
