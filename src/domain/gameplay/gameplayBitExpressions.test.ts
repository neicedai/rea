import { expect, it } from "vitest";
import { GameplayBitExpressions } from "./gameplayBitExpressions.js";

type Input = { access_ref: string; point: number; bit: number; epoch: number };
const expressionsForTrace = () =>
  new GameplayBitExpressions<Input>((left, right) => left.point - right.point);

function inputs(reverse = false) {
  const expressions = expressionsForTrace();
  const source = (point: number) => ({
    access_ref: `/code_trace/instructions/${point}/data_reads/0`,
    point,
    bit: 0,
    epoch: point,
  });
  const make = (point: number) => expressions.input(source(point));
  const [earlier, later] = reverse
    ? [make(20), make(10)].reverse()
    : [make(10), make(20)];
  return { expressions, earlier: earlier!, later: later! };
}
function concreteTable(table: number) {
  const result: boolean[] = [];
  for (const earlier of [false, true])
    for (const later of [false, true])
      result.push((table & (1 << (Number(earlier) * 2 + Number(later)))) !== 0);
  return result;
}
function usesBoth(rows: readonly boolean[]) {
  return (
    (rows[0] !== rows[2] || rows[1] !== rows[3]) &&
    (rows[0] !== rows[1] || rows[2] !== rows[3])
  );
}

it("matches every two-input Boolean function and both source allocation orders to literal four-row truth", () => {
  let examined = 0;
  for (const reverse of [false, true])
    for (let expected = 0; expected < 16; expected++) {
      const { expressions: e, earlier: p, later: c } = inputs(reverse);
      const rows = concreteTable(expected);
      let expression = 0;
      for (let row = 0; row < 4; row++) {
        if (!rows[row]) continue;
        const lhs = row >= 2 ? p : e.invert(p),
          rhs = row % 2 === 1 ? c : e.invert(c);
        expression = e.operation(
          "ORA",
          expression,
          e.operation("AND", lhs, rhs),
        );
      }
      const pair = e.pair(expression);
      if (usesBoth(rows)) {
        expect(pair).toMatchObject({
          earlier: { point: 10 },
          later: { point: 20 },
          truth_table: expected,
        });
      } else {
        expect(pair).toBeNull();
        if (rows.every((value) => !value)) expect(expression).toBe(0);
        else if (rows.every(Boolean)) expect(expression).toBe(1);
        else {
          const leaf =
            e.inputSource(expression) ?? e.inputSource(e.invert(expression));
          expect(leaf).not.toBeNull();
        }
      }
      examined += rows.length;
    }
  expect(examined).toBe(128);
});

it("recognizes algebraically different press/release forms without confusing complements or constants", () => {
  const { expressions: e, earlier: p, later: c } = inputs();
  const changed = e.operation("EOR", c, p);
  const press = e.operation("AND", changed, c),
    otherPress = e.operation("AND", e.invert(p), c);
  expect(e.pair(press)?.truth_table).toBe(2);
  expect(e.pair(otherPress)?.truth_table).toBe(2);
  expect(e.pair(e.operation("AND", changed, p))?.truth_table).toBe(4);
  expect(e.pair(e.operation("AND", p, c))?.truth_table).toBe(8);
  expect(e.pair(changed)?.truth_table).toBe(6);
  expect(e.pair(e.invert(changed))?.truth_table).toBe(9);
  expect(e.operation("EOR", p, p)).toBe(0);
  expect(e.operation("AND", p, e.invert(p))).toBe(0);
  expect(e.operation("ORA", p, e.invert(p))).toBe(1);
  expect(e.operation("EOR", e.operation("EOR", p, c), p)).toBe(c);
});

it("keeps unknown storage, different bits of one read and larger support distinct from two actual samples", () => {
  const { expressions: e, earlier: p, later: c } = inputs();
  const unknown = e.opaque("/code_trace/instructions/5/data_reads/0", 0);
  expect(e.pair(e.operation("AND", c, e.invert(unknown)))).toBeNull();
  expect(e.operation("EOR", unknown, unknown)).toBe(0);
  expect(
    e.pair(
      e.operation(
        "EOR",
        unknown,
        e.opaque("/code_trace/instructions/6/data_reads/0", 0),
      ),
    ),
  ).toBeNull();
  const sameRead = e.input({
    access_ref: "/code_trace/instructions/10/data_reads/0",
    point: 10,
    bit: 1,
    epoch: 10,
  });
  expect(e.pair(e.operation("EOR", p, sameRead))).toBeNull();
  const third = e.input({
    access_ref: "/code_trace/instructions/30/data_reads/0",
    point: 30,
    bit: 0,
    epoch: 30,
  });
  const larger = e.operation("EOR", e.operation("EOR", p, c), third);
  expect(e.pair(larger)).toBeNull();
  expect(e.operation("EOR", larger, larger)).toBe(0);
  expect(e.operation("AND", larger, 1)).toBe(larger);
  expect(e.pair(e.operation("AND", larger, c))).toBeNull();
});

it("retains a long multi-sample DAG with linear nodes rather than enumerating temporal assignments", () => {
  const e = expressionsForTrace();
  let expression = 0;
  for (let point = 0; point < 10000; point++) {
    const leaf = e.input({
      access_ref: `/code_trace/instructions/${point}/data_reads/0`,
      point,
      bit: 0,
      epoch: point,
    });
    expression = e.operation("EOR", expression, leaf);
  }
  expect(e.size()).toBe(20001);
  expect(e.pair(expression)).toBeNull();
  expect(e.operation("EOR", expression, expression)).toBe(0);
});

it("uses the producer's admitted order rather than read IDs or expression allocation order and refuses unordered reads", () => {
  type Leaf = {
    access_ref: string;
    bit: number;
    chain: string;
    ordinal: number;
  };
  const expressions = new GameplayBitExpressions<Leaf>((left, right) =>
      left.chain === right.chain ? left.ordinal - right.ordinal : null,
    ),
    later = expressions.input({
      access_ref: "/states/2/read",
      bit: 7,
      chain: "local",
      ordinal: 9,
    }),
    earlier = expressions.input({
      access_ref: "/states/90/read",
      bit: 7,
      chain: "local",
      ordinal: 3,
    });
  const press = expressions.operation(
    "AND",
    expressions.operation("EOR", later, earlier),
    later,
  );
  expect(expressions.pair(press)).toEqual({
    earlier: {
      access_ref: "/states/90/read",
      bit: 7,
      chain: "local",
      ordinal: 3,
    },
    later: { access_ref: "/states/2/read", bit: 7, chain: "local", ordinal: 9 },
    truth_table: 2,
  });
  const otherRoot = expressions.input({
      access_ref: "/states/1/read",
      bit: 7,
      chain: "other",
      ordinal: 4,
    }),
    samePoint = expressions.input({
      access_ref: "/states/2/read/high",
      bit: 7,
      chain: "local",
      ordinal: 9,
    });
  expect(
    expressions.pair(expressions.operation("EOR", later, otherRoot)),
  ).toBeNull();
  expect(
    expressions.pair(expressions.operation("EOR", later, samePoint)),
  ).toBeNull();
});
