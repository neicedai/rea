import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import { qualifySnesStackPointerCopies } from "./snesStackPointerConditions.js";
import { snesStackPointerDomain } from "./snesStackPointer.js";
import { snesStackPointerCopyBits } from "./snesStackPointerDomain.js";
import {
  setSnesStackPointerCopy,
  narrowSnesStackPointerCopy,
  invalidateSnesAccumulatorCopy,
  snesStackPointerCopyParts,
  snesStackCopyIsSwapped,
  swapSnesStackCopyWord,
} from "./snesStackPointerCopy.js";
import type { SnesFlowFacts } from "./snesControlFlow.js";
import {
  normalizeSnesDecodeContext,
  type SnesCpuDecodeContext,
} from "./snesCpu.js";
import {
  retireSnesRegisterValuePredicates,
  normalizeSnesValuePredicate,
  snesValuePredicateParts,
} from "./snesValuePredicate.js";
import type { SnesValueRegister } from "./snesRegisterByte.js";
import {
  constrainSnesRegisterValue,
  constrainSnesRegisterBytes,
} from "./snesRegisterConstraints.js";
import { rawSnesRegisterBits as rawRegisterBits } from "./snesRegisterRawBits.js";
import { snesValueSourceBits } from "./snesValueSource.js";
import { normalizeSnesComparePredicate } from "./snesComparePredicate.js";
import {
  retainSnesCurrentValueDomains,
  normalizeSnesCurrentValueDomains,
} from "./snesCurrentValueDomains.js";
import { projectCurrentValueDomains } from "./snesCurrentValueProjection.js";
import {
  snesByteFactsSchema,
  snesByteFacts,
  snesValueBits,
  snesBitsValue,
  snesCommonBits,
  type SnesBits,
  type SnesByteFacts,
} from "./snesByteBits.js";

import {
  SNES_REGISTER_BYTES,
  type SnesRegisterByte,
} from "./snesRegisterByte.js";
import { snesRegisterAliasFields } from "./snesRegisterAliases.js";
import { invalidateSnesRegisterContinuity } from "./snesRegisterContinuity.js";
import { assignSnesConditionSupport } from "./snesConditionSupport.js";
const part = snesByteFactsSchema.nullable();
export const snesRegisterByteFactsSchema = z
  .strictObject({
    a_low: part,
    a_high: part,
    x_low: part,
    x_high: part,
    y_low: part,
    y_high: part,
    d_low: part,
    d_high: part,
    dbr: part,
  })
  .nullable()
  .describe(
    "Known bits of independently retained A/X/Y/D/DBR bytes, with the examined state/byte establishing their knowledge. Live SP-copy qualification can add bits before control continuation; those bits survive later copy retirement. Null means no additional bit facts. Full registers and forced zero index high bytes use their ordinary facts. A known D byte can retain a full byte mask while the other byte stays unknown. Value provenance grants no protected frame identity.",
  );
const put = (
  facts: SnesFlowFacts,
  field: SnesRegisterByte,
  value: SnesByteFacts | null,
) => {
  if ((facts.register_byte_facts?.[field] ?? null) === value) return;
  const bytes = {
    a_low: null,
    a_high: null,
    x_low: null,
    x_high: null,
    y_low: null,
    y_high: null,
    d_low: null,
    d_high: null,
    dbr: null,
    ...facts.register_byte_facts,
    [field]: value,
  };
  facts.register_byte_facts = Object.values(bytes).every(
    (byte) => byte === null,
  )
    ? null
    : bytes;
};
const rawValueBytes = (
  facts: SnesFlowFacts,
  register: SnesValueRegister,
  context: SnesCpuDecodeContext,
): readonly [SnesBits, SnesBits] =>
  register === "dbr"
    ? [rawRegisterBits(facts, "dbr", context), snesValueBits(0)]
    : [
        rawRegisterBits(facts, `${register}_low`, context),
        rawRegisterBits(facts, `${register}_high`, context),
      ];
const registerKnowledge = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  predicates = true,
) =>
  constrainSnesRegisterBytes(
    Object.fromEntries(
      SNES_REGISTER_BYTES.map((field) => [
        field,
        rawRegisterBits(facts, field, context),
      ]),
    ) as Record<SnesRegisterByte, SnesBits>,
    facts,
    context,
    predicates,
  );
const knowledgeBytes = (
  bytes: Record<SnesRegisterByte, SnesBits>,
  register: SnesValueRegister,
): readonly [SnesBits, SnesBits] =>
  register === "dbr"
    ? [bytes.dbr, snesValueBits(0)]
    : [bytes[`${register}_low`], bytes[`${register}_high`]];
/** Predicate retirement must use independently materialized physical facts. */
const rawRegisterKnowledge = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
) => {
  if (facts.current_value_domains === undefined)
    return registerKnowledge(facts, context, false);
  const physical = { ...facts };
  delete physical.current_value_domains;
  return registerKnowledge(physical, context, false);
};
const aliasedValueBytes = (
  facts: SnesFlowFacts,
  register: SnesValueRegister,
  context: SnesCpuDecodeContext,
): readonly [SnesBits, SnesBits] =>
  facts.register_aliases === undefined
    ? rawValueBytes(facts, register, context)
    : knowledgeBytes(registerKnowledge(facts, context, false).bytes, register);
export const snesRegisterBits = (
  facts: SnesFlowFacts,
  field: SnesRegisterByte,
  context: SnesCpuDecodeContext,
): SnesBits => {
  const base = rawRegisterBits(facts, field, context);
  if (
    facts.register_aliases === undefined &&
    facts.current_value_domains === undefined &&
    facts.condition_value === null &&
    facts.condition_compare === null
  )
    return base;
  const selected = registerKnowledge(facts, context);
  if (!selected.possible) return { known_mask: 0, value: 0 };
  const bits = selected.bytes[field];
  return bits.known_mask === base.known_mask && bits.value === base.value
    ? base
    : bits;
};
export const snesRegisterValueBytes = (
  facts: SnesFlowFacts,
  register: SnesValueRegister,
  context: SnesCpuDecodeContext,
): readonly [SnesBits, SnesBits] => {
  if (
    facts.register_aliases !== undefined ||
    facts.current_value_domains !== undefined ||
    facts.condition_value !== null ||
    facts.condition_compare !== null
  ) {
    const selected = registerKnowledge(facts, context);
    if (selected.possible) return knowledgeBytes(selected.bytes, register);
  }
  return register === "dbr"
    ? [snesRegisterBits(facts, "dbr", context), snesValueBits(0)]
    : [
        snesRegisterBits(facts, `${register}_low`, context),
        snesRegisterBits(facts, `${register}_high`, context),
      ];
};
export const snesRegisterConstraintsPossible = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
): boolean => registerKnowledge(facts, context).possible;

/** Logical flow qualification changes decode knowledge, never executes a mode transition. */
const snesValueContinuationStep = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  assumptionOrigin?: number,
): {
  possible: boolean;
  facts: SnesFlowFacts;
  context: SnesCpuDecodeContext;
} => {
  const selected = { ...facts };
  if (
    !retainSnesCurrentValueDomains(
      selected,
      projectCurrentValueDomains(facts, context),
    )
  )
    return { possible: false, facts: selected, context };
  const origins = snesValuePredicateParts(facts.condition_value).map(
    ({ relation }) => relation.origin_state,
  );
  if (facts.condition_compare !== null)
    origins.push(facts.condition_compare.origin_state);
  if (assumptionOrigin !== undefined) origins.push(assumptionOrigin);
  const conditionOrigin =
    origins.length === 0 ? undefined : Math.max(...origins);
  let next = context;
  const knowledge = registerKnowledge(selected, next);
  if (!knowledge.possible)
    return { possible: false, facts: selected, context: next };
  selected.condition_flags = knowledge.flags;
  next = { ...next, c: knowledge.carry };
  if (
    next.x === null &&
    (["x_high", "y_high"] as const).some(
      (field) => snesRegisterBits(selected, field, next).value !== 0,
    )
  )
    next = { ...next, x: false };
  if (next.e === true && (next.m === false || next.x === false))
    return { possible: false, facts: selected, context };
  next = normalizeSnesDecodeContext(next);
  const possible = snesRegisterConstraintsPossible(selected, next);
  if (!possible) return { possible, facts: selected, context: next };
  next = { ...next, c: normalizeSnesRegisterBits(selected, next) };
  const stack = qualifySnesStackPointerCopies(
    selected,
    next,
    (register, mode, constraint) => {
      const [low, high] = aliasedValueBytes(selected, register, mode);
      let known_mask = low.known_mask | (high.known_mask << 8);
      let value = low.value | (high.value << 8);
      if (constraint !== undefined) {
        if (
          ((value ^ constraint.value) & known_mask & constraint.known_mask) !==
          0
        )
          return null;
        known_mask |= constraint.known_mask;
        value |= constraint.value;
      }
      const qualified = constrainSnesRegisterValue(
        register,
        { known_mask, value },
        selected,
        mode,
      );
      return qualified.possible ? qualified.bits : null;
    },
    conditionOrigin,
  );
  if (stack.possible) {
    for (const {
      register,
      copy,
      mask,
      source_width,
    } of snesStackPointerCopyParts(stack.facts.stack_pointer_copies)) {
      const source = snesStackPointerCopyBits(
        snesStackPointerDomain(stack.facts, stack.context),
        source_width,
        copy.offset,
      );
      const projected = snesStackCopyIsSwapped(copy)
        ? {
            known_mask: swapSnesStackCopyWord(source.known_mask),
            value: swapSnesStackCopyWord(source.value),
          }
        : source;
      const origin = Math.max(
        copy.origin_state,
        stack.facts.sp_bits?.origin_state ?? 0,
        stack.facts.sp_domain?.origin_state ?? 0,
        conditionOrigin ?? 0,
      );
      for (const [position, raw] of rawValueBytes(
        stack.facts,
        register,
        stack.context,
      ).entries()) {
        const known_mask =
          ((projected.known_mask & mask) >>> (position * 8)) & 255;
        const value = ((projected.value & mask) >>> (position * 8)) & 255;
        if (((raw.value ^ value) & raw.known_mask & known_mask) !== 0)
          return { ...stack, possible: false };
        if ((known_mask & ~raw.known_mask) === 0) continue;
        writeRegisterBits(
          stack.facts,
          `${register}_${position === 0 ? "low" : "high"}`,
          { known_mask: raw.known_mask | known_mask, value: raw.value | value },
          origin,
          position,
        );
      }
    }
    stack.context = {
      ...stack.context,
      c: normalizeSnesRegisterBits(stack.facts, stack.context),
    };
  }
  return stack;
};

/** The finite register/mode/SP knowledge lattice closes without executing CPU or stack effects. */
export const snesValueContinuation = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  assumptionOrigin?: number,
): ReturnType<typeof snesValueContinuationStep> => {
  let current = { facts, context };
  for (;;) {
    const next = snesValueContinuationStep(
      current.facts,
      current.context,
      assumptionOrigin,
    );
    if (
      !next.possible ||
      (isDeepStrictEqual(next.facts, current.facts) &&
        isDeepStrictEqual(next.context, current.context))
    )
      return next;
    current = next;
  }
};
const writeRegisterBits = (
  facts: SnesFlowFacts,
  field: SnesRegisterByte,
  bits: SnesBits,
  state: number,
  byte: number,
): void => {
  if (field === "a_low" || field === "a_high" || field === "dbr") {
    const valueField = field === "dbr" ? "dbr_value" : field;
    facts[valueField] = snesBitsValue(bits);
    put(
      facts,
      field,
      facts[valueField] === null ? snesByteFacts(bits, state, byte) : null,
    );
  } else put(facts, field, snesByteFacts(bits, state, byte));
};

/** Meet an assumed X bit without retiring the byte identity or any live SP-copy relation. */
export const qualifySnesIndexBit = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  bit: number,
  value: boolean,
  state: number,
): ReturnType<typeof snesValueContinuation> => {
  if (!Number.isInteger(bit) || bit < 0 || bit > 15)
    return { possible: false, facts, context };
  const field = bit < 8 ? "x_low" : "x_high";
  const mask = 1 << (bit & 7);
  const selected = snesRegisterBits(facts, field, context);
  if ((selected.known_mask & mask) !== 0 && !!(selected.value & mask) !== value)
    return { possible: false, facts, context };
  const qualified = { ...facts };
  writeRegisterBits(
    qualified,
    field,
    {
      known_mask: selected.known_mask | mask,
      value: (selected.value & ~mask) | (value ? mask : 0),
    },
    state,
    bit >>> 3,
  );
  return snesValueContinuation(qualified, context, state);
};
export const setSnesRegisterBits = (
  facts: SnesFlowFacts,
  field: "a_low" | "a_high" | "dbr",
  bits: SnesBits,
  context: SnesCpuDecodeContext,
  state: number,
  byte: number,
): void => {
  retainSnesPredicateBits(facts, context, state);
  retireSnesRegisterValuePredicates(facts, [field]);
  invalidateSnesRegisterContinuity(facts, field);
  if (field !== "dbr") invalidateSnesAccumulatorCopy(facts, field === "a_high");
  writeRegisterBits(facts, field, bits, state, byte);
};

/** Preserve acquired value knowledge before a later instruction changes its flags. */
export const retainSnesPredicateBits = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  state: number,
): void => {
  if (
    facts.condition_value === null &&
    facts.condition_compare === null &&
    facts.condition_support === undefined &&
    facts.register_aliases === undefined &&
    facts.current_value_domains === undefined
  )
    return;
  const knowledge = registerKnowledge(facts, context);
  if (!knowledge.possible) return;
  for (const field of SNES_REGISTER_BYTES) {
    const raw = rawRegisterBits(facts, field, context),
      selected = knowledge.bytes[field];
    if (selected.known_mask !== raw.known_mask || selected.value !== raw.value)
      writeRegisterBits(
        facts,
        field,
        selected,
        state,
        field.endsWith("high") ? 1 : 0,
      );
  }
  normalizeSnesRegisterBits(facts, context);
};
const assignWordRegisterBits = (
  facts: SnesFlowFacts,
  register: "x" | "y" | "d",
  bytes: readonly SnesBits[],
  context: SnesCpuDecodeContext,
  state: number,
): void => {
  facts[`${register}_value`] = null;
  setSnesStackPointerCopy(facts, register, null, null);
  writeRegisterBits(
    facts,
    `${register}_low`,
    bytes[0] ?? snesValueBits(null),
    state,
    0,
  );
  writeRegisterBits(
    facts,
    `${register}_high`,
    register === "d" || context.x === false
      ? (bytes[1] ?? snesValueBits(null))
      : context.x === null
        ? snesCommonBits(snesValueBits(0), bytes[1] ?? snesValueBits(null))
        : snesValueBits(null),
    state,
    1,
  );
};
export const setSnesWordRegisterBits = (
  facts: SnesFlowFacts,
  register: "x" | "y" | "d",
  bytes: readonly SnesBits[],
  context: SnesCpuDecodeContext,
  state: number,
): void => {
  retainSnesPredicateBits(facts, context, state);
  retireSnesRegisterValuePredicates(facts, [
    `${register}_low`,
    `${register}_high`,
  ]);
  invalidateSnesRegisterContinuity(
    facts,
    `${register}_low`,
    `${register}_high`,
  );
  assignWordRegisterBits(facts, register, bytes, context, state);
};
export const normalizeSnesRegisterBits = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
): boolean | null => {
  const knowledge = registerKnowledge(facts, context);
  if (!knowledge.possible) return context.c;
  for (const register of ["x", "y", "d"] as const) {
    const field = `${register}_value` as const,
      width = register === "d" ? false : context.x;
    if (facts[field] === null) {
      const low = knowledge.bytes[`${register}_low`],
        high = knowledge.bytes[`${register}_high`];
      const lo = snesBitsValue(low),
        hi = snesBitsValue(high);
      if (
        lo !== null &&
        (width === true || (hi !== null && (width === false || hi === 0)))
      )
        facts[field] = lo | ((hi ?? 0) << 8);
    }
    if (facts[field] !== null) {
      put(facts, `${register}_low`, null);
      put(facts, `${register}_high`, null);
    } else if (width === true) put(facts, `${register}_high`, null);
  }
  for (const field of ["a_low", "a_high", "dbr"] as const) {
    const valueField = field === "dbr" ? "dbr_value" : field;
    const value = knowledge.bytes[field];
    if (facts[valueField] === null && value.known_mask === 255)
      facts[valueField] = value.value;
    if (facts[valueField] !== null) put(facts, field, null);
  }
  if (
    facts.register_byte_facts !== null &&
    Object.values(facts.register_byte_facts).every((byte) => byte === null)
  )
    facts.register_byte_facts = null;
  facts.condition_flags = knowledge.flags;
  assignSnesConditionSupport(facts, knowledge.support);
  const rawBytes = rawRegisterKnowledge(facts, context).bytes;
  normalizeSnesCurrentValueDomains(facts, rawBytes);
  const predicate = facts.condition_value;
  if (predicate !== null) {
    const normalized = normalizeSnesValuePredicate(
      (source) => snesValueSourceBits(rawBytes, source),
      predicate,
      facts.condition_flags,
    );
    if (normalized.possible) {
      facts.condition_value = normalized.predicate;
      facts.condition_flags = normalized.flags;
    }
  }
  const comparison = facts.condition_compare;
  if (comparison !== null)
    facts.condition_compare = normalizeSnesComparePredicate(
      snesValueSourceBits(rawBytes, comparison),
      comparison,
      { ...facts.condition_flags, carry: knowledge.carry },
    );
  return knowledge.carry;
};
/** Width effects keep low bits and only high bits common to all admitted modes. */
export const applySnesIndexWidth = (
  facts: SnesFlowFacts,
  before: SnesCpuDecodeContext,
  after: SnesCpuDecodeContext,
  state: number,
): void => {
  if (before.x === after.x) return;
  // Facts already belong to the new P; only the old byte layout precedes this effect.
  const qualification = { ...before, c: after.c };
  retainSnesPredicateBits(facts, qualification, state);
  for (const name of ["x", "y"] as const) {
    const highCopy = facts.stack_pointer_copies?.[`${name}_high`];
    const copy = narrowSnesStackPointerCopy(
      facts.stack_pointer_copies?.[name],
      after.x === false,
    );
    const low = snesRegisterBits(facts, `${name}_low`, qualification),
      high = snesRegisterBits(facts, `${name}_high`, qualification);
    // A width transition never writes the low byte. Only narrowing can clear a high byte.
    if (after.x !== false && !(high.known_mask === 255 && high.value === 0)) {
      retireSnesRegisterValuePredicates(facts, [`${name}_high`]);
      invalidateSnesRegisterContinuity(facts, `${name}_high`);
    }
    assignWordRegisterBits(facts, name, [low, high], after, state);
    setSnesStackPointerCopy(
      facts,
      name,
      copy,
      after.x === false ? (highCopy ?? null) : null,
    );
  }
};
