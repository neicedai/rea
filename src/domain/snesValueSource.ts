import { z } from "zod";
import {
  SNES_VALUE_REGISTERS,
  SNES_REGISTER_BYTES,
  type SnesValueRegister,
  type SnesRegisterByte,
} from "./snesRegisterByte.js";
import type { SnesBits } from "./snesByteBits.js";

const registerSource = z.strictObject({
  origin_state: z.number().int().nonnegative(),
  register: z.enum(SNES_VALUE_REGISTERS),
  width: z.boolean(),
  byte_sources: z.never().exactOptional(),
  byte_swap: z
    .literal(true)
    .exactOptional()
    .describe(
      "Current physical bytes are exchanged relative to the actual producer. Omission means ordered; historical width, origin and operands are unchanged.",
    ),
});
const retainedBytes = z.union([
  z.strictObject({
    low: z.enum(SNES_REGISTER_BYTES),
    high: z.enum(SNES_REGISTER_BYTES).nullable(),
  }),
  z.strictObject({ low: z.null(), high: z.enum(SNES_REGISTER_BYTES) }),
]);
const splitSource = z.strictObject({
  origin_state: z.number().int().nonnegative(),
  register: z.null(),
  width: z.literal(false),
  byte_swap: z.never().exactOptional(),
  byte_sources: retainedBytes.describe(
    "Current physical carriers of the original word low/high bytes. Null marks a lost original byte, never an unrelated current byte or zero. At least one real byte remains. Each non-null carrier requires explicit identity; historical input snapshots grant no current identity.",
  ),
});
/** Keep the two current-carrier forms structural in every advertised condition schema. */
export const withSnesValueSource = <S extends z.ZodRawShape>(fields: S) =>
  z.union([registerSource.extend(fields), splitSource.extend(fields)]);
export const snesValueSourceSchema = withSnesValueSource({});
export type SnesValueSource = z.infer<typeof snesValueSourceSchema>;
export type SnesValueCarrier =
  | { register: SnesValueRegister; byte_swap?: true }
  | {
      register: null;
      byte_sources: z.infer<typeof retainedBytes>;
    };
type View = SnesValueCarrier & { width: boolean };

export const snesValueSourceCarrier = (source: View): SnesValueCarrier =>
  source.register === null
    ? { register: null, byte_sources: { ...source.byte_sources } }
    : {
        register: source.register,
        ...(source.byte_swap ? { byte_swap: true } : {}),
      };
export const rebindSnesValueSource = (
  source: SnesValueSource,
  carrier: SnesValueCarrier,
): SnesValueSource | undefined => {
  const { origin_state, width } = source;
  return carrier.register === null
    ? width
      ? undefined
      : { origin_state, width, ...carrier }
    : { origin_state, width, ...carrier };
};
export const snesValueSourceKey = (source: View): unknown[] =>
  source.register === null
    ? [null, source.width, source.byte_sources.low, source.byte_sources.high]
    : [source.register, source.width, source.byte_swap ?? false];
export const sameSnesValueSource = (
  a: SnesValueSource,
  b: SnesValueSource,
): boolean =>
  a.origin_state === b.origin_state &&
  a.width === b.width &&
  (a.register === null
    ? b.register === null &&
      a.byte_sources.low === b.byte_sources.low &&
      a.byte_sources.high === b.byte_sources.high
    : b.register === a.register && a.byte_swap === b.byte_swap);

/** Physical bytes in original producer order; null never supplies an invented byte. */
export const snesValueSourceFields = (
  source: View,
): readonly (SnesRegisterByte | null)[] => {
  if (source.register === null)
    return [source.byte_sources.low, source.byte_sources.high];
  const fields: readonly (SnesRegisterByte | null)[] =
    source.register === "dbr"
      ? ["dbr", null]
      : [`${source.register}_low`, `${source.register}_high`];
  const ordered = source.byte_swap ? [fields[1]!, fields[0]!] : fields;
  return source.width ? [ordered[0]!] : ordered;
};
export const snesValueSourceFits = (
  source: View,
  positions?: readonly number[],
): boolean => {
  const fields = snesValueSourceFields(source);
  return (positions ?? fields.map((_, i) => i)).every((i) => fields[i] != null);
};
/** Gather current physical knowledge once into the actual producer's coordinates. */
export const snesValueSourceBits = (
  bytes: Readonly<Record<SnesRegisterByte, SnesBits>>,
  source: View,
): SnesBits => {
  let known_mask = 0,
    value = 0;
  for (const [position, field] of snesValueSourceFields(source).entries()) {
    if (field === null) continue;
    known_mask |= bytes[field].known_mask << (position * 8);
    value |= bytes[field].value << (position * 8);
  }
  return { known_mask, value };
};

/** Prefer complete current/register views; otherwise select each required byte from nine physical carriers. */
export const snesValueCarrier = (
  view: View,
  matches: (source: SnesRegisterByte, target: SnesRegisterByte) => boolean,
  positions?: readonly number[],
  partialWord = false,
): SnesValueCarrier | undefined => {
  const fields = snesValueSourceFields(view),
    required = positions ?? fields.map((_, i) => i);
  const candidates: SnesValueCarrier[] = [
    ...(view.register === null ? [] : [snesValueSourceCarrier(view)]),
    ...SNES_VALUE_REGISTERS.map((register) => ({ register })),
    ...SNES_VALUE_REGISTERS.map((register) => ({
      register,
      byte_swap: true as const,
    })),
  ];
  const complete = candidates.find((candidate) => {
    const target = snesValueSourceFields({ ...candidate, width: view.width });
    return required.every((i) => {
      const a = fields[i],
        b = target[i];
      return a != null && b != null && matches(a, b);
    });
  });
  if (complete !== undefined) return complete;
  if (view.width || !required.includes(0) || !required.includes(1))
    return undefined;
  const targets = [0, 1].map((i) => {
    const source = fields[i];
    return source == null
      ? null
      : ([source, ...SNES_REGISTER_BYTES].find((target) =>
          matches(source, target),
        ) ?? null);
  });
  const low = targets[0]!,
    high = targets[1]!;
  if (
    (!partialWord && (low === null || high === null)) ||
    (low === null && high === null)
  )
    return undefined;
  // A one-byte DBR view can describe its real missing physical position exactly.
  // Other ordinary word registers must never supply an unrelated replacement byte.
  if (low === null || high === null) {
    const single = candidates.find((candidate) => {
      const target = snesValueSourceFields({ ...candidate, width: false });
      return [low, high].every((field, i) =>
        field === null
          ? target[i] === null
          : fields[i] != null &&
            target[i] != null &&
            matches(fields[i]!, target[i]!),
      );
    });
    if (single !== undefined) return single;
  }
  return low === null
    ? { register: null, byte_sources: { low, high: high! } }
    : { register: null, byte_sources: { low, high } };
};
