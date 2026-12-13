import { expect, it } from "vitest";
import { snesShiftValueDomain } from "./snesValueDomainShift.js";
import {
  snesEmptyValueDomain,
  snesValueDomainContains,
  snesValueDomainFromPredicate,
  createSnesValueDomainMeter,
} from "./snesValueDomain.js";

const irregular = (word: number) =>
  (((word * 0x45d9f3b) ^ (word >>> 3) ^ (word << 7)) >>> 0) % 17 < 8;
it("projects exact whole integer images and joint C/Z/N from full and irregular physical word domains", () => {
  const predicates = [
    () => true,
    irregular,
    (word: number) => (word & 255) === word >>> 8,
  ];
  let models = 0,
    admitted = 0;
  for (const predicate of predicates) {
    const domain = snesValueDomainFromPredicate(16, predicate);
    for (const count of [8, 16] as const)
      for (const mnemonic of ["ASL", "LSR", "ROL", "ROR"] as const)
        for (const carry of [false, true]) {
          const size = 2 ** count,
            sign = size / 2,
            expected = new Set<number>();
          let support = 0;
          for (let word = 0; word < 65536; word++) {
            if (!predicate(word)) continue;
            const input = word % size,
              left = mnemonic === "ASL" || mnemonic === "ROL",
              output = left
                ? (input * 2 + Number(mnemonic === "ROL" && carry)) % size
                : Math.floor(input / 2) +
                  (mnemonic === "ROR" && carry ? sign : 0),
              result =
                output + (count === 8 ? Math.floor(word / 256) * 256 : 0),
              row =
                Number(left ? input >= sign : input % 2 === 1) +
                2 * Number(output === 0) +
                4 * Number(output >= sign);
            expected.add(result);
            support |= 1 << row;
            admitted++;
          }
          const actual = snesShiftValueDomain(domain, mnemonic, count, carry);
          expect(actual.flag_support).toBe(support);
          for (let word = 0; word < 65536; word++)
            if (
              snesValueDomainContains(actual.domain, word) !==
              expected.has(word)
            )
              throw new Error(`Image ${mnemonic}/${count}/${carry} at ${word}`);
          models++;
        }
  }
  expect({ models, admitted }).toEqual({ models: 48, admitted: 1546432 });
});

it("uses operation-width flags at byte zero/wrap and keeps old carry separate from shifted-out carry", () => {
  const cases = [
    {
      word: 0x8000,
      mnemonic: "LSR" as const,
      count: 8 as const,
      carry: true,
      result: 0x8000,
      row: 2,
    },
    {
      word: 0x0180,
      mnemonic: "ASL" as const,
      count: 8 as const,
      carry: false,
      result: 0x0100,
      row: 3,
    },
    {
      word: 0x8000,
      mnemonic: "ROL" as const,
      count: 16 as const,
      carry: true,
      result: 1,
      row: 1,
    },
    {
      word: 1,
      mnemonic: "ROR" as const,
      count: 16 as const,
      carry: true,
      result: 0x8000,
      row: 5,
    },
  ];
  for (const item of cases) {
    const source = snesValueDomainFromPredicate(
        16,
        (word) => word === item.word,
      ),
      actual = snesShiftValueDomain(
        source,
        item.mnemonic,
        item.count,
        item.carry,
      );
    expect(actual.flag_support).toBe(1 << item.row);
    expect(snesValueDomainContains(actual.domain, item.result)).toBe(true);
    expect(snesValueDomainContains(actual.domain, item.result ^ 0x100)).toBe(
      false,
    );
  }
});

it("keeps empty domains empty and observes shared cancellation without publishing partial images", () => {
  expect(
    snesShiftValueDomain(snesEmptyValueDomain(16), "ROR", 16, true),
  ).toEqual({ domain: snesEmptyValueDomain(16), flag_support: 0 });
  expect(() =>
    snesShiftValueDomain(snesEmptyValueDomain(8), "ASL", 8, false),
  ).toThrow(RangeError);
  const input = snesValueDomainFromPredicate(16, () => true),
    before = structuredClone(input),
    pre = new AbortController();
  pre.abort();
  expect(() =>
    snesShiftValueDomain(input, "ROL", 16, true, { signal: pre.signal }),
  ).toThrow("cancelled");
  const controller = new AbortController(),
    meter = createSnesValueDomainMeter();
  expect(() =>
    snesShiftValueDomain(input, "ROR", 8, false, {
      signal: controller.signal,
      meter,
      checkpoint: (work) => {
        if (work >= 256) controller.abort();
      },
    }),
  ).toThrow("cancelled");
  expect(meter.work).toBeGreaterThanOrEqual(256);
  expect(input).toEqual(before);
});
