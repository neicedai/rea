import type { SnesFlowFacts } from "./snesControlFlow.js";
import {
  normalizeSnesDecodeContext,
  type SnesCpuDecodeContext,
} from "./snesCpu.js";
import { snesAddBits, snesCommonBits, type SnesBits } from "./snesByteBits.js";
import {
  snesStackPointerCopyParts,
  snesStackCopyIsSwapped,
  swapSnesStackCopyWord,
  type SnesStackCopyRegister,
} from "./snesStackPointerCopy.js";
import {
  normalizeSnesStackPointer,
  snesStackPointerBits,
  snesStackPointerDomain,
} from "./snesStackPointer.js";
import {
  snesStackPointerDomainIntersects,
  snesStackPointerCopyBits,
} from "./snesStackPointerDomain.js";
import {
  snesWramDomainsIntersect,
  type SnesWramAddressDomain,
} from "./snesWramAddress.js";

type Values = (
  register: SnesStackCopyRegister,
  context: SnesCpuDecodeContext,
  constraint?: SnesBits,
) => SnesBits | null;
const meet = (left: SnesBits, right: SnesBits): SnesBits | null =>
  ((left.value ^ right.value) & left.known_mask & right.known_mask) !== 0
    ? null
    : {
        known_mask: left.known_mask | right.known_mask,
        value: left.value | right.value,
      };

/** Qualify physical pointer knowledge from live copied values without moving SP or granting ownership. */
export const qualifySnesStackPointerCopies = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  values: Values,
  conditionOrigin: number | undefined,
): {
  possible: boolean;
  facts: SnesFlowFacts;
  context: SnesCpuDecodeContext;
} => {
  if (facts.stack_pointer_copies === null)
    return { possible: true, facts, context };
  const parts = snesStackPointerCopyParts(facts.stack_pointer_copies);
  const alternatives: { e: boolean; bits: SnesBits }[] = [];
  for (const e of context.e === null ? [false, true] : [context.e]) {
    const mode = normalizeSnesDecodeContext({ ...context, e });
    const domain = snesStackPointerDomain(facts, mode);
    const pattern: SnesWramAddressDomain = domain;
    const page =
      domain.width === 8
        ? { known_mask: 0xff00, offset: 0x100, span: 0 }
        : undefined;
    let selected: SnesBits | null = snesStackPointerBits(facts, mode);
    const highConstraints: SnesWramAddressDomain[] = [];
    let highAddsFacts = false;
    for (const {
      register,
      copy,
      source_mask: mask,
      source_width: width,
    } of parts) {
      const raw = values(register, mode);
      if (raw === null) {
        selected = null;
        break;
      }
      const source = snesStackCopyIsSwapped(copy)
        ? {
            known_mask: swapSnesStackCopyWord(raw.known_mask),
            value: swapSnesStackCopyWord(raw.value),
          }
        : raw;
      const full = width === 8 ? 255 : 65535;
      const bits = {
        known_mask: source.known_mask & mask,
        value: source.value & mask,
      };
      if (mask !== full) {
        const projected = snesStackPointerCopyBits(domain, width, copy.offset);
        highAddsFacts ||= (bits.known_mask & ~projected.known_mask) !== 0;
        // The unwitnessed low byte belongs to SP + offset, not to current A.low.
        // Other live copies may already qualify SP.low and therefore its carry.
        const expression = snesAddBits(
          selected,
          { known_mask: full, value: copy.offset },
          false,
          false,
          width,
        ).bits;
        const padding = expression.known_mask & (full & ~mask);
        bits.known_mask |= padding;
        bits.value |= expression.value & padding;
      }
      const constraint = {
        known_mask: bits.known_mask,
        offset: (bits.value - copy.offset) & full,
        span: 0,
      };
      if (
        !snesWramDomainsIntersect(pattern, constraint, page, ...highConstraints)
      ) {
        selected = null;
        break;
      }
      if (mask !== full) highConstraints.push(constraint);
      const inverse = snesAddBits(
        bits,
        { known_mask: full, value: -copy.offset & full },
        false,
        false,
        width,
      ).bits;
      selected = meet(selected, inverse);
      if (selected === null) break;
    }
    if (selected === null) continue;
    if (
      selected.known_mask !== 65535 &&
      (highAddsFacts ||
        ((selected.known_mask & 255) === 255 && domain.width === 16))
    ) {
      const admitted = (known_mask: number, value: number) =>
        snesWramDomainsIntersect(
          pattern,
          { known_mask, offset: value, span: 0 },
          page,
          ...highConstraints,
        );
      if (!admitted(selected.known_mask, selected.value)) continue;
      for (let bit = 1; bit <= 32768; bit <<= 1) {
        if ((selected.known_mask & bit) !== 0) continue;
        const zero = admitted(selected.known_mask | bit, selected.value);
        const one = admitted(selected.known_mask | bit, selected.value | bit);
        if (zero !== one) {
          selected.known_mask |= bit;
          if (one) selected.value |= bit;
        }
      }
    }
    if (selected.known_mask === 65535) {
      if (
        !snesStackPointerDomainIntersects(
          domain,
          selected.value,
          selected.value + 1,
        )
      )
        continue;
      let consistent = true;
      for (const { register, copy, mask, source_width: width } of parts) {
        const full = width === 8 ? 255 : 65535;
        const value = (selected.value + copy.offset) & full;
        if (
          values(register, mode, {
            known_mask: mask,
            value:
              (snesStackCopyIsSwapped(copy)
                ? swapSnesStackCopyWord(value)
                : value) & mask,
          }) === null
        ) {
          consistent = false;
          break;
        }
      }
      if (!consistent) continue;
    }
    alternatives.push({ e, bits: selected });
  }
  if (alternatives.length === 0) return { possible: false, facts, context };
  const next = normalizeSnesDecodeContext({
    ...context,
    e: alternatives.length === 1 ? alternatives[0]!.e : null,
  });
  const bits = alternatives.map((a) => a.bits).reduce(snesCommonBits);
  const previous = snesStackPointerBits(facts, context);
  if (
    next.e === context.e &&
    bits.known_mask === previous.known_mask &&
    bits.value === previous.value
  )
    return { possible: true, facts, context };
  const selected = { ...facts };
  if (bits.known_mask === 65535) {
    selected.sp_value = bits.value;
    selected.sp_bits = selected.sp_domain = null;
  } else if (facts.sp_domain === null) {
    const known_mask = bits.known_mask & (next.e === true ? 255 : 65535);
    const origin_state =
      conditionOrigin ??
      Math.max(...parts.map(({ copy }) => copy.origin_state));
    selected.sp_bits =
      known_mask === 0
        ? null
        : { known_mask, value: bits.value & known_mask, origin_state };
  }
  // A non-product intersection must not replace and widen the retained translated domain.
  normalizeSnesStackPointer(selected, next);
  return { possible: true, facts: selected, context: next };
};
