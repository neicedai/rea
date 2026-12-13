import assert from "node:assert/strict";
import { expect, it } from "vitest";
import {
  snesValueDomainFromPredicate,
  snesValueDomainFromBits,
  snesValueDomainContains,
  snesEmptyValueDomain,
  createSnesValueDomainMeter,
  type SnesValueDomainWidth,
  type SnesValueDomain,
} from "./snesValueDomain.js";
import {
  snesMapValueDomain,
  snesTranslateValueDomain,
} from "./snesValueDomainImage.js";

const full = (width: SnesValueDomainWidth) => (width === 8 ? 255 : 65535);
const values = (
  width: SnesValueDomainWidth,
  predicate: (value: number) => boolean,
) =>
  Array.from({ length: full(width) + 1 }, (_, value) => value).filter(
    predicate,
  );
const parity = (domain: SnesValueDomain, expected: Set<number>) => {
  for (let value = 0; value <= full(domain.width); value++)
    assert.equal(
      snesValueDomainContains(domain, value),
      expected.has(value),
      `image width ${domain.width} value ${value}`,
    );
};
const irregular = (a: number) =>
  (((a * 0x45d9f3b) ^ (a >>> 3) ^ (a << 7)) >>> 0) % 17 < 8;

it("translates complete byte and word input domains through exact final carry/borrow and N/Z admission", () => {
  const models: [SnesValueDomainWidth, (value: number) => boolean][] = [
    [8, (a) => a > 0 && a < 16],
    [8, () => true],
    [16, (a) => a > 0 && a < 16],
    [16, (a) => a >= 0xfff1],
    [16, (a) => a !== 0],
    [16, (a) => (a & 255) === a >>> 8],
    [16, irregular],
  ];
  let specimens = 0,
    originalInputs = 0;
  for (const [width, predicate] of models) {
    const domain = snesValueDomainFromPredicate(width, predicate),
      original = values(width, predicate);
    for (const delta of [1, -1] as const) {
      const expected = new Set<number>();
      let support = 0;
      for (const a of original) {
        const b = (a + delta) & full(width);
        expected.add(b);
        support |=
          1 << (Number(b === 0) + 2 * Number((b & (1 << (width - 1))) !== 0));
        originalInputs++;
      }
      const actual = snesTranslateValueDomain(domain, delta, { count: width });
      parity(actual.domain, expected);
      expect(actual.nz_support).toBe(support);
      specimens++;
    }
  }
  expect({ specimens, originalInputs }).toEqual({
    specimens: 14,
    originalInputs: 193904,
  });
});

it("changes either byte of a real word factor while retaining the untouched byte correlation and byte-width N/Z", () => {
  const predicates = [
    irregular,
    (a: number) => (a & 255) === a >>> 8,
    (a: number) =>
      [0, 1, 0x100, 0x101, 0x7fff, 0x8000, 0x80ff, 0xff00, 0xffff].includes(a),
  ];
  let specimens = 0;
  for (const predicate of predicates) {
    const domain = snesValueDomainFromPredicate(16, predicate),
      original = values(16, predicate);
    for (const part of [0, 1] as const)
      for (const delta of [1, -1] as const) {
        const expected = new Set<number>(),
          shift = part * 8,
          mask = 255 << shift;
        let support = 0;
        for (const a of original) {
          const byte = (((a >>> shift) & 255) + delta) & 255;
          expected.add((a & ~mask) | (byte << shift));
          support |= 1 << (Number(byte === 0) + 2 * Number((byte & 128) !== 0));
        }
        const actual = snesTranslateValueDomain(domain, delta, {
          count: 8,
          part,
        });
        parity(actual.domain, expected);
        expect(actual.nz_support).toBe(support);
        specimens++;
      }
  }
  expect(specimens).toBe(12);
  const hidden = snesValueDomainFromBits(16, {
    known_mask: 65535,
    value: 0x8000,
  });
  expect(snesTranslateValueDomain(hidden, 1, { count: 8 }).nz_support).toBe(1);
  expect(snesTranslateValueDomain(hidden, -1, { count: 8 }).nz_support).toBe(4);
});

it("maps admitted scalar inputs to exact known logical/shift/rotate images without an independent operand product", () => {
  const operations: [
    string,
    (a: number, mask: number, sign: number) => number,
  ][] = [
    ["AND", (a, mask) => a & (mask === 255 ? 0x0f : 0x00ff)],
    ["ORA", (a, mask) => a | (mask === 255 ? 0x80 : 0x8080)],
    ["EOR", (a, mask) => a ^ (mask === 255 ? 0x80 : 0x8080)],
    ["ASL", (a) => a * 2],
    ["LSR", (a) => Math.floor(a / 2)],
    ["ROL-C0", (a) => a * 2],
    ["ROL-C1", (a) => a * 2 + 1],
    ["ROR-C0", (a) => Math.floor(a / 2)],
    ["ROR-C1", (a, _mask, sign) => Math.floor(a / 2) + sign],
  ];
  let specimens = 0,
    visited = 0;
  for (const width of [8, 16] as const) {
    const original = values(width, irregular),
      domain = snesValueDomainFromPredicate(width, irregular),
      mask = full(width),
      sign = 1 << (width - 1);
    for (const [, operation] of operations) {
      const expected = new Set(
        original.map((a) => operation(a, mask, sign) & mask),
      );
      let calls = 0;
      const actual = snesMapValueDomain(domain, (a) => {
        calls++;
        return operation(a, mask, sign) & mask;
      });
      parity(actual, expected);
      expect(calls).toBe(original.length);
      specimens++;
      visited += calls;
    }
  }
  expect({ specimens, visited }).toEqual({ specimens: 18, visited: 278847 });
});

it("reports only new N/Z support while old C/V remain external to the unary primitive", () => {
  let oldRows = 0;
  for (let row = 0; row < 16; row++) {
    const original = values(8, (a) => {
        const difference = (a - 0x80) & 255;
        return (
          a >= 0x80 === Boolean(row & 1) &&
          (difference === 0) === Boolean(row & 2) &&
          Boolean(difference & 128) === Boolean(row & 4)
        );
      }),
      domain = snesValueDomainFromPredicate(8, (a) => original.includes(a));
    for (const delta of [1, -1] as const) {
      const actual = snesTranslateValueDomain(domain, delta, { count: 8 });
      let expectedFullSupport = 0,
        lifted = 0;
      for (const a of original) {
        const b = (a + delta) & 255,
          fresh =
            (row & 9) | (Number(b === 0) << 1) | (Number((b & 128) !== 0) << 2);
        expectedFullSupport |= 1 << fresh;
      }
      for (let nz = 0; nz < 4; nz++)
        if (actual.nz_support & (1 << nz))
          lifted |= 1 << ((row & 9) | ((nz & 1) << 1) | ((nz & 2) << 1));
      expect(lifted).toBe(expectedFullSupport);
    }
    oldRows++;
  }
  expect(oldRows).toBe(16);
});

it("keeps empty images empty and rejects invalid mapper results without mutating source knowledge", () => {
  let calls = 0;
  expect(
    snesMapValueDomain(snesEmptyValueDomain(16), () => {
      calls++;
      return -1;
    }),
  ).toEqual(snesEmptyValueDomain(16));
  expect(calls).toBe(0);
  expect(
    snesTranslateValueDomain(snesEmptyValueDomain(16), 1, { count: 16 }),
  ).toEqual({ domain: snesEmptyValueDomain(16), nz_support: 0 });
  for (const width of [8, 16] as const) {
    const domain = snesValueDomainFromBits(width, {
        known_mask: full(width),
        value: 1,
      }),
      before = structuredClone(domain);
    for (const bad of [-1, full(width) + 1, 0.5, NaN, Infinity])
      expect(() => snesMapValueDomain(domain, () => bad)).toThrow(RangeError);
    expect(domain).toEqual(before);
  }
  expect(() =>
    snesTranslateValueDomain(
      snesValueDomainFromBits(8, { known_mask: 255, value: 0 }),
      1,
      { count: 16 },
    ),
  ).toThrow(RangeError);
});

it("uses a small symbolic cursor for ordinary word domains and checks cancellation during both strategies", () => {
  const domain = snesValueDomainFromPredicate(16, (a) => a !== 0);
  for (const delta of [1, -1] as const) {
    const meter = createSnesValueDomainMeter(),
      result = snesTranslateValueDomain(
        domain,
        delta,
        { count: 16 },
        { meter },
      );
    expect(result.domain.nodes).toHaveLength(8);
    expect(meter.work).toBeLessThan(1024);
    expect(meter.peak_memo_entries).toBeLessThanOrEqual(64);
  }
  const pre = new AbortController();
  pre.abort();
  expect(() =>
    snesMapValueDomain(domain, (a) => a, { signal: pre.signal }),
  ).toThrow("cancelled");
  for (const strategy of ["symbolic", "bitmap"]) {
    const controller = new AbortController(),
      meter = createSnesValueDomainMeter(),
      control = {
        signal: controller.signal,
        meter,
        checkpoint: (work: number) => {
          if (work >= 256) controller.abort();
        },
      };
    expect(() =>
      strategy === "symbolic"
        ? snesTranslateValueDomain(domain, 1, { count: 16 }, control)
        : snesMapValueDomain(domain, (a) => a, control),
    ).toThrow("cancelled");
    expect(meter.work).toBe(256);
  }
});
