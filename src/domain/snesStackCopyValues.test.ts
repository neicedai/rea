import { expect, it } from "vitest";
import { initialSnesFlowFacts } from "./snesControlFlow.js";
import { snesValueContinuation } from "./snesRegisterBits.js";
import {
  SNES_STACK_COPY_REGISTERS,
  type SnesStackPointerCopies,
  snesStackPointerCopiesSchema,
} from "./snesStackPointerCopy.js";
import {
  snesStackPointerCopyBits,
  type SnesStackPointerDomain,
} from "./snesStackPointerDomain.js";

const common = (values: readonly number[]) => {
  let ones = 65535,
    zeros = 65535;
  for (const value of values) {
    ones &= value;
    zeros &= ~value;
  }
  return { known_mask: (ones | zeros) & 65535, value: ones };
};

it("projects each exchanged byte source independently and recovers word SP without borrowing the other register byte", () => {
  const context = { e: false, m: true, x: false, c: false };
  let cases = 0;
  for (const sp of [0, 1, 255, 256, 0x12fd, 0x1fff, 0xff00, 65535])
    for (const offset of [0, 1, 255, 256, 65535])
      for (const sourceHigh of [false, true]) {
        const actualOffset = sourceHigh ? offset : offset % 256,
          sum = (sp + actualOffset) % 65536;
        const expected = sourceHigh ? Math.floor(sum / 256) : sum % 256;
        const copies = snesStackPointerCopiesSchema.parse({
          a: sourceHigh
            ? {
                width: 8,
                offset: actualOffset,
                origin_state: 2,
                byte_swapped: true,
              }
            : null,
          x: null,
          y: null,
          d: null,
          ...(sourceHigh
            ? {}
            : {
                a_high: {
                  width: 16,
                  offset: actualOffset,
                  origin_state: 2,
                  byte_swapped: true,
                },
              }),
        });
        const unrelated = {
          a_low: sourceHigh ? null : 0x5a,
          a_high: sourceHigh ? 0xa5 : null,
        };
        const forward = snesValueContinuation(
          {
            ...initialSnesFlowFacts(sp),
            ...unrelated,
            stack_pointer_copies: copies,
          },
          context,
        );
        expect(forward.possible).toBe(true);
        expect(forward.facts[sourceHigh ? "a_low" : "a_high"]).toBe(expected);
        expect(forward.facts[sourceHigh ? "a_high" : "a_low"]).toBe(
          sourceHigh ? 0xa5 : 0x5a,
        );
        const known_mask = sourceHigh ? 255 : 65280;
        const inverse = snesValueContinuation(
          {
            ...initialSnesFlowFacts(),
            ...unrelated,
            [sourceHigh ? "a_low" : "a_high"]: expected,
            sp_bits: { known_mask, value: sp & known_mask, origin_state: 1 },
            stack_pointer_copies: copies,
          },
          context,
        );
        expect(inverse.possible).toBe(true);
        expect(inverse.facts.sp_value).toBe(sp);
        expect(inverse.facts.frame_index).toBeNull();
        expect(inverse.facts.stack_index).toBeNull();
        cases++;
      }
  expect(cases).toBe(80);
});

it("qualifies complete exchanged words in both directions with independent concrete byte arithmetic", () => {
  const context = { e: false, m: false, x: false, c: false };
  let cases = 0;
  for (const register of SNES_STACK_COPY_REGISTERS)
    for (const sp of [0, 1, 255, 256, 0x1234, 0x1fff, 0x80ff, 65535])
      for (const offset of [0, 1, 255, 256, 65535]) {
        cases++;
        const sum = (sp + offset) & 65535,
          expected = (sum % 256) * 256 + Math.floor(sum / 256);
        const copies: SnesStackPointerCopies = {
          a: null,
          x: null,
          y: null,
          d: null,
          [register]: {
            width: 16,
            offset,
            origin_state: 2,
            byte_swapped: true,
          },
        };
        const facts = {
            ...initialSnesFlowFacts(sp),
            stack_pointer_copies: copies,
          },
          result = snesValueContinuation(facts, context);
        expect(result.possible).toBe(true);
        const actual =
          register === "a"
            ? result.facts.a_low! + result.facts.a_high! * 256
            : result.facts[`${register}_value`];
        expect(actual).toBe(expected);
        const inverse = {
          ...initialSnesFlowFacts(),
          stack_pointer_copies: copies,
          ...(register === "a"
            ? { a_low: expected % 256, a_high: Math.floor(expected / 256) }
            : { [`${register}_value`]: expected }),
        };
        const qualified = snesValueContinuation(inverse, context);
        expect(qualified.possible).toBe(true);
        expect(qualified.facts.sp_value).toBe(sp);
        expect(qualified.facts.frame_index).toBeNull();
        expect(qualified.facts.stack_index).toBeNull();
      }
  expect(cases).toBe(160);
});

it("qualifies each register high slice and their joint SP intersection without manufacturing low identity", () => {
  const context = { e: false, m: false, x: false, c: false };
  for (const register of SNES_STACK_COPY_REGISTERS)
    for (const sp of [1, 255, 256, 0x12ff, 65535]) {
      const facts = {
        ...initialSnesFlowFacts(sp),
        stack_pointer_copies: {
          a: null,
          x: null,
          y: null,
          d: null,
          [`${register}_high`]: {
            width: 16 as const,
            offset: 1,
            origin_state: 2,
          },
        },
      };
      const result = snesValueContinuation(facts, context);
      expect(result.possible).toBe(true);
      const high =
        register === "a"
          ? result.facts.a_high
          : result.facts.register_byte_facts?.[`${register}_high`]?.value;
      expect(high).toBe(((sp + 1) & 65535) >>> 8);
      expect(result.facts.stack_pointer_copies?.[register]).toBeNull();
      expect(snesValueContinuation(result.facts, result.context)).toEqual(
        result,
      );
    }
  const impossible = {
    ...initialSnesFlowFacts(),
    a_high: 0,
    x_value: 0x100,
    stack_pointer_copies: {
      a: null,
      x: null,
      y: null,
      d: null,
      a_high: { width: 16 as const, offset: 0, origin_state: 2 },
      x_high: { width: 16 as const, offset: 0, origin_state: 3 },
    },
  };
  expect(snesValueContinuation(impossible, context).possible).toBe(false);
});

it("projects only a witnessed high byte and preserves unrelated low values and ownership", () => {
  const context = { e: false, m: true, x: true, c: false };
  for (const sp of [0xff, 0x100, 0x12ff, 65535])
    for (const offset of [0, 1, 255, 256, 65535]) {
      const facts = {
        ...initialSnesFlowFacts(sp),
        a_low: 0x5a,
        stack_index: 2,
        stack_height: 3,
        frame_index: 0,
        stack_pointer_copies: {
          a: null,
          x: null,
          y: null,
          d: null,
          a_high: { width: 16 as const, offset, origin_state: 2 },
        },
      };
      const snapshot = structuredClone(facts),
        result = snesValueContinuation(facts, context);
      expect(result.possible).toBe(true);
      expect(result.facts).toMatchObject({
        a_low: 0x5a,
        a_high: ((sp + offset) & 65535) >>> 8,
        sp_value: sp,
        stack_index: 2,
        stack_height: 3,
        frame_index: 0,
      });
      expect(result.facts.stack_pointer_copies).toBe(
        facts.stack_pointer_copies,
      );
      expect(facts).toEqual(snapshot);
      expect(snesValueContinuation(result.facts, result.context)).toEqual(
        result,
      );
      expect(
        snesValueContinuation(
          { ...facts, a_high: (((sp + offset) & 65535) >>> 8) ^ 1 },
          context,
        ).possible,
      ).toBe(false);
    }
});

it("retains projected partial high provenance without inventing low bits or widening a correlated domain", () => {
  const context = { e: false, m: true, x: true, c: false };
  const facts = {
    ...initialSnesFlowFacts(),
    a_low: 0x5a,
    sp_domain: {
      width: 16 as const,
      known_mask: 0xfff0,
      offset: 0x12fd,
      span: 0,
      origin_state: 7,
    },
    stack_pointer_copies: {
      a: null,
      x: null,
      y: null,
      d: null,
      a_high: { width: 16 as const, offset: 0, origin_state: 2 },
    },
  };
  const snapshot = structuredClone(facts),
    result = snesValueContinuation(facts, context);
  expect(result.possible).toBe(true);
  expect(result.facts.a_low).toBe(0x5a);
  expect(result.facts.a_high).toBeNull();
  expect(result.facts.sp_domain).toEqual(facts.sp_domain);
  expect(result.facts.register_byte_facts?.a_high).toEqual({
    known_mask: 254,
    value: 0x12,
    origin_state: 7,
    origin_byte: 1,
  });
  expect(facts).toEqual(snapshot);
  expect(snesValueContinuation(result.facts, result.context)).toEqual(result);
});

it("projects every emulation SP bit product into byte and word copies with independent concrete sums", () => {
  let products = 0;
  for (let mask = 0; mask < 256; mask++)
    for (let value = mask; ; value = (value - 1) & mask) {
      products++;
      const candidates = Array.from(
        { length: 256 },
        (_, low) => 0x100 | low,
      ).filter((sp) => (sp & mask) === value);
      const domain: SnesStackPointerDomain = {
        width: 8,
        known_mask: mask,
        offset: value,
        span: 0,
      };
      for (const width of [8, 16] as const)
        for (const offset of [0, 1, 255, 0x101, 0x8001, 65535]) {
          const full = width === 8 ? 255 : 65535;
          const expected = common(candidates.map((sp) => (sp + offset) & full));
          expected.known_mask &= full;
          const actual = snesStackPointerCopyBits(domain, width, offset);
          if (
            actual.known_mask !== expected.known_mask ||
            actual.value !== expected.value
          )
            throw new Error(
              `Wrong copied value ${JSON.stringify({ domain, width, offset, expected, actual })}`,
            );
        }
      if (value === 0) break;
    }
  expect(products).toBe(6561);
}, 30_000);

it("retains translated and wrapped candidate correlations before word-copy projection", () => {
  for (const domain of [
    { width: 8, known_mask: 0xf0, offset: 0xfd, span: 0 },
    { width: 8, known_mask: 0xff, offset: 255, span: 3 },
    { width: 8, known_mask: 0x80, offset: 127, span: 5 },
    { width: 16, known_mask: 0xfff0, offset: 0xfd, span: 0 },
    { width: 16, known_mask: 0xfffe, offset: 65535, span: 0 },
    { width: 16, known_mask: 0xff0f, offset: 0xff9, span: 3 },
  ] satisfies SnesStackPointerDomain[]) {
    const candidates = new Set<number>();
    const ring = domain.width === 8 ? 255 : 65535;
    for (let base = 0; base <= ring; base++)
      if ((base & domain.known_mask) === 0)
        for (let delta = 0; delta <= domain.span; delta++)
          candidates.add(
            (domain.width === 8 ? 0x100 : 0) |
              ((base + domain.offset + delta) & ring),
          );
    for (const width of [8, 16] as const)
      for (const offset of [0, 1, 3, 255, 0x8001, 65535]) {
        const full = width === 8 ? 255 : 65535;
        const expected = common(
          [...candidates].map((sp) => (sp + offset) & full),
        );
        expected.known_mask &= full;
        expect(snesStackPointerCopyBits(domain, width, offset)).toEqual(
          expected,
        );
      }
  }
});

it("closes live A/X/Y/D value knowledge without changing stack ownership or source inputs", () => {
  const context = { e: false, m: true, x: true, c: false };
  const facts = {
    ...initialSnesFlowFacts(0xa00),
    stack_index: 2,
    stack_height: 3,
    frame_index: 0,
    stack_pointer_copies: {
      a: { width: 16 as const, offset: 3, origin_state: 1 },
      x: { width: 8 as const, offset: 1, origin_state: 2 },
      y: { width: 8 as const, offset: 2, origin_state: 3 },
      d: { width: 16 as const, offset: 0x1003, origin_state: 4 },
    },
  };
  const original = structuredClone(facts);
  const result = snesValueContinuation(facts, context);
  expect(result.possible).toBe(true);
  expect(result.facts).toMatchObject({
    a_low: 3,
    a_high: 10,
    x_value: 1,
    y_value: 2,
    d_value: 0x1a03,
    sp_value: 0xa00,
    stack_index: 2,
    stack_height: 3,
    frame_index: 0,
  });
  expect(result.facts.stack_pointer_copies).toBe(facts.stack_pointer_copies);
  expect(facts).toEqual(original);
  expect(snesValueContinuation(result.facts, result.context)).toEqual(result);
});

it("keeps partial provenance and byte-copy high bytes while rejecting inconsistent live values", () => {
  const context = { e: false, m: true, x: true, c: false };
  const facts = {
    ...initialSnesFlowFacts(),
    a_high: 0x55,
    sp_bits: { known_mask: 0xff0f, value: 0x100, origin_state: 7 },
    stack_pointer_copies: {
      a: { width: 8 as const, offset: 1, origin_state: 9 },
      x: null,
      y: null,
      d: null,
    },
  };
  const partial = snesValueContinuation(facts, context);
  expect(partial.possible).toBe(true);
  expect(partial.facts.register_byte_facts?.a_low).toEqual({
    known_mask: 15,
    value: 1,
    origin_state: 9,
    origin_byte: 0,
  });
  expect(partial.facts.a_high).toBe(0x55);
  expect(partial.facts.sp_bits).toEqual(facts.sp_bits);
  expect(snesValueContinuation(partial.facts, partial.context)).toEqual(
    partial,
  );
  for (const width of [8, 16] as const) {
    const selected = {
      ...initialSnesFlowFacts(0x1ff),
      a_high: width === 8 ? 0x55 : null,
      stack_pointer_copies: {
        a:
          width === 8
            ? { width: 8 as const, offset: 1, origin_state: 1 }
            : { width: 16 as const, offset: 1, origin_state: 1 },
        x: null,
        y: null,
        d: null,
      },
    };
    const result = snesValueContinuation(selected, context);
    expect(result.possible).toBe(true);
    expect([result.facts.a_low, result.facts.a_high]).toEqual([
      0,
      width === 8 ? 0x55 : 2,
    ]);
    expect(
      snesValueContinuation({ ...selected, a_low: 1 }, context).possible,
    ).toBe(false);
  }
  expect(
    snesValueContinuation(initialSnesFlowFacts(0x100), context).facts.a_low,
  ).toBeNull();
});
