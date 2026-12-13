import { expect, it } from "vitest";
import {
  normalizeSnesWramAddress,
  snesWramDomainsIntersect,
} from "./snesWramAddress.js";
import {
  snesRamFootprint,
  snesRamFootprintsIntersect,
} from "./snesRamFootprint.js";

const literal = (mask: number, offset: number, span: number) => {
  const values = new Set<number>();
  for (let base = 0; base < 256; base++)
    if ((base & mask) === 0)
      for (let delta = 0; delta <= span; delta++)
        values.add((base + offset + delta) & 0x1ffff);
  return values;
};

it("intersects translated sparse domains across every byte translation using bounded carry state", () => {
  const pairs = [
    [255, 0, 255, 0, 0],
    [254, 0, 254, 0, 1],
    [254, 0, 254, 0, 2],
    [253, 0, 254, 0, 0],
    [240, 0, 15, 0, 7],
    [85, 0, 170, 0, 0],
    [85, 0, 170, 0, 1],
    [254, 0, 254, 1, 0],
    [248, 3, 240, 7, 13],
    [128, 127, 128, 1, 128],
    [15, 3, 15, 7, 1],
    [255, 127, 254, 3, 64],
    [0, 0, 255, 0, 255],
    [255, 0, 0, 0, 128],
    [170, 1, 85, 3, 127],
    [255, 3, 255, 3, 4],
  ];
  for (const [ma, sa, mb, sb, shift] of pairs)
    for (let offset = 0; offset < 256; offset++) {
      const oa = 0x1f00 + offset,
        ob = 0x1f00 + ((offset + shift!) & 255);
      const a = normalizeSnesWramAddress(0x1ff00 | ma!, oa, sa);
      const b = normalizeSnesWramAddress(0x1ff00 | mb!, ob, sb);
      const va = literal(ma!, oa, sa!),
        vb = literal(mb!, ob, sb!);
      const overlap = [...va].filter((value) => vb.has(value));
      expect(snesWramDomainsIntersect(a, b)).toBe(overlap.length !== 0);
      expect(
        snesRamFootprintsIntersect(snesRamFootprint(a), snesRamFootprint(b)),
      ).toBe(overlap.length !== 0);
      expect(
        snesWramDomainsIntersect(a, b, {
          known_mask: 0x1ff00,
          offset: 0x1f00,
          span: 0,
        }),
      ).toBe(overlap.some((v) => v >= 0x1f00 && v < 0x2000));
    }
});

it("retains seventeen-bit wrap and physical page clipping in mixed footprint intersections", () => {
  const wrap = normalizeSnesWramAddress(0x1ffff, 0x1ffff, 1);
  for (const [at, expected] of [
    [0, true],
    [1, false],
    [0x1ffff, true],
    [0x1fffe, false],
  ] as const)
    expect(
      snesWramDomainsIntersect(wrap, {
        known_mask: 0x1ffff,
        offset: at,
        span: 0,
      }),
    ).toBe(expected);
  const almostFull = { known_mask: 0x10000, offset: 0x10000, span: 65535 };
  expect(
    snesWramDomainsIntersect(almostFull, {
      known_mask: 0x1ffff,
      offset: 65535,
      span: 0,
    }),
  ).toBe(false);
  expect(
    snesWramDomainsIntersect(almostFull, {
      known_mask: 0x1ffff,
      offset: 0,
      span: 0,
    }),
  ).toBe(true);
  const page = { page_01_domain: { known_mask: 254, offset: 255, span: 0 } };
  expect(
    snesRamFootprintsIntersect(page, { known_mask: 0x1fffe, value: 0x200 }),
  ).toBe(false);
  expect(
    snesRamFootprintsIntersect(page, { known_mask: 0x1fffe, value: 0x100 }),
  ).toBe(true);
});

it("matches literal high-bit sparse products and translations without selecting addresses in production", () => {
  const values = (mask: number, offset: number, span: number) => {
    const set = new Set<number>();
    for (let base = 0; base < 0x20000; base++)
      if ((base & mask) === 0)
        for (let delta = 0; delta <= span; delta++)
          set.add((base + offset + delta) & 0x1ffff);
    return set;
  };
  for (const [ma, oa, sa, mb, ob, sb] of [
    [0x15555, 0x7fff, 3, 0xaaaa, 0x10001, 5],
    [0x10001, 0x1ffff, 0, 0x10001, 0x10000, 0],
    [0x1fffe, 0x1fed, 0, 0x1fffe, 0x1fef, 0],
    [0x1fffe, 0x1fed, 0, 0x1fffe, 0x1fee, 0],
    [0x18003, 0x1ffff, 1, 0x18005, 0x8000, 2],
    [0x10000, 0x1ffff, 3, 0x1fffe, 0, 0],
    [0x1ff00, 0xff, 0, 0x1fffe, 0x100, 0],
    [0x1ff00, 0x100ff, 0, 0x1fffe, 0x100, 0],
  ] as const) {
    const a = normalizeSnesWramAddress(ma, oa, sa),
      b = normalizeSnesWramAddress(mb, ob, sb),
      av = values(ma, oa, sa),
      bv = values(mb, ob, sb),
      overlap = [...av].filter((v) => bv.has(v));
    expect(snesWramDomainsIntersect(a, b)).toBe(overlap.length !== 0);
    expect(
      snesWramDomainsIntersect(a, b, {
        known_mask: 0x1ff00,
        offset: 0x100,
        span: 0,
      }),
    ).toBe(overlap.some((v) => v >= 0x100 && v < 0x200));
  }
});
