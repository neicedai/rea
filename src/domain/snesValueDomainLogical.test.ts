import { expect, it } from "vitest";
import {
  snesLogicalValueDomain,
  type SnesLogicalImageCoordinate,
  type SnesLogicalValueImageOptions,
} from "./snesValueDomainLogical.js";
import {
  snesEmptyValueDomain,
  snesUniversalValueDomain,
  snesValueDomainFromPredicate,
  snesValueDomainContains,
  createSnesValueDomainMeter,
  type SnesValueDomain,
} from "./snesValueDomain.js";
import type { SnesArithmeticEndpointPartition } from "./snesByteBits.js";

const operations = ["AND", "ORA", "EOR"] as const;
const partitions: SnesArithmeticEndpointPartition[] = [];
const partition = (prefix: number[]) => {
  if (prefix.length === 4) {
    partitions.push([
      prefix[0]!,
      prefix[1]!,
      prefix[2]!,
      prefix[3]!,
    ] as SnesArithmeticEndpointPartition);
    return;
  }
  for (let label = 0; label <= Math.max(...prefix) + 1; label++)
    partition([...prefix, label]);
};
partition([0]);
const projections: readonly (readonly [
  SnesLogicalImageCoordinate,
  SnesLogicalImageCoordinate,
])[] = [
  ["result_low", "result_high"],
  ["result_low", "input_low"],
  ["result_high", "input_high"],
  ["input_high", "input_low"],
];
const scalar = (
  a: number,
  b: number,
  options: SnesLogicalValueImageOptions,
) => {
  const mask = options.count === 8 ? 255 : 65535,
    result =
      (options.operation === "AND"
        ? a & b
        : options.operation === "ORA"
          ? a | b
          : a ^ b) & mask,
    word = result | (options.count === 8 ? a & 65280 : 0),
    coordinates = {
      result_low: word & 255,
      result_high: word >>> 8,
      input_low: a & 255,
      input_high: a >>> 8,
    },
    projection = options.projection ?? projections[0]!;
  return {
    word: coordinates[projection[0]] | (coordinates[projection[1]] << 8),
    nz: Number(result === 0) + 2 * Number(result >= (mask + 1) / 2),
  };
};
const compatible = (
  a: number,
  b: number,
  options: SnesLogicalValueImageOptions,
) => {
  const bytes = [a & 255, a >>> 8, b & 255, b >>> 8],
    labels = options.partition ?? [0, 1, 2, 3],
    count = options.count === 8 ? 3 : 4;
  for (let i = 0; i < count; i++)
    for (let j = 0; j < i; j++)
      if (labels[i] === labels[j] && bytes[i] !== bytes[j]) return false;
  return true;
};
const verify = (actual: SnesValueDomain, expected: Set<number>) => {
  for (let word = 0; word < 65536; word++)
    if (snesValueDomainContains(actual, word) !== expected.has(word))
      throw new Error(`Logical projection mismatch at ${word}`);
};
const irregular = (word: number) =>
  (((word * 0x45d9f3b) ^ (word >>> 3) ^ (word << 7)) >>> 0) % 17 < 8;

it("meets all fifteen physical partitions with partial independent RHS bytes and projects same admitted integer tuples", () => {
  const admitted = (word: number) => (word & 0x7e7e) === 0 && word !== 0x0100,
    input = snesValueDomainFromPredicate(16, admitted),
    lhs = Array.from({ length: 65536 }, (_, word) => word).filter(admitted);
  let models = 0,
    tuples = 0;
  expect(partitions).toHaveLength(15);
  for (const labels of partitions)
    for (const count of [8, 16] as const)
      for (const operation of operations)
        for (const projection of projections) {
          const options = {
              operation,
              count,
              operand: { known_mask: 0x7e7e, value: 0 },
              partition: labels,
              projection,
            },
            expected = new Set<number>();
          let support = 0;
          const rhs = Array.from(
            { length: count === 8 ? 256 : 65536 },
            (_, word) => word,
          ).filter((word) => (word & (count === 8 ? 0x7e : 0x7e7e)) === 0);
          for (const a of lhs)
            for (const b of rhs) {
              if (!compatible(a, b, options)) continue;
              const result = scalar(a, b, options);
              expected.add(result.word);
              support |= 1 << result.nz;
              tuples++;
            }
          const actual = snesLogicalValueDomain(input, options);
          verify(actual.domain, expected);
          expect(actual.nz_support).toBe(support);
          models++;
        }
  expect(models).toBe(360);
  expect(tuples).toBeGreaterThan(0);
});

it("computes full-width integer images for arbitrary LHS domains and known RHS without depending on projection for N/Z", () => {
  let models = 0,
    tuples = 0;
  for (const predicate of [irregular, (word: number) => word !== 0]) {
    const input = snesValueDomainFromPredicate(16, predicate);
    for (const count of [8, 16] as const)
      for (const operation of operations)
        for (const b of [0x0080, 0xff01]) {
          const options = {
              operation,
              count,
              operand: { known_mask: 65535, value: b },
            },
            expected = new Set<number>();
          let support = 0;
          for (let a = 0; a < 65536; a++) {
            if (!predicate(a)) continue;
            const result = scalar(a, b, options);
            expected.add(result.word);
            support |= 1 << result.nz;
            tuples++;
          }
          const actual = snesLogicalValueDomain(input, options);
          verify(actual.domain, expected);
          expect(actual.nz_support).toBe(support);
          models++;
        }
  }
  expect({ models, tuples }).toEqual({ models: 24, tuples: 1156740 });
  const input = snesValueDomainFromPredicate(16, (word) => word === 0x8001);
  for (const low of [
    "result_low",
    "result_high",
    "input_low",
    "input_high",
  ] as const)
    for (const high of [
      "result_low",
      "result_high",
      "input_low",
      "input_high",
    ] as const) {
      const options = {
          operation: "EOR" as const,
          count: 8 as const,
          operand: { known_mask: 65535, value: 1 },
          projection: [low, high] as const,
        },
        expected = scalar(0x8001, 1, options),
        actual = snesLogicalValueDomain(input, options);
      verify(actual.domain, new Set([expected.word]));
      expect(actual.nz_support).toBe(2);
    }
});

it("prunes real physical classes while ignoring all hidden RHS-high evidence in byte mode", () => {
  const input = snesValueDomainFromPredicate(16, (word) => word === 0x8001),
    options = {
      operation: "EOR" as const,
      count: 8 as const,
      operand: { known_mask: 65535, value: 0xff01 },
      partition: [0, 1, 0, 1] as const,
    };
  const actual = snesLogicalValueDomain(input, options);
  verify(actual.domain, new Set([0x8000]));
  expect(actual.nz_support).toBe(2);
  const constrained = snesLogicalValueDomain(snesUniversalValueDomain(16), {
    operation: "EOR",
    count: 8,
    operand: { known_mask: 255, value: 128 },
    partition: [0, 1, 1, 0],
    projection: ["input_low", "input_high"],
  });
  for (let word = 0; word < 65536; word++)
    if (
      snesValueDomainContains(constrained.domain, word) !==
      (word >>> 8 === 128)
    )
      throw new Error(`AH/BL shared class at ${word}`);
  expect(snesLogicalValueDomain(input, { ...options, count: 16 })).toEqual({
    domain: snesEmptyValueDomain(16),
    nz_support: 0,
  });
});

it("preserves empty/conflicting domains and shared cancellation without allocating word-pair products", () => {
  const options = {
    operation: "EOR" as const,
    count: 16 as const,
    operand: { known_mask: 0, value: 0 },
  };
  expect(snesLogicalValueDomain(snesEmptyValueDomain(16), options)).toEqual({
    domain: snesEmptyValueDomain(16),
    nz_support: 0,
  });
  expect(() =>
    snesLogicalValueDomain(snesEmptyValueDomain(8), options),
  ).toThrow(RangeError);
  const input = snesValueDomainFromPredicate(16, irregular),
    before = structuredClone(input),
    pre = new AbortController();
  pre.abort();
  expect(() =>
    snesLogicalValueDomain(input, options, { signal: pre.signal }),
  ).toThrow("cancelled");
  const controller = new AbortController(),
    meter = createSnesValueDomainMeter();
  expect(() =>
    snesLogicalValueDomain(input, options, {
      signal: controller.signal,
      meter,
      checkpoint: (work) => {
        if (work >= 256) controller.abort();
      },
    }),
  ).toThrow("cancelled");
  expect(meter.work).toBeGreaterThanOrEqual(256);
  expect(input).toEqual(before);
  const result = snesLogicalValueDomain(input, options);
  expect(result.domain).toEqual(snesUniversalValueDomain(16));
  expect(result.nz_support).toBe(7);
});
