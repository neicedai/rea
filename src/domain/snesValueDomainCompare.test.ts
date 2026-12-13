import { expect, it } from "vitest";
import type {
  SnesBits,
  SnesArithmeticEndpointPartition,
} from "./snesByteBits.js";
import { snesCompareValueDomain } from "./snesValueDomainCompare.js";
import {
  snesValueDomainFromPredicate,
  snesValueDomainContains,
  snesEmptyValueDomain,
  createSnesValueDomainMeter,
  type SnesValueDomainWidth,
  type SnesValueDomainFlags,
} from "./snesValueDomain.js";

const none: SnesValueDomainFlags = { carry: null, zero: null, negative: null };
const partitions: SnesArithmeticEndpointPartition[] = [];
const grow = (a: number[]) => {
  if (a.length === 4) {
    partitions.push([
      a[0]!,
      a[1]!,
      a[2]!,
      a[3]!,
    ] as SnesArithmeticEndpointPartition);
    return;
  }
  for (let i = 0; i <= Math.max(...a) + 1; i++) grow([...a, i]);
};
grow([0]);
const max = (width: SnesValueDomainWidth) => 2 ** width - 1;
const match = (row: number, wanted: SnesValueDomainFlags) =>
  (wanted.carry === null || wanted.carry === Boolean(row & 1)) &&
  (wanted.zero === null || wanted.zero === Boolean(row & 2)) &&
  (wanted.negative === null || wanted.negative === Boolean(row & 4));
const nativeRow = (a: number, b: number, width: SnesValueDomainWidth) => {
  const result = (a - b + 2 ** width) % 2 ** width;
  return (
    Number(a >= b) +
    2 * Number(result === 0) +
    4 * Number(result >= 2 ** (width - 1))
  );
};
const summarize = (
  rows: Map<number, number>,
  wanted: SnesValueDomainFlags,
  allowed: number,
) => {
  const accepted = new Set<number>();
  let support = 0;
  for (const [a, choices] of rows)
    for (let row = 0; row < 8; row++)
      if (choices & allowed & (1 << row) && match(row, wanted)) {
        accepted.add(a);
        support |= 1 << row;
      }
  return { accepted, support };
};
const check = (
  actual: ReturnType<typeof snesCompareValueDomain>,
  width: SnesValueDomainWidth,
  expected: ReturnType<typeof summarize>,
) => {
  expect(actual.possible).toBe(expected.accepted.size !== 0);
  expect(actual.support).toBe(expected.support);
  let known = max(width),
    value = expected.accepted.values().next().value ?? 0;
  for (const a of expected.accepted) known &= ~(a ^ value);
  expect(actual.bits).toEqual(
    expected.accepted.size ? { known_mask: known, value: value & known } : null,
  );
  for (const [name, bit] of [
    ["carry", 1],
    ["zero", 2],
    ["negative", 4],
  ] as const) {
    const choices = new Set<boolean>();
    for (let row = 0; row < 8; row++)
      if (expected.support & (1 << row)) choices.add(Boolean(row & bit));
    expect(actual.flags[name]).toBe(
      choices.size === 1 ? choices.values().next().value : null,
    );
  }
  for (let a = 0; a <= max(width); a++)
    if (snesValueDomainContains(actual.domain, a) !== expected.accepted.has(a))
      throw new Error(`Wrong admitted original LHS ${width}/${a}`);
};
const compatible = (
  a: number,
  b: number,
  p: SnesArithmeticEndpointPartition,
  width: SnesValueDomainWidth,
) => {
  const bytes = [a & 255, a >>> 8, b & 255, b >>> 8],
    active = width === 8 ? [0, 2] : [0, 1, 2, 3];
  return active.every((i) =>
    active.every((j) => p[i] !== p[j] || bytes[i] === bytes[j]),
  );
};
const wantedCases: readonly (readonly [SnesValueDomainFlags, number])[] = [
  [none, 255],
  [none, 0x12],
  [none, 0x28],
  [{ carry: true, zero: null, negative: false }, 0x3a],
  [{ carry: null, zero: false, negative: true }, 0x33],
  [{ carry: false, zero: true, negative: null }, 255],
];
const irregular = (a: number) =>
  (((a * 0x45d9f3b) ^ (a >>> 3) ^ (a << 7)) >>> 0) % 17 < 8;

it("intersects nonproduct original LHS sets, partial RHS and every endpoint partition before wanted/allowed row admission", () => {
  let models = 0,
    examinedPairs = 0;
  const digits = [0, 1, 14, 15, 127, 128, 142, 143, 255];
  for (const width of [8, 16] as const) {
    const inputs = Array.from({ length: max(width) + 1 }, (_, a) => a).filter(
        (a) =>
          width === 8
            ? (a >= 1 && a <= 14) || (a >= 129 && a <= 142)
            : digits.includes(a & 255) &&
              digits.includes(a >>> 8) &&
              a !== 0x800f &&
              a !== 0xff00,
      ),
      domain = snesValueDomainFromPredicate(width, (a) => inputs.includes(a)),
      rhs: SnesBits =
        width === 8
          ? { known_mask: 0xff70, value: 0xa500 }
          : { known_mask: 0x7070, value: 0 },
      operands = Array.from({ length: max(width) + 1 }, (_, b) => b).filter(
        (b) => ((b ^ rhs.value) & rhs.known_mask & max(width)) === 0,
      );
    for (const partition of partitions) {
      const rows = new Map<number, number>();
      for (const a of inputs)
        for (const b of operands) {
          examinedPairs++;
          if (!compatible(a, b, partition, width)) continue;
          rows.set(a, (rows.get(a) ?? 0) | (1 << nativeRow(a, b, width)));
        }
      for (const [wanted, allowed] of wantedCases) {
        check(
          snesCompareValueDomain(
            domain,
            rhs,
            partition,
            wanted,
            undefined,
            allowed,
          ),
          width,
          summarize(rows, wanted, allowed),
        );
        models++;
      }
    }
  }
  expect(partitions).toHaveLength(15);
  expect(models).toBe(180);
  expect(examinedPairs).toBe(1226880);
});

it("closes crossed high/low borrow on an irregular full-word domain with one concrete class-qualified RHS per input", () => {
  const inputs = Array.from({ length: 65536 }, (_, a) => a).filter(irregular),
    domain = snesValueDomainFromPredicate(16, irregular),
    cases: readonly {
      partition: SnesArithmeticEndpointPartition;
      rhs: SnesBits;
      operand: (a: number) => number;
    }[] = [
      {
        partition: [0, 1, 0, 1],
        rhs: { known_mask: 0, value: 0 },
        operand: (a) => a,
      },
      {
        partition: [0, 1, 1, 0],
        rhs: { known_mask: 0, value: 0 },
        operand: (a) => ((a & 255) << 8) | (a >>> 8),
      },
      {
        partition: [0, 1, 1, 2],
        rhs: { known_mask: 0xff00, value: 0 },
        operand: (a) => a >>> 8,
      },
      {
        partition: [0, 1, 2, 0],
        rhs: { known_mask: 255, value: 0 },
        operand: (a) => (a & 255) << 8,
      },
    ];
  let pairs = 0,
    queries = 0;
  for (const model of cases) {
    const rows = new Map<number, number>();
    for (const a of inputs) {
      rows.set(a, 1 << nativeRow(a, model.operand(a), 16));
      pairs++;
    }
    for (const [wanted, allowed] of wantedCases) {
      check(
        snesCompareValueDomain(
          domain,
          model.rhs,
          model.partition,
          wanted,
          undefined,
          allowed,
        ),
        16,
        summarize(rows, wanted, allowed),
      );
      queries++;
    }
  }
  expect({ pairs, queries }).toEqual({ pairs: 123440, queries: 24 });
});

it("excludes comparison flag rows introduced only by a widened bitcube while retaining legal original inputs", () => {
  for (const width of [8, 16] as const) {
    const bound = 2 ** (width - 1) - 1,
      inputs = Array.from({ length: max(width) + 1 }, (_, a) => a).filter(
        (a) =>
          width === 8
            ? (a >= 1 && a <= 14) || (a >= 129 && a <= 142)
            : (a >= 1 && a < bound) || (a > bound + 1 && a < max(width)),
      ),
      domain = snesValueDomainFromPredicate(width, (a) => inputs.includes(a)),
      rhs = { known_mask: max(width), value: width === 8 ? 15 : bound },
      rows = new Map(
        inputs.map((a) => [a, 1 << nativeRow(a, rhs.value, width)]),
      );
    const actual = snesCompareValueDomain(domain, rhs, undefined, none);
    check(actual, width, summarize(rows, none, 255));
    expect(actual.support).toBe(0x12);
    for (const wanted of [none, { carry: true, zero: false, negative: true }]) {
      const impossible = snesCompareValueDomain(
        domain,
        rhs,
        undefined,
        wanted,
        undefined,
        0x20,
      );
      expect(impossible.possible).toBe(false);
      expect(impossible.support).toBe(0);
    }
    const phantom = width === 8 ? 143 : 65535,
      legal = snesCompareValueDomain(
        snesValueDomainFromPredicate(width, (a) => a === phantom),
        rhs,
        undefined,
        none,
      );
    expect(legal.support).toBe(0x20);
  }
});

it("combines every allowed-row mask with nullable flag queries without returning result bits in place of input bits", () => {
  const inputs = Array.from({ length: 256 }, (_, a) => a).filter(
      (a) => (a & 15) !== 0 && (a & 15) !== 15,
    ),
    domain = snesValueDomainFromPredicate(8, (a) => inputs.includes(a)),
    rhs = { known_mask: 0x7e, value: 0 },
    rows = new Map<number, number>(),
    wanted: SnesValueDomainFlags[] = [
      none,
      { ...none, carry: false },
      { ...none, carry: true },
      { ...none, negative: false },
      { ...none, negative: true },
      { ...none, zero: false },
      { ...none, zero: true },
    ];
  for (const a of inputs)
    for (const b of [0, 1, 128, 129])
      rows.set(a, (rows.get(a) ?? 0) | (1 << nativeRow(a, b, 8)));
  let queries = 0;
  for (let allowed = 0; allowed < 256; allowed++)
    for (const flags of wanted) {
      check(
        snesCompareValueDomain(
          domain,
          rhs,
          undefined,
          flags,
          undefined,
          allowed,
        ),
        8,
        summarize(rows, flags, allowed),
      );
      queries++;
    }
  expect(queries).toBe(1792);
});

it("prunes inactive high endpoints in byte comparisons and observes conflicts, emptiness and cancellation", () => {
  const lhs = snesValueDomainFromPredicate(8, (a) => a === 1 || a === 128),
    rhs = { known_mask: 0xff00, value: 0xa500 };
  for (const partition of partitions) {
    const same = partition[0] === partition[2],
      rows = new Map<number, number>();
    for (const a of [1, 128])
      for (let b = 0; b < 256; b++)
        if (!same || a === b)
          rows.set(a, (rows.get(a) ?? 0) | (1 << nativeRow(a, b, 8)));
    check(
      snesCompareValueDomain(lhs, rhs, partition, none),
      8,
      summarize(rows, none, 255),
    );
  }
  const empty = snesCompareValueDomain(
    lhs,
    { known_mask: 255, value: 2 },
    [0, 1, 0, 2],
    none,
  );
  expect(empty.possible).toBe(false);
  expect(
    snesCompareValueDomain(snesEmptyValueDomain(16), rhs, undefined, none)
      .support,
  ).toBe(0);
  const input = snesValueDomainFromPredicate(16, irregular),
    before = structuredClone(input),
    pre = new AbortController();
  pre.abort();
  expect(() =>
    snesCompareValueDomain(
      input,
      { known_mask: 0, value: 0 },
      undefined,
      none,
      { signal: pre.signal },
    ),
  ).toThrow("cancelled");
  const controller = new AbortController(),
    meter = createSnesValueDomainMeter();
  expect(() =>
    snesCompareValueDomain(
      input,
      { known_mask: 0, value: 0 },
      undefined,
      none,
      {
        signal: controller.signal,
        meter,
        checkpoint: (work) => {
          if (work >= 256) controller.abort();
        },
      },
    ),
  ).toThrow("cancelled");
  expect(meter.work).toBeGreaterThanOrEqual(256);
  expect(input).toEqual(before);
});

it("bounds irregular and universal unknown-RHS queries by the finite DAG and flag automaton without word-pair enumeration", () => {
  const cases = [
    { predicate: () => true, wanted: none, allowed: 255 },
    { predicate: irregular, wanted: none, allowed: 0x12 },
    {
      predicate: irregular,
      wanted: { carry: true, zero: false, negative: true },
      allowed: 255,
    },
  ];
  for (const model of cases) {
    const domain = snesValueDomainFromPredicate(16, model.predicate),
      rows = new Map<number, number>();
    for (let a = 0; a < 65536; a++) {
      if (!model.predicate(a)) continue;
      let support = 8;
      if (a >= 1) support |= 2;
      if (a >= 32768) support |= 32;
      if (a < 32767) support |= 1;
      if (a < 65535) support |= 16;
      rows.set(a, support);
    }
    const meter = createSnesValueDomainMeter(),
      actual = snesCompareValueDomain(
        domain,
        { known_mask: 0, value: 0 },
        undefined,
        model.wanted,
        { meter },
        model.allowed,
      );
    check(actual, 16, summarize(rows, model.wanted, model.allowed));
    expect(actual.domain.nodes.length).toBeLessThanOrEqual(5475);
    expect(meter.work).toBeGreaterThan(0);
  }
}, 15000);
