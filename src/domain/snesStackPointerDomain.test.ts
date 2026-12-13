import { expect, it } from "vitest";
import {
  advanceSnesStackPointerDomain,
  joinSnesStackPointerDomains,
  normalizeSnesStackPointerDomain,
  snesStackPointerDomainBits,
  snesStackPointerDomainIntersects,
  snesStackPointerPosition,
  type SnesStackPointerDomain,
} from "./snesStackPointerDomain.js";

const candidates = (domain: SnesStackPointerDomain) => {
  const ring = domain.width === 8 ? 255 : 65535,
    values = new Set<number>();
  for (let base = 0; base <= ring; base++)
    if ((base & domain.known_mask) === 0)
      for (let delta = 0; delta <= domain.span; delta++)
        values.add(
          (domain.width === 8 ? 0x100 : 0) |
            ((base + domain.offset + delta) & ring),
        );
  return values;
};
const common = (values: Iterable<number>) => {
  let ones = 65535,
    any = 0;
  for (const value of values) {
    ones &= value;
    any |= value;
  }
  return { known_mask: ~(ones ^ any) & 65535, value: ones };
};

it("preserves every eight-bit translated product through balanced movements without enumerating SP in the producer", () => {
  for (let mask = 0; mask <= 255; mask++)
    for (let offset = 0; offset <= 255; offset++) {
      const source: SnesStackPointerDomain = {
        width: 8,
        known_mask: mask,
        offset,
        span: 0,
      };
      const domain = normalizeSnesStackPointerDomain(source),
        values = candidates(source),
        bits = common(values);
      const actual = snesStackPointerDomainBits(domain);
      if (actual.known_mask !== bits.known_mask || actual.value !== bits.value)
        throw new Error(
          `Wrong bit projection for mask=${mask}, offset=${offset}`,
        );
      for (let byte = 0; byte < 256; byte++)
        if (
          snesStackPointerDomainIntersects(
            domain,
            0x100 + byte,
            0x101 + byte,
          ) !== values.has(0x100 + byte)
        )
          throw new Error(
            `Wrong membership for mask=${mask}, offset=${offset}, byte=${byte}`,
          );
      const restored = advanceSnesStackPointerDomain(
        advanceSnesStackPointerDomain(domain, true, -3),
        true,
        3,
      );
      if (JSON.stringify(restored) !== JSON.stringify(domain))
        throw new Error(
          `Balanced movement lost correlation: mask=${mask}, offset=${offset}`,
        );
      const position = snesStackPointerPosition(domain);
      const free = 16 - bits.known_mask.toString(2).replaceAll("0", "").length;
      if ((position.domain === null) !== (values.size === 2 ** free))
        throw new Error(
          `Redundant or missing domain for mask=${mask}, offset=${offset}`,
        );
    }
}, 30_000);

it("retains joined spreads, word wrap and page projection with independent literal candidates", () => {
  const cases: readonly (readonly [8 | 16, number, number, number])[] = [
    [8, 0x0e, 0x0f, 0],
    [8, 0x8f, 0xfe, 1],
    [8, 0xf8, 0xff, 7],
    [8, 0xfe, 0xff, 0],
    [8, 0xff, 0xff, 1],
    [8, 0x08, 0x09, 5],
    [8, 0x80, 1, 127],
    [8, 0xff, 0, 255],
    [16, 0, 0, 0],
    [16, 0x8000, 0x7fff, 0],
    [16, 0xf0f0, 0x1ff, 3],
    [16, 0xff0f, 0x1ff, 7],
    [16, 0xfffe, 0xffff, 0],
    [16, 0xffff, 0x1ff, 1],
    [16, 0xffff, 0x7fff, 1],
    [16, 0xffff, 0x1fff, 3],
    [16, 0xffff, 0x8000, 32767],
  ];
  for (const [width, mask, offset, span] of cases) {
    const source = { width, known_mask: mask, offset, span };
    const values = candidates(source),
      domain = normalizeSnesStackPointerDomain(source);
    expect(candidates(domain)).toEqual(values);
    expect(snesStackPointerDomainBits(domain)).toEqual(common(values));
    for (const emulation of [false, true]) {
      const left = advanceSnesStackPointerDomain(domain, emulation, -1);
      const right = advanceSnesStackPointerDomain(domain, emulation, -2);
      const joined = joinSnesStackPointerDomains([left, right]);
      const expected = new Set(
        [...values].flatMap((v) =>
          [-1, -2].map((delta) =>
            emulation ? 0x100 | ((v + delta) & 255) : (v + delta) & 65535,
          ),
        ),
      );
      const actual = candidates(joined);
      expect([...expected].every((value) => actual.has(value))).toBe(true);
      // Known emulation arithmetic is closed under translation and contiguous count joins.
      if (emulation) expect(actual).toEqual(expected);
    }
  }
}, 30_000);
