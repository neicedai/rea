import { expect, it } from "vitest";
import {
  normalizeSnesCompareOperandPartition,
  normalizeSnesComparePredicate,
  rebindSnesComparePredicate,
  snesCompareBits,
  snesComparePredicateKey,
  snesComparePredicateSchema,
  type SnesCompareFlags,
  type SnesComparePredicate,
} from "./snesComparePredicate.js";
import type {
  SnesArithmeticEndpointPartition,
  SnesBits,
} from "./snesByteBits.js";
import { initialSnesFlowFacts } from "./snesControlFlow.js";
import {
  snesRegisterBits,
  snesRegisterConstraintsPossible,
} from "./snesRegisterBits.js";
import {
  copySnesRegisterValueRelations,
  retireSnesRegisterValuePredicates,
} from "./snesValuePredicate.js";
import { snesValueSourceBits } from "./snesValueSource.js";
import type { SnesRegisterByte } from "./snesRegisterByte.js";

type Predicate = NonNullable<SnesComparePredicate>;
type OriginalPredicate = Omit<
  Extract<Predicate, { register: string }>,
  "byte_sources" | "byte_swap"
>;
type Pair = readonly [number, number];
type Bucket = { count: number; ones: number; zeros: number };
const bits = (known_mask: number, value = 0): SnesBits => ({
  known_mask,
  value,
});
const partitions: readonly SnesArithmeticEndpointPartition[] = [
  [0, 0, 0, 0],
  [0, 0, 0, 1],
  [0, 0, 1, 0],
  [0, 0, 1, 1],
  [0, 0, 1, 2],
  [0, 1, 0, 0],
  [0, 1, 0, 1],
  [0, 1, 0, 2],
  [0, 1, 1, 0],
  [0, 1, 1, 1],
  [0, 1, 1, 2],
  [0, 1, 2, 0],
  [0, 1, 2, 1],
  [0, 1, 2, 2],
  [0, 1, 2, 3],
];
const activeFlags = (mask: number): Predicate["active_flags"] => ({
  carry: (mask & 1) !== 0,
  zero: (mask & 2) !== 0,
  negative: (mask & 4) !== 0,
});
const predicate = (
  operand: SnesBits,
  partition?: SnesArithmeticEndpointPartition,
  width = false,
): OriginalPredicate => ({
  register: "a",
  origin_state: 56,
  width,
  operand,
  active_flags: activeFlags(7),
  ...(partition === undefined
    ? {}
    : {
        operand_partition: [
          partition[0],
          partition[1],
          partition[2],
          partition[3],
        ],
      }),
});
const flags: SnesCompareFlags[] = [];
for (const negative of [null, false, true])
  for (const zero of [null, false, true])
    for (const carry of [null, false, true])
      flags.push({ negative, zero, carry, overflow: true });

/** Complete finite bit cubes, independent of the production subtraction DP. */
const values = (bound: SnesBits, width: boolean): number[] => {
  const full = width ? 255 : 65535,
    unknown = Array.from({ length: width ? 8 : 16 }, (_, bit) => bit).filter(
      (bit) => (bound.known_mask & (1 << bit)) === 0,
    );
  return Array.from({ length: 2 ** unknown.length }, (_, choice) => {
    let value = bound.value & bound.known_mask & full;
    for (const [index, bit] of unknown.entries())
      if ((choice & (1 << index)) !== 0) value |= 1 << bit;
    return value;
  });
};
const sameEndpoints = (
  a: number,
  b: number,
  partition: SnesArithmeticEndpointPartition,
  narrow: boolean,
): boolean => {
  const endpoints = [a & 255, a >>> 8, b & 255, b >>> 8],
    active = narrow ? [0, 2] : [0, 1, 2, 3];
  return active.every((position) =>
    active.every(
      (other) =>
        partition[position] !== partition[other] ||
        endpoints[position] === endpoints[other],
    ),
  );
};
const cubePairs = (
  base: SnesBits,
  p: Predicate,
): { pairs: Pair[]; examined: number } => {
  const pairs: Pair[] = [],
    inputs = values(base, p.width),
    operands = values(p.operand, p.width),
    partition = p.operand_partition ?? [0, 1, 2, 3];
  for (const a of inputs)
    for (const b of operands)
      if (
        (p.input_snapshot === undefined ||
          (a & p.input_snapshot.known_mask) === p.input_snapshot.value) &&
        sameEndpoints(a, b, partition, p.width)
      )
        pairs.push([a, b]);
  return { pairs, examined: inputs.length * operands.length };
};
/** Whole integer subtraction supplies flags and original-input projections. */
const summarize = (pairs: Iterable<Pair>, narrow = false): Bucket[] => {
  const buckets = Array.from({ length: 8 }, () => ({
    count: 0,
    ones: 65535,
    zeros: 65535,
  }));
  for (const [a, b] of pairs) {
    const result = (a - b) & (narrow ? 255 : 65535),
      row =
        Number(a >= b) |
        (result === 0 ? 2 : 0) |
        ((result & (narrow ? 128 : 32768)) !== 0 ? 4 : 0),
      bucket = buckets[row]!;
    bucket.count++;
    bucket.ones &= a;
    bucket.zeros &= ~a;
  }
  return buckets;
};
const expected = (
  base: SnesBits,
  p: Predicate,
  selected: SnesCompareFlags,
  buckets: readonly Bucket[],
): ReturnType<typeof snesCompareBits> => {
  const admitted = buckets.flatMap((bucket, row) =>
    bucket.count > 0 &&
    (["carry", "zero", "negative"] as const).every(
      (flag, index) =>
        !p.active_flags[flag] ||
        selected[flag] === null ||
        selected[flag] === ((row & (1 << index)) !== 0),
    )
      ? [{ ...bucket, row }]
      : [],
  );
  if (admitted.length === 0) return { possible: false };
  const full = p.width ? 255 : 65535,
    ones = admitted.reduce((value, bucket) => value & bucket.ones, 65535),
    zeros = admitted.reduce((value, bucket) => value & bucket.zeros, 65535),
    joined = { ...selected };
  for (const [index, flag] of (
    ["carry", "zero", "negative"] as const
  ).entries()) {
    const choices = new Set(
      admitted.map((bucket) => (bucket.row & (1 << index)) !== 0),
    );
    if (p.active_flags[flag] && joined[flag] === null)
      joined[flag] = choices.size === 1 ? [...choices][0]! : null;
  }
  return {
    possible: true,
    bits: {
      known_mask: ((ones | zeros) & full) | (base.known_mask & ~full),
      value: (ones & full) | (base.value & base.known_mask & ~full),
    },
    flags: joined,
  };
};
const check = (
  base: SnesBits,
  p: Predicate,
  buckets: readonly Bucket[],
  allActiveMasks = true,
): number => {
  let queries = 0;
  for (const active of allActiveMasks ? [0, 1, 2, 3, 4, 5, 6, 7] : [7])
    for (const selected of flags) {
      const relation = { ...p, active_flags: activeFlags(active) };
      expect(snesCompareBits(base, relation, selected)).toEqual(
        expected(base, relation, selected, buckets),
      );
      queries++;
    }
  return queries;
};

it("matches all fifteen original endpoint partitions for every nullable C/N/Z and active-flag subset", () => {
  let admitted = 0,
    examined = 0,
    queries = 0;
  for (const partition of partitions) {
    const base = bits(0x7e7e),
      p = predicate(bits(0x7e7e), partition),
      model = cubePairs(base, p);
    admitted += model.pairs.length;
    examined += model.examined;
    queries += check(base, p, summarize(model.pairs));
  }
  expect({ admitted, examined, queries }).toEqual({
    admitted: 756,
    examined: 3840,
    queries: 3240,
  });
});

it("closes cross-byte borrow and equality against complete original-word domains", () => {
  const all = Array.from({ length: 65536 }, (_, a) => a),
    cases: readonly {
      p: Predicate;
      rhs: (a: number) => number;
    }[] = [
      { p: predicate(bits(0xff00), [0, 1, 1, 2]), rhs: (a) => a >>> 8 },
      { p: predicate(bits(0xff00), [0, 1, 0, 2]), rhs: (a) => a & 255 },
      { p: predicate(bits(0), [0, 1, 0, 1]), rhs: (a) => a },
      {
        p: predicate(bits(0), [0, 1, 1, 0]),
        rhs: (a) => ((a & 255) << 8) | (a >>> 8),
      },
    ];
  for (const model of cases)
    check(
      bits(0),
      model.p,
      summarize(all.map((a): Pair => [a, model.rhs(a)])),
      false,
    );
  const independent = predicate(bits(0), undefined, true),
    pairs = Array.from({ length: 65536 }, (_, v): Pair => [v & 255, v >>> 8]);
  check(bits(0), independent, summarize(pairs, true), false);
});

it("meets snapshots and class bounds before projecting terminal-admitted original inputs", () => {
  const models: readonly { base: SnesBits; p: Predicate }[] = [
    {
      base: bits(0xff00),
      p: {
        ...predicate(bits(0xff00), [0, 1, 1, 2]),
        input_snapshot: bits(0x00fe),
      },
    },
    {
      base: bits(0xff00),
      p: {
        ...predicate(bits(0xff00), [0, 1, 1, 2]),
        input_snapshot: bits(0x0080, 0x0080),
      },
    },
    {
      base: bits(0xff7f),
      p: {
        ...predicate(bits(0xffff, 0x0080), [0, 1, 0, 2]),
        input_snapshot: bits(0x0080),
      },
    },
    {
      base: bits(0xfffe),
      p: {
        ...predicate(bits(0xffff), [0, 1, 0, 2]),
        input_snapshot: bits(1, 1),
      },
    },
    {
      base: bits(0xff7e, 0x7f00),
      p: predicate(bits(0xff7e, 0x7f00), [0, 1, 2, 2]),
    },
    {
      base: bits(0xfffe, 0x8000),
      p: predicate(bits(0xffff, 0x7fff)),
    },
    {
      base: bits(0xfffe, 0x7ffe),
      p: predicate(bits(0xffff, 0x8000)),
    },
    {
      base: bits(0xffff),
      p: {
        ...predicate(bits(0xffff)),
        input_snapshot: bits(1, 1),
      },
    },
  ];
  let admitted = 0,
    examined = 0,
    queries = 0;
  for (const model of models) {
    const cube = cubePairs(model.base, model.p);
    admitted += cube.pairs.length;
    examined += cube.examined;
    queries += check(model.base, model.p, summarize(cube.pairs));
  }
  expect({ admitted, examined, queries }).toEqual({
    admitted: 134,
    examined: 131097,
    queries: 1728,
  });
});

it("prunes hidden high-byte bounds before byte comparisons while retaining raw base high bits", () => {
  let admitted = 0,
    examined = 0,
    queries = 0;
  for (const partition of partitions) {
    const p = {
        ...predicate(bits(0xff00, 0xa500), partition, true),
        input_snapshot: bits(0x7e),
      },
      base = bits(0xff7e, 0x5a00),
      model = cubePairs(base, p);
    admitted += model.pairs.length;
    examined += model.examined;
    queries += check(base, p, summarize(model.pairs, true));
    const normalized = normalizeSnesCompareOperandPartition(partition, true);
    expect(normalized).toEqual(
      partition[0] === partition[2] ? [0, 1, 0, 2] : undefined,
    );
    expect(
      snesCompareBits(
        base,
        {
          ...predicate(p.operand, normalized, true),
          input_snapshot: p.input_snapshot,
        },
        flags[0]!,
      ),
    ).toEqual(snesCompareBits(base, p, flags[0]!));
  }
  expect({ admitted, examined, queries }).toEqual({
    admitted: 10260,
    examined: 15360,
    queries: 3240,
  });
});

it("constrains only real surviving original bytes through split, exchanged and lost carriers", () => {
  const relation = predicate(bits(0xff00), [0, 1, 1, 2]),
    mode = { e: false, m: true, x: false, c: null };
  for (const highOnly of [false, true]) {
    const f = initialSnesFlowFacts();
    f.condition_compare = highOnly
      ? {
          ...relation,
          register: "dbr",
          byte_swap: true,
        }
      : {
          ...relation,
          register: null,
          width: false,
          byte_sources: { low: "x_low", high: null },
        };
    f.condition_flags = { negative: null, zero: true, overflow: true };
    f.register_byte_facts = {
      a_low: null,
      a_high: null,
      x_low: null,
      x_high: {
        known_mask: 255,
        value: 0xa5,
        origin_state: 1,
        origin_byte: 1,
      },
      y_low: null,
      y_high: null,
      d_low: null,
      d_high: null,
      dbr: null,
    };
    f.a_low = 0x40;
    f.a_high = 0x88;
    expect(snesRegisterConstraintsPossible(f, mode)).toBe(true);
    expect(snesRegisterBits(f, highOnly ? "dbr" : "x_low", mode)).toEqual(
      bits(255),
    );
    expect(snesRegisterBits(f, "x_high", mode)).toEqual({
      ...bits(255, 0xa5),
      origin_state: 1,
      origin_byte: 1,
    });
    expect(snesRegisterBits(f, "a_low", mode)).toEqual(bits(255, 0x40));
    expect(snesRegisterBits(f, "a_high", mode)).toEqual(bits(255, 0x88));
  }
  const bytes: Record<SnesRegisterByte, SnesBits> = {
    a_low: bits(255, 0x55),
    a_high: bits(255, 0x55),
    x_low: bits(255, 0x55),
    x_high: bits(255, 0x55),
    y_low: bits(255, 0x55),
    y_high: bits(255, 0x55),
    d_low: bits(255, 0x55),
    d_high: bits(255, 0x55),
    dbr: bits(255, 0x55),
  };
  bytes.x_low = bits(255, 0x80);
  bytes.dbr = bits(255, 0);
  const split = rebindSnesComparePredicate(relation, {
    register: null,
    byte_sources: { low: "x_low", high: "dbr" },
  });
  if (split === null) throw new Error("Expected original split carrier");
  expect(snesValueSourceBits(bytes, split)).toEqual(bits(65535, 0x80));
  expect(
    snesCompareBits(snesValueSourceBits(bytes, split), split, {
      negative: null,
      zero: true,
      overflow: null,
      carry: null,
    }),
  ).toEqual({ possible: false });
});

it("keeps canonical original expressions in strict schemas and semantic keys", () => {
  for (const partition of partitions) {
    const normalized = normalizeSnesCompareOperandPartition(partition, false),
      p = predicate(bits(0), normalized);
    expect(snesComparePredicateSchema.safeParse(p).success).toBe(true);
    expect(normalized).toEqual(
      partition === partitions[14] ? undefined : partition,
    );
  }
  const cross = predicate(bits(0xff00), [0, 1, 1, 2]);
  for (const operand_partition of [
    [0, 1, 2, 3],
    [1, 0, 0, 2],
    [0, 2, 2, 1],
    [0, 1, 1],
    [0, 1, 1, 4],
    [0, 1, 1, 2, 3],
    null,
  ])
    expect(
      snesComparePredicateSchema.safeParse({ ...cross, operand_partition })
        .success,
    ).toBe(false);
  for (const partition of partitions)
    expect(
      snesComparePredicateSchema.safeParse({
        ...predicate(bits(0), partition, true),
      }).success,
    ).toBe(partition === partitions[7]);
  expect(
    snesComparePredicateSchema.safeParse({ ...cross, ram_version: 1 }).success,
  ).toBe(false);
  expect(
    snesComparePredicateSchema.safeParse({
      ...cross,
      register: null,
      width: false,
      byte_sources: { low: null, high: null },
    }).success,
  ).toBe(false);
  expect(snesComparePredicateKey(cross)).not.toEqual(
    snesComparePredicateKey(predicate(cross.operand)),
  );
  expect(snesComparePredicateKey(cross)).toEqual(
    snesComparePredicateKey({ ...cross, origin_state: 99 }),
  );
  expect(snesComparePredicateKey(cross, true)).not.toEqual(
    snesComparePredicateKey({ ...cross, origin_state: 99 }, true),
  );
  const fullSelf = predicate(bits(0), [0, 1, 0, 1]);
  expect(
    normalizeSnesComparePredicate(bits(0), fullSelf, {
      negative: false,
      zero: true,
      overflow: null,
      carry: true,
    }),
  ).toBe(null);
});

it("preserves the historical operand partition across genuine copies and retires the last carrier", () => {
  const original = {
      ...predicate(bits(0xff00), [0, 1, 1, 2]),
      input_snapshot: bits(0x7e7e),
    },
    f = initialSnesFlowFacts();
  f.condition_compare = structuredClone(original);
  const before = structuredClone(f);
  copySnesRegisterValueRelations(
    f,
    before,
    [
      ["a_low", "x_high"],
      ["a_high", "dbr"],
    ],
    ["a_low", "a_high", "x_high", "dbr"],
  );
  expect(f.condition_compare).toEqual({
    register: null,
    width: false,
    origin_state: original.origin_state,
    byte_sources: { low: "x_high", high: "dbr" },
    operand: original.operand,
    operand_partition: original.operand_partition,
    input_snapshot: original.input_snapshot,
    active_flags: original.active_flags,
  });
  expect(before.condition_compare).toEqual(original);
  const exchanged = rebindSnesComparePredicate(original, {
    register: "y",
    byte_swap: true,
  });
  expect(exchanged).toEqual({ ...original, register: "y", byte_swap: true });
  retireSnesRegisterValuePredicates(f, ["x_high", "dbr"]);
  expect(f.condition_compare).toBe(null);
});
