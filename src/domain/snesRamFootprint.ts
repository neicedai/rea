import type { SnesRamFootprint } from "./snesRam.js";
import {
  normalizeSnesWramAddress,
  snesWramAddressIntersects,
  snesWramDomainsIntersect,
  type SnesWramAddressDomain,
} from "./snesWramAddress.js";

/** Keep one canonical range, sparse product or translated domain at the memory boundary. */
export const snesRamFootprint = (
  domain: SnesWramAddressDomain,
): SnesRamFootprint => {
  const normalized = normalizeSnesWramAddress(
    domain.known_mask,
    domain.offset,
    domain.span,
  );
  const unknown = 0x1ffff & ~normalized.known_mask;
  if ((unknown & (unknown + 1)) === 0) {
    const width = unknown + normalized.span + 1;
    if (width >= 0x20000) return { start: 0, end: 0x20000 };
    if (normalized.offset + width <= 0x20000)
      return { start: normalized.offset, end: normalized.offset + width };
  }
  if (
    normalized.span === 0 &&
    (normalized.offset & ~normalized.known_mask) === 0
  ) {
    return { known_mask: normalized.known_mask, value: normalized.offset };
  }
  return { domain: normalized };
};

/** Exact eight-bit translation/spread, clipped to the emulation stack's physical page. */
export const snesPage01RamFootprints = (
  domain: SnesWramAddressDomain,
): SnesRamFootprint[] => {
  const normalized = normalizeSnesWramAddress(
    domain.known_mask & 255,
    domain.offset & 255,
    domain.span,
  );
  const unknown = ~normalized.known_mask & 255;
  if ((unknown & (unknown + 1)) === 0) {
    const width = unknown + normalized.span + 1;
    if (width >= 256) return [{ start: 0x100, end: 0x200 }];
    const start = normalized.offset,
      end = start + width;
    return end <= 256
      ? [{ start: 0x100 + start, end: 0x100 + end }]
      : [
          { start: 0x100, end: end },
          { start: 0x100 + start, end: 0x200 },
        ];
  }
  if (
    normalized.span === 0 &&
    (normalized.offset & ~normalized.known_mask) === 0
  )
    return [
      snesRamFootprint({
        known_mask: 0x1ff00 | normalized.known_mask,
        offset: 0x100 | normalized.offset,
        span: 0,
      }),
    ];
  const lifted = normalizeSnesWramAddress(
    0x1ff00 | normalized.known_mask,
    0x100 + normalized.offset,
    normalized.span,
  );
  if (
    !snesWramAddressIntersects(lifted, 0, 0x100) &&
    !snesWramAddressIntersects(lifted, 0x200, 0x20000)
  )
    return [snesRamFootprint(lifted)];
  return [{ page_01_domain: normalized }];
};

/** Shared membership semantics for memory, stack ownership and late call operands. */
export const snesRamFootprintIntersects = (
  footprint: SnesRamFootprint,
  start: number,
  end: number,
): boolean => {
  if (start >= end) return false;
  if ("start" in footprint)
    return footprint.start < end && footprint.end > start;
  if ("page_01_domain" in footprint) {
    start = Math.max(start, 0x100);
    end = Math.min(end, 0x200);
  }
  const domain =
    "domain" in footprint
      ? footprint.domain
      : "page_01_domain" in footprint
        ? footprint.page_01_domain
        : normalizeSnesWramAddress(footprint.known_mask, footprint.value);
  return snesWramAddressIntersects(domain, start, end);
};
export const snesRamFootprintContains = (
  footprint: SnesRamFootprint,
  offset: number,
): boolean => snesRamFootprintIntersects(footprint, offset, offset + 1);

/** Exact physical-set intersection with constant-width carry state for translated domains. */
export const snesRamFootprintsIntersect = (
  left: SnesRamFootprint,
  right: SnesRamFootprint,
): boolean => {
  if ("start" in left)
    return snesRamFootprintIntersects(right, left.start, left.end);
  if ("start" in right)
    return snesRamFootprintIntersects(left, right.start, right.end);
  if ("known_mask" in left && "known_mask" in right)
    return (
      ((left.value ^ right.value) & left.known_mask & right.known_mask) === 0
    );
  const domain = (value: Exclude<SnesRamFootprint, { start: number }>) =>
    "domain" in value
      ? value.domain
      : "page_01_domain" in value
        ? value.page_01_domain
        : normalizeSnesWramAddress(value.known_mask, value.value);
  return snesWramDomainsIntersect(
    domain(left),
    domain(right),
    "page_01_domain" in left || "page_01_domain" in right
      ? { known_mask: 0x1ff00, offset: 0x100, span: 0 }
      : undefined,
  );
};
