import { z } from "zod";
import type { SnesBits } from "./snesByteBits.js";
import { snesCommonBits } from "./snesByteBits.js";
import {
  normalizeSnesWramAddress,
  snesWramAddressBits,
  snesWramAddressIntersects,
  snesWramDomainsIntersect,
  type SnesWramAddressDomain,
} from "./snesWramAddress.js";

/** An eight-bit ring denotes physical page 01; a word ring denotes bank-zero SP. */
export interface SnesStackPointerDomain extends SnesWramAddressDomain {
  width: 8 | 16;
}
export type SnesStackPointerPosition = {
  bits: SnesBits;
  domain: SnesStackPointerDomain | null;
};
const ring = (
  width: 8 | 16,
  mask: number,
  offset: number,
  span = 0,
): SnesStackPointerDomain => ({
  width,
  ...normalizeSnesWramAddress(mask & (width === 8 ? 255 : 65535), offset, span),
});
/** Canonicalize a word set confined to page 01 to the same physical byte-ring representation. */
export const normalizeSnesStackPointerDomain = (
  domain: SnesStackPointerDomain,
): SnesStackPointerDomain => {
  const value = ring(
    domain.width,
    domain.known_mask,
    domain.offset,
    domain.span,
  );
  return value.width === 16 &&
    !snesWramAddressIntersects(value, 0, 0x100) &&
    !snesWramAddressIntersects(value, 0x200, 0x10000)
    ? ring(8, value.known_mask, value.offset, value.span)
    : value;
};
export const snesStackPointerDomainBits = (
  domain: SnesStackPointerDomain,
): SnesBits => {
  const bits = snesWramAddressBits(domain);
  return domain.width === 8
    ? {
        known_mask: 0xff00 | (bits.known_mask & 255),
        value: 0x100 | (bits.value & 255),
      }
    : { known_mask: bits.known_mask & 65535, value: bits.value & 65535 };
};
const product = (domain: SnesStackPointerDomain) =>
  domain.span === 0 && (domain.offset & ~domain.known_mask) === 0;
export const snesStackPointerPosition = (
  domain: SnesStackPointerDomain,
): SnesStackPointerPosition => {
  const normalized = normalizeSnesStackPointerDomain(domain);
  return {
    bits: snesStackPointerDomainBits(normalized),
    domain: product(normalized) ? null : normalized,
  };
};
export const snesStackPointerDomainFromBits = (
  bits: SnesBits,
): SnesStackPointerDomain =>
  normalizeSnesStackPointerDomain(ring(16, bits.known_mask, bits.value));
export const snesStackPointerPageDomain = (
  domain: SnesStackPointerDomain,
): SnesStackPointerDomain =>
  ring(8, domain.known_mask, domain.offset, domain.span);

/** Queries partition only physical SP's word or the emulation page, never compatible values. */
export const snesStackPointerDomainIntersects = (
  domain: SnesStackPointerDomain,
  start: number,
  end: number,
): boolean => {
  if (domain.width === 8) {
    start = Math.max(start, 0x100) - 0x100;
    end = Math.min(end, 0x200) - 0x100;
  } else {
    start = Math.max(start, 0);
    end = Math.min(end, 0x10000);
  }
  return snesWramAddressIntersects(domain, start, end);
};

/** Every physical candidate is on the hardware emulation stack page. */
export const snesStackPointerDomainIsPage01 = (
  domain: SnesStackPointerDomain,
): boolean =>
  !snesStackPointerDomainIntersects(domain, 0, 0x100) &&
  !snesStackPointerDomainIntersects(domain, 0x200, 0x10000);

/** Lift only when removing the byte ring introduces no extra physical addresses. */
const wordLift = (
  domain: SnesStackPointerDomain,
): SnesStackPointerDomain | null => {
  if (domain.width === 16) return domain;
  const lifted = ring(
    16,
    0xff00 | domain.known_mask,
    0x100 + domain.offset,
    domain.span,
  );
  return !snesWramAddressIntersects(lifted, 0, 0x100) &&
    !snesWramAddressIntersects(lifted, 0x200, 0x10000)
    ? lifted
    : null;
};

/** Value bits of SP + offset at a copied register's width, without moving physical SP. */
export const snesStackPointerCopyBits = (
  domain: SnesStackPointerDomain,
  width: 8 | 16,
  offset: number,
): SnesBits => {
  const full = width === 8 ? 255 : 65535;
  const source = width === 8 ? domain : wordLift(domain);
  if (source !== null) {
    const bits = snesWramAddressBits({
      known_mask: source.known_mask & full,
      offset: (source.offset + offset) & full,
      span: source.span,
    });
    return { known_mask: bits.known_mask & full, value: bits.value & full };
  }
  // A wrapped byte ring needs its physical page constraint before word addition.
  const page = { known_mask: 0xff00, offset: 0x100, span: 0 };
  let known_mask = 0,
    value = 0;
  for (let bit = 1; bit <= 32768; bit <<= 1) {
    const zero = snesWramDomainsIntersect(
      domain,
      { known_mask: bit, offset: -offset & full, span: 0 },
      page,
    );
    const one = snesWramDomainsIntersect(
      domain,
      { known_mask: bit, offset: (bit - offset) & full, span: 0 },
      page,
    );
    if (zero !== one) {
      known_mask |= bit;
      if (one) value |= bit;
    }
  }
  return { known_mask, value };
};
export const snesStackPointerWordDomain = (
  domain: SnesStackPointerDomain,
): SnesStackPointerDomain => {
  const lifted = wordLift(domain);
  if (lifted !== null) return lifted;
  const bits = snesStackPointerDomainBits(domain);
  return ring(16, bits.known_mask, bits.value);
};
export const advanceSnesStackPointerDomain = (
  domain: SnesStackPointerDomain,
  e: boolean,
  offset: number,
): SnesStackPointerDomain => {
  const source = e
    ? snesStackPointerPageDomain(domain)
    : snesStackPointerWordDomain(domain);
  return normalizeSnesStackPointerDomain(
    ring(source.width, source.known_mask, source.offset + offset, source.span),
  );
};

/** Mode/count alternatives are bounded by the CPU; merge contiguous translated spreads exactly. */
export const joinSnesStackPointerDomains = (
  domains: readonly SnesStackPointerDomain[],
): SnesStackPointerDomain => {
  const alternatives = [domains];
  const words = domains.map(wordLift);
  if (words.every((domain) => domain !== null)) alternatives.push(words);
  for (const candidates of alternatives) {
    const first = candidates[0]!;
    if (
      !candidates.every(
        (d) => d.width === first.width && d.known_mask === first.known_mask,
      )
    )
      continue;
    const period =
      first.known_mask === 0 ? 1 : 2 ** (32 - Math.clz32(first.known_mask));
    for (const anchor of candidates) {
      const pieces = candidates
        .map((d) => ({
          start: (d.offset - anchor.offset + period) % period,
          span: d.span,
        }))
        .sort((a, b) => a.start - b.start);
      let span = pieces[0]!.span,
        complete = true;
      for (const piece of pieces.slice(1)) {
        if (piece.start > span + 1) {
          complete = false;
          break;
        }
        span = Math.max(span, piece.start + piece.span);
      }
      if (complete)
        return normalizeSnesStackPointerDomain(
          ring(first.width, first.known_mask, anchor.offset, span),
        );
    }
  }
  return snesStackPointerDomainFromBits(
    domains.map(snesStackPointerDomainBits).reduce(snesCommonBits),
  );
};

const fields = (maximum: number) => ({
  known_mask: z.number().int().min(1).max(maximum),
  offset: z.number().int().min(0).max(maximum),
  span: z.number().int().min(0).max(maximum),
  origin_state: z.number().int().nonnegative(),
});
export const snesStackPointerDomainSchema = z
  .discriminatedUnion("width", [
    z.strictObject({ width: z.literal(8), ...fields(255) }),
    z.strictObject({ width: z.literal(16), ...fields(65535) }),
  ])
  .superRefine((domain, ctx) => {
    const normalized = normalizeSnesStackPointerDomain(domain);
    if (
      normalized.width !== domain.width ||
      normalized.known_mask !== domain.known_mask ||
      normalized.offset !== domain.offset ||
      normalized.span !== domain.span ||
      product(normalized)
    )
      ctx.addIssue({
        code: "custom",
        message:
          "An additional SP domain must retain a canonical correlated set not already expressed by sp_value/sp_bits.",
      });
  })
  .nullable()
  .describe(
    "Additional correlated SP candidates after modular translations or joined counts. width=8 maps the byte ring to page 01; width=16 is bank-zero word SP. Candidates are (base+offset+delta) modulo the ring, base&known_mask=0 and 0<=delta<=span. The producing state is a pointer witness, never saved-byte or frame identity.",
  );
