import { z } from "zod";

const full = 0x1ffff;

/** {(base + offset + delta) mod 128 KiB | base & known_mask = 0, 0 <= delta <= span}. */
export interface SnesWramAddressDomain {
  known_mask: number;
  offset: number;
  span: number;
}

/** Absorb filled low holes and remove translations by the set's power-of-two period. */
export const normalizeSnesWramAddress = (
  known_mask: number,
  offset: number,
  span = 0,
): SnesWramAddressDomain => {
  known_mask &= full;
  while (known_mask !== 0) {
    const bit = known_mask & -known_mask;
    if (span < bit) break;
    span -= bit;
    known_mask ^= bit;
  }
  if (known_mask === 0) return { known_mask: 0, offset: 0, span: 0 };
  const period = 2 ** (32 - Math.clz32(known_mask));
  return { known_mask, offset: offset & (period - 1), span };
};

export const snesWramAddressDomainSchema = z
  .strictObject({
    known_mask: z.number().int().min(0).max(full),
    offset: z.number().int().min(0).max(full),
    span: z.number().int().min(0).max(65535),
  })
  .superRefine((domain, ctx) => {
    const normalized = normalizeSnesWramAddress(
      domain.known_mask,
      domain.offset,
      domain.span,
    );
    if (
      normalized.known_mask !== domain.known_mask ||
      normalized.offset !== domain.offset ||
      normalized.span !== domain.span
    )
      ctx.addIssue({
        code: "custom",
        message:
          "A WRAM address domain must retain its canonical mask, translation and spread.",
      });
  });

/** Greatest base <= value with all constrained bits zero, in constant time. */
const precedingBase = (value: number, mask: number): number => {
  const violation = value & mask;
  if (violation === 0) return value;
  const bit = 2 ** (31 - Math.clz32(violation));
  return (value & ~((bit << 1) - 1)) | ((bit - 1) & ~mask);
};

const intersects = (
  domain: SnesWramAddressDomain,
  start: number,
  end: number,
  ring: number,
): boolean => {
  const mask = domain.known_mask & ring;
  if (mask === 0) return true;
  const low = (start - domain.offset) & ring,
    high = low + end - start;
  // Canonical span is smaller than the lowest constrained bit, so base + delta never wraps.
  const part = (left: number, right: number) =>
    left < right && precedingBase(right - 1, mask) >= left - domain.span;
  return high <= ring + 1
    ? part(low, high)
    : part(low, ring + 1) || part(0, high - ring - 1);
};

/** A physical range query never enumerates compatible cursor addresses. */
export const snesWramAddressIntersects = (
  domain: SnesWramAddressDomain,
  start: number,
  end: number,
): boolean => start < end && intersects(domain, start, end, full);

export const snesWramAddressContains = (
  domain: SnesWramAddressDomain,
  address: number,
): boolean => {
  const value = (address - domain.offset) & full;
  return value - precedingBase(value, domain.known_mask) <= domain.span;
};

/** Physical footprints and qualified clips; eight register slices plus three clips need at most twenty-two carry bits. */
export const snesWramDomainsIntersect = (
  left: SnesWramAddressDomain,
  right: SnesWramAddressDomain,
  ...within: (SnesWramAddressDomain | undefined)[]
): boolean => {
  const domains = [left, right, ...within.filter((d) => d !== undefined)]
    .map((d) => normalizeSnesWramAddress(d.known_mask, d.offset, d.span))
    .filter((d) => d.known_mask !== 0)
    .map((d) => {
      const lowest = d.known_mask & -d.known_mask;
      return { ...d, cut: 32 - Math.clz32(lowest), limit: lowest + d.span };
    });
  let states = new Set([0]);
  for (let bit = 0; bit < 17; bit++) {
    const following = new Set<number>();
    for (const state of states)
      for (const x of [0, 1]) {
        let next = 0,
          valid = true;
        for (const [index, d] of domains.entries()) {
          const shift = index * 2;
          const difference =
            x - ((d.offset >>> bit) & 1) - ((state >>> shift) & 1);
          const y = difference & 1;
          next |= Number(difference < 0) << shift;
          if (bit >= d.cut) {
            if (y !== 0 && ((d.known_mask >>> bit) & 1) !== 0) {
              valid = false;
              break;
            }
          } else {
            const lower =
              y - ((d.limit >>> bit) & 1) - ((state >>> (shift + 1)) & 1);
            if (bit === d.cut - 1) {
              if (lower >= 0) {
                valid = false;
                break;
              }
            } else next |= Number(lower < 0) << (shift + 1);
          }
        }
        if (valid) following.add(next);
      }
    if (following.size === 0) return false;
    states = following;
  }
  return true;
};

/** Project each of the seventeen bits through a bounded modular interval query. */
export const snesWramAddressBits = (
  domain: SnesWramAddressDomain,
): { known_mask: number; value: number } => {
  if (domain.span === 0 && (domain.offset & ~domain.known_mask) === 0)
    return { known_mask: domain.known_mask, value: domain.offset };
  let known_mask = 0,
    value = 0;
  for (let bit = 1; bit <= 0x10000; bit <<= 1) {
    const ring = (bit << 1) - 1;
    const zero = intersects(domain, 0, bit, ring),
      one = intersects(domain, bit, bit << 1, ring);
    if (zero !== one) {
      known_mask |= bit;
      if (one) value |= bit;
    }
  }
  return { known_mask, value };
};
