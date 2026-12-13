import type { SnesFlowFacts } from "./snesControlFlow.js";
import type { SnesCpuDecodeContext } from "./snesCpu.js";
import type {
  SnesBits,
  SnesArithmeticEndpointPartition,
} from "./snesByteBits.js";
import type { SnesConditionFlags } from "./snesConditionFlags.js";
import {
  snesCurrentFlagSupportMask,
  snesFlagSupportImage,
  constrainSnesConditionSupport,
  type SnesFlagTransition,
} from "./snesConditionSupport.js";
import {
  prepareSnesRegisterInput,
  snesRegisterInputRows,
} from "./snesRegisterInput.js";
import {
  snesValueDomainFromBits,
  snesValueDomainKey,
  snesProjectValueDomainByte,
} from "./snesValueDomain.js";
import { snesCompareValueDomain } from "./snesValueDomainCompare.js";

/** Compare flags belong to this instruction even after all value carriers die.
 * Qualify one actual LHS domain per old-P row, share physical RHS classes,
 * and preserve that row's V. Comparisons use binary subtraction with carry set
 * internally, independently of incoming C and decimal mode.
 */
export const snesRegisterCompareFlags = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  spec: {
    register: "a" | "x" | "y";
    narrow: boolean;
    operand: SnesBits;
    partition?: SnesArithmeticEndpointPartition;
  },
): {
  carry: boolean | null;
  conditions: SnesConditionFlags;
  flag_support: number;
  flag_transition: SnesFlagTransition;
} | null => {
  const prepared = prepareSnesRegisterInput(
    facts,
    context,
    spec.register,
    spec.narrow,
  );
  // Independent cubes already use the bit producer. Finite current factors or
  // surviving historical input tests need their joint old-P qualification.
  if (
    !prepared.relatedInput &&
    !prepared.comparisonInput &&
    snesValueDomainKey(prepared.domain) ===
      snesValueDomainKey(snesValueDomainFromBits(16, prepared.bits))
  )
    return null;
  const transition = Array<number>(16).fill(0),
    images = new Map<string, number>(),
    previous = snesCurrentFlagSupportMask(facts, context.c);
  for (const { row, domain } of snesRegisterInputRows(
    prepared,
    facts,
    context,
  )) {
    const input = spec.narrow ? snesProjectValueDomainByte(domain, 0) : domain,
      key = snesValueDomainKey(input);
    let support = images.get(key);
    if (support === undefined) {
      support = snesCompareValueDomain(input, spec.operand, spec.partition, {
        carry: null,
        zero: null,
        negative: null,
      }).support;
      images.set(key, support);
    }
    transition[row] = (row & 8) === 0 ? support : support << 8;
  }
  const support = snesFlagSupportImage(previous, 7, transition),
    closed = constrainSnesConditionSupport(
      { origin_state: 0, allowed_mask: support },
      { ...facts.condition_flags, negative: null, zero: null, carry: null },
    );
  return {
    carry: closed.possible ? closed.carry : null,
    conditions: {
      negative: closed.possible ? closed.flags.negative : null,
      zero: closed.possible ? closed.flags.zero : null,
      overflow: facts.condition_flags.overflow,
    },
    flag_support: support,
    flag_transition: transition,
  };
};
