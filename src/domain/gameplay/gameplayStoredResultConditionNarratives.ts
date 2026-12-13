import type { GameplayPlayGuideQuery } from "./gameplayPlayGuideTypes.js";
import type {
  GameplayGameInput,
  GameplayStatement,
} from "./gameplayExplanation.js";
import type { PendingGameplayRuleSummary } from "./gameplayRuleSummaries.js";
import { buildGameplayRuleSummary } from "./gameplayRuleSummaries.js";
import { indexGameplayPlayGuideFacts } from "./gameplayPlayGuideFacts.js";
import { gameplayScopedStoredComparisonBindings } from "./gameplayStoredComparisonBindings.js";
import { machineStatement } from "./gameplayMachineStatements.js";
import { gameplayComparisonId } from "./gameplayValueProvenanceGraph.js";
import { gameplayConditionText } from "./gameplayConditionText.js";
import { gameplayText } from "./gameplayAllocationCollections.js";
import { gameplayReferences } from "./gameplayAllocation.js";

type Query = GameplayPlayGuideQuery & {
  outcome_supports: ReadonlyMap<string, GameplayStatement>;
};

/** Append only missing exact condition contexts; existing owners retain their original membership. */
export function gameplayStoredResultConditionNarratives(original: Query): {
  statements: GameplayStatement[];
  summaries: PendingGameplayRuleSummary[];
} {
  const allocation = original.allocation ?? original.labels.allocation;
  allocation?.reserve(256, "draft-stored-result-condition-context");
  const query = {
      ...original,
      allocation,
      labels:
        original.labels.allocation === allocation
          ? original.labels
          : { ...original.labels, allocation },
    },
    statements: GameplayStatement[] = [],
    summaries: PendingGameplayRuleSummary[] = [];
  if (
    (query.clues.comparison_stored_results?.length ?? 0) +
      (query.clues.comparison_stored_dependencies?.length ?? 0) ===
    0
  )
    return { statements, summaries };
  const index = indexGameplayPlayGuideFacts(query);
  allocation?.reserve(
    256 + query.owners.length * 256,
    "draft-stored-result-condition-owners",
  );
  const existing = new Set(
    query.owners
      .filter((owner) => owner.relation === "condition")
      .map((owner) => owner.condition_ref),
  );
  const scoped = {
    index,
    scope: query.scope,
    labels: query.labels,
    allocation,
  };
  for (const rule of query.clues.conditional_rules) {
    if (existing.has(rule.edge_ref)) continue;
    const binding = gameplayScopedStoredComparisonBindings(rule, scoped)[0];
    if (binding === undefined) continue;
    allocation?.reserve(512, "draft-stored-result-condition-support");
    const base = machineStatement(
        { ...rule, effects: [] },
        query.labels,
        index.accesses,
      ),
      support: GameplayStatement = {
        ...base,
        text: gameplayText(
          allocation,
          "draft-stored-result-condition-text",
        )`原 ${binding.comparison.width_bits} 位 ${binding.comparison.operator} 的当前出口条件：${gameplayConditionText(rule.condition)}。`,
        source_refs: gameplayReferences(
          allocation,
          "draft-stored-result-condition-proof",
          base.source_refs,
          binding.comparison.source_refs,
          binding.condition.source_refs,
        ),
        mechanic_node_ids: gameplayReferences(
          allocation,
          "draft-stored-result-condition-nodes",
          base.mechanic_node_ids,
          [gameplayComparisonId(binding.comparison.id, allocation)],
        ),
      };
    const outcomes: GameplayGameInput["outcomes"] = [];
    for (const outcome of query.game?.outcomes ?? [])
      if (outcome.edge_ref === rule.edge_ref) {
        allocation?.reserve(64, "draft-stored-result-condition-outcome");
        outcomes.push(outcome);
      }
    const summary = buildGameplayRuleSummary({
      rule,
      relation: "condition",
      qualification: null,
      labels: query.labels,
      scope: query.scope,
      accesses: index.accesses,
      support,
      inputs: [],
      input_refs: [],
      guards: [],
      changes: [],
      outcomes,
      outcome_supports: query.outcome_supports,
      boundaries: [
        "本卡片仅提供原比较出口上下文；已存结果关系由独立证书限定，不增加状态变化，不表示 RAM 重载、目标旧值或输入的充分性。",
      ],
    });
    allocation?.reserve(192, "draft-stored-result-condition-append");
    statements.push(support);
    summaries.push(summary);
    existing.add(rule.edge_ref);
  }
  return { statements, summaries };
}
