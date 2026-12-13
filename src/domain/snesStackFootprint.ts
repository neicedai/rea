import type { SnesCpuDecodeContext } from "./snesCpu.js";
import type { SnesFlowFacts } from "./snesControlFlow.js";
import type { SnesRamFootprint } from "./snesRam.js";
import {
  snesRamFootprint,
  snesPage01RamFootprints,
  snesRamFootprintIntersects,
} from "./snesRamFootprint.js";
import { snesStackPointerDomain } from "./snesStackPointer.js";
import {
  snesStackPointerDomainIntersects,
  snesStackPointerWordDomain,
  advanceSnesStackPointerDomain,
  type SnesStackPointerDomain,
  snesStackPointerDomainIsPage01,
} from "./snesStackPointerDomain.js";
import {
  normalizeSnesWramAddress,
  snesWramAddressIntersects,
  type SnesWramAddressDomain,
} from "./snesWramAddress.js";

/** Lift word-relative positions only when every candidate is physical bank-zero WRAM. */
export const snesWordStackFootprint = (
  domain: SnesWramAddressDomain,
): SnesRamFootprint | null => {
  const word = normalizeSnesWramAddress(
    domain.known_mask & 65535,
    domain.offset,
    domain.span,
  );
  const physical = normalizeSnesWramAddress(
    0x10000 | word.known_mask,
    word.offset,
    word.span,
  );
  return snesWramAddressIntersects(physical, 0x2000, 0x20000)
    ? null
    : snesRamFootprint(physical);
};

/** A retained byte's current physical candidate positions; unknown E needs agreement of both modes. */
export const snesStackSlotFootprints = (
  domain: SnesStackPointerDomain,
  e: boolean | null,
  depth: number,
): SnesRamFootprint[] | null => {
  if (e === true)
    return snesPage01RamFootprints({
      known_mask: domain.known_mask & 255,
      offset: (domain.offset + depth + 1) & 255,
      span: domain.span,
    });
  if (e === null && !snesStackPointerDomainIsPage01(domain)) return null;
  const position = snesWordStackFootprint(
    snesStackPointerWordDomain(
      advanceSnesStackPointerDomain(domain, false, depth + 1),
    ),
  );
  if (
    position === null ||
    (e === null &&
      (snesRamFootprintIntersects(position, 0, 0x100) ||
        snesRamFootprintIntersects(position, 0x200, 0x20000)))
  )
    return null;
  return [position];
};

/** Unknown physical positions grant write coverage, never selected bytes or frame ownership.
 * Only all-WRAM alternatives qualify; possible I/O or native underflow retains the unknown bus effect.
 */
export const snesStackWriteFootprints = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  count: number | "width",
  native = false,
  from = 0,
): SnesRamFootprint[] | null => {
  const footprints: SnesRamFootprint[] = [];
  const add = (footprint: SnesRamFootprint) => {
    if ("start" in footprint) {
      for (let index = footprints.length - 1; index >= 0; index--) {
        const prior = footprints[index]!;
        if (
          "start" in prior &&
          prior.start <= footprint.end &&
          prior.end >= footprint.start
        ) {
          footprint = {
            start: Math.min(prior.start, footprint.start),
            end: Math.max(prior.end, footprint.end),
          };
          footprints.splice(index, 1);
        }
      }
    }
    if (
      !footprints.some((prior) =>
        "start" in footprint
          ? "start" in prior &&
            prior.start === footprint.start &&
            prior.end === footprint.end
          : "page_01_domain" in footprint
            ? "page_01_domain" in prior &&
              prior.page_01_domain.known_mask ===
                footprint.page_01_domain.known_mask &&
              prior.page_01_domain.offset === footprint.page_01_domain.offset &&
              prior.page_01_domain.span === footprint.page_01_domain.span
            : "domain" in footprint
              ? "domain" in prior &&
                prior.domain.known_mask === footprint.domain.known_mask &&
                prior.domain.offset === footprint.domain.offset &&
                prior.domain.span === footprint.domain.span
              : "known_mask" in prior &&
                prior.known_mask === footprint.known_mask &&
                prior.value === footprint.value,
      )
    )
      footprints.push(footprint);
  };
  for (const e of context.e === null ? [false, true] : [context.e]) {
    const length = count === "width" ? (e ? 1 : 2) : count;
    if (from >= length) continue;
    const domain = snesStackPointerDomain(facts, { ...context, e }),
      last = length - 1;
    if (
      e &&
      (!native ||
        !snesStackPointerDomainIntersects(domain, 0x100, 0x100 + last))
    ) {
      for (const footprint of snesPage01RamFootprints({
        known_mask: domain.known_mask & 255,
        offset: (domain.offset - last) & 255,
        span: domain.span + length - from - 1,
      }))
        add(footprint);
      continue;
    }
    const source = snesStackPointerWordDomain(domain);
    const moved = normalizeSnesWramAddress(
      source.known_mask,
      source.offset - last,
      source.span + length - from - 1,
    );
    const lifted = snesWordStackFootprint(moved);
    if (lifted === null) return null;
    add(lifted);
  }
  return footprints;
};
