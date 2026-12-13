import type { GameplayGameInput } from "./gameplayExplanation.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

/** Keep caller candidates in original edge/order; their owners still admit each interpretation. */
export function gameplayOutcomeIndex(
  game: GameplayGameInput | undefined,
  allocation?: GameplayAllocation,
) {
  allocation?.reserve(
    256 + (game?.outcomes.length ?? 0) * 256,
    "gameplay-outcome-index",
  );
  const result = new Map<string, GameplayGameInput["outcomes"][number][]>();
  for (const outcome of game?.outcomes ?? []) {
    const group = result.get(outcome.edge_ref) ?? [];
    group.push(outcome);
    result.set(outcome.edge_ref, group);
  }
  return result;
}
