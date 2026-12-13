import type { SnesFlowFacts } from "./snesControlFlow.js";
import type { SnesCpuDecodeContext } from "./snesCpu.js";
import type { SnesValueSource, SnesValueCarrier } from "./snesValueSource.js";
import {
  snesValueSourceFields,
  snesValueSourceBits,
} from "./snesValueSource.js";
import {
  SNES_REGISTER_BYTES,
  type SnesRegisterByte,
} from "./snesRegisterByte.js";
import { rawSnesRegisterBits } from "./snesRegisterRawBits.js";
import { snesCurrentFlagSupportMask } from "./snesConditionSupport.js";
import { snesCompareInputDomain } from "./snesComparePredicate.js";
import {
  snesValuePredicateParts,
  type SnesValueRelation,
} from "./snesValuePredicate.js";
import { snesZeroPredicateMask } from "./snesZeroPredicate.js";
import {
  readCurrentDomain,
  type SnesCurrentValueFactor,
} from "./snesCurrentValueDomains.js";
import {
  snesUniversalValueDomain,
  snesLiftValueDomainByte,
  snesProjectValueDomainByte,
  snesIntersectValueDomains,
  SnesValueDomainBuilder,
  SnesValueDomainRun,
  snesValueDomainKey,
  snesRestrictValueDomain,
  type SnesValueDomain,
} from "./snesValueDomain.js";

type CurrentFacts = Pick<
  SnesFlowFacts,
  "current_value_domains" | "register_aliases"
>;

/** Missing original bytes are existential, never the current replacement byte. */
export const snesCurrentValueSourceDomain = (
  facts: CurrentFacts,
  source: SnesValueCarrier & { width: boolean },
): SnesValueDomain => {
  const fields = snesValueSourceFields(source);
  if (source.width)
    return readCurrentDomain(facts, [fields[0]! as SnesRegisterByte]);
  const low = fields[0],
    high = fields[1];
  if (low != null && high != null) return readCurrentDomain(facts, [low, high]);
  if (low != null)
    return snesLiftValueDomainByte(readCurrentDomain(facts, [low]), 0);
  if (high != null)
    return snesLiftValueDomainByte(readCurrentDomain(facts, [high]), 1);
  return snesUniversalValueDomain(16);
};

const project = (
  source: SnesValueSource,
  domain: SnesValueDomain,
): SnesCurrentValueFactor[] => {
  const fields = snesValueSourceFields(source),
    low = fields[0],
    high = fields[1];
  if (source.width && low != null) return [{ fields: [low], domain }];
  if (low != null && high != null) return [{ fields: [low, high], domain }];
  if (low != null)
    return [{ fields: [low], domain: snesProjectValueDomainByte(domain, 0) }];
  if (high != null)
    return [{ fields: [high], domain: snesProjectValueDomainByte(domain, 1) }];
  return [];
};

/** Compile original value/P constraints with four zero-contribution states.
 * Eight bit-pair levels retain exact nonlinear terms without visiting complete
 * unknown words. All effective P rows are existentially unioned.
 */
export const snesValueRelationDomain = (
  relation: SnesValueRelation,
  rows: readonly number[],
): SnesValueDomain => {
  const builder = new SnesValueDomainBuilder(
      relation.width ? 8 : 16,
      new SnesValueDomainRun(),
    ),
    tested = relation.zero,
    relevant =
      (relation.negative ? (relation.width ? 128 : 32768) : 0) |
      (tested === null ? 0 : snesZeroPredicateMask(tested, relation.width)),
    snapshotMask = (relation.value_snapshot?.known_mask ?? 0) & relevant,
    snapshotValue = relation.value_snapshot?.value ?? 0;
  let root = 0;
  for (const row of rows) {
    const cache = new Map<number, number>();
    const solve = (level: number, contributions: number): number => {
      if (contributions === 0) return 0;
      if (level === 8)
        return Number(
          tested === null || (contributions & ((row & 2) !== 0 ? 1 : 2)) !== 0,
        );
      const key = level * 4 + contributions,
        previous = cache.get(key);
      if (previous !== undefined) return previous;
      const children: number[] = [];
      for (let choice = 0; choice < (relation.width ? 2 : 4); choice++) {
        const mask = (1 << level) | (relation.width ? 0 : 1 << (level + 8)),
          input = ((choice & 1) << level) | ((choice >>> 1) << (level + 8));
        if (
          ((input ^ snapshotValue) & snapshotMask & mask) !== 0 ||
          (relation.negative &&
            level === 7 &&
            ((choice & (relation.width ? 1 : 2)) !== 0) !== ((row & 4) !== 0))
        ) {
          children.push(0);
          continue;
        }
        let local = 1;
        if (tested !== null) {
          if (!("kind" in tested)) local = (input & mask) !== 0 ? 2 : 1;
          else if (tested.kind === "bit-test")
            local =
              (input & tested.value) !== 0
                ? 2
                : (input & (tested.value | ~tested.known_mask) & mask) !== 0
                  ? 3
                  : 1;
          else {
            const entry = tested.tables[level]!,
              table =
                typeof entry === "number"
                  ? entry
                  : entry[Number((row & (level === 6 ? 8 : 4)) !== 0)]!;
            local = (table >>> (choice * 2)) & 3;
          }
        }
        let next = 0;
        for (let a = 0; a < 2; a++)
          for (let b = 0; b < 2; b++)
            if ((contributions & (1 << a)) !== 0 && (local & (1 << b)) !== 0)
              next |= 1 << (a | b);
        children.push(solve(level + 1, next));
      }
      if (relation.width) children.push(children[0]!, children[1]!);
      const result = builder.make(level, children);
      cache.set(key, result);
      return result;
    };
    root = builder.join(root, solve(0, 1), "or");
  }
  return builder.finish(root);
};

// A fresh ordinary value usually admits every architectural N/Z outcome.
// Recognize that finite flag product before visiting its unknown word inputs.
const unrestrictedValue = (
  relation: SnesValueRelation,
  base: { known_mask: number; value: number },
  rows: readonly number[],
): boolean => {
  const tested = relation.zero;
  if (tested !== null && "kind" in tested && tested.kind === "bit-joint")
    return false;
  const relevant =
      (relation.negative ? (relation.width ? 128 : 32768) : 0) |
      (tested === null ? 0 : snesZeroPredicateMask(tested, relation.width)),
    snapshot = relation.value_snapshot;
  if (
    snapshot !== undefined &&
    ((snapshot.known_mask & relevant & ~base.known_mask) !== 0 ||
      ((snapshot.value ^ base.value) & snapshot.known_mask & relevant) !== 0)
  )
    return false;
  const mask = (relation.negative ? 4 : 0) | (tested !== null ? 2 : 0),
    required = [0, 2, 4, 6].filter(
      (row) =>
        (row & ~mask) === 0 &&
        !(
          relation.negative &&
          tested !== null &&
          !("kind" in tested) &&
          row === 6
        ),
    );
  return required.every((selected) =>
    rows.some((row) => (row & mask) === selected),
  );
};

/** Discharge entailed value knowledge before its current P owner is retired.
 * Fixed bit-pair levels and finite zero/compare states bound the projection.
 * P rows are unioned; no unknown flag is selected as a branch fact.
 */
export const projectCurrentValueDomains = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
): SnesCurrentValueFactor[] => {
  if (facts.condition_value === null && facts.condition_compare === null)
    return [];
  const bytes = Object.fromEntries(
      SNES_REGISTER_BYTES.map((field) => [
        field,
        rawSnesRegisterBits(facts, field, context),
      ]),
    ) as Record<SnesRegisterByte, { known_mask: number; value: number }>,
    support = snesCurrentFlagSupportMask(facts, context.c),
    rows = Array.from({ length: 16 }, (_, row) => row).filter(
      (row) => (support & (1 << row)) !== 0,
    ),
    factors: SnesCurrentValueFactor[] = [];
  for (const { relation } of snesValuePredicateParts(facts.condition_value)) {
    const base = snesValueSourceBits(bytes, relation);
    if (unrestrictedValue(relation, base, rows)) continue;
    const current = snesRestrictValueDomain(
        snesCurrentValueSourceDomain(facts, relation),
        base,
      ),
      domain = snesIntersectValueDomains(
        current,
        snesValueRelationDomain(relation, rows),
      );
    if (snesValueDomainKey(domain) !== snesValueDomainKey(current))
      factors.push(...project(relation, domain));
  }
  const comparison = facts.condition_compare;
  if (comparison !== null) {
    const current = snesCurrentValueSourceDomain(facts, comparison),
      base = snesValueSourceBits(bytes, comparison);
    const active =
      (comparison.active_flags.carry ? 1 : 0) |
      (comparison.active_flags.zero ? 2 : 0) |
      (comparison.active_flags.negative ? 4 : 0);
    let allowed = 0;
    for (let candidate = 0; candidate < 8; candidate++)
      if (rows.some((row) => ((row ^ candidate) & active) === 0))
        allowed |= 1 << candidate;
    const domain = snesCompareInputDomain(
      base,
      comparison,
      {
        carry: null,
        zero: null,
        negative: null,
        overflow: null,
      },
      current,
      allowed,
    );
    const bounded = snesRestrictValueDomain(current, base);
    if (snesValueDomainKey(domain) !== snesValueDomainKey(bounded))
      factors.push(...project(comparison, domain));
  }
  return factors;
};
