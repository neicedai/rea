import { expect, it } from "vitest";
import {
  normalizeSnesWramAddress,
  snesWramAddressBits,
  snesWramAddressContains,
  snesWramAddressIntersects,
  snesWramAddressDomainSchema,
  snesWramDomainsIntersect,
  type SnesWramAddressDomain,
} from "./snesWramAddress.js";

it("intersects all register clips jointly against independent finite address sets", () => {
  // Every pair overlaps, but the three clips have no shared address.
  expect(
    snesWramDomainsIntersect(
      { known_mask: 0, offset: 0, span: 0 },
      { known_mask: 30, offset: 0, span: 0 },
      { known_mask: 31, offset: 1, span: 1 },
      { known_mask: 29, offset: 0, span: 0 },
    ),
  ).toBe(false);
  for (let seed = 0; seed < 1024; seed++) {
    const domains: SnesWramAddressDomain[] = [],
      sets: Set<number>[] = [];
    for (let i = 0; i < 7; i++) {
      const mask = (seed * (i * 2 + 1) + i * 7) & 31,
        offset = ((seed >>> i) + i * 11) & 31,
        span = (seed + i) & 3;
      const set = new Set<number>();
      for (let base = 0; base < 32; base++)
        if ((base & mask) === 0)
          for (let delta = 0; delta <= span; delta++)
            set.add((base + offset + delta) & 31);
      sets.push(set);
      domains.push(normalizeSnesWramAddress(mask, offset, span));
    }
    const snapshot = structuredClone(domains);
    expect(
      snesWramDomainsIntersect(domains[0]!, domains[1]!, ...domains.slice(2)),
    ).toBe([...sets[0]!].some((v) => sets.every((s) => s.has(v))));
    expect(domains).toEqual(snapshot);
  }
});

it("matches every five-bit translated/spread mask against independent concrete sets and canonical identities", () => {
  const identities = new Map<number, string>();
  for (let mask = 0; mask < 32; mask++)
    for (let offset = 0; offset < 32; offset++)
      for (let span = 0; span < 32; span++) {
        const expected = new Set<number>();
        for (let base = 0; base < 32; base++)
          if ((base & mask) === 0)
            for (let delta = 0; delta <= span; delta++)
              expected.add((base + offset + delta) & 31);
        const domain = normalizeSnesWramAddress(mask, offset, span);
        let intersection = 31,
          union = 0,
          key = 0;
        for (let value = 0; value < 32; value++) {
          const present = expected.has(value);
          if (snesWramAddressContains(domain, value) !== present)
            throw new Error(
              `Membership mismatch: ${mask}/${offset}/${span}/${value}`,
            );
          if (present) {
            intersection &= value;
            union |= value;
            key |= 1 << value;
          }
        }
        const bits = snesWramAddressBits(domain);
        if (
          bits.known_mask !== (31 & ~(union ^ intersection)) ||
          bits.value !== intersection
        )
          throw new Error(`Projection mismatch: ${mask}/${offset}/${span}`);
        for (const [start, end] of [
          [0, 1],
          [7, 21],
          [31, 32],
          [0, 32],
        ] as const)
          if (
            snesWramAddressIntersects(domain, start, end) !==
            [...expected].some((v) => v >= start && v < end)
          )
            throw new Error(
              `Range mismatch: ${mask}/${offset}/${span}/${start}/${end}`,
            );
        const identity = JSON.stringify(domain),
          prior = identities.get(key);
        if (prior !== undefined && prior !== identity)
          throw new Error(`Noncanonical equal domains: ${prior} / ${identity}`);
        identities.set(key, identity);
      }
  expect(identities.size).toBeGreaterThan(32);
});

it("matches full 17-bit wrap, sparse and optional stream domains without choosing an address", () => {
  for (const [mask, offset, span] of [
    [0x1ff00, 0x3001, 0],
    [0x100ff, 0xff, 2],
    [0x1ff00, 0x1fffe, 3],
    [0x1ffff, 0x1ffff, 1],
    [0x100f0, 0x1ff21, 31],
    [0x1ffff, 0xffff, 65536],
  ] as const) {
    const expected = new Uint8Array(0x20000);
    for (let base = 0; base < 0x20000; base++)
      if ((base & mask) === 0)
        for (let delta = 0; delta <= span; delta++)
          expected[(base + offset + delta) & 0x1ffff] = 1;
    const domain = normalizeSnesWramAddress(mask, offset, span);
    let common = 0x1ffff,
      union = 0;
    for (let value = 0; value < 0x20000; value++) {
      if (snesWramAddressContains(domain, value) !== (expected[value] === 1))
        throw new Error(
          `17-bit membership mismatch: ${mask}/${offset}/${span}/${value}`,
        );
      if (expected[value]) {
        common &= value;
        union |= value;
      }
    }
    expect(snesWramAddressBits(domain)).toEqual({
      known_mask: 0x1ffff & ~(union ^ common),
      value: common,
    });
    for (const [start, end] of [
      [0, 0x100],
      [0x100, 0x200],
      [0x1feb, 0x1ff1],
      [0x3000, 0x3100],
      [0x10000, 0x20000],
    ] as const)
      expect(snesWramAddressIntersects(domain, start, end)).toBe(
        expected.subarray(start, end).some((b) => b === 1),
      );
    expect(snesWramAddressDomainSchema.safeParse(domain).success).toBe(true);
  }
});

it("intersects all eleven byte-source clips against finite independent address sets", () => {
  let positive = 0,
    negative = 0;
  for (let seed = 0; seed < 1024; seed++) {
    const witness = seed & 31,
      domains: SnesWramAddressDomain[] = [
        { known_mask: 0x1ffe0, offset: 0, span: 0 },
      ];
    for (let i = 0; i < 10; i++) {
      const lowMask = (seed * (i * 2 + 3) + i * 7) & 31,
        span = (seed + i) & 3;
      const offset =
        seed % 2 === 0
          ? (witness -
              ((seed + i) & ~lowMask & 31) -
              ((seed + i) % (span + 1)) +
              0x20000) &
            0x1ffff
          : ((seed >>> i) + i * 11) & 31;
      domains.push({ known_mask: 0x1ffe0 | lowMask, offset, span });
    }
    const expected = Array.from({ length: 32 }, (_, x) => x).some((x) =>
      domains.every((d) =>
        Array.from(
          { length: d.span + 1 },
          (_, delta) => (x - d.offset - delta + 0x40000) & 0x1ffff,
        ).some((base) => (base & d.known_mask) === 0),
      ),
    );
    expect(
      snesWramDomainsIntersect(domains[0]!, domains[1]!, ...domains.slice(2)),
    ).toBe(expected);
    if (expected) positive++;
    else negative++;
  }
  expect(positive).toBeGreaterThan(100);
  expect(negative).toBeGreaterThan(100);
});

it("rejects redundant and malformed serialized cursor domains", () => {
  for (const domain of [
    { known_mask: 0, offset: 1, span: 0 },
    { known_mask: 0x100, offset: 0, span: 0x100 },
    { known_mask: 0xff, offset: 0x100, span: 0 },
    { known_mask: -1, offset: 0, span: 0 },
    { known_mask: 0x1ffff, offset: 0x20000, span: 0 },
    { known_mask: 1, offset: 0, span: -1 },
  ])
    expect(snesWramAddressDomainSchema.safeParse(domain).success).toBe(false);
});
