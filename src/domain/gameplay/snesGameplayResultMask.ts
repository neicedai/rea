import type { SnesFlowFacts } from "../snesControlFlow.js";
import type { GameplayCondition } from "./cartridgeGameplay.js";
import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import { snesRegisterConditionTarget } from "../snesConditionFlags.js";
import { snesValueSourceFields } from "../snesValueSource.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import type { SnesGameplayInputTrace } from "./snesGameplayInput.js";
import {
  snesGameplayInputReferenceValues,
  type SnesGameplayInputState,
  type SnesGameplayInputProof,
} from "./snesGameplayInputValue.js";

type ResultMask = {
  readonly mask?: number;
  readonly source_refs: readonly string[];
};
const unknownMask: ResultMask = { source_refs: [] };

/** Refine ordinary result-zero only with bit expressions at its actual producer.
 * Opaque bits remain possible ones; current carrier aliases and numeric values
 * never supply the mask. The original producer coordinates survive later XBA. */
export function snesGameplayResultMask(query: {
  graph: SnesCodeDiscovery;
  state: SnesGameplayInputState;
  relation: { origin_state: number; width: boolean; operation_width?: 8 };
  inputs: SnesGameplayInputTrace;
  flag: GameplayCondition["flag"];
  zero: NonNullable<SnesFlowFacts["condition_value"]>["zero"];
}): ResultMask {
  if (query.flag !== "z" || query.zero === null || "kind" in query.zero)
    return unknownMask;
  const producer = query.graph.states[query.relation.origin_state];
  if (
    producer?.status !== "decoded" ||
    !query.inputs.localOwner(query.state, producer)
  )
    return unknownMask;
  const target = snesRegisterConditionTarget(producer.instruction),
    width = query.relation.width ? 8 : 16;
  if (
    target === null ||
    target.width !== query.relation.width ||
    (query.relation.operation_width !== undefined &&
      query.relation.operation_width !== width)
  )
    return unknownMask;
  query.inputs.allocation?.reserve(256, "snes-result-mask-proof-roots");
  const proofs: SnesGameplayInputProof[] = [];
  let mask = 0;
  for (const [position, field] of snesValueSourceFields(target).entries()) {
    if (field === null) return unknownMask;
    const byte = query.inputs.byte({ state: producer, field, after: true });
    for (const [bit, value] of byte.bits.entries())
      if (!query.inputs.expressions.isZero(value.expression))
        mask |= 1 << (position * 8 + bit);
    proofs.push(byte.proof);
  }
  if (mask === (query.relation.width ? 255 : 65535)) return unknownMask;
  return {
    mask,
    source_refs: gameplayReferences(
      query.inputs.allocation,
      "snes-result-mask-proof",
      snesGameplayInputReferenceValues(query.inputs.allocation, ...proofs),
    ),
  };
}
