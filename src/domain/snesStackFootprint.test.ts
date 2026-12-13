import { expect, it } from "vitest";
import { initialSnesFlowFacts } from "./snesControlFlow.js";
import { snesRamInvalidationSchema, type SnesRamFootprint } from "./snesRam.js";
import { snesStackWriteFootprints } from "./snesStackFootprint.js";
import { snesWramAddressContains } from "./snesWramAddress.js";
import {
  snesPage01RamFootprints,
  snesRamFootprintsIntersect,
  snesRamFootprintIntersects,
} from "./snesRamFootprint.js";

const contains = (footprint: SnesRamFootprint, address: number) =>
  "start" in footprint
    ? address >= footprint.start && address < footprint.end
    : "page_01_domain" in footprint
      ? address >= 0x100 &&
        address < 0x200 &&
        snesWramAddressContains(footprint.page_01_domain, address)
      : "domain" in footprint
        ? snesWramAddressContains(footprint.domain, address)
        : (address & footprint.known_mask) === footprint.value;

it("covers concrete stack positions without enumerating unknown positions in production", () => {
  for (const [mask, value] of [
    [0xff00, 0x1800],
    [0xff0f, 0x1808],
    [0xff0f, 0x1800],
    [0xfff0, 0x1ff0],
    [0xff00, 0],
    [0xff00, 0x2100],
    [0xffff, 0x100],
    [0xfff0, 0x1f0],
    [0, 0],
  ]) {
    const candidates: number[] = [];
    for (let candidate = 0; candidate <= 65535; candidate++)
      if ((candidate & mask!) === value) candidates.push(candidate);
    const facts = {
      ...initialSnesFlowFacts(),
      sp_value: mask === 65535 ? value! : null,
      sp_bits:
        mask === 0 || mask === 65535
          ? null
          : { known_mask: mask!, value: value!, origin_state: 0 },
    };
    for (const e of [false, true, null] as const)
      for (const count of [1, 2, 3, 4, "width"] as const)
        for (const native of [false, true])
          for (const from of [0, 1]) {
            const context = { e, m: null, x: null, c: false };
            const footprints = snesStackWriteFootprints(
              facts,
              context,
              count,
              native,
              from,
            );
            const expected = new Set<number>();
            for (const mode of e === null ? [false, true] : [e]) {
              const length = count === "width" ? (mode ? 1 : 2) : count;
              for (const candidate of candidates) {
                let address = mode ? 0x100 | (candidate & 255) : candidate;
                for (let position = 0; position < length; position++) {
                  if (position >= from) expected.add(address);
                  address =
                    mode && !native
                      ? 0x100 | ((address - 1) & 255)
                      : (address - 1) & 65535;
                }
              }
            }
            if (footprints === null) {
              expect([...expected].some((address) => address >= 0x2000)).toBe(
                true,
              );
              continue;
            }
            expect(footprints.length).toBeLessThanOrEqual(3);
            for (const footprint of footprints)
              snesRamInvalidationSchema.parse({
                ...footprint,
                reason: "Test footprint",
                write_position: 0,
              });
            expect(
              [...expected].every(
                (address) =>
                  address < 0x2000 &&
                  footprints.some((f) => contains(f, address)),
              ),
            ).toBe(true);
            let actual = 0;
            for (let address = 0; address < 0x2000; address++)
              if (footprints.some((f) => contains(f, address))) actual++;
            expect(actual).toBe(expected.size);
          }
  }
});

it("matches every eight-bit known/unknown SP product and one-to-four push ring without selecting addresses", () => {
  for (let mask = 0; mask <= 255; mask++)
    for (let value = 0; value <= 255; value++) {
      if ((value & ~mask) !== 0) continue;
      const candidates: number[] = [];
      for (let at = 0; at <= 255; at++)
        if ((at & mask) === value) candidates.push(at);
      for (let count = 1; count <= 4; count++) {
        const footprints = snesPage01RamFootprints({
          known_mask: mask,
          offset: (value - count + 1) & 255,
          span: count - 1,
        });
        expect(footprints.length).toBeLessThanOrEqual(2);
        const expected = new Set<number>();
        for (const at of candidates)
          for (let step = 0; step < count; step++)
            expected.add(0x100 | ((at - step) & 255));
        for (const f of footprints)
          snesRamInvalidationSchema.parse({
            ...f,
            write_position: 0,
            reason: "Enumerated page-01 proof",
          });
        for (let at = 0; at < 256; at++) {
          if (
            footprints.some((f) => contains(f, 0x100 | at)) !==
              expected.has(0x100 | at) ||
            footprints.some((f) => snesRamFootprintIntersects(f, at, at + 1)) ||
            footprints.some((f) =>
              snesRamFootprintIntersects(f, 0x200 | at, (0x200 | at) + 1),
            )
          )
            throw new Error(
              `Wrong wrapped set for mask=${mask}, value=${value}, count=${count}, low=${at}`,
            );
        }
      }
    }
}, 30_000);

it("intersects relative opaque positions with ranges, products and translated write domains exactly", () => {
  const footprints: SnesRamFootprint[] = [
    { start: 0x128, end: 0x12c },
    { start: 0x1ff, end: 0x201 },
    { start: 0x200, end: 0x300 },
    { known_mask: 0x1ff0f, value: 0x108 },
    { known_mask: 0x1ff08, value: 0x108 },
    { known_mask: 0x100ff, value: 0x28 },
    { domain: { known_mask: 0x1ffef, offset: 0x111, span: 0 } },
    { domain: { known_mask: 0x1fff4, offset: 0x1fe, span: 1 } },
    { page_01_domain: { known_mask: 14, offset: 15, span: 0 } },
    { page_01_domain: { known_mask: 12, offset: 14, span: 1 } },
  ];
  // Literal modular set construction supplies an independent expected intersection.
  const written = footprints.map((f) => {
    const values = new Set<number>();
    if ("start" in f) {
      for (let at = f.start; at < f.end; at++) values.add(at);
    } else if ("known_mask" in f) {
      for (let at = 0; at < 0x20000; at++)
        if ((at & f.known_mask) === f.value) values.add(at);
    } else {
      const page = "page_01_domain" in f;
      const domain = page ? f.page_01_domain : f.domain;
      const ring = page ? 255 : 0x1ffff;
      for (let base = 0; base <= ring; base++)
        if ((base & domain.known_mask) === 0)
          for (let delta = 0; delta <= domain.span; delta++)
            values.add(
              (page ? 0x100 : 0) | ((base + domain.offset + delta) & ring),
            );
    }
    return values;
  });
  for (let mask = 0; mask < 256; mask++)
    for (let value = 0; value < 256; value++) {
      if ((value & ~mask) !== 0) continue;
      const candidates: number[] = [];
      for (let sp = 0; sp < 256; sp++)
        if ((sp & mask) === value) candidates.push(sp);
      for (const shift of [1, 2, 3, 255]) {
        const positions = candidates.map((sp) => 0x100 | ((sp + shift) & 255));
        for (const [index, footprint] of footprints.entries())
          if (
            snesPage01RamFootprints({
              known_mask: mask,
              offset: (value + shift) & 255,
              span: 0,
            }).some((position) =>
              snesRamFootprintsIntersect(position, footprint),
            ) !== positions.some((at) => written[index]!.has(at))
          )
            throw new Error(
              `Wrong opaque alias: mask=${mask}, value=${value}, shift=${shift}, footprint=${index}`,
            );
      }
    }
}, 30_000);
