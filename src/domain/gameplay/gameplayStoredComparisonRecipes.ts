import type { GameplayEffect } from "./cartridgeGameplay.js";
import type {
  GameplayStoredComparisonBinding as Binding,
  GameplayStoredComparisonQuery as Query,
} from "./gameplayStoredComparisonBindings.js";
import { gameplayStoredComparisonContext } from "./gameplayStoredComparisonBindings.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import {
  GameplayValueRecipeBuilder,
  type GameplayValueRecipeByte,
  type GameplayValueRecipeNode,
} from "./gameplayValueRecipes.js";

export type GameplayStoredComparisonRecipe = {
  binding: Binding;
  bindings: readonly Binding[];
  nodes: readonly GameplayValueRecipeNode[];
  left: readonly GameplayValueRecipeByte[];
  right: readonly GameplayValueRecipeByte[];
  source_refs: readonly string[];
};

function validPredicate(binding: Binding) {
  const { condition } = binding.rule,
    predicate = condition.predicate;
  if (
    predicate === null ||
    predicate.width_bits !== binding.comparison.width_bits
  )
    return false;
  if (predicate.kind === "wrapped-subtraction-sign")
    return condition.flag === "n" && predicate.is_set === condition.value;
  if (predicate.kind !== "comparison") return false;
  return condition.flag === "z"
    ? predicate.operator === (condition.value ? "eq" : "ne")
    : condition.flag === "c" &&
        predicate.operator ===
          (condition.value ? "unsigned-ge" : "unsigned-lt");
}

/** Render complete original comparison recipes; positive paths are not whole expressions. */
export function gameplayStoredComparisonRecipes(
  bindings: readonly Binding[],
  original: Query,
): readonly GameplayStoredComparisonRecipe[] {
  const query = gameplayStoredComparisonContext(original);
  query.allocation?.reserve(256 + bindings.length * 256, "draft-recipe-groups");
  const groups = new Map<GameplayEffect, Binding[]>();
  for (const binding of bindings) {
    if (!validPredicate(binding)) continue;
    const group = groups.get(binding.effect) ?? [];
    group.push(binding);
    groups.set(binding.effect, group);
  }
  const result: GameplayStoredComparisonRecipe[] = [];
  for (const group of groups.values()) {
    const binding = group[0]!;
    // Normal callers supply one rule. Never silently mix foreign comparison contexts.
    if (
      group.some(
        (item) =>
          item.comparison !== binding.comparison || item.rule !== binding.rule,
      )
    )
      continue;
    const builder = new GameplayValueRecipeBuilder(group, query),
      left = builder.tuple(binding.comparison.left),
      right = builder.tuple(binding.comparison.right);
    builder.fill();
    result.push({
      binding,
      bindings: group,
      nodes: builder.nodes,
      left,
      right,
      source_refs: gameplayReferences(
        query.allocation,
        "draft-recipe-proof",
        builder.references(),
      ),
    });
  }
  return result;
}
