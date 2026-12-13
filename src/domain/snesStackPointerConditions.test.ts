import { expect, it } from "vitest";
import { initialSnesFlowFacts } from "./snesControlFlow.js";
import { qualifySnesStackPointerCopies } from "./snesStackPointerConditions.js";
import { snesStackPointerDomain } from "./snesStackPointer.js";
import { snesStackPointerDomainIntersects } from "./snesStackPointerDomain.js";
import type { SnesBits } from "./snesByteBits.js";
import type { SnesCpuDecodeContext } from "./snesCpu.js";
import type { SnesStackCopyRegister } from "./snesStackPointerCopy.js";

const qualifiedValues =
  (a: SnesBits, x: SnesBits) =>
  (
    register: SnesStackCopyRegister,
    _mode: SnesCpuDecodeContext,
    constraint?: SnesBits,
  ): SnesBits | null => {
    const source =
      register === "a" ? a : register === "x" ? x : { known_mask: 0, value: 0 };
    if (constraint === undefined) return source;
    if (
      ((source.value ^ constraint.value) &
        source.known_mask &
        constraint.known_mask) !==
      0
    )
      return null;
    return {
      known_mask: source.known_mask | constraint.known_mask,
      value: source.value | constraint.value,
    };
  };

it("recovers every word SP from independent high and low witnesses without borrowing current A.low", () => {
  const facts = {
    ...initialSnesFlowFacts(),
    stack_index: 6,
    stack_height: 7,
    frame_index: 1,
    stack_pointer_copies: {
      a: null,
      x: { width: 8 as const, offset: 4, origin_state: 2 },
      y: null,
      d: null,
      a_high: { width: 16 as const, offset: 4, origin_state: 1 },
    },
  };
  const snapshot = structuredClone(facts);
  for (let sp = 0; sp <= 65535; sp++) {
    const expression = (sp + 4) & 65535;
    const result = qualifySnesStackPointerCopies(
      facts,
      { e: false, m: true, x: true, c: false },
      qualifiedValues(
        {
          known_mask: 65535,
          value: (expression & 0xff00) | ((sp ^ 0x5a) & 255),
        },
        { known_mask: 65535, value: expression & 255 },
      ),
      3,
    );
    if (
      !result.possible ||
      result.facts.sp_value !== sp ||
      result.facts.stack_index !== 6 ||
      result.facts.stack_height !== 7 ||
      result.facts.frame_index !== 1
    )
      throw new Error(
        `Wrong high-only SP qualification ${JSON.stringify({ sp, result })}`,
      );
  }
  expect(facts).toEqual(snapshot);
}, 30_000);

it("keeps every concrete high-only candidate through translated domains and partial source masks", () => {
  for (const domain of [
    { width: 16 as const, known_mask: 0xf000, offset: 0xff9, span: 0 },
    { width: 16 as const, known_mask: 0xff0f, offset: 0xff9, span: 3 },
    { width: 16 as const, known_mask: 0xfffe, offset: 65535, span: 0 },
    { width: 8 as const, known_mask: 0x80, offset: 0xfd, span: 5 },
  ]) {
    const ring = domain.width === 8 ? 255 : 65535,
      candidates = new Set<number>();
    for (let base = 0; base <= ring; base++)
      if ((base & domain.known_mask) === 0)
        for (let delta = 0; delta <= domain.span; delta++)
          candidates.add(
            (domain.width === 8 ? 0x100 : 0) |
              ((base + domain.offset + delta) & ring),
          );
    for (const offset of [0, 1, 4, 255, 256, 65535])
      for (const [highMask, lowMask] of [
        [255, 255],
        [0xf0, 0xf0],
        [0x80, 0],
        [255, 0],
      ]) {
        const witness = [...candidates][0]!;
        const high = ((witness + offset) >>> 8) & highMask!,
          low = (witness + 3) & lowMask!;
        const expected = [...candidates].filter(
          (sp) =>
            (((sp + offset) >>> 8) & highMask!) === high &&
            ((sp + 3) & lowMask!) === low,
        );
        const facts = {
          ...initialSnesFlowFacts(),
          sp_domain: { ...domain, origin_state: 1 },
          stack_pointer_copies: {
            a: null,
            x: { width: 8 as const, offset: 3, origin_state: 2 },
            y: null,
            d: null,
            a_high: { width: 16 as const, offset, origin_state: 2 },
          },
        };
        const result = qualifySnesStackPointerCopies(
          facts,
          { e: domain.width === 8, m: true, x: true, c: false },
          qualifiedValues(
            { known_mask: (highMask! << 8) | 255, value: (high << 8) | 0xab },
            { known_mask: 0xff00 | lowMask!, value: low },
          ),
          3,
        );
        expect(result.possible).toBe(true);
        const actual = snesStackPointerDomain(result.facts, result.context);
        for (const sp of expected)
          if (!snesStackPointerDomainIntersects(actual, sp, sp + 1))
            throw new Error(
              `Lost high-only candidate ${JSON.stringify({ domain, offset, highMask, lowMask, sp, result })}`,
            );
        if (expected.length === 1 && highMask === 255 && lowMask === 255)
          expect(result.facts.sp_value).toBe(expected[0]);
      }
  }
});

it("qualifies emulation only through the witnessed high slice and keeps equal constants independent", () => {
  const context: SnesCpuDecodeContext = { e: null, m: true, x: true, c: false };
  for (const offset of [0, 0x1200]) {
    const facts = {
      ...initialSnesFlowFacts(),
      stack_pointer_copies: {
        a: null,
        x: { width: 8 as const, offset: 0, origin_state: 1 },
        y: null,
        d: null,
        a_high: { width: 16 as const, offset, origin_state: 2 },
      },
    };
    const values = qualifiedValues(
      { known_mask: 65535, value: 0x13ab },
      { known_mask: 65535, value: 0x77 },
    );
    const result = qualifySnesStackPointerCopies(facts, context, values, 3);
    expect(result.possible).toBe(true);
    expect(result.facts.sp_value).toBe(offset === 0 ? 0x1377 : 0x177);
    expect(result.context.e).toBe(offset === 0 ? false : null);
    const plain = structuredClone(facts);
    delete (
      plain.stack_pointer_copies as Partial<typeof plain.stack_pointer_copies>
    ).a_high;
    const independent = qualifySnesStackPointerCopies(
      plain,
      { ...context, e: false },
      values,
      3,
    );
    expect(independent.facts.sp_value).toBeNull();
  }
});

it("combines a partial high observation with translated geometry instead of selecting a page", () => {
  for (const [
    known_mask,
    offset,
    highMask,
    highValue,
    lowValue,
    translation,
    expected,
  ] of [
    [0xf000, 0xff9, 0x80, 0, 0xfa, 0x7004, 0xffa],
    [0xfffe, 0x1fff, 0xff, 0x1f, null, 0, 0x1fff],
    [0xfffe, 0x1fff, 0xff, 0x20, null, 0, 0x2000],
  ] as const) {
    const facts = {
      ...initialSnesFlowFacts(),
      sp_domain: {
        width: 16 as const,
        known_mask,
        offset,
        span: 0,
        origin_state: 1,
      },
      stack_pointer_copies: {
        a: null,
        x:
          lowValue === null
            ? null
            : { width: 8 as const, offset: 0, origin_state: 2 },
        y: null,
        d: null,
        a_high: { width: 16 as const, offset: translation, origin_state: 2 },
      },
    };
    const result = qualifySnesStackPointerCopies(
      facts,
      { e: false, m: true, x: true, c: false },
      qualifiedValues(
        { known_mask: (highMask << 8) | 255, value: (highValue << 8) | 0xab },
        {
          known_mask: lowValue === null ? 0xff00 : 65535,
          value: lowValue ?? 0,
        },
      ),
      3,
    );
    expect(result.possible).toBe(true);
    expect(result.facts.sp_value).toBe(expected);
  }
});

it("qualifies all emulation SP bit products from a live translated byte copy", () => {
  let products = 0;
  for (let mask = 0; mask < 256; mask++)
    for (let value = mask; ; value = (value - 1) & mask) {
      products++;
      const facts = {
        ...initialSnesFlowFacts(),
        sp_value: mask === 255 ? 0x100 | value : null,
        sp_bits:
          mask === 0 || mask === 255
            ? null
            : { known_mask: mask, value, origin_state: 2 },
        stack_pointer_copies: {
          a: null,
          x: { width: 8 as const, offset: 137, origin_state: 3 },
          y: null,
          d: null,
        },
        stack_height: 3,
        stack_index: 2,
        frame_index: 0,
      };
      const context = { e: true, m: true, x: true, c: false };
      for (const byte of [0, 127, 255]) {
        const expected = (byte - 137) & 255;
        const result = qualifySnesStackPointerCopies(
          facts,
          context,
          () => ({ known_mask: 255, value: byte }),
          4,
        );
        const possible = (expected & mask) === value;
        if (
          result.possible !== possible ||
          (possible && result.facts.sp_value !== (0x100 | expected))
        )
          throw new Error(
            `Wrong live-copy qualification ${JSON.stringify({ mask, value, byte, result })}`,
          );
        expect(result.facts.stack_pointer_copies).toBe(
          facts.stack_pointer_copies,
        );
        expect(result.facts.stack_height).toBe(3);
        expect(result.facts.stack_index).toBe(2);
        expect(result.facts.frame_index).toBe(0);
      }
      if (value === 0) break;
    }
  expect(products).toBe(6561);
}, 30_000);

it("preserves all concrete word candidates across translated domains, copy widths and masks", () => {
  for (const [known_mask, offset, span] of [
    [0xfffe, 0xffff, 0],
    [0xfff0, 0xfd, 0],
    [0xff0f, 0xff9, 3],
    [0xf0f0, 0x1f9, 7],
    [0xffff, 0x7fff, 1],
  ]) {
    const candidates = new Set<number>();
    for (let base = 0; base < 65536; base++)
      if ((base & known_mask!) === 0)
        for (let delta = 0; delta <= span!; delta++)
          candidates.add((base + offset! + delta) & 65535);
    for (const width of [8, 16] as const)
      for (const translation of [0, 1, 255, width === 8 ? 137 : 65535])
        for (const source of [
          { known_mask: 255, value: 0 },
          { known_mask: 255, value: 255 },
          { known_mask: 0x80, value: 0x80 },
          { known_mask: 0xff0f, value: 0xf },
          { known_mask: 65535, value: 0 },
        ]) {
          const full = width === 8 ? 255 : 65535;
          const facts = {
            ...initialSnesFlowFacts(),
            sp_domain: {
              width: 16 as const,
              known_mask: known_mask!,
              offset: offset!,
              span: span!,
              origin_state: 1,
            },
            stack_pointer_copies: {
              a: null,
              x: null,
              y: null,
              d:
                width === 8
                  ? { width: 8 as const, offset: translation, origin_state: 2 }
                  : {
                      width: 16 as const,
                      offset: translation,
                      origin_state: 2,
                    },
            },
          };
          const expected = [...candidates].filter(
            (sp) =>
              ((sp + translation) & full & source.known_mask & full) ===
              (source.value & full),
          );
          const result = qualifySnesStackPointerCopies(
            facts,
            { e: false, m: true, x: true, c: false },
            () => source,
            3,
          );
          if (expected.length === 0) expect(result.possible).toBe(false);
          else {
            expect(result.possible).toBe(true);
            const actual = snesStackPointerDomain(result.facts, result.context);
            for (const sp of expected)
              if (!snesStackPointerDomainIntersects(actual, sp, sp + 1))
                throw new Error(
                  `Lost SP ${JSON.stringify({ facts, width, translation, source, sp, result })}`,
                );
            if (expected.length === 1 && (source.known_mask & 255) === 255)
              expect(result.facts.sp_value).toBe(expected[0]);
          }
        }
  }
});

it("qualifies E only from possible live-copy alternatives and never infers identity from equal values", () => {
  const context: SnesCpuDecodeContext = { e: null, m: null, x: null, c: false };
  const plain = initialSnesFlowFacts();
  const unchanged = qualifySnesStackPointerCopies(
    plain,
    context,
    () => ({ known_mask: 65535, value: 0 }),
    1,
  );
  expect(unchanged).toEqual({ possible: true, facts: plain, context });
  for (const value of [0, 0x100]) {
    const facts = {
      ...plain,
      stack_pointer_copies: {
        a: null,
        x: null,
        y: null,
        d: { width: 16 as const, offset: 0, origin_state: 0 },
      },
    };
    const bits: SnesBits = { known_mask: 65535, value };
    const result = qualifySnesStackPointerCopies(facts, context, () => bits, 1);
    expect(result.possible).toBe(true);
    expect(result.facts.sp_value).toBe(value);
    expect(result.context.e).toBe(value === 0 ? false : null);
    expect(result.facts.frame_index).toBeNull();
  }
});
