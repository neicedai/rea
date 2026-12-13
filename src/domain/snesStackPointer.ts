import { z } from "zod";
import {
  translateSnesStackPointerCopies,
  type SnesStackPointerCopies,
} from "./snesStackPointerCopy.js";
import { snesCommonBits, type SnesBits } from "./snesByteBits.js";
import type { SnesCpuDecodeContext } from "./snesCpu.js";
import {
  advanceSnesStackPointerDomain,
  joinSnesStackPointerDomains,
  snesStackPointerDomainBits,
  snesStackPointerDomainFromBits,
  snesStackPointerPageDomain,
  snesStackPointerPosition,
  snesStackPointerDomainSchema,
  type SnesStackPointerDomain,
  type SnesStackPointerPosition,
} from "./snesStackPointerDomain.js";

export const snesStackPointerBitsSchema = z
  .strictObject({
    known_mask: z.number().int().min(1).max(65534),
    value: z.number().int().min(0).max(65535),
    origin_state: z.number().int().nonnegative(),
  })
  .superRefine((bits, ctx) => {
    if ((bits.value & ~bits.known_mask) !== 0)
      ctx.addIssue({
        code: "custom",
        message: "Unknown SP bits must have zero placeholders.",
      });
  })
  .nullable()
  .describe(
    "Partial physical SP bits established by an examined instruction, interrupt entry or branch qualification through a live SP copy. Full pointers use sp_value; wholly unknown pointers and emulation's implicit high byte need no additional record. A bit witness is not stack/frame identity.",
  );
type PointerBits = z.infer<typeof snesStackPointerBitsSchema>;
type Owner = {
  sp_value: number | null;
  sp_bits: PointerBits;
  sp_domain: z.infer<typeof snesStackPointerDomainSchema>;
};
type MutableOwner = Owner & { stack_pointer_copies: SnesStackPointerCopies };
const page01 = (bits: SnesBits): SnesBits => ({
  known_mask: (bits.known_mask & 255) | 65280,
  value: (bits.value & 255) | 256,
});
const legacyBits = (facts: Owner, context: SnesCpuDecodeContext): SnesBits => {
  const bits =
    facts.sp_value === null
      ? (facts.sp_bits ?? { known_mask: 0, value: 0 })
      : { known_mask: 65535, value: facts.sp_value };
  return context.e === true
    ? page01(bits)
    : { known_mask: bits.known_mask, value: bits.value };
};
export const snesStackPointerDomain = (
  facts: Owner,
  context: SnesCpuDecodeContext,
): SnesStackPointerDomain => {
  const domain =
    facts.sp_domain ??
    snesStackPointerDomainFromBits(legacyBits(facts, context));
  return context.e === true ? snesStackPointerPageDomain(domain) : domain;
};
export const snesStackPointerBits = (
  facts: Owner,
  context: SnesCpuDecodeContext,
): SnesBits =>
  facts.sp_domain === null
    ? legacyBits(facts, context)
    : snesStackPointerDomainBits(snesStackPointerDomain(facts, context));

export const advanceSnesStackPointer = (
  facts: Owner,
  context: SnesCpuDecodeContext,
  offset: number,
): SnesStackPointerPosition =>
  snesStackPointerPosition(
    joinSnesStackPointerDomains(
      (context.e === null ? [false, true] : [context.e]).map((e) =>
        advanceSnesStackPointerDomain(
          snesStackPointerDomain(facts, { ...context, e }),
          e,
          offset,
        ),
      ),
    ),
  );
export const projectSnesStackPointer = (
  facts: Owner,
  before: SnesCpuDecodeContext,
  e: boolean | null,
): SnesStackPointerPosition => {
  const domain = snesStackPointerDomain(facts, before);
  return snesStackPointerPosition(
    e === null
      ? joinSnesStackPointerDomains([
          domain,
          snesStackPointerPageDomain(domain),
        ])
      : e
        ? snesStackPointerPageDomain(domain)
        : domain,
  );
};
/** TCS and XCE force S.high only in their emulation alternative. */
export const projectSnesStackPointerBits = (
  bits: SnesBits,
  e: boolean | null,
): SnesBits =>
  e === null ? snesCommonBits(bits, page01(bits)) : e ? page01(bits) : bits;

/** At most three physical mode/count alternatives qualify an unknown-width movement. */
export const snesUnknownWidthMovements = (context: SnesCpuDecodeContext) => {
  const modes = context.e === null ? [false, true] : [context.e];
  return modes.flatMap((e) =>
    (e ? [1] : [1, 2]).map((count) => ({
      e,
      count,
    })),
  );
};

export const advanceSnesUnknownCountPointer = (
  facts: Owner,
  context: SnesCpuDecodeContext,
  movement: "push" | "pull",
): SnesStackPointerPosition =>
  snesStackPointerPosition(
    joinSnesStackPointerDomains(
      snesUnknownWidthMovements(context).map(({ e, count }) =>
        advanceSnesStackPointerDomain(
          snesStackPointerDomain(facts, { ...context, e }),
          e,
          movement === "push" ? -count : count,
        ),
      ),
    ),
  );

const writePosition = (
  facts: Owner,
  domain: SnesStackPointerDomain,
  context: SnesCpuDecodeContext,
  state: number | undefined,
): void => {
  const position = snesStackPointerPosition(
    context.e === true ? snesStackPointerPageDomain(domain) : domain,
  );
  const { bits } = position;
  facts.sp_value = bits.known_mask === 65535 ? bits.value : null;
  const known_mask = bits.known_mask & (context.e === true ? 255 : 65535);
  facts.sp_bits =
    facts.sp_value !== null || known_mask === 0 || state === undefined
      ? null
      : { known_mask, value: bits.value & known_mask, origin_state: state };
  facts.sp_domain =
    facts.sp_value !== null || position.domain === null || state === undefined
      ? null
      : { ...position.domain, origin_state: state };
};
export const normalizeSnesStackPointer = (
  facts: Owner,
  context: SnesCpuDecodeContext,
): void => {
  const state = facts.sp_domain?.origin_state ?? facts.sp_bits?.origin_state;
  writePosition(facts, snesStackPointerDomain(facts, context), context, state);
};
export const setSnesStackPointerPosition = (
  facts: MutableOwner,
  position: SnesStackPointerPosition,
  context: SnesCpuDecodeContext,
  state: number,
  movement?: number,
): void => {
  translateSnesStackPointerCopies(facts, movement, context.e === false);
  writePosition(
    facts,
    position.domain ?? snesStackPointerDomainFromBits(position.bits),
    context,
    state,
  );
};
export const setSnesStackPointerBits = (
  facts: MutableOwner,
  bits: SnesBits,
  context: SnesCpuDecodeContext,
  state: number,
  movement?: number,
): void => {
  setSnesStackPointerPosition(
    facts,
    { bits, domain: null },
    context,
    state,
    movement,
  );
};
export const snesStackPointerBitsKey = (
  facts: Owner,
  provenance = false,
): unknown =>
  facts.sp_bits === null
    ? null
    : [
        facts.sp_bits.known_mask,
        facts.sp_bits.value,
        ...(provenance ? [facts.sp_bits.origin_state] : []),
      ];
export const snesStackPointerDomainKey = (
  facts: Owner,
  provenance = false,
): unknown =>
  facts.sp_domain === null
    ? null
    : [
        facts.sp_domain.width,
        facts.sp_domain.known_mask,
        facts.sp_domain.offset,
        facts.sp_domain.span,
        ...(provenance ? [facts.sp_domain.origin_state] : []),
      ];
