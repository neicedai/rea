import type {
  CartridgeGameplayReport,
  GameplayEffect,
} from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayValueCondition } from "./gameplayValueProvenance.js";

type Rule = CartridgeGameplayReport["conditional_rules"][number];

/** Only original owners of described effects or tested flags seed path-order context. */
export function gameplayRuleSummaryContextRules(
  query: {
    rule: Rule;
    guards: readonly Rule[];
    changes: readonly GameplayEffect[];
    value_conditions?: readonly GameplayValueCondition[];
  },
  allocation?: GameplayAllocation,
): Rule[] {
  allocation?.reserve(
    256 + (query.changes.length + query.guards.length + 1) * 128,
    "draft-rule-summary-context-owners",
  );
  const effects = new Set(query.changes.map((change) => change.point.id)),
    seen = new Set<string>(),
    result: Rule[] = [];
  for (const rule of [query.rule, ...query.guards])
    if (
      !seen.has(rule.edge_ref) &&
      (rule.effects.some((effect) => effects.has(effect.point.id)) ||
        (rule === query.rule &&
          query.value_conditions?.some(
            (condition) =>
              condition.point_id === rule.branch.id &&
              condition.flag === rule.condition.flag,
          )))
    ) {
      seen.add(rule.edge_ref);
      result.push(rule);
    }
  return result;
}
