import type { SnesBits, SnesLogicalOperation } from "./snesByteBits.js";

/** A result equals its input plus offset modulo the selected width. */
export type SnesValueTranslation = { width: 8 | 16; offset: number };

/** Independent examined differences. high describes a written high byte in
 * word pages and grants no low-byte or complete-word difference. Null leaves
 * the actual write owner to preserve an unwritten slice or retire a written one.
 */
export type SnesValueTranslations = {
  value: SnesValueTranslation | null;
  high: number | null;
};

/** Per-bit input/output differences are independent. A common contribution
 * at every bit proves one byte difference, including EOR's modulo-byte top bit.
 * Unknown operand bits remain independent; equal output masks prove nothing.
 */
export const snesLogicalByteTranslation = (
  operation: SnesLogicalOperation,
  input: SnesBits,
  operand: SnesBits,
): number | null => {
  let offset = 0;
  for (let bit = 1; bit < 256; bit <<= 1) {
    let common: number | undefined;
    for (const a of [0, bit]) {
      if ((a & input.known_mask) !== (input.value & bit)) continue;
      for (const b of [0, bit]) {
        if ((b & operand.known_mask) !== (operand.value & bit)) continue;
        const result =
          operation === "AND" ? a & b : operation === "ORA" ? a | b : a ^ b;
        const difference = (result - a) & 255;
        if (common !== undefined && common !== difference) return null;
        common = difference;
      }
    }
    offset = (offset + common!) & 255;
  }
  return offset;
};

/** A word difference translates its high slice only when every admitted low byte has the same carry. */
export const snesHighValueTranslation = (
  translation: SnesValueTranslation | null,
  low?: SnesBits,
): number | null => {
  if (translation?.width !== 16) return null;
  const offset = translation.offset & 65535;
  const minimum = low?.value ?? 0;
  const maximum = minimum | (255 & ~(low?.known_mask ?? 0));
  const carry = (minimum + (offset & 255)) >>> 8;
  return (maximum + (offset & 255)) >>> 8 === carry
    ? ((offset & 65280) + carry * 256) & 65535
    : null;
};

/** Combine independently proved byte differences only when all admitted input
 * lows have one carry. high is a numeric difference; callers may supply zero
 * for an unwritten high without claiming that it has a new producer.
 */
export const completeSnesValueTranslation = (
  value: SnesValueTranslation | null,
  high: number | null,
  low: SnesBits,
): SnesValueTranslation | null => {
  if (value?.width !== 8 || high === null) return value;
  const carry = snesHighValueTranslation(
    { width: 16, offset: value.offset },
    low,
  );
  return carry === null
    ? value
    : { width: 16, offset: (value.offset + high - carry) & 65535 };
};
const commonSnesValueTranslation = (
  left: SnesValueTranslation | null,
  right: SnesValueTranslation | null,
): SnesValueTranslation | null => {
  if (
    left === null ||
    right === null ||
    ((left.offset ^ right.offset) & 255) !== 0
  )
    return null;
  return left.width === 16 && right.width === 16 && left.offset === right.offset
    ? left
    : { width: 8, offset: left.offset & 255 };
};

export const commonSnesValueTranslations = (
  left: SnesValueTranslations,
  right: SnesValueTranslations,
): SnesValueTranslations => ({
  value: commonSnesValueTranslation(left.value, right.value),
  high: left.high === right.high ? left.high : null,
});

/** Concrete input/output bytes prove a difference; equal partial masks do not. */
export const knownSnesValueTranslation = (
  before: SnesBits,
  after: SnesBits,
): SnesValueTranslation | null => {
  for (const width of [16, 8] as const) {
    const mask = width === 16 ? 65535 : 255;
    if ((before.known_mask & after.known_mask & mask) === mask)
      return { width, offset: (after.value - before.value) & mask };
  }
  return null;
};
