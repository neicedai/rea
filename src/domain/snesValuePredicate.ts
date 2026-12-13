import { z } from "zod";
import type { SnesConditionFlags } from "./snesConditionFlags.js";
import { snesBitsFlag, type SnesBits } from "./snesByteBits.js";
import {
  invalidateSnesComparePredicate,
  rebindSnesComparePredicate,
  type SnesComparePredicate,
  type SnesCompareFlag,
} from "./snesComparePredicate.js";

import type {
  SnesValueRegister,
  SnesRegisterByte,
} from "./snesRegisterByte.js";
import {
  snesRegisterAliasFields,
  type SnesRegisterAliases,
} from "./snesRegisterAliases.js";
import {
  rawSnesRegisterBits,
  type SnesRawRegisterFacts,
} from "./snesRegisterRawBits.js";
import {
  snesValueSourceFits,
  snesValueSourceFields,
  snesValueCarrier,
  withSnesValueSource,
  rebindSnesValueSource,
  snesValueSourceCarrier,
  sameSnesValueSource,
  snesValueSourceKey,
  type SnesValueCarrier,
} from "./snesValueSource.js";
import {
  snesFlagSupportForBits,
  snesBitOperation,
  snesIndependentFlagTransition,
  writeSnesConditionSupport,
  type SnesFlagInputTests,
  type SnesFlagTransition,
  type SnesConditionSupportOwner,
} from "./snesConditionSupport.js";

import {
  snesZeroPredicateSchema,
  normalizeSnesBitJoint,
  forgetSnesZeroFlags,
  projectSnesZeroPredicate,
  lowerSnesZeroPredicate,
  snesZeroPredicateMask,
  snesZeroPredicateSignature,
  type SnesZeroPredicate,
} from "./snesZeroPredicate.js";

const snapshotFields = {
  value_snapshot: z
    .strictObject({
      known_mask: z.number().int().min(1).max(65535),
      value: z.number().int().min(0).max(65535),
    })
    .exactOptional()
    .describe(
      "Immutable known bits of the value actually tested by this producer, in original logical byte order and at its original width. Ordinary N/Z captures the result; BIT/TSB/TRB captures A before any memory modification. Omission means unknown. Each flag owner uses only its relevant snapshot bits; snapshots grant no current byte, memory or saved-frame identity.",
    ),
};
const valueSourceSchema = withSnesValueSource(snapshotFields);
type Source = z.infer<typeof valueSourceSchema>;
const validValueSnapshot = (owner: Source): boolean => {
  const snapshot = owner.value_snapshot;
  return (
    snapshot === undefined ||
    ((snapshot.value & ~snapshot.known_mask) === 0 &&
      (snapshot.known_mask & ~(owner.width ? 255 : 65535)) === 0)
  );
};
const relationFields = {
  negative: z.boolean(),
  zero: snesZeroPredicateSchema.nullable(),
};
const fields = {
  ...snapshotFields,
  ...relationFields,
  operation_width: z
    .literal(8)
    .exactOptional()
    .describe(
      "Actual byte BIT/TSB/TRB operation whose retained zero expression uses original physical A.low/A.high word coordinates. width=false describes that historical input layout, not a word instruction. Omitted when operation and expression widths agree. This immutable producer metadata grants no current carrier or frame identity.",
    ),
  negative_source: valueSourceSchema.exactOptional(),
};
export const snesValuePredicateSchema = withSnesValueSource(fields)
  .superRefine((value, ctx) => {
    if (
      value.operation_width !== undefined &&
      (value.width ||
        value.negative ||
        value.zero === null ||
        !("kind" in value.zero))
    )
      ctx.addIssue({
        code: "custom",
        path: ["operation_width"],
        message:
          "A byte-operation override requires a word-coordinate BIT zero owner without primary N ownership.",
      });
    for (const [owner, path] of [
      [value, []],
      [value.negative_source, ["negative_source"]],
    ] as const) {
      if (owner !== undefined && !validValueSnapshot(owner))
        ctx.addIssue({
          code: "custom",
          path: [...path, "value_snapshot"],
          message:
            "Original tested-value known bits require zero unknown placeholders and must fit their producer width.",
        });
    }
    if (
      value.zero !== null &&
      "kind" in value.zero &&
      value.zero.kind === "bit-joint"
    ) {
      const normalized = normalizeSnesBitJoint(value.zero.tables, value.width);
      if (
        !normalized.possible ||
        JSON.stringify(normalized.zero) !== JSON.stringify(value.zero)
      )
        ctx.addIssue({
          code: "custom",
          path: ["zero"],
          message:
            "Joint zero tables must be nonempty and canonical in the original producer width.",
        });
    }
    if (
      value.negative &&
      !hasSignSource(value) &&
      !hasJointOrdinaryFlags(value)
    )
      ctx.addIssue({
        code: "custom",
        message:
          "N requires its original sign byte unless it remains jointly owned by an ordinary value's Z relation.",
      });
    if (
      value.zero !== null &&
      !zeroPositions(value).some((position) =>
        snesValueSourceFits(value, [position]),
      )
    )
      ctx.addIssue({
        code: "custom",
        message:
          "A Z view requires at least one possibly tested producer byte at its current physical position.",
      });
    if (
      value.negative_source !== undefined &&
      !snesValueSourceFits(value.negative_source, [
        value.negative_source.width ? 0 : 1,
      ])
    )
      ctx.addIssue({
        code: "custom",
        path: ["negative_source"],
        message:
          "The saved sign byte must exist in its current projected view.",
      });
    if (
      !value.negative &&
      value.zero === null &&
      value.negative_source === undefined
    )
      ctx.addIssue({
        code: "custom",
        message: "An empty N/Z relation must use null.",
      });
    if (
      value.negative_source !== undefined &&
      (value.negative ||
        value.zero === null ||
        sameValueSource(value, value.negative_source))
    )
      ctx.addIssue({
        code: "custom",
        message:
          "An independent N carrier requires a distinct value view or snapshot and one owner per flag.",
      });
  })
  .nullable()
  .describe(
    "Retained non-comparison N/Z relationships to current A/X/Y/D/DBR values. The primary source owns Z and optionally N; negative_source retains an independent current N carrier, including across immediate BIT, TSB/TRB or saved-status recovery. The N/Z carriers can share the same actual producer. Each relation has its own original input-coordinate width and producer origin, fixed across later mode changes. Omitted operation_width means the instruction uses that width. Optional operation_width:8 marks an actual byte BIT/TSB/TRB whose retained zero expression needs the original physical A.low/A.high word coordinates (width:false). The register names only the current copied-value view; the explicit operation width never changes instruction decoding, flags or memory write width. Optional byte_swap translates current physical bytes to the original producer byte order; omission is ordered. A null register with byte_sources identifies the original word low/high bytes in separate current physical carriers when no complete register view survives. Each retained tested byte requires explicit continuity or copy identity. Rejoining a complete register removes the pair representation. Width and original operands remain historical. A byte producer can occupy a current high byte. Word Z retains its full original width when at least one possibly tested original byte survives, including in DBR; a null byte source leaves the lost logical input bounded only by its immutable value_snapshot and never borrows an unrelated current byte or supplies zero. Ordinary Z=true constrains surviving original bytes to zero. Ordinary non-Z can still be satisfied by a lost unknown byte unless original known bits exclude it. A BIT snapshot retains its original tested-zero expression. Canonical linear bit-test masks retain definite and possible ones; nonlinear bit-joint tables retain the original low/high bit products and admitted original-A inputs at eight bit offsets. Slot 6 may retain the original memory BIT overflow guard and slot 7 its negative guard; only that actual producer creates those conditional tables. Independent N/V writes existentially union their guard cases, while replacing Z retires the expression. Guards are logical conditions of the retained zero expression, never standalone sign carriers or frame identity. The same admitted actual producer paths supply the expression without replacing the observed operand, read/write witness or tested-A snapshot. Known-Z branches and later actual input producers use one bounded zero-prefix interpretation; lost bytes remain existential at original snapshot bounds. A branch which adds no common bits still retains a nonuniversal joint expression. At least one byte with possible operand ones must survive; an empty BIT mask has no current Z owner. These constraints do not change old read/write witnesses. CMP/CPX/CPY flags instead belong to condition_compare. An original owned PHP/interrupt P actually pulled by PLP or as RTI's first byte may restore N and Z independently through their current original carriers, even when later PC/PBR bytes no longer match a frame. This status source grants no original return credit. Ordinary N/Z produced together remain one original value relation through complete or partial carrier changes. While that joint Z survives, N can constrain the missing original logical sign, Z=true implies N=false, and N=true implies Z=false. No missing sign is mapped to another surviving or replacement byte. Independent N, N-only and BIT N still require a real original sign byte. Replacing or retiring joint Z also retires N when its sign has no real carrier; losing the last tested original byte retires the joint relation. Separate sources are never reconnected by matching origin or snapshot alone. Current carriers can differ while origins and historical widths remain unchanged, including after flag-only source replacement; handler-only sources do not survive that restoration. Optional value_snapshot retains known bits of the actual ordinary result or BIT/TSB/TRB tested A, in original logical byte order at the historical width. Primary and independent N owners retain their own immutable snapshots. Each owner applies only its sign and possibly tested Z bits; untested scalar bytes gain no snapshot constraint. Snapshot facts survive layout changes without rewriting earlier reads or writers. Origins and snapshots grant no current value, memory or protected-frame identity.",
  );
export type SnesValuePredicate = z.infer<typeof snesValuePredicateSchema>;
export type SnesValueRelation = Source & {
  negative: boolean;
  zero: SnesZeroPredicate | null;
  operation_width?: 8;
};
const hasSignSource = (part: Source): boolean =>
  snesValueSourceFits(part, [part.width ? 0 : 1]);
const hasJointOrdinaryFlags = (part: SnesValueRelation): boolean =>
  part.negative && part.zero !== null && !("kind" in part.zero);
export type SnesPredicateRole = "primary" | "negative_source";
type Owner = {
  condition_value: SnesValuePredicate;
  condition_compare: SnesComparePredicate;
  register_aliases?: SnesRegisterAliases;
} & SnesConditionSupportOwner;

const source = (value: Source): Source => ({
  ...rebindSnesValueSource(value, snesValueSourceCarrier(value))!,
  ...(value.value_snapshot === undefined
    ? {}
    : { value_snapshot: value.value_snapshot }),
});
const sameValueSource = (
  a: Source & { operation_width?: 8 },
  b: Source & { operation_width?: 8 },
): boolean =>
  sameSnesValueSource(a, b) &&
  a.operation_width === b.operation_width &&
  a.value_snapshot?.known_mask === b.value_snapshot?.known_mask &&
  a.value_snapshot?.value === b.value_snapshot?.value;
export const snesValuePredicateParts = (
  predicate: SnesValuePredicate,
): readonly { role: SnesPredicateRole; relation: SnesValueRelation }[] => {
  if (predicate === null) return [];
  const primary: SnesValueRelation = {
    ...source(predicate),
    negative: predicate.negative,
    zero: predicate.zero,
    ...(predicate.operation_width === undefined
      ? {}
      : { operation_width: predicate.operation_width }),
  };
  return [
    { role: "primary", relation: primary },
    ...(predicate.negative_source === undefined
      ? []
      : [
          {
            role: "negative_source" as const,
            relation: {
              ...predicate.negative_source,
              negative: true,
              zero: null,
            },
          },
        ]),
  ];
};
/** Keep a missing sign only while the same ordinary value still owns Z. */
const combine = (parts: readonly SnesValueRelation[]): SnesValuePredicate => {
  const retained = parts.flatMap((part) => {
      if (!part.negative || hasSignSource(part) || hasJointOrdinaryFlags(part))
        return [part];
      return part.zero === null ? [] : [{ ...part, negative: false }];
    }),
    z = retained.find((part) => part.zero !== null),
    n = retained.find((part) => part.negative);
  if (z !== undefined)
    return {
      ...z,
      negative: n !== undefined && sameValueSource(n, z),
      ...(n === undefined || sameValueSource(n, z)
        ? {}
        : { negative_source: source(n) }),
    };
  return n ?? null;
};
export const snesValuePredicateKey = (
  predicate: SnesValuePredicate,
  provenance = false,
): unknown => {
  if (predicate === null) return null;
  return snesValuePredicateParts(predicate).map(({ relation: part }) => {
    const mask =
      (part.value_snapshot?.known_mask ?? 0) &
      (provenance ? 65535 : relevantMask(part));
    return [
      ...snesValueSourceKey(part),
      ...(provenance ? [part.origin_state] : []),
      mask,
      (part.value_snapshot?.value ?? 0) & mask,
      part.negative,
      part.zero === null
        ? null
        : [
            "kind" in part.zero ? part.zero.kind : "equality",
            ...("kind" in part.zero && part.zero.kind === "bit-joint"
              ? [part.zero.tables]
              : [part.zero.known_mask, part.zero.value]),
          ],
      ...(part.operation_width === undefined
        ? []
        : [["operation-width", part.operation_width]]),
    ];
  });
};
const zeroMask = (part: SnesValueRelation): number =>
  part.zero === null ? 0 : snesZeroPredicateMask(part.zero, part.width);
const relevantMask = (part: SnesValueRelation): number =>
  zeroMask(part) | (part.negative ? (part.width ? 128 : 32768) : 0);
const zeroPositions = (part: SnesValueRelation): number[] => {
  const positions: number[] = [],
    mask = zeroMask(part);
  if (mask & 255) positions.push(0);
  if (mask & 0xff00) positions.push(1);
  return positions;
};
const rebindSnesValueRelation = (
  part: SnesValueRelation,
  carrier: SnesValueCarrier,
): SnesValueRelation | null => {
  const rebound = rebindSnesValueSource(part, carrier);
  return rebound === undefined
    ? null
    : {
        ...rebound,
        ...(part.value_snapshot === undefined
          ? {}
          : { value_snapshot: part.value_snapshot }),
        negative: part.negative,
        zero: part.zero,
        ...(part.operation_width === undefined || part.zero === null
          ? {}
          : { operation_width: part.operation_width }),
      };
};

/** Keep original ordinary N/Z together; independent N needs its real sign byte. */
export const rebindSnesValuePredicate = (
  predicate: SnesValuePredicate,
  carrier: (
    view: Source,
    positions: readonly number[],
    partialWord?: boolean,
  ) => SnesValueCarrier | undefined,
): SnesValuePredicate =>
  combine(
    snesValuePredicateParts(predicate).flatMap(({ relation }) => {
      const parts: SnesValueRelation[] = [];
      const bind = (
        positions: readonly number[],
        negative: boolean,
        zero: SnesValueRelation["zero"],
        partialWord = false,
      ) => {
        if (positions.length === 0) return;
        const view = carrier(relation, positions, partialWord);
        if (view !== undefined) {
          const part = rebindSnesValueRelation(
            { ...relation, negative, zero },
            view,
          );
          if (part !== null) parts.push(part);
        }
      };
      if (hasJointOrdinaryFlags(relation))
        bind(zeroPositions(relation), true, relation.zero, !relation.width);
      else {
        if (relation.negative) bind([relation.width ? 0 : 1], true, null);
        if (relation.zero !== null)
          bind(zeroPositions(relation), false, relation.zero, !relation.width);
      }
      return parts;
    }),
  );

/** Actual writes retire affected flag bytes; an intact explicit copy can carry each surviving owner. */
export const retireSnesRegisterValuePredicates = (
  facts: Owner & { register_aliases?: SnesRegisterAliases },
  written: readonly SnesRegisterByte[],
): void => {
  const carrier = (
    view: Source,
    positions?: readonly number[],
    partialWord = false,
  ) =>
    snesValueCarrier(
      view,
      (source, target) =>
        !written.includes(target) &&
        (facts.register_aliases?.[source] ?? source) ===
          (facts.register_aliases?.[target] ?? target),
      positions,
      partialWord,
    );
  const compare = facts.condition_compare;
  if (compare !== null) {
    const register = carrier(compare, undefined, true);
    facts.condition_compare =
      register === undefined
        ? null
        : rebindSnesComparePredicate(compare, register);
  }
  facts.condition_value = rebindSnesValuePredicate(
    facts.condition_value,
    carrier,
  );
};

/** Explicit copied bytes keep live flag values even when the transfer writes their old register. */
export const copySnesRegisterValueRelations = (
  facts: Owner,
  before: Owner & { register_aliases?: SnesRegisterAliases },
  copies: readonly (readonly [SnesRegisterByte, SnesRegisterByte])[],
  written: readonly SnesRegisterByte[],
): void => {
  const carrier = (
    view: Source,
    positions?: readonly number[],
    partialWord = false,
  ) =>
    snesValueCarrier(
      view,
      (source, target) => {
        const copied = copies.find(([, to]) => to === target)?.[0];
        const from = copied ?? (written.includes(target) ? undefined : target);
        return (
          from !== undefined &&
          (before.register_aliases?.[source] ?? source) ===
            (before.register_aliases?.[from] ?? from)
        );
      },
      positions,
      partialWord,
    );
  const compare = before.condition_compare;
  if (compare === null) facts.condition_compare = null;
  else {
    const view = carrier(compare, undefined, true);
    facts.condition_compare =
      view === undefined ? null : rebindSnesComparePredicate(compare, view);
  }
  facts.condition_value = rebindSnesValuePredicate(
    before.condition_value,
    carrier,
  );
};

export const invalidateSnesRegisterPredicates = (
  facts: Owner,
  register?: SnesValueRegister,
  flags: readonly SnesCompareFlag[] = ["negative", "zero", "carry"],
): void => {
  invalidateSnesComparePredicate(facts, register, flags);
  facts.condition_value = combine(
    snesValuePredicateParts(facts.condition_value).flatMap(
      ({ relation: part }) => {
        if (register !== undefined && part.register !== register) return [part];
        const next = { ...part };
        if (flags.includes("negative")) {
          next.negative = false;
          if (next.zero !== null)
            next.zero = forgetSnesZeroFlags(next.zero, next.width, 4);
        }
        if (flags.includes("zero")) next.zero = null;
        return next.negative || next.zero !== null ? [next] : [];
      },
    ),
  );
};
/** Forget only the original P guards written independently of its retained Z. */
export const forgetSnesValueFlagGuards = (
  facts: Owner,
  writtenMask: number,
): void => {
  facts.condition_value = combine(
    snesValuePredicateParts(facts.condition_value).map(({ relation }) => ({
      ...relation,
      zero:
        relation.zero === null
          ? null
          : forgetSnesZeroFlags(relation.zero, relation.width, writtenMask),
    })),
  );
};
/** Read actual post-effect facts without an older flag owner's constraint closure. */
const captureValueSnapshot = (
  facts: SnesRawRegisterFacts,
  register: SnesValueRegister,
  width: boolean,
): Pick<Source, "value_snapshot"> => {
  const context = { e: false, m: false, x: false, c: null },
    low = rawSnesRegisterBits(
      facts,
      register === "dbr" ? "dbr" : `${register}_low`,
      context,
    ),
    high =
      width || register === "dbr"
        ? { known_mask: 0, value: 0 }
        : rawSnesRegisterBits(facts, `${register}_high`, context),
    known_mask =
      (low.known_mask | (high.known_mask << 8)) & (width ? 255 : 65535);
  return known_mask === 0
    ? {}
    : {
        value_snapshot: {
          known_mask,
          value: (low.value | (high.value << 8)) & known_mask,
        },
      };
};
const rawContext = { e: false, m: false, x: false, c: null };
const sourceBitValues = (
  facts: SnesRawRegisterFacts,
  relation: Source,
  bit: number,
): number => {
  const mask = 1 << bit,
    field = snesValueSourceFields(relation)[bit >>> 3],
    physicalMask = 1 << (bit & 7),
    current =
      field == null
        ? { known_mask: 0, value: 0 }
        : rawSnesRegisterBits(facts, field, rawContext),
    snapshot = relation.value_snapshot;
  let values = 3;
  if (snapshot !== undefined && (snapshot.known_mask & mask) !== 0)
    values &= 1 << Number((snapshot.value & mask) !== 0);
  if ((current.known_mask & physicalMask) !== 0)
    values &= 1 << Number((current.value & physicalMask) !== 0);
  return values;
};
/** Project actual old tests into this input; unmatched historical bits stay outside variables. */
export const snesValueFlagInputTests = (
  facts: Owner & SnesRawRegisterFacts,
  register: SnesValueRegister,
  width: boolean,
): SnesFlagInputTests => {
  const input = snesValueSourceFields({ register, width }),
    parts = snesValuePredicateParts(facts.condition_value),
    n = parts.find(({ relation }) => relation.negative)?.relation,
    z = parts.find(({ relation }) => relation.zero !== null)?.relation,
    signBit = n === undefined ? 0 : n.width ? 7 : 15,
    signField =
      n === undefined ? null : snesValueSourceFields(n)[signBit >>> 3],
    sameByte = (a: SnesRegisterByte, b: SnesRegisterByte) =>
      snesRegisterAliasFields(facts.register_aliases, a).includes(b),
    positions = (field: SnesRegisterByte | null | undefined, bit: number) =>
      field == null
        ? []
        : input.flatMap((target, position) =>
            target !== null && sameByte(field, target)
              ? [position * 8 + (bit & 7)]
              : [],
          ),
    tests: SnesFlagInputTests = {
      known: { known_mask: 0, value: 0 },
      negative_mask: 0,
      negative_values: n === undefined ? 3 : sourceBitValues(facts, n, signBit),
      zero: null,
    };
  if (
    !width &&
    input[0] != null &&
    input[1] != null &&
    sameByte(input[0], input[1])
  )
    tests.equal_input_bytes = true;
  const bindKnown = (targets: readonly number[], values: number) => {
    if (values === 3) return;
    if (values === 0) {
      tests.negative_values = 0;
      return;
    }
    for (const target of targets) {
      const mask = 1 << target,
        value = values === 2 ? mask : 0;
      if (
        (tests.known.known_mask & mask) !== 0 &&
        (tests.known.value & mask) !== value
      )
        tests.negative_values = 0;
      tests.known.known_mask |= mask;
      tests.known.value = (tests.known.value & ~mask) | value;
    }
  };
  if (n !== undefined) {
    const targets = positions(signField, signBit);
    for (const bit of targets) tests.negative_mask |= 1 << bit;
    bindKnown(targets, tests.negative_values);
  }
  if (z?.zero == null) return tests;
  const fields = snesValueSourceFields(z),
    known = { known_mask: 0, value: 0 };
  let negative_mask = 0;
  const relevant = zeroMask(z);
  for (let bit = 0; bit < (z.width ? 8 : 16); bit++) {
    const mask = 1 << bit;
    if ((relevant & mask) === 0) continue;
    const field = fields[bit >>> 3],
      values = sourceBitValues(facts, z, bit);
    bindKnown(positions(field, bit), values);
    if (values !== 3) {
      known.known_mask |= mask;
      if (values === 2) known.value |= mask;
      if (values === 0) tests.negative_values = 0;
    }
    if (
      (bit & 7) === 7 &&
      ((field != null && signField != null && sameByte(field, signField)) ||
        (z.negative && bit === (z.width ? 7 : 15)))
    )
      negative_mask |= mask;
  }
  const targets = fields.map((field) =>
    positions(field, 0).reduce((mask, bit) => mask | (1 << (bit >>> 3)), 0),
  );
  tests.zero = lowerSnesZeroPredicate(z.zero, z.width, width, {
    known,
    byte_targets: [targets[0] ?? 0, targets[1] ?? 0],
    ...(fields[0] != null && fields[1] != null && sameByte(fields[0], fields[1])
      ? { equal_original_bytes: true as const }
      : {}),
    negative_mask,
  });
  return tests;
};

/** Only actual current byte classes name variables; historical known bits name constants. */
const zeroExpression = (
  facts: Owner & SnesRawRegisterFacts,
  relation: SnesValueRelation,
): string | undefined => {
  if (relation.zero === null) return undefined;
  const fields = snesValueSourceFields(relation),
    known = { known_mask: 0, value: 0 },
    mask = zeroMask(relation);
  for (let bit = 0; bit < (relation.width ? 8 : 16); bit++) {
    if ((mask & (1 << bit)) === 0) continue;
    const values = sourceBitValues(facts, relation, bit);
    if (values === 0) return undefined;
    if (values !== 3) {
      known.known_mask |= 1 << bit;
      if (values === 2) known.value |= 1 << bit;
    }
  }
  const names = fields.map((field) =>
    field == null
      ? null
      : snesRegisterAliasFields(facts.register_aliases, field)[0]!,
  );
  return snesZeroPredicateSignature(relation.zero, relation.width, known, [
    names[0] ?? null,
    names[1] ?? null,
  ]);
};
const equalTestFlags = (
  facts: Owner & SnesRawRegisterFacts,
  fresh: SnesValueRelation,
): number => {
  let mask = 0;
  const parts = snesValuePredicateParts(facts.condition_value),
    n = parts.find(({ relation }) => relation.negative)?.relation,
    z = parts.find(({ relation }) => relation.zero !== null)?.relation;
  if (fresh.negative && n !== undefined) {
    const oldSign = snesValueSourceFields(n)[n.width ? 0 : 1],
      newSign = snesValueSourceFields(fresh)[fresh.width ? 0 : 1];
    if (
      oldSign != null &&
      newSign != null &&
      snesRegisterAliasFields(facts.register_aliases, oldSign).includes(newSign)
    )
      mask |= 4;
  }
  if (fresh.zero !== null && z !== undefined) {
    const oldTest = zeroExpression(facts, z),
      newTest = zeroExpression(facts, fresh);
    if (oldTest !== undefined && oldTest === newTest) mask |= 2;
  }
  return mask;
};
const meetEqualTests = (
  facts: Owner & SnesRawRegisterFacts,
  fresh: SnesValueRelation,
  transition: SnesFlagTransition,
): SnesFlagTransition => {
  const tests = equalTestFlags(facts, fresh);
  return transition.map((mask, old) => {
    let compatible = 0;
    for (let next = 0; next < 16; next++)
      if ((mask & (1 << next)) !== 0 && ((old ^ next) & tests) === 0)
        compatible |= 1 << next;
    return compatible;
  });
};
export const bindSnesValuePredicate = (
  facts: Owner & SnesRawRegisterFacts,
  register: SnesValueRegister,
  width: boolean,
  state: number,
  previousMask: number,
  actualSupport?: { written_mask: number; transition: SnesFlagTransition },
): void => {
  const producerWidth =
      register === "d" ? false : register === "dbr" ? true : width,
    snapshot = captureValueSnapshot(facts, register, producerWidth),
    relation = {
      ...snapshot,
      origin_state: state,
      register,
      width: producerWidth,
      negative: true,
      zero: { known_mask: 65535, value: 0 } as const,
    },
    transition =
      actualSupport?.transition ??
      snesIndependentFlagTransition(
        snesFlagSupportForBits(
          snapshot.value_snapshot ?? { known_mask: 0, value: 0 },
          producerWidth,
        ),
      );
  const tested = meetEqualTests(facts, relation, transition);
  invalidateSnesComparePredicate(facts, undefined, ["negative", "zero"]);
  writeSnesConditionSupport(
    facts,
    previousMask,
    actualSupport?.written_mask ?? 6,
    tested,
    state,
  );
  facts.condition_value = relation;
};
export const bindSnesBitTestPredicate = (
  facts: Owner & SnesRawRegisterFacts,
  operand: SnesBits,
  width: boolean | null,
  state: number,
  preserveNegative: boolean,
  previousMask: number,
  actualTest?: {
    transition: SnesFlagTransition;
    zero_test: SnesZeroPredicate;
    zero_test_width?: false;
  },
): void => {
  const fallback =
      actualTest !== undefined || width === null
        ? undefined
        : snesBitOperation(
            preserveNegative ? "TSB" : "BIT",
            captureValueSnapshot(facts, "a", width).value_snapshot ?? {
              known_mask: 0,
              value: 0,
            },
            operand,
            width ? 8 : 16,
            {
              tests: snesValueFlagInputTests(facts, "a", width),
              previous_mask: previousMask,
            },
          ),
    zeroTest = actualTest?.zero_test ??
      fallback?.zero_test ?? { kind: "bit-test" as const, ...operand },
    coordinateWidth = actualTest?.zero_test_width ?? width,
    z =
      coordinateWidth === null
        ? undefined
        : {
            ...captureValueSnapshot(facts, "a", coordinateWidth),
            register: "a" as const,
            width: coordinateWidth,
            origin_state: state,
            negative: false,
            zero: zeroTest,
            ...(coordinateWidth === false && width === true
              ? { operation_width: 8 as const }
              : {}),
          },
    transition =
      actualTest?.transition ??
      fallback?.flag_transition ??
      snesIndependentFlagTransition(65535);
  writeSnesConditionSupport(
    facts,
    previousMask,
    preserveNegative ? 2 : 14,
    z === undefined ? transition : meetEqualTests(facts, z, transition),
    state,
  );
  invalidateSnesComparePredicate(
    facts,
    undefined,
    preserveNegative ? ["zero"] : ["negative", "zero"],
  );
  const n = preserveNegative
    ? snesValuePredicateParts(facts.condition_value).find(
        ({ relation }) => relation.negative,
      )?.relation
    : undefined;
  facts.condition_value = combine([
    ...(z === undefined || zeroPositions(z).length === 0 ? [] : [z]),
    ...(n === undefined ? [] : [{ ...n, zero: null }]),
  ]);
};
const meet = (bits: SnesBits, mask: number, value: number): SnesBits | null =>
  ((bits.value ^ value) & bits.known_mask & mask) !== 0
    ? null
    : {
        known_mask: bits.known_mask | mask,
        value: bits.value | (value & mask),
      };
/** Apply one flag owner in its actual producer's logical byte coordinates. */
export const snesConstrainedValueBits = (
  base: SnesBits,
  relation: SnesValueRelation,
  flags: SnesConditionFlags,
):
  | { possible: false }
  | { possible: true; bits: SnesBits; flags: SnesConditionFlags } => {
  let selected: SnesBits | null = base;
  const sign = relation.width ? 128 : 32768,
    snapshot = relation.value_snapshot;
  // A scalar N-only or masked BIT view proves only its tested byte positions.
  // Historical bits outside this owner's tests cannot qualify its other bytes.
  if (snapshot !== undefined)
    selected = meet(
      selected,
      snapshot.known_mask & relevantMask(relation),
      snapshot.value,
    );
  if (selected !== null && relation.negative && flags.negative !== null)
    selected = meet(selected, sign, flags.negative ? sign : 0);
  if (selected === null) return { possible: false };
  const zero =
    relation.zero === null
      ? { possible: true as const, bits: selected, flags }
      : projectSnesZeroPredicate(
          selected,
          relation.zero,
          relation.width,
          flags,
        );
  if (!zero.possible) return zero;
  return {
    possible: true,
    bits: zero.bits,
    flags: {
      ...zero.flags,
      negative:
        zero.flags.negative ??
        (relation.negative ? snesBitsFlag(zero.bits, sign) : null),
    },
  };
};

/** Drop only flag relations already represented by raw physical facts in producer order. */
export const normalizeSnesValuePredicate = (
  raw: (source: Source) => SnesBits,
  predicate: NonNullable<SnesValuePredicate>,
  flags: SnesConditionFlags,
):
  | { possible: false }
  | {
      possible: true;
      predicate: SnesValuePredicate;
      flags: SnesConditionFlags;
    } => {
  const parts: SnesValueRelation[] = [];
  let nextFlags = flags;
  for (const { relation } of snesValuePredicateParts(predicate)) {
    const base = raw(relation),
      selected = snesConstrainedValueBits(base, relation, nextFlags);
    if (!selected.possible) return selected;
    nextFlags = selected.flags;
    const retained = { ...relation };
    if (retained.negative) {
      const n = snesBitsFlag(base, retained.width ? 128 : 32768);
      if (n !== null && nextFlags.negative === n) retained.negative = false;
    }
    if (retained.zero !== null) {
      const projected = projectSnesZeroPredicate(
        base,
        retained.zero,
        retained.width,
        nextFlags,
      );
      const liveMask = snesValueSourceFields(retained).reduce(
          (mask, field, position) =>
            mask | (field === null ? 0 : 255 << (position * 8)),
          0,
        ),
        suppliedCurrentBits =
          (retained.value_snapshot?.known_mask ?? 0) &
          zeroMask(retained) &
          liveMask &
          ~base.known_mask;
      if (
        suppliedCurrentBits === 0 &&
        projected.possible &&
        projected.redundant
      )
        retained.zero = null;
    }
    if (retained.negative || retained.zero !== null) parts.push(retained);
  }
  return { possible: true, predicate: combine(parts), flags: nextFlags };
};
