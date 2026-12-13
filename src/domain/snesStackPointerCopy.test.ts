import { expect, it } from "vitest";
import {
  applySnesStackCopyTranslation,
  SNES_STACK_COPY_REGISTERS,
  invalidateSnesAccumulatorCopy,
  setSnesStackPointerCopy,
  snesStackPointerCopiesKey,
  snesStackPointerCopiesSchema,
  translateSnesStackPointerCopies,
  exchangeSnesStackPointerCopies,
  narrowSnesStackPointerCopy,
  type SnesStackPointerCopies,
} from "./snesStackPointerCopy.js";

const owner = (offset = 0) => ({
  stack_pointer_copies: {
    a: { width: 16, offset, origin_state: 2 },
    x: null,
    y: null,
    d: null,
  } as SnesStackPointerCopies,
});

it("keeps a complete XBA permutation distinct from affine copies and retires it on partial replacement", () => {
  for (const offset of [0, 1, 255, 256, 65535]) {
    const source = { width: 16 as const, offset, origin_state: 2 };
    const swapped = exchangeSnesStackPointerCopies(source, null, 3).copy;
    expect(swapped).toEqual({ ...source, origin_state: 3, byte_swapped: true });
    expect(exchangeSnesStackPointerCopies(swapped, null, 4).copy).toEqual({
      ...source,
      origin_state: 4,
    });
    expect(narrowSnesStackPointerCopy(swapped, false)).toEqual({
      width: 8,
      offset,
      origin_state: 3,
      byte_swapped: true,
    });
    const facts = owner();
    facts.stack_pointer_copies!.a = swapped;
    expect(snesStackPointerCopiesKey(facts.stack_pointer_copies)).not.toEqual(
      snesStackPointerCopiesKey(owner(offset).stack_pointer_copies),
    );
    const before = structuredClone(facts);
    translateSnesStackPointerCopies(facts, 1, true);
    expect(facts.stack_pointer_copies!.a).toEqual({
      ...source,
      offset: (offset - 1) & 65535,
      origin_state: 3,
      byte_swapped: true,
    });
    for (const high of [false, true]) {
      const partial = structuredClone(before);
      invalidateSnesAccumulatorCopy(partial, high);
      expect(partial.stack_pointer_copies).toEqual(
        high
          ? {
              a: { width: 8, offset, origin_state: 3, byte_swapped: true },
              x: null,
              y: null,
              d: null,
            }
          : {
              a: null,
              x: null,
              y: null,
              d: null,
              a_high: {
                width: 16,
                offset: offset & 255,
                origin_state: 3,
                byte_swapped: true,
              },
            },
      );
    }
    translateSnesStackPointerCopies(facts, 1, false);
    expect(facts.stack_pointer_copies).toEqual({
      a: null,
      x: null,
      y: null,
      d: null,
      a_high: {
        width: 16,
        offset: (offset - 2) & 255,
        origin_state: 3,
        byte_swapped: true,
      },
    });
    for (const delta of [0, 1, 256, 65535]) {
      const after = owner();
      applySnesStackCopyTranslation(
        after,
        before,
        "a",
        {
          value: { width: 16, offset: delta },
          high: (delta & 255) === 0 ? delta : null,
        },
        5,
      );
      expect(after.stack_pointer_copies?.a ?? null).toEqual(
        delta === 0
          ? { ...source, origin_state: 5, byte_swapped: true }
          : {
              width: 8,
              offset: (offset + ((delta & 255) << 8)) & 65535,
              origin_state: 5,
              byte_swapped: true,
            },
      );
    }
  }
  expect(
    exchangeSnesStackPointerCopies(
      { width: 8, offset: 0, origin_state: 2 },
      null,
      3,
    ),
  ).toEqual({
    copy: null,
    high: { width: 16, offset: 0, origin_state: 3, byte_swapped: true },
  });
  expect(exchangeSnesStackPointerCopies(null, null, 3)).toEqual({
    copy: null,
    high: null,
  });
});

it("keeps every register's independent high slice through translations, joins and actual replacement", () => {
  for (const register of SNES_STACK_COPY_REGISTERS) {
    const facts = { stack_pointer_copies: null as SnesStackPointerCopies };
    setSnesStackPointerCopy(facts, register, null, {
      width: 16,
      offset: 0x1ff,
      origin_state: 2,
    });
    const snapshot = structuredClone(facts);
    const translated = { stack_pointer_copies: null as SnesStackPointerCopies };
    applySnesStackCopyTranslation(
      translated,
      facts,
      register,
      { value: { width: 16, offset: 256 }, high: 256 },
      3,
    );
    expect(translated.stack_pointer_copies?.[`${register}_high`]).toEqual({
      width: 16,
      offset: 0x2ff,
      origin_state: 3,
    });
    translateSnesStackPointerCopies(translated, 255, true);
    expect(translated.stack_pointer_copies?.[`${register}_high`]?.offset).toBe(
      0x200,
    );
    setSnesStackPointerCopy(translated, register, {
      width: 8,
      offset: 0,
      origin_state: 4,
    });
    expect(translated.stack_pointer_copies?.[register]).toEqual({
      width: 16,
      offset: 0x200,
      origin_state: 4,
    });
    expect(
      translated.stack_pointer_copies?.[`${register}_high`],
    ).toBeUndefined();
    setSnesStackPointerCopy(facts, register, null, null);
    expect(facts.stack_pointer_copies).toBeNull();
    expect(snapshot.stack_pointer_copies?.[`${register}_high`]?.offset).toBe(
      0x1ff,
    );
    for (const malformed of [
      null,
      undefined,
      { width: 8, offset: 0, origin_state: 2 },
    ])
      expect(
        snesStackPointerCopiesSchema.safeParse({
          ...snapshot.stack_pointer_copies,
          [`${register}_high`]: malformed,
        }).success,
      ).toBe(false);
  }
});

it("uses independently supplied high differences without creating an unowned source", () => {
  for (const register of SNES_STACK_COPY_REGISTERS)
    for (const [offset, highOffset] of [
      [1, 0],
      [1, 256],
      [65535, 65280],
      [65535, 0],
      [1, null],
    ] as const) {
      const before = { stack_pointer_copies: null as SnesStackPointerCopies };
      setSnesStackPointerCopy(before, register, null, {
        width: 16,
        offset: 0,
        origin_state: 2,
      });
      const snapshot = structuredClone(before),
        after = { stack_pointer_copies: null as SnesStackPointerCopies };
      applySnesStackCopyTranslation(
        after,
        before,
        register,
        { value: { width: 16, offset }, high: highOffset },
        8,
      );
      expect(after.stack_pointer_copies?.[`${register}_high`] ?? null).toEqual(
        highOffset === null
          ? null
          : { width: 16, offset: highOffset, origin_state: 8 },
      );
      expect(before).toEqual(snapshot);
      const unowned = { stack_pointer_copies: null as SnesStackPointerCopies };
      applySnesStackCopyTranslation(
        unowned,
        { stack_pointer_copies: null },
        register,
        { value: { width: 16, offset }, high: highOffset },
        8,
      );
      expect(unowned.stack_pointer_copies).toBeNull();
    }
});

it("combines witnessed accumulator halves only when every word-SP value has one translation", () => {
  for (const highOffset of [0, 1, 255, 256, 257, 65535])
    for (const lowOffset of [highOffset & 255, (highOffset + 1) & 255]) {
      // Independent physical-byte oracle, including page carries and word wrap.
      const differences = new Set<number>();
      for (let sp = 0; sp <= 65535; sp++) {
        const value =
          ((sp + highOffset) & 65535 & 65280) | ((sp + lowOffset) & 255);
        differences.add((value - sp) & 65535);
        if (differences.size > 1) break;
      }
      const facts = owner(highOffset),
        original = facts.stack_pointer_copies!;
      const snapshot = structuredClone(original);
      invalidateSnesAccumulatorCopy(facts, false);
      expect(facts.stack_pointer_copies!.a).toBe(null);
      expect(facts.stack_pointer_copies!.a_high).toEqual(snapshot.a);
      setSnesStackPointerCopy(facts, "a", {
        width: 8,
        offset: lowOffset,
        origin_state: 4,
      });
      if (differences.size === 1) {
        expect(facts.stack_pointer_copies!.a).toEqual({
          width: 16,
          offset: [...differences][0],
          origin_state: 4,
        });
        expect(Object.hasOwn(facts.stack_pointer_copies!, "a_high")).toBe(
          false,
        );
      } else {
        expect(facts.stack_pointer_copies!.a?.width).toBe(8);
        expect(facts.stack_pointer_copies!.a_high).toEqual(snapshot.a);
      }
      expect(original).toEqual(snapshot);
    }
});

it("translates accumulator halves atomically and retires high witnesses on page projections", () => {
  const facts = owner(1);
  invalidateSnesAccumulatorCopy(facts, false);
  setSnesStackPointerCopy(facts, "a", { width: 8, offset: 2, origin_state: 3 });
  const original = facts.stack_pointer_copies!,
    snapshot = structuredClone(original);
  translateSnesStackPointerCopies(facts, 1, true);
  expect(facts.stack_pointer_copies!.a).toEqual({
    width: 8,
    offset: 1,
    origin_state: 3,
  });
  expect(facts.stack_pointer_copies!.a_high).toEqual({
    width: 16,
    offset: 0,
    origin_state: 2,
  });
  expect(original).toEqual(snapshot);
  translateSnesStackPointerCopies(facts, -1, false);
  expect(facts.stack_pointer_copies!.a).toEqual({
    width: 8,
    offset: 2,
    origin_state: 3,
  });
  expect(Object.hasOwn(facts.stack_pointer_copies!, "a_high")).toBe(false);
  translateSnesStackPointerCopies(facts, undefined, true);
  expect(facts.stack_pointer_copies).toBe(null);
});

it("preserves only the unwritten accumulator half and canonicalizes complete replacements", () => {
  const facts = owner(257);
  invalidateSnesAccumulatorCopy(facts, true);
  expect(facts.stack_pointer_copies!.a).toEqual({
    width: 8,
    offset: 1,
    origin_state: 2,
  });
  invalidateSnesAccumulatorCopy(facts, false);
  expect(facts.stack_pointer_copies).toBe(null);
  const high = owner();
  invalidateSnesAccumulatorCopy(high, false);
  invalidateSnesAccumulatorCopy(high, true);
  expect(high.stack_pointer_copies).toBe(null);
  const replaced = owner();
  invalidateSnesAccumulatorCopy(replaced, false);
  setSnesStackPointerCopy(replaced, "a", {
    width: 16,
    offset: 1234,
    origin_state: 5,
  });
  expect(replaced.stack_pointer_copies!.a?.offset).toBe(1234);
  expect(Object.hasOwn(replaced.stack_pointer_copies!, "a_high")).toBe(false);
});

it("retains high-only word identities/page translations without inferring low-byte carry", () => {
  for (const delta of [0, 256, 65280, 1, 255, 65535]) {
    const before = owner(65535);
    invalidateSnesAccumulatorCopy(before, false);
    const snapshot = structuredClone(before);
    const after = { stack_pointer_copies: null as SnesStackPointerCopies };
    applySnesStackCopyTranslation(
      after,
      before,
      "a",
      {
        value: { width: 16, offset: delta },
        high: (delta & 255) === 0 ? delta : null,
      },
      9,
    );
    if ((delta & 255) === 0)
      expect(after.stack_pointer_copies!.a_high).toEqual({
        width: 16,
        offset: (65535 + delta) & 65535,
        origin_state: 9,
      });
    else expect(after.stack_pointer_copies).toBe(null);
    expect(before).toEqual(snapshot);
  }
});

it("keeps high-only witnesses in convergence/provenance and preserves exact omission", () => {
  const first = owner(1),
    second = owner(2);
  invalidateSnesAccumulatorCopy(first, false);
  invalidateSnesAccumulatorCopy(second, false);
  expect(snesStackPointerCopiesKey(first.stack_pointer_copies)).not.toEqual(
    snesStackPointerCopiesKey(second.stack_pointer_copies),
  );
  const renamed = structuredClone(first);
  renamed.stack_pointer_copies!.a_high!.origin_state++;
  expect(snesStackPointerCopiesKey(first.stack_pointer_copies)).toEqual(
    snesStackPointerCopiesKey(renamed.stack_pointer_copies),
  );
  expect(
    snesStackPointerCopiesKey(first.stack_pointer_copies, true),
  ).not.toEqual(snesStackPointerCopiesKey(renamed.stack_pointer_copies, true));
  expect(
    snesStackPointerCopiesSchema.safeParse(first.stack_pointer_copies).success,
  ).toBe(true);
  for (const a_high of [
    undefined,
    null,
    { width: 8, offset: 0, origin_state: 2 },
  ])
    expect(
      snesStackPointerCopiesSchema.safeParse({
        ...first.stack_pointer_copies,
        a_high,
      }).success,
    ).toBe(false);
});
