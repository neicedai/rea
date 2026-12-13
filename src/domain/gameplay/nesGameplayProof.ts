import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";

export type NesGameplayProof = {
  refs: readonly string[];
  parents: readonly NesGameplayProof[];
};
type RefProof = NesGameplayProof;
export const nesGameplayProof = (
  refs: readonly string[],
  parents: readonly RefProof[] = [],
): RefProof => ({ refs, parents });
/** Shared immutable proof tails stay linear in examined local analyses. */
function* proofReferences(
  proofs: readonly RefProof[],
  allocation?: GameplayAllocation,
): Generator<string> {
  const seen = new Set<RefProof>();
  allocation?.reserve(128 + proofs.length * 128, "nes-discovery-proof");
  const pending = proofs.map((value) => ({ value, expanded: false })).reverse();
  while (pending.length > 0) {
    const item = pending.pop()!;
    if (item.expanded) {
      yield* item.value.refs;
    } else if (!seen.has(item.value)) {
      allocation?.reserve(128, "nes-discovery-proof");
      seen.add(item.value);
      pending.push({ value: item.value, expanded: true });
      for (let index = item.value.parents.length - 1; index >= 0; index--) {
        allocation?.reserve(128, "nes-discovery-proof");
        pending.push({ value: item.value.parents[index]!, expanded: false });
      }
    }
  }
}
export function nesGameplayProofReferences(
  proofs: readonly RefProof[],
  allocation?: GameplayAllocation,
): string[] {
  return gameplayReferences(
    allocation,
    "nes-discovery-proof",
    proofReferences(proofs, allocation),
  );
}
