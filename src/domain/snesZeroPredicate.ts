import { z } from "zod";
import type { SnesConditionFlags } from "./snesConditionFlags.js";
import { compareUnicodeCodePoints } from "./unicodeCodePointOrder.js";

type Bits = { known_mask: number; value: number };
// One two-bit cell per original A.low/A.high input pair: bit 0 admits a
// zero AND contribution, bit 1 a nonzero contribution. Eight independent
// bit positions cover the word. Slots 6/7 may additionally select the
// original memory BIT V/N value; replacing that flag unions its two tables.
const table = z.number().int().min(0).max(255);
const guard = z.union([
  table,
  z.tuple([table, table]).meta({ minItems: 2, maxItems: 2 }),
]);
export const snesBitJointSchema = z
  .strictObject({
    kind: z.literal("bit-joint"),
    tables: z
      .tuple([table, table, table, table, table, table, guard, guard])
      .meta({ minItems: 8, maxItems: 8 }),
  })
  .superRefine((value, ctx) => {
    for (const [offset, entry] of value.tables.entries()) {
      const choices = typeof entry === "number" ? [entry] : entry;
      if (choices.every((t) => t === 0) || choices.some((t) => (t & 3) > 1))
        ctx.addIssue({
          code: "custom",
          path: ["tables", offset],
          message:
            "A nonempty original A AND operand term has no nonzero contribution when both original A bits are zero.",
        });
    }
  });
export type SnesBitJoint = z.infer<typeof snesBitJointSchema>;
export const snesZeroPredicateSchema = z.union([
  z.strictObject({ known_mask: z.literal(65535), value: z.literal(0) }),
  z
    .strictObject({
      kind: z.literal("bit-test"),
      known_mask: z.number().int().min(0).max(65535),
      value: z.number().int().min(0).max(65535),
    })
    .superRefine((value, ctx) => {
      if ((value.value & ~value.known_mask) !== 0)
        ctx.addIssue({
          code: "custom",
          message: "Unknown tested operand bits must have zero placeholders.",
        });
    }),
  snesBitJointSchema,
]);
export type SnesZeroPredicate = z.infer<typeof snesZeroPredicateSchema>;
export type SnesZeroTable = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];
export type SnesZeroInput =
  | {
      definite_mask: number;
      possible_mask: number;
      outside: readonly [number, number];
    }
  | {
      kind: "joint";
      tables: [SnesZeroTable, SnesZeroTable, SnesZeroTable, SnesZeroTable];
      paired: boolean;
    };
const fullOf = (width: boolean) => (width ? 255 : 65535);
const cell = (t: number, row: number) => (t >>> (2 * row)) & 3;
const union = (a: number, b: number): number => {
  let result = 0;
  for (let x = 0; x < 2; x++)
    for (let y = 0; y < 2; y++)
      if ((a & (1 << x)) !== 0 && (b & (1 << y)) !== 0) result |= 1 << (x | y);
  return result;
};
const joinBits = (a: Bits | undefined, b: Bits): Bits => {
  if (a === undefined) return b;
  const known_mask = a.known_mask & b.known_mask & ~(a.value ^ b.value);
  return { known_mask, value: a.value & known_mask };
};
const meet = (base: Bits, mask: number, value: number): Bits | undefined =>
  ((base.value ^ value) & base.known_mask & mask) !== 0
    ? undefined
    : {
        known_mask: base.known_mask | mask,
        value:
          ((base.value & base.known_mask) | (value & mask)) &
          (base.known_mask | mask),
      };
const tableOf = (entry: number | [number, number], value: boolean): number =>
  typeof entry === "number" ? entry : entry[Number(value)]!;
const equalHighRows = (t: number) =>
  cell(t, 0) === cell(t, 2) && cell(t, 1) === cell(t, 3);
export const normalizeSnesBitJoint = (
  tables: SnesBitJoint["tables"],
  width: boolean,
): { possible: false } | { possible: true; zero: SnesZeroPredicate } => {
  const normalized = tables.map((entry) =>
    typeof entry !== "number" && entry[0] === entry[1] ? entry[0] : entry,
  ) as SnesBitJoint["tables"];
  for (const entry of normalized) {
    const choices = typeof entry === "number" ? [entry] : entry;
    if (
      choices.every((t) => t === 0) ||
      choices.some((t) => (t & 3) > 1 || (width && !equalHighRows(t)))
    )
      return { possible: false };
  }
  let known_mask = 0,
    value = 0;
  for (const [offset, entry] of normalized.entries()) {
    let factors: [number, number] | undefined;
    if (typeof entry === "number") {
      for (let low = 1; low < 4 && factors === undefined; low++)
        for (let high = 1; high < (width ? 2 : 4); high++) {
          let t = 0;
          for (let row = 0; row < 4; row++)
            t |=
              union((row & 1) === 0 ? 1 : low, (row & 2) === 0 ? 1 : high) <<
              (2 * row);
          if (t === entry) {
            factors = [low, high];
            break;
          }
        }
    }
    if (factors === undefined)
      return {
        possible: true,
        zero: { kind: "bit-joint", tables: normalized },
      };
    for (let position = 0; position < (width ? 1 : 2); position++) {
      const f = factors[position]!,
        mask = 1 << (offset + position * 8);
      if (f !== 3) known_mask |= mask;
      if (f === 2) value |= mask;
    }
  }
  return { possible: true, zero: { kind: "bit-test", known_mask, value } };
};
export const forgetSnesZeroFlags = (
  zero: SnesZeroPredicate,
  width: boolean,
  writtenMask: number,
): SnesZeroPredicate => {
  if (!("kind" in zero) || zero.kind !== "bit-joint") return zero;
  const tables = zero.tables.map((entry, offset) =>
    typeof entry !== "number" && (writtenMask & (offset === 6 ? 8 : 4)) !== 0
      ? entry[0] | entry[1]
      : entry,
  ) as SnesBitJoint["tables"];
  const normalized = normalizeSnesBitJoint(tables, width);
  return normalized.possible ? normalized.zero : { kind: "bit-joint", tables };
};
export const projectSnesZeroPredicate = (
  base: Bits,
  zero: SnesZeroPredicate,
  width: boolean,
  flags: SnesConditionFlags,
):
  | { possible: false }
  | {
      possible: true;
      bits: Bits;
      flags: SnesConditionFlags;
      redundant: boolean;
    } => {
  const full = fullOf(width);
  if (!("kind" in zero) || zero.kind !== "bit-joint") {
    const ordinary = !("kind" in zero),
      ones = ordinary ? full : zero.value & full,
      possible = ordinary ? full : (zero.value | ~zero.known_mask) & full;
    let bits: Bits | undefined = base;
    if (flags.zero === true) bits = meet(base, ones, 0);
    else if (flags.zero === false && (base.value & ones) === 0) {
      const candidates = possible & ~(base.known_mask & ~base.value);
      if (candidates === 0) bits = undefined;
      else if ((candidates & (candidates - 1)) === 0)
        bits = meet(base, candidates, candidates);
    }
    if (bits === undefined) return { possible: false };
    const derived =
        (bits.value & ones) !== 0
          ? false
          : (bits.known_mask & ~bits.value & possible) === possible
            ? true
            : null,
      joined = { ...flags, zero: flags.zero ?? derived },
      redundant =
        joined.zero === true
          ? (base.known_mask & ~base.value & ones) === ones
          : joined.zero === false
            ? (base.value & possible) !== 0
            : false;
    return { possible: true, bits, flags: joined, redundant };
  }
  const hasN = Array.isArray(zero.tables[7]),
    hasV = Array.isArray(zero.tables[6]),
    ns = hasN
      ? flags.negative === null
        ? [false, true]
        : [flags.negative]
      : [false],
    vs = hasV
      ? flags.overflow === null
        ? [false, true]
        : [flags.overflow]
      : [false];
  let bits: Bits | undefined,
    zs = 0,
    seenN = 0,
    seenV = 0;
  const domains: { n: boolean; v: boolean; counts: number[]; total: number }[] =
    [];
  for (const n of ns)
    for (const v of vs) {
      let counts = [0, 1, 0, 0],
        payload: (Bits | undefined)[] = [
          undefined,
          {
            known_mask: base.known_mask & ~full,
            value: base.value & base.known_mask & ~full,
          },
          undefined,
          undefined,
        ];
      for (let offset = 0; offset < 8; offset++) {
        const entry = zero.tables[offset]!,
          t = tableOf(entry, offset === 6 ? v : n),
          next = [0, 0, 0, 0],
          values: (Bits | undefined)[] = Array(4);
        for (let row = 0; row < (width ? 2 : 4); row++) {
          const mask = (1 << offset) | (width ? 0 : 1 << (offset + 8)),
            input =
              ((row & 1) << offset) | (width ? 0 : (row >>> 1) << (offset + 8));
          if (((input ^ base.value) & base.known_mask & mask) !== 0) continue;
          for (let state = 0; state < 4; state++)
            if (counts[state] !== 0) {
              const target = union(state, cell(t, row)),
                prefix = payload[state]!;
              next[target]! += counts[state]!;
              values[target] = joinBits(values[target], {
                known_mask: prefix.known_mask | mask,
                value: prefix.value | input,
              });
            }
        }
        counts = next;
        payload = values;
      }
      const allowed = flags.zero === null ? 3 : flags.zero ? 1 : 2;
      for (let state = 1; state < 4; state++)
        if (counts[state] !== 0 && (state & allowed) !== 0) {
          bits = joinBits(bits, payload[state]!);
          zs |= state & allowed;
          seenN |= 1 << Number(n);
          seenV |= 1 << Number(v);
        }
      domains.push({ n, v, counts, total: counts.reduce((a, b) => a + b, 0) });
    }
  if (bits === undefined) return { possible: false };
  const joined = {
      ...flags,
      zero: flags.zero ?? (zs === 1 ? true : zs === 2 ? false : null),
      negative: flags.negative ?? (hasN && seenN !== 3 ? seenN === 2 : null),
      overflow: flags.overflow ?? (hasV && seenV !== 3 ? seenV === 2 : null),
    },
    redundant = domains
      .filter(
        (d) =>
          (!hasN || joined.negative === null || d.n === joined.negative) &&
          (!hasV || joined.overflow === null || d.v === joined.overflow),
      )
      .every((d) => {
        const counts = [0, 1].map((bit) =>
          d.counts.reduce(
            (sum, count, state) =>
              sum + ((state & (1 << bit)) !== 0 ? count : 0),
            0,
          ),
        );
        return joined.zero === null
          ? counts[0] === d.total && counts[1] === d.total
          : counts[joined.zero ? 0 : 1] === d.total;
      });
  return { possible: true, bits, flags: joined, redundant };
};
export const snesZeroPredicateMask = (
  zero: SnesZeroPredicate,
  width: boolean,
): number => {
  const full = fullOf(width);
  if (!("kind" in zero)) return full;
  if (zero.kind === "bit-test") return (zero.value | ~zero.known_mask) & full;
  let mask = 0;
  for (const [offset, entry] of zero.tables.entries()) {
    const choices = typeof entry === "number" ? [entry] : entry;
    if (
      choices.some(
        (t) => cell(t, 0) !== cell(t, 1) || cell(t, 2) !== cell(t, 3),
      )
    )
      mask |= 1 << offset;
    if (
      !width &&
      choices.some(
        (t) => cell(t, 0) !== cell(t, 2) || cell(t, 1) !== cell(t, 3),
      )
    )
      mask |= 1 << (offset + 8);
  }
  return mask;
};
export const lowerSnesZeroPredicate = (
  zero: SnesZeroPredicate,
  width: boolean,
  currentWidth: boolean,
  projection: {
    known: Bits;
    byte_targets: [number, number];
    equal_original_bytes?: true;
    negative_mask: number;
  },
): SnesZeroInput => {
  const relevant = snesZeroPredicateMask(zero, width),
    targets = projection.byte_targets.map(
      (mask) => mask & (currentWidth ? 1 : 3),
    ),
    known = projection.known;
  if (!("kind" in zero) || zero.kind !== "bit-joint") {
    const outside: [number, number] = [1, 1],
      result = { definite_mask: 0, possible_mask: 0, outside };
    for (let bit = 0; bit < (width ? 8 : 16); bit++) {
      const mask = 1 << bit;
      if ((relevant & mask) === 0) continue;
      const definite = !("kind" in zero) || (zero.value & mask) !== 0,
        values =
          (known.known_mask & mask) !== 0
            ? 1 << Number((known.value & mask) !== 0)
            : 3,
        target = targets[bit >>> 3]!;
      if (target !== 0) {
        const selected = 1 << ((bit & 7) + ((target & 1) !== 0 ? 0 : 8));
        result.possible_mask |= selected;
        if (definite) result.definite_mask |= selected;
      } else
        for (let negative = 0; negative < 2; negative++) {
          const allowed =
            values &
            ((projection.negative_mask & mask) !== 0 ? 1 << negative : 3);
          let contributions = 0;
          for (let value = 0; value < 2; value++)
            if ((allowed & (1 << value)) !== 0)
              contributions |= value === 0 ? 1 : definite ? 2 : 3;
          outside[negative] = union(outside[negative]!, contributions);
        }
    }
    return result;
  }
  const all = [0, 1, 2, 3].map((flags) => {
    const negative = (flags & 1) !== 0,
      overflow = (flags & 2) !== 0;
    return zero.tables.map((entry, offset) => {
      const t = tableOf(entry, offset === 6 ? overflow : negative);
      let output = 0;
      for (let row = 0; row < 4; row++) {
        const current = [row & 1, row >>> 1];
        let contributions = 0;
        for (let original = 0; original < (width ? 2 : 4); original++) {
          const digits = [original & 1, original >>> 1];
          if (
            projection.equal_original_bytes &&
            !width &&
            digits[0] !== digits[1]
          )
            continue;
          let admitted = true;
          for (let position = 0; position < (width ? 1 : 2); position++) {
            const mask = 1 << (offset + position * 8);
            if ((relevant & mask) === 0) continue;
            const digit = digits[position]!;
            if (
              ((known.known_mask & mask) !== 0 &&
                digit !== Number((known.value & mask) !== 0)) ||
              ((projection.negative_mask & mask) !== 0 &&
                digit !== Number(negative)) ||
              [0, 1].some(
                (target) =>
                  (targets[position]! & (1 << target)) !== 0 &&
                  digit !== current[target],
              )
            ) {
              admitted = false;
              break;
            }
          }
          if (admitted) contributions |= cell(t, original);
        }
        output |= contributions << (2 * row);
      }
      return output;
    }) as SnesZeroTable;
  }) as [SnesZeroTable, SnesZeroTable, SnesZeroTable, SnesZeroTable];
  return { kind: "joint", tables: all, paired: !currentWidth };
};
export const snesZeroInputInitial = (
  zero: SnesZeroInput | null | undefined,
  negative: number | boolean,
  _overflow: number | boolean,
): number =>
  zero == null || "kind" in zero ? 1 : zero.outside[Number(negative)]!;
export const snesZeroInputContribution = (
  zero: SnesZeroInput | null | undefined,
  negative: number | boolean,
  overflow: number | boolean,
  value: number,
  groupMask: number,
): number => {
  if (zero == null) return 1;
  if (!("kind" in zero))
    return (value & groupMask & zero.definite_mask) !== 0
      ? 2
      : (value & groupMask & zero.possible_mask) !== 0
        ? 3
        : 1;
  let contributions = 1;
  const tables = zero.tables[Number(negative) + 2 * Number(overflow)]!;
  for (let offset = 0; offset < 8; offset++)
    if ((groupMask & ((1 << offset) | (1 << (offset + 8)))) !== 0) {
      const row =
        ((value >>> offset) & 1) | (((value >>> (offset + 8)) & 1) << 1);
      contributions = union(contributions, cell(tables[offset]!, row));
    }
  return contributions;
};
export const snesZeroPredicateSignature = (
  zero: SnesZeroPredicate,
  width: boolean,
  known: Bits,
  sourceNames: [string | null, string | null],
): string | undefined => {
  if ("kind" in zero && zero.kind === "bit-joint") return undefined;
  const terms = new Map<string, number>();
  let unknown = false;
  for (let bit = 0; bit < (width ? 8 : 16); bit++) {
    const mask = 1 << bit,
      operandKnown = !("kind" in zero) || (zero.known_mask & mask) !== 0;
    if (operandKnown && "kind" in zero && (zero.value & mask) === 0) continue;
    const inputKnown = (known.known_mask & mask) !== 0,
      one = (known.value & mask) !== 0;
    if (inputKnown && !one) continue;
    if (!operandKnown) {
      unknown = true;
      continue;
    }
    if (inputKnown) return "nonzero";
    const source = sourceNames[bit >>> 3];
    if (source == null) {
      unknown = true;
      continue;
    }
    terms.set(source, (terms.get(source) ?? 0) | (1 << (bit & 7)));
  }
  return unknown
    ? undefined
    : JSON.stringify(
        [...terms].sort(([a], [b]) => compareUnicodeCodePoints(a, b)),
      );
};
