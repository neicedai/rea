import { gameplayStoredComparisonRecipes } from "./gameplayStoredComparisonRecipes.js";
import {
  gameplayStoredComparisonContext,
  type GameplayStoredComparisonBinding,
  type GameplayStoredComparisonQuery,
} from "./gameplayStoredComparisonBindings.js";
import { gameplayConditionText } from "./gameplayConditionText.js";
import {
  gameplayStoredConditionSensitivity,
  type GameplayStoredConditionSensitivity,
} from "./gameplayStoredConditionSensitivity.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import {
  gameplayValueRecipeDefinitions,
  gameplayValueRecipeTupleText,
} from "./gameplayValueRecipeNarrative.js";

type Query = GameplayStoredComparisonQuery;
type Recipe = ReturnType<typeof gameplayStoredComparisonRecipes>[number];

function narrative(recipe: Recipe, query: Query) {
  const definitions = gameplayValueRecipeDefinitions(recipe, query, "式"),
    condition = gameplayConditionText(recipe.binding.rule.condition, {
      left: gameplayValueRecipeTupleText(recipe.left, recipe, query, "式"),
      right: gameplayValueRecipeTupleText(recipe.right, recipe, query, "式"),
      allocation: query.allocation,
    });
  return {
    recipe,
    sensitivity: gameplayStoredConditionSensitivity(recipe, query.allocation),
    text: gameplayText(
      query.allocation,
      "draft-stored-recipe-text",
    )`已存结果条件：原写入 ${recipe.binding.effect.point.id}；${gameplayJoin(query.allocation, "draft-stored-recipe-definition-list", definitions, "；")}。本出口条件：${condition}。以上为原数值配方，历史原已存字节不是 RAM 当前值；非 RAM 重载，目标原前值未知；不化简或重算，也不证明输入影响、必然执行或游戏结果。`,
    source_refs: recipe.source_refs,
  };
}

/** Render each flat definition once, preserving the original predicate and event-qualified atoms. */
export function gameplayStoredComparisonConditionNarratives(
  bindings: readonly GameplayStoredComparisonBinding[],
  original: Query,
): readonly {
  recipe: Recipe;
  sensitivity: GameplayStoredConditionSensitivity;
  text: string;
  source_refs: readonly string[];
}[] {
  const query = gameplayStoredComparisonContext(original),
    recipes = gameplayStoredComparisonRecipes(bindings, query);
  query.allocation?.reserve(
    128 + recipes.length * 128,
    "draft-stored-recipe-narratives",
  );
  return recipes.map((recipe) => narrative(recipe, query));
}
