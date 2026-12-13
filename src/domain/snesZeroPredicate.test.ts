import { expect, it } from "vitest";
import { z } from "zod";
import { Ajv } from "ajv";
import { Ajv2020 } from "ajv/dist/2020.js";
import {
  forgetSnesZeroFlags,
  lowerSnesZeroPredicate,
  normalizeSnesBitJoint,
  projectSnesZeroPredicate,
  snesBitJointSchema,
  snesZeroInputContribution,
  snesZeroInputInitial,
  snesZeroPredicateMask,
  snesZeroPredicateSignature,
  type SnesBitJoint,
  type SnesZeroTable,
} from "./snesZeroPredicate.js";
import type { SnesConditionFlags } from "./snesConditionFlags.js";
import {
  snesBitOperation,
  type SnesFlagInputTests,
} from "./snesConditionSupport.js";
import type { SnesArithmeticEndpointPartition } from "./snesByteBits.js";

type Bits = { known_mask: number; value: number };
type Record = {
  input: number;
  negative: boolean;
  overflow: boolean;
  zero: boolean;
};
const bits = (known_mask: number, value = 0): Bits => ({ known_mask, value });
const tables = (fill = 0x55): SnesBitJoint["tables"] => [
  fill,
  fill,
  fill,
  fill,
  fill,
  fill,
  fill,
  fill,
];
const joint = (entries = tables()): SnesBitJoint => ({
  kind: "bit-joint",
  tables: entries,
});
const flagChoices = [null, false, true] as const;
const queries: SnesConditionFlags[] = [];
for (const negative of flagChoices)
  for (const overflow of flagChoices)
    for (const zero of flagChoices) queries.push({ negative, overflow, zero });
const values = (base: Bits, narrow = false): number[] => {
  const width = narrow ? 8 : 16,
    free = Array.from({ length: width }, (_, bit) => bit).filter(
      (bit) => (base.known_mask & (1 << bit)) === 0,
    );
  return Array.from({ length: 2 ** free.length }, (_, pattern) => {
    let value = base.value & base.known_mask;
    for (const [index, bit] of free.entries())
      if (pattern & (1 << index)) value |= 1 << bit;
    return value;
  });
};
/** Decode independent literal atoms; no helper transition or projection as oracle. */
const atoms = (
  table: number,
): { low: number; high: number; contribution: number }[] => {
  const result = [];
  for (const low of [0, 1])
    for (const high of [0, 1])
      for (const contribution of [0, 1])
        if ((table & (1 << (2 * (low + 2 * high) + contribution))) !== 0)
          result.push({ low, high, contribution });
  return result;
};
const encode = (record: Record) =>
  record.input +
  Number(record.negative) * 65536 +
  Number(record.overflow) * 131072 +
  Number(record.zero) * 262144;
const literalProjection = (
  base: Bits,
  records: readonly Record[],
  flags: SnesConditionFlags,
  narrow = false,
): ReturnType<typeof projectSnesZeroPredicate> => {
  const admitted = records.filter((record) =>
    (["negative", "overflow", "zero"] as const).every(
      (field) => flags[field] === null || flags[field] === record[field],
    ),
  );
  if (admitted.length === 0) return { possible: false };
  const joined = { ...flags };
  for (const field of ["negative", "overflow", "zero"] as const) {
    const actual = new Set(admitted.map((record) => record[field]));
    joined[field] ??= actual.size === 1 ? [...actual][0]! : null;
  }
  const full = narrow ? 255 : 65535,
    ones = admitted.reduce((value, record) => value & record.input, 65535),
    zeros = admitted.reduce((value, record) => value & ~record.input, 65535),
    observed = new Set(records.map(encode)),
    redundant = values(base, narrow).every((input) =>
      (joined.negative === null ? [false, true] : [joined.negative]).every(
        (negative) =>
          (joined.overflow === null ? [false, true] : [joined.overflow]).every(
            (overflow) =>
              (joined.zero === null ? [false, true] : [joined.zero]).every(
                (zero) =>
                  observed.has(encode({ input, negative, overflow, zero })),
              ),
          ),
      ),
    );
  return {
    possible: true,
    bits: {
      known_mask: ((ones | zeros) & full) | (base.known_mask & ~full),
      value: (ones & full) | (base.value & base.known_mask & ~full),
    },
    flags: joined,
    redundant,
  };
};
const requireEqual = (actual: unknown, expected: unknown, context: unknown) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected))
    expect(actual, JSON.stringify(context)).toEqual(expected);
};
/** Literal independent B choices define the nine possible linear AND tables. */
const linearTable = (low: number, high: number, narrow: boolean): number => {
  let table = 0;
  for (const a of [0, 1, 256, 257])
    for (const b0 of low === 2 ? [0, 1] : [low])
      for (const b1 of narrow ? [0] : high === 2 ? [0, 1] : [high]) {
        const tested = a & (b0 | (b1 << 8)),
          row = (a & 1) + 2 * (a >>> 8);
        table |= 1 << (2 * row + Number(tested !== 0));
      }
  return table;
};

it("normalizes every physically valid AND table without losing forbidden original input rows", () => {
  for (const narrow of [false, true]) {
    const linear = new Set<number>();
    for (const low of [0, 1, 2])
      for (const high of narrow ? [0] : [0, 1, 2])
        linear.add(linearTable(low, high, narrow));
    let possible = 0,
      lowered = 0;
    for (let table = 0; table < 256; table++) {
      const entries = tables();
      entries[0] = table;
      const expected =
          table !== 0 &&
          (table & 3) <= 1 &&
          (!narrow || (table & 15) === table >>> 4),
        actual = normalizeSnesBitJoint(entries, narrow);
      expect(actual.possible, `${table}/${narrow}`).toBe(expected);
      if (!actual.possible) continue;
      possible++;
      if ("kind" in actual.zero && actual.zero.kind === "bit-test") {
        lowered++;
        const low =
            (actual.zero.known_mask & 1) === 0 ? 2 : actual.zero.value & 1,
          high =
            (actual.zero.known_mask & 256) === 0
              ? 2
              : (actual.zero.value >>> 8) & 1;
        expect(linearTable(low, high, narrow)).toBe(table);
      } else expect(actual.zero).toEqual(joint(entries));
      expect("kind" in actual.zero && actual.zero.kind === "bit-test").toBe(
        linear.has(table),
      );
    }
    expect({ possible, lowered }).toEqual(
      narrow ? { possible: 7, lowered: 3 } : { possible: 127, lowered: 9 },
    );
  }
});

it("projects every pair of valid local relations and retains nonuniversal zero constraints", () => {
  const valid = Array.from({ length: 255 }, (_, i) => i + 1).filter(
    (table) => (table & 3) <= 1,
  );
  let models = 0,
    assignments = 0,
    checks = 0;
  for (const t0 of valid)
    for (const t7 of valid) {
      const entries = tables(),
        records: Record[] = [];
      entries[0] = t0;
      entries[7] = t7;
      for (const a of atoms(t0))
        for (const b of atoms(t7)) {
          const input = a.low + (a.high << 8) + (b.low << 7) + (b.high << 15),
            zero = (a.contribution | b.contribution) === 0;
          assignments++;
          for (const negative of [false, true])
            for (const overflow of [false, true])
              records.push({ input, negative, overflow, zero });
        }
      for (const zero of flagChoices) {
        const flags = { negative: null, overflow: null, zero },
          base = bits(0x7e7e);
        requireEqual(
          projectSnesZeroPredicate(base, joint(entries), false, flags),
          literalProjection(base, records, flags),
          { t0, t7, zero },
        );
        checks++;
      }
      models++;
    }
  expect({ models, assignments, checks }).toEqual({
    models: 16129,
    assignments: 200704,
    checks: 48387,
  });
}, 15000);

const guarded = (): SnesBitJoint => {
  const entries = tables();
  entries[6] = [0x11, 0x84];
  entries[7] = [0x11, 0x84];
  return joint(entries);
};
const signRecords = (base: Bits, forgotten = 0): Record[] =>
  values(base).flatMap((input) => {
    const negative = (input & 0x80) !== 0,
      overflow = (input & 0x40) !== 0,
      zero = (input & (((input & 255) << 8) | (input >>> 8))) === 0,
      records = [];
    for (const n of forgotten & 4 ? [false, true] : [negative])
      for (const v of forgotten & 8 ? [false, true] : [overflow])
        records.push({ input, negative: n, overflow: v, zero });
    return records;
  });

it("conditions original memory BIT N/V, then existentially forgets overwritten flags", () => {
  let bases = 0,
    checks = 0;
  for (let cube = 0; cube < 81; cube++) {
    let pattern = cube,
      known_mask = 0x3f3f,
      value = 0;
    for (const bit of [6, 7, 14, 15]) {
      const digit = pattern % 3;
      pattern = Math.floor(pattern / 3);
      if (digit !== 0) known_mask |= 1 << bit;
      if (digit === 2) value |= 1 << bit;
    }
    const base = bits(known_mask, value);
    for (const forgotten of [0, 4, 8, 12]) {
      const zero = forgetSnesZeroFlags(guarded(), false, forgotten),
        records = signRecords(base, forgotten);
      for (const flags of queries) {
        requireEqual(
          projectSnesZeroPredicate(base, zero, false, flags),
          literalProjection(base, records, flags),
          { base, forgotten, flags },
        );
        checks++;
      }
    }
    bases++;
  }
  expect({ bases, checks }).toEqual({ bases: 81, checks: 8748 });
});

it("uses original-domain universality for retirement, including rows with no possible contribution", () => {
  const entries = tables();
  entries[0] = 0x95;
  const base = bits(0xfefe);
  expect(
    projectSnesZeroPredicate(base, joint(entries), false, {
      negative: null,
      overflow: null,
      zero: true,
    }),
  ).toEqual({
    possible: true,
    bits: base,
    flags: { negative: null, overflow: null, zero: true },
    redundant: false,
  });
  entries[0] = 0x44;
  const selected = projectSnesZeroPredicate(
    bits(0xfefe),
    joint(entries),
    false,
    {
      negative: null,
      overflow: null,
      zero: true,
    },
  );
  expect(selected).toMatchObject({ possible: true, redundant: false });
  entries[0] = 0x55;
  expect(
    projectSnesZeroPredicate(base, joint(entries), false, {
      negative: null,
      overflow: null,
      zero: true,
    }),
  ).toMatchObject({ possible: true, redundant: true });
  entries[0] = 0;
  expect(
    projectSnesZeroPredicate(base, joint(entries), false, {
      negative: null,
      overflow: null,
      zero: null,
    }),
  ).toEqual({ possible: false });
});

it("keeps exact eight/two structural schema bounds separate from semantic table validity", () => {
  const actual = guarded();
  expect(snesBitJointSchema.safeParse(actual).success).toBe(true);
  for (const target of ["draft-7", "draft-2020-12"] as const) {
    const schema = z.toJSONSchema(snesBitJointSchema, { target }),
      validator =
        target === "draft-7"
          ? new Ajv({ strict: false }).compile(schema)
          : new Ajv2020({ strict: false }).compile(schema);
    expect(validator(actual)).toBe(true);
    for (const replacement of [
      actual.tables.slice(1),
      [...actual.tables, 0x55],
    ]) {
      const bad = { ...actual, tables: replacement };
      expect(snesBitJointSchema.safeParse(bad).success).toBe(false);
      expect(validator(bad)).toBe(false);
    }
    for (const guard of [[0x11], [0x11, 0x84, 0x55]]) {
      const replacement: unknown[] = [...actual.tables];
      replacement[7] = guard;
      const bad = { ...actual, tables: replacement };
      expect(snesBitJointSchema.safeParse(bad).success).toBe(false);
      expect(validator(bad)).toBe(false);
    }
    const semanticForgery = joint();
    semanticForgery.tables[0] = 0x56;
    expect(snesBitJointSchema.safeParse(semanticForgery).success).toBe(false);
    expect(validator(semanticForgery)).toBe(true);
  }
  expect(
    snesBitJointSchema.safeParse({ ...actual, current_frame: 1 }).success,
  ).toBe(false);
  const repeated = tables();
  repeated[7] = [0x95, 0x95];
  expect(normalizeSnesBitJoint(repeated, false)).toEqual({
    possible: true,
    zero: joint([0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x95]),
  });
});

const contributionChoices = (
  zero: SnesBitJoint,
  input: number,
  negative: boolean,
  overflow: boolean,
): number => {
  let outcomes = [0];
  for (let offset = 0; offset < 8; offset++) {
    const entry = zero.tables[offset]!,
      table =
        typeof entry === "number"
          ? entry
          : entry[Number(offset === 6 ? overflow : negative)]!,
      row = ((input >>> offset) & 1) + 2 * ((input >>> (offset + 8)) & 1),
      local = [0, 1].filter(
        (contribution) => (table & (1 << (2 * row + contribution))) !== 0,
      );
    outcomes = outcomes.flatMap((prefix) =>
      local.map((value) => prefix | value),
    );
  }
  return [...new Set(outcomes)].reduce((mask, value) => mask | (1 << value), 0);
};
const loweringModels = () => {
  const entries = tables();
  entries[0] = 0xb5;
  const cross = tables();
  cross[7] = 0x95;
  const byte = tables();
  byte[0] = 0xdd;
  const models: {
    zero: SnesBitJoint;
    width: boolean;
    currentWidth: boolean;
    known: Bits;
    byte_targets: [number, number];
    negative_mask: number;
    equal_original_bytes?: true;
  }[] = [
    {
      zero: joint(entries),
      width: false,
      currentWidth: false,
      known: bits(0),
      byte_targets: [1, 2],
      negative_mask: 0,
    },
    {
      zero: joint(entries),
      width: false,
      currentWidth: false,
      known: bits(0),
      byte_targets: [2, 1],
      negative_mask: 0,
    },
    {
      zero: joint(entries),
      width: false,
      currentWidth: false,
      known: bits(0),
      byte_targets: [1, 0],
      negative_mask: 0,
    },
    {
      zero: joint(entries),
      width: false,
      currentWidth: false,
      known: bits(256, 256),
      byte_targets: [1, 0],
      negative_mask: 0,
    },
    {
      zero: joint(cross),
      width: false,
      currentWidth: true,
      known: bits(0),
      byte_targets: [1, 0],
      negative_mask: 0x8000,
    },
    {
      zero: joint(entries),
      width: false,
      currentWidth: false,
      known: bits(0),
      byte_targets: [3, 2],
      negative_mask: 0,
    },
    {
      zero: joint(entries),
      width: false,
      currentWidth: false,
      known: bits(0),
      byte_targets: [1, 0],
      negative_mask: 0,
      equal_original_bytes: true,
    },
    {
      zero: joint(byte),
      width: true,
      currentWidth: false,
      known: bits(0),
      byte_targets: [2, 0],
      negative_mask: 0,
    },
    {
      zero: guarded(),
      width: false,
      currentWidth: true,
      known: bits(0),
      byte_targets: [0, 2],
      negative_mask: 0,
    },
  ];
  return models;
};
it("lowers swapped, partial, aliased and hidden original bytes without borrowing replacements", () => {
  let checks = 0;
  for (const model of loweringModels()) {
    const lowered = lowerSnesZeroPredicate(
        model.zero,
        model.width,
        model.currentWidth,
        model,
      ),
      relevant = snesZeroPredicateMask(model.zero, model.width),
      originalBits = Array.from(
        { length: model.width ? 8 : 16 },
        (_, bit) => bit,
      ).filter((bit) => (relevant & (1 << bit)) !== 0),
      originals = values(
        bits((model.width ? 255 : 65535) & ~relevant),
        model.width,
      );
    expect("kind" in lowered && lowered.paired).toBe(!model.currentWidth);
    for (const negative of [false, true])
      for (const overflow of [false, true])
        for (const current of [0, 1, 0x80, 0x100, 0x101, 0x8000, 0x8080]) {
          if (model.currentWidth && current > 255) continue;
          let expected = 0;
          for (const original of originals) {
            if (
              model.equal_original_bytes &&
              (original & 255) !== original >>> 8
            )
              continue;
            if (
              originalBits.some((bit) => {
                const value = (original >>> bit) & 1,
                  mask = 1 << bit,
                  targets =
                    model.byte_targets[bit >>> 3]! &
                    (model.currentWidth ? 1 : 3);
                return (
                  ((model.known.known_mask & mask) !== 0 &&
                    value !== Number((model.known.value & mask) !== 0)) ||
                  ((model.negative_mask & mask) !== 0 &&
                    value !== Number(negative)) ||
                  [0, 1].some(
                    (target) =>
                      (targets & (1 << target)) !== 0 &&
                      value !== ((current >>> ((bit & 7) + target * 8)) & 1),
                  )
                );
              })
            )
              continue;
            expected |= contributionChoices(
              model.zero,
              original,
              negative,
              overflow,
            );
          }
          expect(snesZeroInputInitial(lowered, negative, overflow)).toBe(1);
          expect(
            snesZeroInputContribution(
              lowered,
              negative,
              overflow,
              current,
              model.currentWidth ? 255 : 65535,
            ),
            JSON.stringify({ model, negative, overflow, current }),
          ).toBe(expected);
          checks++;
        }
  }
  expect(checks).toBe(220);
});

it("does not pretend a cross-byte expression has an independent linear signature", () => {
  const entries = tables();
  entries[0] = 0x95;
  expect(
    snesZeroPredicateSignature(joint(entries), false, bits(0), ["a", "b"]),
  ).toBe(undefined);
  expect(
    snesZeroPredicateSignature(
      { kind: "bit-test", known_mask: 65535, value: 0x0101 },
      false,
      bits(0),
      ["same", "same"],
    ),
  ).toBe(JSON.stringify([["same", 1]]));
});

it("keeps zero signatures independent of source order, locale and UTF-16 surrogate ordering", () => {
  const zero = { kind: "bit-test" as const, known_mask: 65535, value: 0x101 };
  for (const [first, second, ordered] of [
    ["x_low", "a_low", ["a_low", "x_low"]],
    ["dbr", "d_low", ["d_low", "dbr"]],
    ["é", "e\u0301", ["e\u0301", "é"]],
    ["\u{10000}", "\ue000", ["\ue000", "\u{10000}"]],
    ["a", "Z", ["Z", "a"]],
  ] as const) {
    const expected = JSON.stringify(ordered.map((source) => [source, 1]));
    expect(
      snesZeroPredicateSignature(zero, false, bits(0), [first, second]),
    ).toBe(expected);
    expect(
      snesZeroPredicateSignature(zero, false, bits(0), [second, first]),
    ).toBe(expected);
  }
});

it("retains literal AND truth from actual BIT/TSB/TRB producers, including qualified old zero rows", () => {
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
    ],
    unconstrained: SnesFlagInputTests = {
      known: bits(0),
      negative_mask: 0,
      negative_values: 3,
      zero: null,
    };
  let models = 0,
    assignments = 0,
    checks = 0;
  for (const narrow of [false, true])
    for (const operation of ["BIT", "TSB", "TRB"] as const)
      for (const partition of partitions) {
        const full = narrow ? 255 : 65535,
          base = bits(narrow ? 0x3e : 0x3e3e),
          inputs = values(base, narrow),
          observed = new Map<number, number>(),
          actual = snesBitOperation(operation, base, base, narrow ? 8 : 16, {
            tests: unconstrained,
            previous_mask: 65535,
            endpoint_partition: partition,
          });
        for (const a of inputs)
          for (const b of inputs) {
            const endpoints = [a & 255, a >>> 8, b & 255, b >>> 8],
              active = narrow ? [0, 2] : [0, 1, 2, 3];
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
            assignments++;
            for (const n of operation === "BIT"
              ? [Boolean(b & (narrow ? 128 : 32768))]
              : [false, true])
              for (const v of operation === "BIT"
                ? [Boolean(b & (narrow ? 64 : 16384))]
                : [false, true]) {
                const key = a + Number(n) * 65536 + Number(v) * 131072;
                observed.set(
                  key,
                  (observed.get(key) ?? 0) | ((a & b) === 0 ? 1 : 2),
                );
              }
          }
        const zero = actual.zero_test;
        if (zero === undefined)
          throw new Error("Nonempty tested producer must retain expression");
        for (const a of inputs)
          for (const n of [false, true])
            for (const v of [false, true]) {
              const supported =
                  observed.get(a + Number(n) * 65536 + Number(v) * 131072) ?? 0,
                result = projectSnesZeroPredicate(bits(full, a), zero, narrow, {
                  negative: n,
                  overflow: v,
                  zero: null,
                });
              if (supported === 0)
                requireEqual(
                  result,
                  { possible: false },
                  { operation, narrow, partition, a, n, v },
                );
              else
                requireEqual(
                  result,
                  {
                    possible: true,
                    bits: bits(full, a),
                    flags: {
                      negative: n,
                      overflow: v,
                      zero:
                        supported === 1 ? true : supported === 2 ? false : null,
                    },
                    redundant: true,
                  },
                  { operation, narrow, partition, a, n, v },
                );
              checks++;
            }
        models++;
      }
  expect({ models, assignments, checks }).toEqual({
    models: 90,
    assignments: 24912,
    checks: 12960,
  });
  const original: SnesZeroTable = [
    0x95, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x95,
  ];
  for (const oldZero of [false, true]) {
    const tests: SnesFlagInputTests = {
        ...unconstrained,
        zero: {
          kind: "joint",
          tables: [original, original, original, original],
          paired: true,
        },
      },
      base = bits(0x7e7e),
      operand = bits(65535, 0x8181),
      actual = snesBitOperation("BIT", base, operand, 16, {
        tests,
        previous_mask: 1 << (oldZero ? 2 : 0),
      });
    if (actual.zero_test === undefined)
      throw new Error("Qualified BIT has real admitted inputs");
    for (const a of values(base)) {
      const swap = ((a & 255) << 8) | (a >>> 8);
      if (((a & swap) === 0) !== oldZero) continue;
      const result = projectSnesZeroPredicate(
        bits(65535, a),
        actual.zero_test,
        false,
        { negative: true, overflow: false, zero: (a & 0x8181) === 0 },
      );
      expect(result.possible, JSON.stringify({ a, oldZero })).toBe(true);
    }
  }
});
