import type { GameplayAccess } from "./cartridgeGameplay.js";
import type {
  GameplayPlayGuideIndex,
  GameplayPlayGuideQuery,
} from "./gameplayPlayGuideTypes.js";
import {
  projectGameplayConditionDecision,
  type GameplayConditionDecision,
} from "./gameplayConditionDecision.js";
import type { GameplayInputRoleView } from "./gameplayInputRoleViews.js";
import { gameplayInputRoleViewMatches } from "./gameplayInputRoleViews.js";
import { projectGameplayConditionFormula } from "./gameplayConditionFormula.js";

type Formula = NonNullable<ReturnType<typeof projectGameplayConditionFormula>>;
type View = GameplayInputRoleView & {
  decision: GameplayConditionDecision | null;
};
type Query = GameplayPlayGuideQuery & {
  index: GameplayPlayGuideIndex;
  views: readonly View[];
};
export type GameplayInputConditionAnalysis = {
  formula: Formula;
  bytes: readonly {
    read: GameplayAccess;
    sensitivity: ReturnType<Formula["functions"]["sensitivity"]>;
  }[];
  views: readonly View[];
};
function originalDecision(view: View, query: Query) {
  const decision = view.decision;
  return gameplayInputRoleViewMatches(view, query) &&
    decision !== null &&
    query.index.rules.get(decision.rule.edge_ref) === decision.rule &&
    decision.rule.edge_ref === view.query.owner.condition_ref
    ? decision
    : null;
}

function originalInput(read: GameplayAccess, query: Query) {
  const input = query.index.inputs.get(read.source_ref);
  return (
    query.index.accesses.get(read.source_ref) === read &&
    read.kind === "read" &&
    read.purpose === "data" &&
    query.scope.has(read.point_id) &&
    input?.access_ref === read.source_ref &&
    input.point_id === read.point_id
  );
}

function hasScopedInput(query: Query) {
  for (const input of query.index.inputs.values())
    if (query.scope.has(input.point_id)) return true;
  return false;
}

/** One original condition owns its formula, independent of a containing RAM-effect view. */
export function gameplayInputConditionAnalyses(
  original: Query,
): readonly GameplayInputConditionAnalysis[] {
  if (!hasScopedInput(original)) return [];
  const allocation = original.allocation ?? original.labels.allocation;
  allocation?.reserve(
    768 +
      original.views.length * 256 +
      original.clues.conditional_rules.length * 192,
    "input-condition-analyses",
  );
  const result: GameplayInputConditionAnalysis[] = [],
    byRule = new Map<GameplayConditionDecision["rule"], View[]>(),
    query = { ...original, allocation };
  for (const view of original.views) {
    const decision = originalDecision(view, original);
    if (decision === null) continue;
    allocation?.reserve(192, "input-condition-analysis-view");
    const views = byRule.get(decision.rule) ?? [];
    views.push(view);
    byRule.set(decision.rule, views);
  }
  for (const rule of original.clues.conditional_rules) {
    const views = byRule.get(rule) ?? [],
      decision =
        views[0]?.decision ??
        projectGameplayConditionDecision({
          rule,
          index: original.index,
          scope: original.scope,
          labels: original.labels,
          allocation,
        });
    if (decision === null) continue;
    const formula = projectGameplayConditionFormula(decision, query);
    if (formula === null || formula.inputs.length === 0) continue;
    allocation?.reserve(
      384 + formula.inputs.length * 192,
      "input-condition-analysis-bytes",
    );
    const bytes: GameplayInputConditionAnalysis["bytes"][number][] = [];
    for (const read of formula.inputs) {
      if (!originalInput(read, original)) continue;
      bytes.push({
        read,
        sensitivity: formula.functions.sensitivity(formula.root, read),
      });
    }
    if (bytes.length === 0) continue;
    allocation?.reserve(256, "input-condition-analysis");
    result.push({ formula, bytes, views });
  }
  return result;
}
