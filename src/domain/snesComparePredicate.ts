import { z } from "zod";
import {
  withSnesValueSource,
  snesValueSourceFields,
  rebindSnesValueSource,
  snesValueSourceKey,
  type SnesValueCarrier,
} from "./snesValueSource.js";
import {
  snesCommonBits,
  type SnesBits,
  type SnesArithmeticEndpointClass,
  type SnesArithmeticEndpointPartition,
} from "./snesByteBits.js";
import type { SnesConditionFlags } from "./snesConditionFlags.js";
import {
  snesValueDomainSchema,
  snesValueDomainKey,
  snesValueDomainFromBits,
  snesIntersectValueDomains,
  snesRestrictValueDomain,
  type SnesValueDomain,
} from "./snesValueDomain.js";
import { snesCompareValueDomain } from "./snesValueDomainCompare.js";

export const SNES_COMPARE_FLAGS = ["negative", "zero", "carry"] as const;
export type SnesCompareFlag = (typeof SNES_COMPARE_FLAGS)[number];
export type SnesCompareFlags = SnesConditionFlags & { carry: boolean | null };
export type SnesCompareOperandPartition = [
  SnesArithmeticEndpointClass,
  SnesArithmeticEndpointClass,
  SnesArithmeticEndpointClass,
  SnesArithmeticEndpointClass,
];
/** Canonical original coordinates only; inactive byte endpoints establish no equality. */
export const normalizeSnesCompareOperandPartition = (
  partition: SnesArithmeticEndpointPartition | undefined,
  width: boolean,
): SnesCompareOperandPartition | undefined => {
  if (partition === undefined) return undefined;
  const source = width ? [partition[0], -1, partition[2], -2] : partition,
    ids = new Map<number, SnesArithmeticEndpointClass>(),
    labels = source.map((label) => {
      let id = ids.get(label);
      if (id === undefined) {
        id = ids.size as SnesArithmeticEndpointClass;
        ids.set(label, id);
      }
      return id;
    }),
    canonical: SnesCompareOperandPartition = [
      labels[0]!,
      labels[1]!,
      labels[2]!,
      labels[3]!,
    ];
  return canonical.every((label, position) => label === position)
    ? undefined
    : canonical;
};
const endpointClass = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
  z.literal(3),
]);
// Preserve exact tuple length in the advertised draft-2020-12 schema.
const operandPartition = z
  .tuple([endpointClass, endpointClass, endpointClass, endpointClass])
  .meta({ minItems: 4, maxItems: 4 });
const fields = {
  input_domain: snesValueDomainSchema
    .exactOptional()
    .describe(
      "Immutable nonproduct bounds of the actual comparison input, in original producer byte order. These value bounds survive owned P restoration but grant no current byte, RAM, saved status or return-frame identity.",
    ),
  operand_partition: operandPartition
    .exactOptional()
    .describe(
      "Canonical original [AL, AH, BL, BH] byte-value classes at the actual comparison producer. Independent endpoints are omitted; byte producers prune AH/BH first. This immutable operand expression has no current RAM address, writer, register-continuity or frame authority.",
    ),
  input_snapshot: z
    .strictObject({
      known_mask: z.number().int().min(1).max(65535),
      value: z.number().int().min(0).max(65535),
    })
    .exactOptional()
    .describe(
      "Derived known bits of the actual comparison input before its producer, in original byte order. Omission means unknown. The snapshot is immutable across register writes and has no dynamic byte, read or frame identity.",
    ),
  operand: z.strictObject({
    known_mask: z.number().int().min(0).max(65535),
    value: z.number().int().min(0).max(65535),
  }),
  active_flags: z.strictObject({
    negative: z.boolean(),
    zero: z.boolean(),
    carry: z.boolean(),
  }),
};
export const snesComparePredicateSchema = withSnesValueSource(fields)
  .superRefine((value, ctx) => {
    if (value.operand_partition !== undefined) {
      const canonical = normalizeSnesCompareOperandPartition(
        value.operand_partition,
        value.width,
      );
      if (
        canonical === undefined ||
        canonical.some(
          (label, position) => label !== value.operand_partition![position],
        )
      )
        ctx.addIssue({
          code: "custom",
          path: ["operand_partition"],
          message:
            "Original operand classes must be canonical after pruning inactive endpoints; independent classes are omitted.",
        });
    }
    if (!snesValueSourceFields(value).some((field) => field !== null))
      ctx.addIssue({
        code: "custom",
        message:
          "A current comparison view requires at least one real surviving original byte.",
      });
    const snapshot = value.input_snapshot,
      full = value.width ? 255 : 65535;
    if (
      value.input_domain !== undefined &&
      (value.input_domain.width !== (value.width ? 8 : 16) ||
        value.input_domain.root < 2)
    )
      ctx.addIssue({
        code: "custom",
        path: ["input_domain"],
        message:
          "A retained input domain must be nonempty, nonuniversal and match its producer width.",
      });
    if (
      snapshot !== undefined &&
      ((snapshot.value & ~snapshot.known_mask) !== 0 ||
        (snapshot.known_mask & ~full) !== 0)
    )
      ctx.addIssue({
        code: "custom",
        message:
          "Original input known bits require zero unknown placeholders and must fit the producer width.",
      });
    if ((value.operand.value & ~value.operand.known_mask) !== 0)
      ctx.addIssue({
        code: "custom",
        message: "Unknown comparison operand bits require zero placeholders.",
      });
    if (!SNES_COMPARE_FLAGS.some((flag) => value.active_flags[flag]))
      ctx.addIssue({
        code: "custom",
        message: "An empty comparison relation must use null.",
      });
  })
  .nullable()
  .describe(
    "One CMP/CPX/CPY producer relating a current copied A/X/Y/D/DBR value view to its original operand snapshot and still-active C/N/Z flags. Carry tests unsigned no-borrow, N tests the wrapped subtraction sign, and Z tests equality using the fixed width selected before the producer's operand access. Register names the current carrier, not a new comparison instruction; origin, operand snapshot and producer width remain unchanged. Optional byte_swap translates current physical bytes to the original producer byte order; omission is ordered. A null register with byte_sources identifies the original word low/high bytes in separate current physical carriers when no complete register view survives. Each non-null byte requires explicit continuity or copy identity; joint constraints preserve subtraction carry/borrow across the pair. Rejoining a complete register removes the pair representation. Width and original operands remain historical. Optional operand_partition preserves the actual producer's canonical [AL, AH, BL, BH] byte-value classes, with inactive high endpoints pruned for byte comparisons and independent classes omitted. A single bounded grouped binary subtraction solver uses this immutable expression, original snapshots and still-active C/N/Z constraints before projecting original input bits. Original B is complemented only after class bounds meet. Rebinding and later RAM writes do not reinterpret the historical expression or grant any new current-byte, RAM, stack or frame identity. A byte producer can occupy a current high byte. Word comparisons retain their full original arithmetic width even when only one current original byte survives. A null byte source means the lost input is unknown, bounded only by immutable input_snapshot known bits; comparison constraints never apply that missing byte to an unrelated current register. DBR supplies only its one real physical byte. No missing byte is invented. Later flag/register writes retire only affected ownership; the producer width does not constrain current M/X. An original owned PHP/interrupt P actually pulled by PLP or as RTI's first byte may restore its saved flag owners when the original register bytes remain continuous or are recovered through original owned register saves and explicit transfers, even after flag-only comparisons replace the current relation. Later changed or unavailable PC/PBR bytes grant no original return credit and do not erase that independently proved P source. Executed reloads with equal unknown masks and changed high bytes invalidate continuity. Snapshot bits and origin grant no dynamic operand, RAM or frame identity; original read/write witnesses remain unchanged.",
  );
export type SnesComparePredicate = z.infer<typeof snesComparePredicateSchema>;
export const rebindSnesComparePredicate = (
  predicate: NonNullable<SnesComparePredicate>,
  carrier: SnesValueCarrier,
): SnesComparePredicate => {
  const rebound = rebindSnesValueSource(predicate, carrier);
  return rebound === undefined
    ? null
    : {
        ...rebound,
        operand: predicate.operand,
        ...(predicate.operand_partition === undefined
          ? {}
          : { operand_partition: predicate.operand_partition }),
        ...(predicate.input_snapshot === undefined
          ? {}
          : { input_snapshot: predicate.input_snapshot }),
        ...(predicate.input_domain === undefined
          ? {}
          : { input_domain: predicate.input_domain }),
        active_flags: predicate.active_flags,
      };
};
type Owner = { condition_compare: SnesComparePredicate };
export const snesComparePredicateKey = (
  predicate: SnesComparePredicate,
  provenance = false,
): unknown =>
  predicate === null
    ? null
    : [
        ...snesValueSourceKey(predicate),
        ...(provenance ? [predicate.origin_state] : []),
        predicate.input_snapshot?.known_mask ?? 0,
        predicate.input_snapshot?.value ?? 0,
        ...(predicate.input_domain === undefined
          ? []
          : [snesValueDomainKey(predicate.input_domain)]),
        predicate.operand.known_mask,
        predicate.operand.value,
        ...(predicate.operand_partition === undefined
          ? []
          : [predicate.operand_partition]),
        ...SNES_COMPARE_FLAGS.map((flag) => predicate.active_flags[flag]),
      ];
export const invalidateSnesComparePredicate = (
  facts: Owner,
  register?: string,
  flags: readonly SnesCompareFlag[] = SNES_COMPARE_FLAGS,
): void => {
  const p = facts.condition_compare;
  if (p === null || (register !== undefined && p.register !== register)) return;
  const active = { ...p.active_flags };
  for (const flag of flags) active[flag] = false;
  facts.condition_compare = SNES_COMPARE_FLAGS.some((flag) => active[flag])
    ? { ...p, active_flags: active }
    : null;
};
const flagOf = (state: number, flag: SnesCompareFlag) =>
  (state & (flag === "carry" ? 1 : flag === "zero" ? 2 : 4)) !== 0;
const joinFlag = (states: number, flag: SnesCompareFlag): boolean | null => {
  let value: boolean | undefined;
  for (let s = 0; s < 8; s++) {
    if ((states & (1 << s)) === 0) continue;
    const next = flagOf(s, flag);
    if (value !== undefined && value !== next) return null;
    value = next;
  }
  return value ?? null;
};
/** Project original input assignments through one grouped subtraction DP.
 * Serial comparisons have at most 16*8*4=512 local transitions. A word with a
 * cross-byte class uses two carry lanes and two guesses for carry into bit8;
 * at least two of its four endpoints share a variable, so at most
 * 2*8*16*8=2048 transitions suffice. Complete byte/word products are never expanded.
 */
/** Project accepted original inputs, preserving a finite nonproduct restriction. */
const querySnesCompareInput = (
  base: SnesBits,
  predicate: NonNullable<SnesComparePredicate>,
  flags: SnesCompareFlags,
  currentDomain?: SnesValueDomain,
  allowedSupport?: number,
): ReturnType<typeof snesCompareValueDomain> => {
  let input =
    currentDomain ?? snesValueDomainFromBits(predicate.width ? 8 : 16, base);
  input = snesRestrictValueDomain(input, base);
  if (predicate.input_snapshot !== undefined)
    input = snesRestrictValueDomain(input, predicate.input_snapshot);
  if (predicate.input_domain !== undefined)
    input = snesIntersectValueDomains(input, predicate.input_domain);
  return snesCompareValueDomain(
    input,
    predicate.operand,
    predicate.operand_partition,
    {
      carry: predicate.active_flags.carry ? flags.carry : null,
      zero: predicate.active_flags.zero ? flags.zero : null,
      negative: predicate.active_flags.negative ? flags.negative : null,
    },
    undefined,
    allowedSupport,
  );
};

export const snesCompareInputDomain = (
  base: SnesBits,
  predicate: NonNullable<SnesComparePredicate>,
  flags: SnesCompareFlags,
  currentDomain?: SnesValueDomain,
  allowedSupport?: number,
): SnesValueDomain =>
  querySnesCompareInput(base, predicate, flags, currentDomain, allowedSupport)
    .domain;

export const snesCompareBits = (
  base: SnesBits,
  predicate: NonNullable<SnesComparePredicate>,
  flags: SnesCompareFlags,
  currentDomain?: SnesValueDomain,
):
  | { possible: false }
  | { possible: true; bits: SnesBits; flags: SnesCompareFlags } => {
  if (currentDomain !== undefined || predicate.input_domain !== undefined) {
    const selected = querySnesCompareInput(
      base,
      predicate,
      flags,
      currentDomain,
    );
    if (!selected.possible || selected.bits === null)
      return { possible: false };
    const full = predicate.width ? 255 : 65535,
      joined = { ...flags };
    for (const flag of SNES_COMPARE_FLAGS)
      if (predicate.active_flags[flag]) joined[flag] ??= selected.flags[flag];
    return {
      possible: true,
      bits: {
        known_mask: selected.bits.known_mask | (base.known_mask & ~full),
        value: selected.bits.value | (base.value & base.known_mask & ~full),
      },
      flags: joined,
    };
  }
  const snapshot = predicate.input_snapshot;
  if (snapshot !== undefined) {
    if (
      ((base.value ^ snapshot.value) &
        base.known_mask &
        snapshot.known_mask) !==
      0
    )
      return { possible: false };
    base = {
      known_mask: base.known_mask | snapshot.known_mask,
      value: base.value | snapshot.value,
    };
  }
  const count = predicate.width ? 8 : 16,
    full = predicate.width ? 255 : 65535,
    partition = normalizeSnesCompareOperandPartition(
      predicate.operand_partition,
      predicate.width,
    ) ?? [0, 1, 2, 3],
    active = predicate.width ? [0, 2] : [0, 1, 2, 3],
    bounds = [
      { known_mask: base.known_mask & 255, value: base.value & 255 },
      {
        known_mask: (base.known_mask >>> 8) & 255,
        value: (base.value >>> 8) & 255,
      },
      {
        known_mask: predicate.operand.known_mask & 255,
        value: predicate.operand.value & 255,
      },
      {
        known_mask: (predicate.operand.known_mask >>> 8) & 255,
        value: (predicate.operand.value >>> 8) & 255,
      },
    ],
    classes = new Map<number, SnesBits>();
  // Meet only active occurrences. Original B is complemented after this step.
  for (const position of active) {
    const label = partition[position]!,
      bound = bounds[position]!,
      old = classes.get(label) ?? { known_mask: 0, value: 0 };
    if (((old.value ^ bound.value) & old.known_mask & bound.known_mask) !== 0)
      return { possible: false };
    const known_mask = old.known_mask | bound.known_mask;
    classes.set(label, {
      known_mask,
      value:
        ((old.value & old.known_mask) | (bound.value & bound.known_mask)) &
        known_mask,
    });
  }
  const crossed =
      !predicate.width &&
      active.some(
        (position) =>
          position % 2 === 0 &&
          active.some(
            (other) =>
              other % 2 === 1 && partition[position] === partition[other],
          ),
      ),
    lanes = crossed ? 2 : 1,
    zeroBit = 1 << lanes,
    signBit = zeroBit << 1,
    stateCount = signBit << 1,
    groups = Array.from({ length: crossed ? 8 : count }, (_, offset) => {
      const positions = crossed
        ? active
        : active.filter((position) => position % 2 === (offset < 8 ? 0 : 1));
      return {
        offset,
        positions,
        labels: [...new Set(positions.map((position) => partition[position]!))],
      };
    }),
    common = (a: SnesBits | undefined, b: SnesBits): SnesBits =>
      a === undefined ? b : snesCommonBits(a, b);
  let bits: SnesBits | undefined,
    admitted = 0;
  for (let guessed = 0; guessed < (crossed ? 2 : 1); guessed++) {
    let states: (SnesBits | undefined)[] = Array(stateCount);
    states[1 | (crossed ? guessed << 1 : 0) | zeroBit] = {
      known_mask: base.known_mask & ~full,
      value: base.value & base.known_mask & ~full,
    };
    for (const group of groups) {
      const next: (SnesBits | undefined)[] = Array(stateCount);
      for (let pattern = 0; pattern < 1 << group.labels.length; pattern++) {
        const selected = Array<number>(4).fill(0);
        let allowed = true;
        for (const position of group.positions) {
          const bit = crossed
              ? group.offset + 8 * (position % 2)
              : group.offset,
            digit =
              (pattern >>> group.labels.indexOf(partition[position]!)) & 1,
            bound = classes.get(partition[position]!)!,
            mask = 1 << (bit & 7);
          if (
            (bound.known_mask & mask) !== 0 &&
            digit !== Number((bound.value & mask) !== 0)
          ) {
            allowed = false;
            break;
          }
          selected[position] = digit;
        }
        if (!allowed) continue;
        for (let state = 0; state < stateCount; state++) {
          const prefix = states[state];
          if (prefix === undefined) continue;
          let destination = 0,
            zero = (state & zeroBit) !== 0,
            top = 0,
            known_mask = prefix.known_mask,
            value = prefix.value;
          for (let lane = 0; lane < lanes; lane++) {
            const position = crossed ? lane : group.offset < 8 ? 0 : 1,
              bit = crossed ? group.offset + 8 * lane : group.offset,
              input = selected[position]!,
              operand = selected[position + 2]!,
              sum = input + (1 - operand) + ((state >>> lane) & 1),
              result = sum & 1;
            destination |= (sum >>> 1) << lane;
            zero &&= result === 0;
            top = result;
            known_mask |= 1 << bit;
            value |= input << bit;
          }
          if (zero) destination |= zeroBit;
          if (top !== 0) destination |= signBit;
          next[destination] = common(next[destination], { known_mask, value });
        }
      }
      states = next;
    }
    for (let state = 0; state < stateCount; state++) {
      const input = states[state];
      if (input === undefined || (crossed && (state & 1) !== guessed)) continue;
      const result =
        ((state >>> (lanes - 1)) & 1) |
        ((state & zeroBit) !== 0 ? 2 : 0) |
        ((state & signBit) !== 0 ? 4 : 0);
      if (
        SNES_COMPARE_FLAGS.some(
          (flag) =>
            predicate.active_flags[flag] &&
            flags[flag] !== null &&
            flags[flag] !== flagOf(result, flag),
        )
      )
        continue;
      admitted |= 1 << result;
      bits = common(bits, input);
    }
  }
  if (bits === undefined) return { possible: false };
  const joined = { ...flags };
  for (const flag of SNES_COMPARE_FLAGS)
    if (predicate.active_flags[flag]) joined[flag] ??= joinFlag(admitted, flag);
  return { possible: true, bits, flags: joined };
};

export const normalizeSnesComparePredicate = (
  base: SnesBits,
  predicate: NonNullable<SnesComparePredicate>,
  flags: SnesCompareFlags,
): SnesComparePredicate => {
  const raw = snesCompareBits(
    base,
    {
      ...predicate,
      active_flags: { negative: true, zero: true, carry: true },
    },
    { negative: null, zero: null, overflow: null, carry: null },
  );
  const active = { ...predicate.active_flags };
  for (const flag of SNES_COMPARE_FLAGS)
    if (flags[flag] !== null && raw.possible && raw.flags[flag] === flags[flag])
      active[flag] = false;
  return SNES_COMPARE_FLAGS.some((flag) => active[flag])
    ? { ...predicate, active_flags: active }
    : null;
};
