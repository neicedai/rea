import assert from "node:assert/strict";
import { expect, it } from "vitest";
import { z } from "zod";
import { Ajv } from "ajv";
import { Ajv2020 } from "ajv/dist/2020.js";
import {
  normalizeSnesValueDomain,
  snesEmptyValueDomain,
  snesUniversalValueDomain,
  snesValueDomainFromBits,
  snesValueDomainFromPredicate,
  snesFilterValueDomain,
  snesValueDomainContains,
  snesValueDomainCursor,
  snesValueDomainBits,
  snesValueDomainKey,
  snesUnionValueDomains,
  snesIntersectValueDomains,
  snesComplementValueDomain,
  snesRestrictValueDomain,
  snesCofactorValueDomain,
  snesProjectValueDomainByte,
  snesLiftValueDomainByte,
  snesLiftDiagonalValueDomain,
  snesSwapValueDomain,
  snesDiagonalValueDomain,
  snesValueDomainSchema,
  createSnesValueDomainMeter,
  type SnesValueDomain,
  type SnesValueDomainWidth,
  type SnesValueDomainFlags,
} from "./snesValueDomain.js";
import { snesCompareValueDomain } from "./snesValueDomainCompare.js";
import type {
  SnesBits,
  SnesArithmeticEndpointPartition,
} from "./snesByteBits.js";

const maximum = (width: SnesValueDomainWidth) => (width === 8 ? 255 : 65535);
const inputs = (width: SnesValueDomainWidth) =>
  Array.from({ length: maximum(width) + 1 }, (_, value) => value);
const values = (
  width: SnesValueDomainWidth,
  test: (value: number) => boolean,
) => new Set(inputs(width).filter(test));
const graph = (width: SnesValueDomainWidth, set: Set<number>) =>
  snesValueDomainFromPredicate(width, (value) => set.has(value));
const parity = (domain: SnesValueDomain, set: Set<number>) => {
  for (const value of inputs(domain.width))
    assert.equal(
      snesValueDomainContains(domain, value),
      set.has(value),
      `width ${domain.width}, value ${value}`,
    );
};
const common = (set: Set<number>, width: SnesValueDomainWidth) => {
  let known_mask = maximum(width),
    value = set.values().next().value ?? 0;
  for (const input of set) known_mask &= ~(value ^ input);
  return { known_mask, value: value & known_mask };
};
const irregular = (value: number) =>
  (((value * 0x45d9f3b) ^ (value >>> 3) ^ (value << 7)) >>> 0) % 17 < 8;
const noFlags: SnesValueDomainFlags = {
  carry: null,
  zero: null,
  negative: null,
};
const queries: SnesValueDomainFlags[] = [];
for (const carry of [null, false, true])
  for (const zero of [null, false, true])
    for (const negative of [null, false, true])
      queries.push({ carry, zero, negative });
const partitions: SnesArithmeticEndpointPartition[] = [];
const extend = (labels: number[]) => {
  if (labels.length === 4) {
    partitions.push([
      labels[0]!,
      labels[1]!,
      labels[2]!,
      labels[3]!,
    ] as SnesArithmeticEndpointPartition);
    return;
  }
  for (let label = 0; label <= Math.max(...labels) + 1; label++)
    extend([...labels, label]);
};
extend([0]);
const matches = (row: number, flags: SnesValueDomainFlags) =>
  (flags.carry === null || flags.carry === Boolean(row & 1)) &&
  (flags.zero === null || flags.zero === Boolean(row & 2)) &&
  (flags.negative === null || flags.negative === Boolean(row & 4));
const inferred = (support: number): SnesValueDomainFlags => {
  const result = { ...noFlags };
  for (const [name, bit] of [
    ["carry", 1],
    ["zero", 2],
    ["negative", 4],
  ] as const) {
    const choices = new Set<boolean>();
    for (let row = 0; row < 8; row++)
      if (support & (1 << row)) choices.add(Boolean(row & bit));
    result[name] = choices.size === 1 ? choices.values().next().value! : null;
  }
  return result;
};
const checkCompare = (
  domain: SnesValueDomain,
  rhs: SnesBits,
  partition: SnesArithmeticEndpointPartition | undefined,
  wanted: SnesValueDomainFlags,
  expected: Set<number>,
  support: number,
) => {
  const actual = snesCompareValueDomain(domain, rhs, partition, wanted);
  expect(actual.possible).toBe(expected.size !== 0);
  expect(actual.support).toBe(support);
  expect(actual.flags).toEqual(inferred(support));
  expect(actual.bits).toEqual(
    expected.size === 0 ? null : common(expected, domain.width),
  );
  parity(actual.domain, expected);
  return actual;
};

it("canonically normalizes exact byte and complete word sets, including a 5216-node irregular domain", () => {
  const models: [SnesValueDomainWidth, (a: number) => boolean][] = [
    [8, (a) => (a & 15) !== 0],
    [8, (a) => a > 0 && a < 16],
    [8, (a) => (a & 15) !== 0 && (a & 240) !== 0],
    [16, (a) => a > 0 && a < 16],
    [16, (a) => (a & 0x0101) !== 0 && (a & ~0x0101) === 0],
    [16, (a) => (a & 255) === a >>> 8],
    [16, irregular],
  ];
  let assignments = 0;
  for (const [width, test] of models) {
    const set = values(width, test),
      domain = graph(width, set);
    parity(domain, set);
    assignments += maximum(width) + 1;
    expect(normalizeSnesValueDomain(domain)).toEqual(domain);
    expect(snesValueDomainSchema.safeParse(domain).success).toBe(true);
    expect(snesValueDomainBits(domain)).toEqual({
      possible: true,
      bits: common(set, width),
    });
    expect(snesValueDomainKey(graph(width, new Set([...set].reverse())))).toBe(
      snesValueDomainKey(domain),
    );
    expect(domain.nodes.length).toBeLessThanOrEqual(width === 8 ? 77 : 5475);
    if (width === 16 && test === irregular)
      expect(domain.nodes.length).toBe(5216);
  }
  expect(assignments).toBe(262912);
  for (const width of [8, 16] as const) {
    expect(snesValueDomainFromPredicate(width, () => false)).toEqual(
      snesEmptyValueDomain(width),
    );
    expect(snesValueDomainFromPredicate(width, () => true)).toEqual(
      snesUniversalValueDomain(width),
    );
    expect(snesValueDomainBits(snesEmptyValueDomain(width))).toEqual({
      possible: false,
    });
    expect(snesValueDomainBits(snesUniversalValueDomain(width))).toEqual({
      possible: true,
      bits: { known_mask: 0, value: 0 },
    });
  }
});

it("intersects, unions, complements, restricts and cofactors without reducing a nonproduct set to common bits", () => {
  for (const width of [8, 16] as const) {
    const left = values(width, (a) => (a & 15) !== 0),
      right = values(width, (a) => a < 16),
      a = graph(width, left),
      b = graph(width, right),
      both = new Set([...left].filter((x) => right.has(x)));
    parity(snesIntersectValueDomains(a, b), both);
    parity(snesUnionValueDomains(a, b), new Set([...left, ...right]));
    parity(
      snesComplementValueDomain(a),
      values(width, (x) => !left.has(x)),
    );
    parity(
      snesRestrictValueDomain(a, { known_mask: maximum(width) ^ 15, value: 0 }),
      both,
    );
    expect(both.has(0)).toBe(false);
    expect(common(both, width).value).toBe(0);
    for (const row of [0, 1, 2, 3]) {
      const bit = 2,
        mask = (1 << bit) | (width === 8 ? 0 : 1 << (bit + 8)),
        forced =
          ((row & 1) << bit) | (width === 8 ? 0 : (row >>> 1) << (bit + 8));
      parity(
        snesCofactorValueDomain(a, bit, row),
        values(width, (value) => left.has((value & ~mask) | forced)),
      );
    }
    expect(snesFilterValueDomain(a, () => true)).toBe(a);
    parity(
      snesFilterValueDomain(a, (value) => value < 16),
      both,
    );
  }
  expect(() =>
    snesIntersectValueDomains(
      snesUniversalValueDomain(8),
      snesUniversalValueDomain(16),
    ),
  ).toThrow("width");
});

it("projects lost bytes and translates swap, hidden-high and actual diagonal views exactly", () => {
  const original = new Set([1, 0x100, 0x101, 0x8000, 0x8081]),
    domain = graph(16, original);
  for (const part of [0, 1] as const) {
    const selected = new Set(
        [...original].map((a) => (a >>> (part * 8)) & 255),
      ),
      projected = snesProjectValueDomainByte(domain, part);
    parity(projected, selected);
    parity(
      snesLiftValueDomainByte(projected, part),
      values(16, (a) => selected.has((a >>> (part * 8)) & 255)),
    );
  }
  parity(
    snesSwapValueDomain(domain),
    new Set([...original].map((a) => ((a & 255) << 8) | (a >>> 8))),
  );
  parity(
    snesDiagonalValueDomain(domain),
    values(8, (a) => original.has(a | (a << 8))),
  );
  const low = values(8, (a) => a > 0 && a < 16),
    byte = graph(8, low);
  parity(
    snesLiftDiagonalValueDomain(byte),
    new Set([...low].map((a) => a | (a << 8))),
  );
  const lifted = snesLiftValueDomainByte(byte, 0);
  parity(
    lifted,
    values(16, (a) => low.has(a & 255)),
  );
  expect(snesValueDomainContains(lifted, 0)).toBe(false);
  const lostLow = snesProjectValueDomainByte(
    graph(16, new Set([1, 0x100, 0x101])),
    1,
  );
  const replaced = snesRestrictValueDomain(
    snesLiftValueDomainByte(lostLow, 1),
    { known_mask: 255, value: 0 },
  );
  parity(replaced, new Set([0, 0x100]));
});

it("queries all fifteen physical endpoint partitions and nullable C/N/Z against literal whole integers", () => {
  expect(partitions).toHaveLength(15);
  let literalPairs = 0,
    models = 0;
  for (const width of [8, 16] as const) {
    const set =
        width === 8
          ? values(8, (a) => (a & 15) !== 0)
          : new Set([
              ...values(16, (a) => (a & 0x7e7e) === 0),
              0x7fff,
              0x8000,
              0xffff,
              0x00ff,
              0xff00,
            ]),
      domain = graph(width, set),
      rhs =
        width === 8
          ? { known_mask: 0xff7e, value: 0xa500 }
          : { known_mask: 0x7e7e, value: 0 },
      bs = inputs(width).filter(
        (b) =>
          (b & rhs.known_mask & maximum(width)) ===
          (rhs.value & maximum(width)),
      );
    for (const partition of partitions) {
      const rows = new Map<number, number>();
      for (const a of set)
        for (const b of bs) {
          literalPairs++;
          const endpoints = [a & 255, a >>> 8, b & 255, b >>> 8],
            active = width === 8 ? [0, 2] : [0, 1, 2, 3];
          if (
            active.some((i) =>
              active.some(
                (j) =>
                  partition[i] === partition[j] &&
                  endpoints[i] !== endpoints[j],
              ),
            )
          )
            continue;
          const result = (a - b) & maximum(width),
            row =
              Number(a >= b) +
              2 * Number(result === 0) +
              4 * Number((result & (1 << (width - 1))) !== 0);
          rows.set(a, (rows.get(a) ?? 0) | (1 << row));
        }
      for (const flags of queries) {
        const accepted = new Set<number>();
        let support = 0;
        for (const [a, possible] of rows)
          for (let row = 0; row < 8; row++)
            if (possible & (1 << row) && matches(row, flags)) {
              accepted.add(a);
              support |= 1 << row;
            }
        checkCompare(domain, rhs, partition, flags, accepted, support);
        models++;
      }
    }
  }
  expect(models).toBe(810);
  expect(literalPairs).toBe(19200);
}, 20000);

/** Independent unsigned subtraction regions in B, not a bit/carry DP. */
const possibleUnknownRhs = (
  a: number,
  row: number,
  width: SnesValueDomainWidth,
) => {
  const c = Boolean(row & 1),
    z = Boolean(row & 2),
    n = Boolean(row & 4),
    sign = 1 << (width - 1);
  if (z) return c && !n;
  let lower = c ? 0 : a + 1,
    upper = c ? a - 1 : maximum(width);
  if (c) {
    if (n) upper = Math.min(upper, a - sign);
    else lower = Math.max(lower, a - sign + 1);
  } else if (n) upper = Math.min(upper, a + sign);
  else lower = Math.max(lower, a + sign + 1);
  return lower <= upper;
};
it("keeps exact full-word irregular input sets under unknown RHS without enumerating word pairs", () => {
  const set = values(16, irregular),
    domain = graph(16, set),
    flags = [
      noFlags,
      { ...noFlags, carry: false },
      { ...noFlags, carry: true },
      { ...noFlags, zero: true },
      { ...noFlags, zero: false },
      { ...noFlags, negative: false },
      { ...noFlags, negative: true },
      { carry: false, zero: false, negative: false },
      { carry: true, zero: true, negative: true },
    ];
  for (const wanted of flags) {
    const accepted = new Set<number>();
    let support = 0;
    for (const a of set)
      for (let row = 0; row < 8; row++)
        if (matches(row, wanted) && possibleUnknownRhs(a, row, 16)) {
          accepted.add(a);
          support |= 1 << row;
        }
    checkCompare(
      domain,
      { known_mask: 0, value: 0 },
      undefined,
      wanted,
      accepted,
      support,
    );
  }
}, 20000);

it("retains exact selected input knowledge when subsequent comparisons replace P", () => {
  const original = snesValueDomainFromPredicate(8, (a) => (a & 15) !== 0),
    selected = snesCompareValueDomain(
      original,
      { known_mask: 255, value: 16 },
      undefined,
      { ...noFlags, carry: false },
    );
  expect(selected.possible).toBe(true);
  parity(selected.domain, new Set(Array.from({ length: 15 }, (_, i) => i + 1)));
  const last = snesCompareValueDomain(
    selected.domain,
    { known_mask: 255, value: 0 },
    undefined,
    noFlags,
  );
  expect(last.support).toBe(2);
  expect(last.flags.zero).toBe(false);
  expect(
    snesCompareValueDomain(
      selected.domain,
      { known_mask: 255, value: 1 },
      undefined,
      { ...noFlags, zero: true },
    ).bits,
  ).toEqual({ known_mask: 255, value: 1 });
  // LDX changes P, but an unchanged A domain stays nonzero; a real A write does not.
  expect(
    snesCompareValueDomain(
      original,
      { known_mask: 255, value: 0 },
      undefined,
      noFlags,
    ).support,
  ).toBe(0x22);
  expect(
    snesCompareValueDomain(
      snesValueDomainFromBits(8, { known_mask: 255, value: 0 }),
      { known_mask: 255, value: 0 },
      undefined,
      noFlags,
    ).support,
  ).toBe(8);
});

it("validates canonical reachable DAGs and keeps structural schemas separate from history", () => {
  const domain = snesValueDomainFromPredicate(16, (a) => a !== 0),
    invalid = [
      { ...domain, root: 99999 },
      { width: 16, root: 2, nodes: [[0, 2, 0, 0, 1]] },
      { width: 16, root: 2, nodes: [[0, 0, 0, 0, 0]] },
      { width: 8, root: 2, nodes: [[7, 0, 1, 1, 0]] },
      { ...domain, nodes: [...domain.nodes, [7, 0, 1, 0, 1]] },
    ];
  for (const value of invalid)
    expect(snesValueDomainSchema.safeParse(value).success).toBe(false);
  const draft7 = new Ajv({ strict: false }).compile(
      z.toJSONSchema(snesValueDomainSchema, { target: "draft-7" }),
    ),
    draft2020 = new Ajv2020({ strict: false }).compile(
      z.toJSONSchema(snesValueDomainSchema, { target: "draft-2020-12" }),
    );
  expect(draft7(domain)).toBe(true);
  expect(draft2020(domain)).toBe(true);
  expect(draft7({ ...domain, nodes: [[7, 0, 1, 0]] })).toBe(false);
  expect(draft2020({ ...domain, nodes: [[7, 0, 1, 0, 1, 9]] })).toBe(false);
  // A well-shaped false historical claim needs replay; structure cannot prove its origin.
  expect(
    snesValueDomainSchema.safeParse(
      snesValueDomainFromBits(8, { known_mask: 255, value: 0 }),
    ).success,
  ).toBe(true);
  let ref = domain.root;
  for (let level = 0; level < 8; level++)
    ref = snesValueDomainCursor(domain, ref, level, 0);
  expect(ref).toBe(0);
});

it("checks cancellation within finite operations and prunes known constants to one predicate leaf", () => {
  const pre = new AbortController();
  pre.abort();
  expect(() =>
    snesValueDomainFromPredicate(16, () => true, { signal: pre.signal }),
  ).toThrow("cancelled");
  const controller = new AbortController(),
    meter = createSnesValueDomainMeter();
  expect(() =>
    snesValueDomainFromPredicate(16, () => true, {
      signal: controller.signal,
      meter,
      checkpoint: (work) => {
        if (work >= 512) controller.abort();
      },
    }),
  ).toThrow("cancelled");
  expect(meter.work).toBe(512);
  const domain = snesValueDomainFromPredicate(16, irregular),
    before = structuredClone(domain),
    query = new AbortController();
  expect(() =>
    snesCompareValueDomain(
      domain,
      { known_mask: 0, value: 0 },
      undefined,
      noFlags,
      {
        signal: query.signal,
        checkpoint: (work) => {
          if (work >= 512) query.abort();
        },
      },
    ),
  ).toThrow("cancelled");
  expect(domain).toEqual(before);
  let leaves = 0;
  const constant = snesValueDomainFromBits(16, {
    known_mask: 65535,
    value: 0x8123,
  });
  expect(
    snesFilterValueDomain(constant, (value) => {
      leaves++;
      return value === 0x8123;
    }),
  ).toBe(constant);
  expect(leaves).toBe(1);
});

it("filters arbitrary allowed C/N/Z row unions in one terminal-admitted comparison query", () => {
  let pairs = 0,
    queries = 0;
  for (const width of [8, 16] as const) {
    const set =
        width === 8 ? values(8, (a) => (a & 15) !== 0) : values(16, irregular),
      domain = graph(width, set),
      rhs =
        width === 8
          ? { known_mask: 0, value: 0 }
          : { known_mask: 0x7ffe, value: 0 },
      operands = inputs(width).filter((b) => (b & rhs.known_mask) === 0),
      rows = new Map<number, number>();
    for (const a of set)
      for (const b of operands) {
        const result = (a - b) & maximum(width),
          row =
            Number(a >= b) +
            2 * Number(result === 0) +
            4 * Number((result & (1 << (width - 1))) !== 0);
        rows.set(a, (rows.get(a) ?? 0) | (1 << row));
        pairs++;
      }
    for (const allowed of [0, 0x12, 0x28, 0x81]) {
      const expected = new Set<number>();
      let support = 0;
      for (const [a, possible] of rows) {
        const admitted = possible & allowed;
        if (admitted !== 0) {
          expected.add(a);
          support |= admitted;
        }
      }
      const actual = snesCompareValueDomain(
        domain,
        rhs,
        undefined,
        noFlags,
        undefined,
        allowed,
      );
      expect(actual.possible).toBe(expected.size !== 0);
      expect(actual.support).toBe(support);
      expect(actual.flags).toEqual(inferred(support));
      expect(actual.bits).toEqual(
        expected.size === 0 ? null : common(expected, width),
      );
      parity(actual.domain, expected);
      queries++;
    }
  }
  expect({ pairs, queries }).toEqual({ pairs: 184880, queries: 8 });
});
