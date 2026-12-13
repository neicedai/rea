import type { SnesFlowFacts } from "./snesControlFlow.js";
import type { SnesCpuDecodeContext } from "./snesCpu.js";
import {
  snesAddBits,
  snesCommonBits,
  type SnesBits,
  type SnesArithmeticEndpointPartition,
  type SnesQualifiedArithmeticResult,
} from "./snesByteBits.js";
import { constrainSnesConditionSupport } from "./snesConditionSupport.js";
import {
  prepareSnesRegisterInput,
  snesRegisterInputRows,
} from "./snesRegisterInput.js";
import {
  snesValueDomainFromBits,
  snesValueDomainKey,
  snesValueDomainBits,
  snesProjectValueDomainByte,
} from "./snesValueDomain.js";

/** Feed the existing arithmetic engine one admitted physical input/P row.
 * C is consumed from that same row; ADC/SBC replace all C/N/Z/V together.
 * Result bits and flag support use the same finite inputs, without retaining
 * an arithmetic output domain or creating value/frame identity.
 */
export const snesRegisterArithmeticResult = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  spec: {
    narrow: boolean;
    operand: SnesBits;
    subtract: boolean;
    decimal: boolean;
    partition?: SnesArithmeticEndpointPartition;
  },
): SnesQualifiedArithmeticResult | null => {
  const prepared = prepareSnesRegisterInput(facts, context, "a", spec.narrow);
  if (
    !prepared.relatedInput &&
    !prepared.comparisonInput &&
    snesValueDomainKey(prepared.domain) ===
      snesValueDomainKey(snesValueDomainFromBits(16, prepared.bits))
  )
    return null;
  const transition = Array<number>(16).fill(0),
    images = new Map<string, SnesQualifiedArithmeticResult>();
  let bits: SnesBits | undefined,
    support = 0;
  for (const { row, domain } of snesRegisterInputRows(
    prepared,
    facts,
    context,
  )) {
    const input = spec.narrow ? snesProjectValueDomainByte(domain, 0) : domain,
      knowledge = snesValueDomainBits(input);
    if (!knowledge.possible) continue;
    const key = `${snesValueDomainKey(input)}:${row & 1}`;
    let image = images.get(key);
    if (image === undefined) {
      image = snesAddBits(
        knowledge.bits,
        spec.operand,
        (row & 1) !== 0,
        spec.subtract,
        spec.narrow ? 8 : 16,
        {
          ...(spec.decimal ? { decimal: true as const } : {}),
          input: {
            tests: {
              known: { known_mask: 0, value: 0 },
              negative_mask: 0,
              negative_values: 3,
              zero: null,
            },
            previous_mask: 1 << row,
            carry_source: "old",
            ...(snesValueDomainKey(input) ===
            snesValueDomainKey(
              snesValueDomainFromBits(input.width, knowledge.bits),
            )
              ? {}
              : { value_domain: input }),
            ...(spec.partition === undefined
              ? {}
              : {
                  endpoint_partition: spec.partition,
                }),
          },
        },
      );
      images.set(key, image);
    }
    transition[row] = image.flag_support;
    support |= image.flag_support;
    if (image.flag_support !== 0)
      bits = bits === undefined ? image.bits : snesCommonBits(bits, image.bits);
  }
  const closed = constrainSnesConditionSupport(
    { origin_state: 0, allowed_mask: support },
    { negative: null, zero: null, overflow: null, carry: null },
  );
  return {
    bits: bits ?? { known_mask: 0, value: 0 },
    flag_support: support,
    flag_transition: transition,
    carry: closed.possible ? closed.carry : null,
    conditions: closed.possible
      ? closed.flags
      : {
          negative: null,
          zero: null,
          overflow: null,
        },
  };
};
