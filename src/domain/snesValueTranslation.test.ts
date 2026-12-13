import { expect, it } from "vitest";
import {
  snesHighValueTranslation,
  snesLogicalByteTranslation,
  completeSnesValueTranslation,
} from "./snesValueTranslation.js";
import type { SnesBits, SnesLogicalOperation } from "./snesByteBits.js";

it("combines byte differences only when independent concrete words have one common difference", () => {
  let cases = 0,
    complete = 0,
    partial = 0;
  for (let mask = 0; mask < 256; mask++)
    for (let value = mask; ; value = (value - 1) & mask) {
      const lows = Array.from({ length: 256 }, (_, n) => n).filter(
        (n) => (n & mask) === value,
      );
      for (const lowOffset of [0, 1, 2, 15, 127, 128, 129, 254, 255])
        for (const highOffset of [0, 256, 32768, 65280]) {
          const differences = new Set<number>();
          for (const high of [0, 1, 255])
            for (const low of lows) {
              const before = high * 256 + low;
              const after =
                (((high + (highOffset >>> 8)) & 255) << 8) |
                ((low + lowOffset) & 255);
              differences.add((after - before) & 65535);
            }
          const actual = completeSnesValueTranslation(
            { width: 8, offset: lowOffset },
            highOffset,
            { known_mask: mask, value },
          );
          const expected =
            differences.size === 1
              ? { width: 16, offset: [...differences][0] }
              : { width: 8, offset: lowOffset };
          if (
            actual?.width !== expected.width ||
            actual.offset !== expected.offset
          )
            throw new Error(
              `Wrong complete difference ${JSON.stringify({ mask, value, lowOffset, highOffset, actual, expected })}`,
            );
          cases++;
          if (actual.width === 16) complete++;
          else partial++;
        }
      if (value === 0) break;
    }
  expect(cases).toBe(236196);
  expect(complete).toBeGreaterThan(100);
  expect(partial).toBeGreaterThan(100);
  for (const offset of [-257, -1, 255, 511])
    expect(
      completeSnesValueTranslation({ width: 8, offset }, 0, {
        known_mask: 255,
        value: 128,
      }),
    ).toEqual({ width: 16, offset: 65535 });
  expect(
    completeSnesValueTranslation(null, 0, { known_mask: 255, value: 0 }),
  ).toBeNull();
  expect(
    completeSnesValueTranslation({ width: 8, offset: 1 }, null, {
      known_mask: 255,
      value: 0,
    }),
  ).toEqual({ width: 8, offset: 1 });
  expect(
    completeSnesValueTranslation({ width: 16, offset: 65535 }, null, {
      known_mask: 0,
      value: 0,
    }),
  ).toEqual({ width: 16, offset: 65535 });
});

it("matches independent concrete byte differences for partial AND/ORA/EOR inputs and operands", () => {
  const constants = [0, 1, 2, 3, 7, 15, 63, 127, 128, 129, 192, 254, 255];
  const values = (bits: SnesBits) =>
    Array.from({ length: 256 }, (_, value) => value).filter(
      (value) => (value & bits.known_mask) === bits.value,
    );
  let cases = 0,
    proved = 0,
    unproved = 0;
  const check = (
    operation: SnesLogicalOperation,
    a: SnesBits,
    b: SnesBits,
    inputs = values(a),
    operands = values(b),
  ) => {
    let expected: number | null | undefined;
    outer: for (const input of inputs)
      for (const operand of operands) {
        const output =
          operation === "AND"
            ? input & operand
            : operation === "ORA"
              ? input | operand
              : input ^ operand;
        const difference = (output - input) & 255;
        if (expected !== undefined && expected !== difference) {
          expected = null;
          break outer;
        }
        expected = difference;
      }
    const actual = snesLogicalByteTranslation(operation, a, b);
    if (actual !== expected)
      throw new Error(
        `Wrong logical difference ${JSON.stringify({ operation, a, b, actual, expected })}`,
      );
    cases++;
    if (actual === null) unproved++;
    else proved++;
  };
  const operations = ["AND", "ORA", "EOR"] as const;
  for (let mask = 0; mask < 256; mask++)
    for (let value = mask; ; value = (value - 1) & mask) {
      const product = { known_mask: mask, value },
        compatible = values(product);
      for (const constant of constants) {
        const exact = { known_mask: 255, value: constant };
        for (const operation of operations) {
          check(operation, product, exact, compatible, [constant]);
          check(operation, exact, product, [constant], compatible);
        }
      }
      if (value === 0) break;
    }
  for (let a = 0; a < 256; a++)
    for (let b = 0; b < 256; b++)
      for (const operation of operations)
        check(
          operation,
          { known_mask: 255, value: a },
          { known_mask: 255, value: b },
          [a],
          [b],
        );
  let seed = 0x1b21;
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
  for (let i = 0; i < 4096; i++) {
    const am = next() & 255,
      av = (next() >>> 8) & am,
      bm = (next() >>> 16) & 255,
      bv = (next() >>> 24) & bm;
    for (const operation of operations)
      check(
        operation,
        { known_mask: am, value: av },
        { known_mask: bm, value: bv },
      );
  }
  expect(cases).toBe(720654);
  expect(proved).toBeGreaterThan(100);
  expect(unproved).toBeGreaterThan(100);
});

it("matches high-byte word differences for every low-byte bit product and concrete carry alternative", () => {
  let products = 0,
    cases = 0;
  for (let mask = 0; mask < 256; mask++)
    for (let value = mask; ; value = (value - 1) & mask) {
      products++;
      const lows = Array.from({ length: 256 }, (_, n) => n).filter(
        (n) => (n & mask) === value,
      );
      for (const page of [0, 1, 255])
        for (const lowOffset of [0, 1, 2, 127, 128, 254, 255]) {
          const offset = page * 256 + lowOffset,
            differences = new Set<number>();
          for (const high of [0, 1, 255])
            for (const low of lows) {
              const result = (high * 256 + low + offset) & 65535;
              differences.add((((result >>> 8) - high) & 255) * 256);
            }
          const actual = snesHighValueTranslation(
            { width: 16, offset },
            { known_mask: mask, value },
          );
          const expected = differences.size === 1 ? [...differences][0] : null;
          if (actual !== expected)
            throw new Error(
              `Wrong high translation ${JSON.stringify({ mask, value, offset, actual, expected })}`,
            );
          cases++;
        }
      if (value === 0) break;
    }
  expect(products).toBe(6561);
  expect(cases).toBe(137781);
});

it("requires a word translation and retains only unconditional page differences without low-byte proof", () => {
  expect(snesHighValueTranslation(null)).toBeNull();
  for (const offset of [0, 1, 255])
    expect(
      snesHighValueTranslation(
        { width: 8, offset },
        { known_mask: 255, value: 0 },
      ),
    ).toBeNull();
  for (const offset of [0, 256, 65280])
    expect(snesHighValueTranslation({ width: 16, offset })).toBe(offset);
  for (const offset of [1, 255, 65535])
    expect(snesHighValueTranslation({ width: 16, offset })).toBeNull();
});
