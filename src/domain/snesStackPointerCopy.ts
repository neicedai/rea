import { z } from "zod";
import type { SnesValueTranslations } from "./snesValueTranslation.js";

const copy = z.union([
  z.strictObject({
    width: z.literal(8),
    offset: z.number().int().min(0).max(65535),
    origin_state: z.number().int().nonnegative(),
    byte_swapped: z.literal(true),
  }),
  z.strictObject({
    width: z.literal(8),
    offset: z.number().int().min(0).max(255),
    origin_state: z.number().int().nonnegative(),
  }),
  z.strictObject({
    width: z.literal(16),
    offset: z.number().int().min(0).max(65535),
    origin_state: z.number().int().nonnegative(),
    byte_swapped: z
      .literal(true)
      .exactOptional()
      .describe(
        "The selected register bits come from the byte exchange of SP + offset. A byte copy selects the source high byte; a complete word selects both. Omission means ordinary byte order. Actual writes retire only their selected destination bits.",
      ),
  }),
]);
const highCopy = z.union([
  z.strictObject({
    width: z.literal(16),
    offset: z.number().int().min(0).max(65535),
    origin_state: z.number().int().nonnegative(),
  }),
  z.strictObject({
    width: z.literal(16),
    offset: z.number().int().min(0).max(255),
    origin_state: z.number().int().nonnegative(),
    byte_swapped: z.literal(true),
  }),
]);
export const SNES_STACK_COPY_REGISTERS = ["a", "x", "y", "d"] as const;
export type SnesStackCopyRegister = (typeof SNES_STACK_COPY_REGISTERS)[number];
export const snesStackPointerCopiesSchema = z
  .strictObject({
    a: copy.nullable(),
    x: copy.nullable(),
    y: copy.nullable(),
    d: copy.nullable(),
    a_high: highCopy
      .exactOptional()
      .describe(
        "Only A.high has this source: high(SP + word offset), or low(SP + byte offset) when byte_swapped is true. Actual low-byte writes preserve it. A word pull can recover its independently owned high-position byte even when the low bus slot is unowned. Omission supplies no relation; compatible independently proved low/high expressions may form a word. Equal values or masks grant no witness.",
      ),
    x_high: highCopy
      .exactOptional()
      .describe(
        "Only X.high has this source: high(SP + word offset), or low(SP + byte offset) when byte_swapped is true. Transfers and actual high-position pull bytes preserve it independently of X.low. Index truncation retires the written high destination while a surviving low expression remains separate. Omission assumes neither zero nor identity.",
      ),
    y_high: highCopy
      .exactOptional()
      .describe(
        "Only Y.high has this source: high(SP + word offset), or low(SP + byte offset) when byte_swapped is true. Transfers and actual high-position pull bytes preserve it independently of Y.low. Index truncation retires the written high destination while a surviving low expression remains separate. Omission assumes neither zero nor identity.",
      ),
    d_high: highCopy
      .exactOptional()
      .describe(
        "Only D.high has this source: high(SP + word offset), or low(SP + byte offset) when byte_swapped is true. PLD and transfers preserve the actual high-position byte independently of D.low. Whole-register replacement retires it; omission grants no relation or frame identity.",
      ),
  })
  .nullable()
  .describe(
    "Examined SP expressions for A/X/Y/D. Main byte/word copies and optional high slices retain their actual destination and source byte. Ordinary byte offsets constrain the source low byte; byte_swapped on a main byte copy selects high(SP + word offset), and on a high slice selects low(SP + byte offset). A complete exchanged word selects both. XBA exchanges slices; partial writes and index truncation retire only written destinations. Transfers and actual owned push/pull bytes preserve surviving sources. Compatible order/offset pairs alone reconstruct a word. ALU results supply independent value and high-byte differences. AND/ORA/EOR prove byte differences from admitted per-bit input/operand pairs, including unchanged high bytes with replaced lows, already clear/set bits and modulo-byte top-bit toggles. Partial operands stay independent; constants and equal masks grant no source. One common carry over the actual low inputs can compose independently proved byte differences into a word difference for an existing complete source. Unknown carries or absent high differences remain partial. An unwritten high contributes numeric zero without acquiring a new producer. Arithmetic preserves proved byte contributions: source-high low destinations translate by whole source pages, while exchanged high destinations translate source-low offsets when incoming low bits prove one written carry. Ambiguous written carries remain unknown and unwritten high bytes keep their sources. Physical SP and copied values qualify one another through the actual source masks and jointly admitted domains, without moving SP or creating ownership. High-source restoration requires one compatible word difference at the real ordinary/native push/pull wraps; source-low restoration needs only the shared low difference. Exact word-coordinate SP movement translates each expression; a page-only movement keeps only its proved source-low fragments. Complete or partial exchanged values grant no affine TCS/TXS movement. Retired source bytes, consumed frames, constants and equal masks cannot create or resurrect identity. Null or an omitted slice means no surviving witness.",
  );
export type SnesStackPointerCopies = z.infer<
  typeof snesStackPointerCopiesSchema
>;
export type SnesStackPointerCopy = NonNullable<
  NonNullable<SnesStackPointerCopies>["a"]
>;
export type SnesStackPointerHighCopy = z.infer<typeof highCopy>;
type Owner = { stack_pointer_copies: SnesStackPointerCopies };
const mask = (width: 8 | 16) => (width === 8 ? 255 : 65535);
type HighCopy = SnesStackPointerHighCopy;

/** Byte order belongs to the witnessed value expression, never to the physical SP. */
export const snesStackCopyIsSwapped = (
  value: SnesStackPointerCopy | null | undefined,
): value is SnesStackPointerCopy & {
  byte_swapped: true;
} => value != null && "byte_swapped" in value && value.byte_swapped === true;
export const swapSnesStackCopyWord = (value: number): number =>
  ((value & 255) << 8) | ((value >>> 8) & 255);
export const snesStackPointerCopyHigh = (
  value: SnesStackPointerCopy | null | undefined,
): HighCopy | null =>
  value?.width !== 16
    ? null
    : snesStackCopyIsSwapped(value)
      ? {
          width: 16,
          offset: value.offset & 255,
          origin_state: value.origin_state,
          byte_swapped: true,
        }
      : { width: 16, offset: value.offset, origin_state: value.origin_state };

/** Normalize a destination slice to the SP expression bits it actually observes. */
export const snesStackCopySourcePart = (
  value: SnesStackPointerCopy,
  destinationMask: number,
) => {
  const source_mask = snesStackCopyIsSwapped(value)
    ? swapSnesStackCopyWord(destinationMask)
    : destinationMask;
  return { source_mask, source_width: (source_mask > 255 ? 16 : 8) as 8 | 16 };
};
const translated = <T extends SnesStackPointerCopy>(
  value: T,
  offset: number,
  destinationMask: number,
): T => ({
  ...value,
  offset:
    (value.offset + offset) &
    mask(snesStackCopySourcePart(value, destinationMask).source_width),
});

export const exchangeSnesStackPointerCopies = (
  value: SnesStackPointerCopy | null | undefined,
  high: HighCopy | null | undefined,
  state: number,
): { copy: SnesStackPointerCopy | null; high: HighCopy | null } => {
  const lower = narrowSnesStackPointerCopy(value, false),
    upper = snesStackPointerCopyHigh(value) ?? high;
  let copy: SnesStackPointerCopy | null =
    upper == null
      ? null
      : snesStackCopyIsSwapped(upper)
        ? { width: 8, offset: upper.offset, origin_state: state }
        : {
            width: 8,
            offset: upper.offset,
            origin_state: state,
            byte_swapped: true,
          };
  const nextHigh: HighCopy | null =
    lower === null
      ? null
      : snesStackCopyIsSwapped(lower)
        ? { width: 16, offset: lower.offset, origin_state: state }
        : {
            width: 16,
            offset: lower.offset,
            origin_state: state,
            byte_swapped: true,
          };
  copy = joinSnesStackPointerCopy(copy, nextHigh);
  return { copy, high: copy?.width === 16 ? null : nextHigh };
};

/** Each witnessed slice keeps its source register and mask; a high slice grants no low-byte relation. */
export const snesStackPointerCopyParts = (
  copies: SnesStackPointerCopies,
): readonly {
  register: SnesStackCopyRegister;
  copy: SnesStackPointerCopy;
  mask: number;
  source_mask: number;
  source_width: 8 | 16;
}[] =>
  copies === null
    ? []
    : [
        ...SNES_STACK_COPY_REGISTERS.flatMap((register) => {
          const copy = copies[register];
          return copy === null
            ? []
            : [
                {
                  register,
                  copy,
                  mask: mask(copy.width),
                  ...snesStackCopySourcePart(copy, mask(copy.width)),
                },
              ];
        }),
        ...SNES_STACK_COPY_REGISTERS.flatMap((register) => {
          const copy = copies[`${register}_high`];
          return copy === undefined
            ? []
            : [
                {
                  register,
                  copy,
                  mask: 0xff00,
                  ...snesStackCopySourcePart(copy, 0xff00),
                },
              ];
        }),
      ];

/** Independent byte witnesses form one word only when their affine offsets agree. */
export const joinSnesStackPointerCopy = (
  low: SnesStackPointerCopy | null,
  high: HighCopy | null,
): SnesStackPointerCopy | null =>
  low?.width === 8 &&
  high !== null &&
  snesStackCopyIsSwapped(low) === snesStackCopyIsSwapped(high) &&
  (snesStackCopyIsSwapped(low)
    ? (low.offset & 255) === high.offset
    : (high.offset & 255) === low.offset)
    ? {
        ...high,
        offset: snesStackCopyIsSwapped(low) ? low.offset : high.offset,
        origin_state: Math.max(high.origin_state, low.origin_state),
      }
    : low;

const putCopies = (
  facts: Owner,
  next: NonNullable<SnesStackPointerCopies>,
): void => {
  for (const register of SNES_STACK_COPY_REGISTERS) {
    const high = `${register}_high` as const;
    next[register] = joinSnesStackPointerCopy(
      next[register],
      next[high] ?? null,
    );
    if (next[register]?.width === 16) delete next[high];
  }
  facts.stack_pointer_copies = Object.values(next).every((v) => v == null)
    ? null
    : next;
};

/** Retire only the written accumulator byte; a word write will retire both in order. */
export const invalidateSnesAccumulatorCopy = (
  facts: Owner,
  high: boolean,
): void => {
  if (facts.stack_pointer_copies === null) return;
  const next = { ...facts.stack_pointer_copies };
  if (high) {
    next.a = narrowSnesStackPointerCopy(next.a, false);
    delete next.a_high;
  } else {
    const upper = snesStackPointerCopyHigh(next.a);
    if (upper !== null) next.a_high = upper;
    next.a = null;
  }
  putCopies(facts, next);
};

/** Omitted high preserves an unwritten slice; null retires it with an actual word replacement. */
export const setSnesStackPointerCopy = (
  facts: Owner,
  register: SnesStackCopyRegister,
  value:
    | SnesStackPointerCopy
    | { width: 8 | 16; offset: number; origin_state: number }
    | null,
  high?: HighCopy | null,
): void => {
  const next = {
    a: null,
    x: null,
    y: null,
    d: null,
    ...facts.stack_pointer_copies,
    [register]:
      value === null
        ? null
        : value.width === 8
          ? { ...value, width: 8 as const }
          : { ...value, width: 16 as const },
  };
  if (high !== undefined) {
    const field = `${register}_high` as const;
    if (high === null) delete next[field];
    else next[field] = high;
  }
  putCopies(facts, next);
};
export const narrowSnesStackPointerCopy = (
  value: SnesStackPointerCopy | null | undefined,
  word: boolean,
): SnesStackPointerCopy | null =>
  value == null
    ? null
    : word
      ? value
      : snesStackCopyIsSwapped(value)
        ? {
            width: 8,
            offset: value.offset,
            origin_state: value.origin_state,
            byte_swapped: true,
          }
        : {
            width: 8,
            offset: value.offset & 255,
            origin_state: value.origin_state,
          };

/** An examined register operation translates an existing copy, never creates one from masks. */
export const applySnesStackCopyTranslation = (
  facts: Owner,
  before: Owner,
  register: SnesStackCopyRegister,
  translations: SnesValueTranslations,
  state: number,
): void => {
  const { value: translation, high: highOffset } = translations;
  const original = before.stack_pointer_copies?.[register];
  const value = narrowSnesStackPointerCopy(original, false);
  const high =
    snesStackPointerCopyHigh(original) ??
    before.stack_pointer_copies?.[`${register}_high`];
  const whole =
    original?.width === 16 &&
    !snesStackCopyIsSwapped(original) &&
    translation?.width === 16;
  const next =
    translation === null || value === null
      ? null
      : whole
        ? {
            ...original,
            offset: (original.offset + translation.offset) & 65535,
            origin_state: state,
          }
        : {
            ...translated(
              value,
              snesStackCopyIsSwapped(value)
                ? (translation.offset & 255) << 8
                : translation.offset,
              255,
            ),
            origin_state: state,
          };
  setSnesStackPointerCopy(
    facts,
    register,
    next,
    high != null && highOffset !== null
      ? {
          ...translated(
            high,
            snesStackCopyIsSwapped(high) ? highOffset >>> 8 : highOffset,
            0xff00,
          ),
          origin_state: state,
        }
      : undefined,
  );
};

/** Only an examined movement grants a translation; equal candidate sets alone do not. */
export const translateSnesStackPointerCopies = (
  facts: Owner,
  offset: number | undefined,
  word: boolean,
): void => {
  if (offset === undefined) {
    facts.stack_pointer_copies = null;
    return;
  }
  if (facts.stack_pointer_copies === null) return;
  const next = { ...facts.stack_pointer_copies };
  for (const register of SNES_STACK_COPY_REGISTERS) {
    const original = next[register],
      field = `${register}_high` as const;
    const upper = snesStackPointerCopyHigh(original) ?? next[field];
    const value = narrowSnesStackPointerCopy(next[register], word);
    next[register] =
      value === null || (!word && snesStackCopyIsSwapped(value))
        ? null
        : {
            ...value,
            offset: translated(value, -offset, mask(value.width)).offset,
          };
    if (!word) {
      if (upper != null && snesStackCopyIsSwapped(upper))
        next[field] = translated(upper, -offset, 0xff00);
      else delete next[field];
    } else if (next[field] !== undefined)
      next[field] = translated(next[field], -offset, 0xff00);
  }
  putCopies(facts, next);
};

export const snesStackPointerCopiesKey = (
  copies: SnesStackPointerCopies,
  provenance = false,
): unknown =>
  copies === null
    ? null
    : [
        ...SNES_STACK_COPY_REGISTERS,
        ...SNES_STACK_COPY_REGISTERS.map((r) => `${r}_high` as const),
      ].map((register) => {
        const value = copies[register];
        return value == null
          ? null
          : [
              value.width,
              value.offset,
              ...(snesStackCopyIsSwapped(value) ? ["byte-swapped"] : []),
              ...(provenance ? [value.origin_state] : []),
            ];
      });
