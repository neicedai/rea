import type { GameplayAccess } from "./cartridgeGameplay.js";
import type {
  GameplayExplanationEntry,
  GameplayExplanationEntryCondition,
  GameplayExplanationEntryQuery,
} from "./gameplayExplanationEntries.js";
import type { GameplayComparisonStateTransition } from "./gameplayComparisonStateTransition.js";
import type { GameplayStateUpdateRelation } from "./gameplayStateUpdateRelations.js";
import {
  gameplayStateUpdateFormula,
  type GameplayStateUpdateFormula,
} from "./gameplayStateUpdateFormula.js";
import type { GameplaySensitivityAssumption } from "./gameplaySensitivityArithmetic.js";
import { GameplayStateConditionBindings } from "./gameplayStateConditionBindings.js";
import { gameplayStateConditionTruth } from "./gameplayStateConditionTruth.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import type {
  GameplayStateConditionImageResult,
  GameplayStateConditionImageSet,
} from "./gameplayStateConditionImages.js";

export type GameplayStateConditionChangeReason =
  GameplayStateUpdateRelation["reasons"][number];
export type GameplayStateConditionChangeWitness = {
  before_value: number;
  after_value: number;
  parameters: readonly { access: GameplayAccess; value: number }[];
};
export type GameplayStateConditionChangeBeforeValues = Omit<
  GameplayStateConditionImageResult<never, GameplayStateConditionChangeReason>,
  "cases"
>;
export type GameplayStateConditionCaseBeforeValues = {
  possible: GameplayStateConditionImageSet<GameplayStateConditionChangeReason>;
  guaranteed: GameplayStateConditionImageSet<GameplayStateConditionChangeReason>;
  ambiguity: {
    before_value: number;
    matching: GameplayStateConditionChangeWitness;
    alternative: GameplayStateConditionChangeWitness;
  } | null;
  reasons: readonly GameplayStateConditionChangeReason[];
};
export type GameplayStateConditionChangeCase = {
  before_satisfies: boolean;
  after_satisfies: boolean;
  root: number;
  status: "impossible" | "always" | "conditional" | "unknown";
  reasons: readonly GameplayStateConditionChangeReason[];
  witness: GameplayStateConditionChangeWitness | null;
  before_values: GameplayStateConditionCaseBeforeValues;
};
export type GameplayStateConditionChange = {
  context: GameplayExplanationEntry["context"];
  entry: GameplayExplanationEntry;
  condition: Extract<GameplayExplanationEntryCondition, { kind: "flow-card" }>;
  rule: GameplayExplanationEntryCondition["rule"];
  relation: GameplayStateUpdateRelation;
  transition: GameplayComparisonStateTransition;
  formula: GameplayStateUpdateFormula;
  domain: GameplayStateUpdateRelation["domain"];
  assumptions: readonly GameplaySensitivityAssumption[];
  reasons: readonly GameplayStateConditionChangeReason[];
  before: readonly number[];
  after: readonly number[];
  before_root: number;
  after_root: number;
  before_values: GameplayStateConditionChangeBeforeValues;
  cases: readonly GameplayStateConditionChangeCase[];
  source_refs: readonly string[];
};

function originalEntry(
  entry: GameplayExplanationEntry,
  query: GameplayExplanationEntryQuery,
) {
  const allocation = query.allocation ?? query.labels.allocation,
    effect = entry.event.effect;
  allocation?.reserve(
    128 + effect.point.id.length * 2,
    "state-condition-effect",
  );
  return (
    entry.context.index === query.index &&
    entry.context.scope === query.scope &&
    entry.context.labels === query.labels &&
    entry.change.relations === entry.event.relations &&
    entry.change.before === entry.event.before &&
    entry.change.update === entry.event.update &&
    query.behaviors.events.includes(entry.event) &&
    query.behaviors.context.index === query.index &&
    query.behaviors.context.scope === query.scope &&
    query.behaviors.context.labels === query.labels &&
    query.behaviors.context.control_target_frontiers ===
      query.clues.control_target_frontiers &&
    query.clues.source !== undefined &&
    query.clues.source === query.index.source &&
    query.index.effects.get(gameplayEffectId(effect.point.id)) === effect &&
    query.clues.state_changes.includes(effect) &&
    query.scope.has(effect.point.id)
  );
}

function appendRelation(
  owner: {
    query: GameplayExplanationEntryQuery;
    bindings: GameplayStateConditionBindings;
  },
  entry: GameplayExplanationEntry,
  formula: GameplayStateUpdateFormula,
  result: GameplayStateConditionChange[],
) {
  const { query, bindings } = owner;
  const allocation = query.allocation ?? query.labels.allocation;
  for (const condition of entry.conditions) {
    if (condition.kind !== "flow-card") continue;
    for (const transition of condition.route.exit.substitutions) {
      const binding = bindings.bind(entry, condition, transition, formula);
      if (binding === null) continue;
      allocation?.reserve(1536, "state-condition-change");
      const truth = gameplayStateConditionTruth(binding, formula, allocation);
      result.push({
        context: entry.context,
        entry,
        condition,
        rule: condition.rule,
        relation: formula.relation,
        transition,
        formula,
        domain: formula.domain,
        assumptions: formula.assumptions,
        ...truth,
        source_refs: gameplayReferences(
          allocation,
          "state-condition-proof",
          formula.source_refs,
          transition.source_refs,
          condition.source_refs,
          binding.state.source_refs,
        ),
      });
    }
  }
}

/** Substitute both historical target vectors into one retained later RAM predicate. */
export function projectGameplayStateConditionChanges(
  query: GameplayExplanationEntryQuery,
  entries: readonly GameplayExplanationEntry[],
): readonly GameplayStateConditionChange[] {
  const allocation = query.allocation ?? query.labels.allocation;
  allocation?.reserve(512 + entries.length * 128, "state-condition-changes");
  const result: GameplayStateConditionChange[] = [],
    seen = new Set<GameplayExplanationEntry>(),
    bindings = new GameplayStateConditionBindings(query),
    owner = { query, bindings };
  for (const entry of entries) {
    if (seen.has(entry) || !originalEntry(entry, query)) continue;
    allocation?.reserve(256, "state-condition-entry");
    seen.add(entry);
    for (const relation of entry.event.relations) {
      const formula = gameplayStateUpdateFormula(relation, query);
      if (formula === null) continue;
      appendRelation(owner, entry, formula, result);
    }
  }
  return result;
}
