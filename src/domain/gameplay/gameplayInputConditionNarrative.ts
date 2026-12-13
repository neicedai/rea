import type { GameplayStatement } from "./gameplayExplanation.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

/** Source-byte coordinates and their already admitted, context-specific proof. */
export type GameplayInputUse = {
  access_ref: string;
  mask: number | null;
  source_refs: readonly string[];
  mechanic_node_ids: readonly string[];
};

export function gameplayInputUse(
  input: Pick<GameplayInputUse, "access_ref" | "mask">,
  proof: Pick<GameplayStatement, "source_refs" | "mechanic_node_ids">,
  allocation?: GameplayAllocation,
): GameplayInputUse {
  allocation?.reserve(256, "draft-input-use");
  return {
    ...input,
    source_refs: proof.source_refs,
    mechanic_node_ids: proof.mechanic_node_ids,
  };
}

/** Both texts describe one already admitted actual read under its original rule. */
export type GameplayInputConditionNarrative = {
  edge_ref: string;
  statement: GameplayStatement;
  summary: GameplayStatement;
  input_refs: string[];
  input_uses: readonly GameplayInputUse[];
  read_ref: string;
};

export type GameplayInputConditionIndex = ReadonlyMap<
  string,
  ReadonlyMap<string, readonly GameplayInputConditionNarrative[]>
>;

export function indexGameplayInputConditionNarratives(
  narratives: readonly GameplayInputConditionNarrative[],
  allocation?: GameplayAllocation,
): GameplayInputConditionIndex {
  allocation?.reserve(
    128 + narratives.length * 320,
    "draft-input-condition-index",
  );
  const rules = new Map<
    string,
    Map<string, GameplayInputConditionNarrative[]>
  >();
  for (const narrative of narratives) {
    const reads =
      rules.get(narrative.edge_ref) ??
      new Map<string, GameplayInputConditionNarrative[]>();
    const group = reads.get(narrative.read_ref) ?? [];
    group.push(narrative);
    reads.set(narrative.read_ref, group);
    rules.set(narrative.edge_ref, reads);
  }
  return rules;
}
