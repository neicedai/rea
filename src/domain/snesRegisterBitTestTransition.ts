import type { SnesFlowFacts } from "./snesControlFlow.js";
import type { SnesCpuDecodeContext } from "./snesCpu.js";
import type {
  SnesBits,
  SnesArithmeticEndpointPartition,
} from "./snesByteBits.js";
import type { SnesFlagTransition } from "./snesConditionSupport.js";
import {
  prepareSnesRegisterInput,
  snesRegisterInputRows,
} from "./snesRegisterInput.js";
import {
  snesValueDomainFromBits,
  snesValueDomainKey,
} from "./snesValueDomain.js";
import { snesLogicalValueDomain } from "./snesValueDomainLogical.js";

/** BIT-family Z tests original A and the actual operand before writeback.
 * Memory BIT takes N/V from those same operand assignments; immediate BIT,
 * TSB and TRB preserve the qualified old N/V. C is always preserved.
 * The table grants no register, RAM writer or saved-frame identity.
 */
export const snesRegisterBitTestTransition = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  spec: {
    narrow: boolean;
    operand: SnesBits;
    partition?: SnesArithmeticEndpointPartition;
    preserve_nv: boolean;
  },
): SnesFlagTransition | null => {
  const prepared = prepareSnesRegisterInput(facts, context, "a", spec.narrow);
  if (
    !prepared.relatedInput &&
    !prepared.comparisonInput &&
    snesValueDomainKey(prepared.domain) ===
      snesValueDomainKey(snesValueDomainFromBits(16, prepared.bits))
  )
    return null;
  const transition = Array<number>(16).fill(0),
    images = new Map<string, number>(),
    sign = spec.narrow ? 128 : 32768,
    overflow = sign >>> 1,
    guards: { operand: SnesBits; flags: number }[] = [],
    known_mask = spec.operand.known_mask & 65535,
    value = spec.operand.value & known_mask;
  // Two actual operand bits own memory BIT's N/V. Enumerate their admitted
  // combinations and meet each with the same AND input, never independent Z.
  for (let guard = 0; guard < (spec.preserve_nv ? 1 : 4); guard++) {
    const mask = spec.preserve_nv ? 0 : sign | overflow,
      selected =
        ((guard & 1) !== 0 ? sign : 0) | ((guard & 2) !== 0 ? overflow : 0);
    if (((value ^ selected) & known_mask & mask) !== 0) continue;
    guards.push({
      operand: {
        known_mask: known_mask | mask,
        value: (value & ~mask) | selected,
      },
      flags: ((guard & 1) !== 0 ? 4 : 0) | ((guard & 2) !== 0 ? 8 : 0),
    });
  }
  for (const { row, domain } of snesRegisterInputRows(
    prepared,
    facts,
    context,
  )) {
    const inputKey = snesValueDomainKey(domain);
    for (const guard of guards) {
      const key = `${inputKey}:${guard.flags}`;
      let nz = images.get(key);
      if (nz === undefined) {
        nz = snesLogicalValueDomain(domain, {
          operation: "AND",
          count: spec.narrow ? 8 : 16,
          operand: guard.operand,
          ...(spec.partition === undefined
            ? {}
            : { partition: spec.partition }),
        }).nz_support;
        images.set(key, nz);
      }
      for (let fresh = 0; fresh < 4; fresh++)
        if ((nz & (1 << fresh)) !== 0)
          transition[row]! |=
            1 <<
            ((row & (spec.preserve_nv ? 13 : 1)) |
              (spec.preserve_nv ? 0 : guard.flags) |
              ((fresh & 1) !== 0 ? 2 : 0));
    }
  }
  return transition;
};
