import type { GameplayStateUseClue } from "./gameplayStateUseClues.js";
import type { GameplayInputStateUse } from "./gameplayInputStateUses.js";
import type { GameplayInputConditionPattern } from "./gameplayInputConditionPatterns.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayStateConditionChangeReadingQuery } from "./gameplayStateConditionChangeText.js";

type Query = GameplayStateConditionChangeReadingQuery & {
  state_use_clues?: readonly GameplayStateUseClue[] | undefined;
  input_state_uses?: readonly GameplayInputStateUse[] | undefined;
  input_condition_patterns?:
    | readonly GameplayInputConditionPattern[]
    | undefined;
};

function grouped<T, K>(
  values: readonly T[] | undefined,
  owner: (value: T) => K,
  allocation: GameplayAllocation | undefined,
  phase: string,
): Map<K, T[]> {
  allocation?.reserve(256 + (values?.length ?? 0) * 256, phase);
  const result = new Map<K, T[]>();
  for (const value of values ?? []) {
    const key = owner(value),
      group = result.get(key) ?? [];
    group.push(value);
    result.set(key, group);
  }
  return result;
}

/** Index private reading products by their original owners, without attaching them back to facts. */
export function gameplayExplanationEntryIndexes(
  query: Query,
  allocation: GameplayAllocation | undefined,
) {
  const state_use_index = grouped(
      query.state_use_clues,
      (clue) => clue.entry,
      allocation,
      "explanation-state-use-index",
    ),
    input_state_use_index = grouped(
      query.input_state_uses,
      (effect) => effect.use,
      allocation,
      "explanation-input-state-use-index",
    );
  allocation?.reserve(
    256 + (query.input_condition_patterns?.length ?? 0) * 256,
    "explanation-input-pattern-index",
  );
  const input_pattern_index = new Map<
    GameplayInputConditionPattern["rule"],
    GameplayInputConditionPattern
  >();
  for (const pattern of query.input_condition_patterns ?? []) {
    if (input_pattern_index.has(pattern.rule))
      throw new TypeError("Duplicate original input condition pattern");
    input_pattern_index.set(pattern.rule, pattern);
  }
  const state_condition_change_index = grouped(
    query.state_condition_changes,
    (change) => change.entry,
    allocation,
    "explanation-state-condition-change-index",
  );
  return {
    state_use_index,
    input_state_use_index,
    input_pattern_index,
    state_condition_change_index,
  };
}
