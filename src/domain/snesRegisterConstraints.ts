import type { SnesFlowFacts } from "./snesControlFlow.js";
import type { SnesCpuDecodeContext } from "./snesCpu.js";
import { snesValueBits, type SnesBits } from "./snesByteBits.js";
import { snesCompareBits } from "./snesComparePredicate.js";
import {
  snesConstrainedValueBits,
  snesValuePredicateParts,
} from "./snesValuePredicate.js";
import {
  SNES_REGISTER_BYTES,
  type SnesValueRegister,
  type SnesRegisterByte,
} from "./snesRegisterByte.js";
import { snesRegisterAliasFields } from "./snesRegisterAliases.js";
import type { SnesConditionFlags } from "./snesConditionFlags.js";
import {
  snesValueSourceBits,
  snesValueSourceFields,
  type SnesValueSource,
} from "./snesValueSource.js";
import {
  rawSnesRegisterBits,
  type SnesRawRegisterFacts,
} from "./snesRegisterRawBits.js";
import {
  constrainSnesConditionSupport,
  type SnesConditionSupport,
} from "./snesConditionSupport.js";
import { readCurrentDomain } from "./snesCurrentValueDomains.js";
import {
  snesRestrictValueDomain,
  snesValueDomainBits,
} from "./snesValueDomain.js";
import { snesCurrentValueSourceDomain } from "./snesCurrentValueProjection.js";

type Facts = Pick<
  SnesFlowFacts,
  | "condition_value"
  | "condition_compare"
  | "condition_flags"
  | "condition_support"
  | "register_aliases"
  | "current_value_domains"
>;
type Bytes = Record<SnesRegisterByte, SnesBits>;
type Knowledge = {
  possible: boolean;
  bytes: Bytes;
  flags: SnesConditionFlags;
  carry: boolean | null;
  support: SnesConditionSupport | undefined;
};

/** A monotone closure over nine real bytes and the current flag owners; no value enumeration. */
export const constrainSnesRegisterBytes = (
  initial: Bytes,
  facts: Facts,
  context: SnesCpuDecodeContext,
  predicates = true,
): Knowledge => {
  const bytes = { ...initial };
  let flags = facts.condition_flags,
    carry = context.c,
    support = facts.condition_support;
  const result = (possible: boolean): Knowledge => ({
    possible,
    bytes,
    flags,
    carry,
    support,
  });
  for (;;) {
    let changed = false;
    const put = (field: SnesRegisterByte, next: SnesBits): boolean => {
      const old = bytes[field];
      if (((old.value ^ next.value) & old.known_mask & next.known_mask) !== 0)
        return false;
      const known_mask = old.known_mask | next.known_mask,
        value = old.value | next.value;
      if (known_mask !== old.known_mask || value !== old.value) {
        bytes[field] = { known_mask, value };
        changed = true;
      }
      return true;
    };
    const scatter = (source: SnesValueSource, next: SnesBits) =>
      snesValueSourceFields(source).every(
        (field, i) =>
          field === null ||
          put(field, {
            known_mask: (next.known_mask >>> (i * 8)) & 255,
            value: (next.value >>> (i * 8)) & 255,
          }),
      );
    const update = (next: SnesConditionFlags, nextCarry = carry) => {
      if (
        flags.negative !== next.negative ||
        flags.zero !== next.zero ||
        flags.overflow !== next.overflow ||
        carry !== nextCarry
      )
        changed = true;
      flags = next;
      carry = nextCarry;
    };
    for (const field of SNES_REGISTER_BYTES) {
      const members = snesRegisterAliasFields(facts.register_aliases, field);
      if (members[0] !== field) continue;
      let known_mask = 0,
        value = 0;
      for (const member of members) {
        const bits = bytes[member];
        if (((value ^ bits.value) & known_mask & bits.known_mask) !== 0)
          return result(false);
        known_mask |= bits.known_mask;
        value |= bits.value;
      }
      for (const member of members)
        if (!put(member, { known_mask, value })) return result(false);
    }
    for (const entry of facts.current_value_domains ?? []) {
      const low = bytes[entry.fields[0]],
        high =
          entry.fields[1] === undefined
            ? { known_mask: 0, value: 0 }
            : bytes[entry.fields[1]];
      const selected = snesValueDomainBits(
        snesRestrictValueDomain(readCurrentDomain(facts, entry.fields), {
          known_mask: low.known_mask | (high.known_mask << 8),
          value: low.value | (high.value << 8),
        }),
      );
      if (!selected.possible) return result(false);
      for (const [position, field] of entry.fields.entries())
        if (
          !put(field, {
            known_mask: (selected.bits.known_mask >>> (position * 8)) & 255,
            value: (selected.bits.value >>> (position * 8)) & 255,
          })
        )
          return result(false);
    }
    if (!predicates) return result(true);
    const status = constrainSnesConditionSupport(support, { ...flags, carry });
    if (!status.possible) return result(false);
    update(status.flags, status.carry);
    support = status.support;
    for (const { relation } of snesValuePredicateParts(facts.condition_value)) {
      const selected = snesConstrainedValueBits(
        snesValueSourceBits(bytes, relation),
        relation,
        flags,
      );
      if (!selected.possible || !scatter(relation, selected.bits))
        return result(false);
      update(selected.flags);
    }
    const comparison = facts.condition_compare;
    if (comparison !== null) {
      const current =
        facts.current_value_domains === undefined
          ? undefined
          : snesCurrentValueSourceDomain(facts, comparison);
      const selected = snesCompareBits(
        snesValueSourceBits(bytes, comparison),
        comparison,
        { ...flags, carry },
        current?.root === 1 ? undefined : current,
      );
      if (!selected.possible || !scatter(comparison, selected.bits))
        return result(false);
      update(
        {
          negative: selected.flags.negative,
          zero: selected.flags.zero,
          overflow: selected.flags.overflow,
        },
        selected.flags.carry,
      );
    }
    if (!changed) return result(true);
  }
};

/** A queried physical register pattern constrains the same byte closure without selecting other unknown values. */
export const constrainSnesRegisterValue = (
  register: SnesValueRegister,
  base: SnesBits,
  facts: Facts & SnesRawRegisterFacts,
  context: SnesCpuDecodeContext,
):
  | { possible: false }
  | {
      possible: true;
      bits: SnesBits;
      flags: SnesConditionFlags;
      carry: boolean | null;
    } => {
  const bytes = Object.fromEntries(
    SNES_REGISTER_BYTES.map((field) => [
      field,
      rawSnesRegisterBits(facts, field, context),
    ]),
  ) as Bytes;
  const fields: readonly SnesRegisterByte[] =
    register === "dbr" ? ["dbr"] : [`${register}_low`, `${register}_high`];
  if (register === "dbr" && (base.value & base.known_mask & 0xff00) !== 0)
    return { possible: false };
  for (const [i, field] of fields.entries()) {
    const part = {
        known_mask: (base.known_mask >>> (i * 8)) & 255,
        value: (base.value >>> (i * 8)) & 255,
      },
      old = bytes[field];
    if (((old.value ^ part.value) & old.known_mask & part.known_mask) !== 0)
      return { possible: false };
    bytes[field] = {
      known_mask: old.known_mask | part.known_mask,
      value: old.value | part.value,
    };
  }
  const selected = constrainSnesRegisterBytes(bytes, facts, context);
  if (!selected.possible) return { possible: false };
  const low = selected.bytes[fields[0]!],
    high =
      fields[1] === undefined ? snesValueBits(0) : selected.bytes[fields[1]];
  return {
    possible: true,
    bits: {
      known_mask: low.known_mask | (high.known_mask << 8),
      value: low.value | (high.value << 8),
    },
    flags: selected.flags,
    carry: selected.carry,
  };
};
