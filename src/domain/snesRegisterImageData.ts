import type { SnesFlowFacts } from "./snesControlFlow.js";
import type { SnesCpuDecodeContext } from "./snesCpu.js";
import type { SnesBits } from "./snesByteBits.js";
import type { SnesConditionFlags } from "./snesConditionFlags.js";
import type { SnesRegisterImageProjection } from "./snesCurrentValueDomains.js";
import {
  snesCurrentFlagSupportMask,
  snesFlagSupportImage,
  constrainSnesConditionSupport,
  type SnesFlagTransition,
} from "./snesConditionSupport.js";
import {
  snesValueDomainBits,
  type SnesValueDomain,
} from "./snesValueDomain.js";

/** Actual producer facts and projection operations, never serialized history. */
export type SnesRegisterResultImage = {
  register: "a" | "x" | "y";
  narrow: boolean;
  input_domain: SnesValueDomain;
  output_domain: SnesValueDomain;
  bits: [SnesBits, SnesBits];
  carry: boolean | null;
  conditions: SnesConditionFlags;
  flag_transition: SnesFlagTransition;
  projection: SnesRegisterImageProjection;
};

export const finishSnesRegisterImage = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  image: Pick<
    SnesRegisterResultImage,
    "register" | "narrow" | "input_domain" | "output_domain" | "projection"
  >,
  transition: SnesFlagTransition,
  written: 6 | 7,
): SnesRegisterResultImage => {
  const knowledge = snesValueDomainBits(image.output_domain),
    output = knowledge.possible ? knowledge.bits : { known_mask: 0, value: 0 },
    support = snesFlagSupportImage(
      snesCurrentFlagSupportMask(facts, context.c),
      written,
      transition,
    ),
    closed = constrainSnesConditionSupport(
      { origin_state: 0, allowed_mask: support },
      {
        ...facts.condition_flags,
        negative: null,
        zero: null,
        carry: written === 6 ? context.c : null,
      },
    );
  return {
    ...image,
    bits: [
      { known_mask: output.known_mask & 255, value: output.value & 255 },
      {
        known_mask: (output.known_mask >>> 8) & 255,
        value: (output.value >>> 8) & 255,
      },
    ],
    carry: written === 6 ? context.c : closed.possible ? closed.carry : null,
    conditions: {
      negative: closed.possible ? closed.flags.negative : null,
      zero: closed.possible ? closed.flags.zero : null,
      overflow: facts.condition_flags.overflow,
    },
    flag_transition: transition,
  };
};
