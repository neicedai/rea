import type { SnesFlowFacts } from "./snesControlFlow.js";
import type { SnesCpuDecodeContext } from "./snesCpu.js";
import { snesWordBits } from "./snesByteBits.js";
import {
  qualifySnesIndexBit,
  snesRegisterBits,
  snesValueContinuation,
} from "./snesRegisterBits.js";

export const SNES_INDEX_VALUE_EDGES = [
  "index-bit-clear",
  "index-bit-set",
] as const;

/** Qualify physical X knowledge only after its effective byte/word layout is established. */
export const snesIndexValueBit = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
): number | null => {
  const high = snesRegisterBits(facts, "x_high", context);
  if (context.x === null && (high.known_mask !== 255 || high.value !== 0))
    return null;
  const bits = snesWordBits([snesRegisterBits(facts, "x_low", context), high]);
  for (let bit = 0; bit < 16; bit++)
    if ((bits.known_mask & (1 << bit)) === 0) return bit;
  return null;
};

/** A numeric hypothesis adds knowledge without writing X, P, SP, memory or saved identities. */
export const snesIndexValueContinuation = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  bit: number,
  kind: string,
  state: number,
): ReturnType<typeof snesValueContinuation> | null => {
  if (
    snesIndexValueBit(facts, context) !== bit ||
    !SNES_INDEX_VALUE_EDGES.some((edge) => edge === kind)
  )
    return null;
  return qualifySnesIndexBit(
    facts,
    context,
    bit,
    kind === "index-bit-set",
    state,
  );
};
