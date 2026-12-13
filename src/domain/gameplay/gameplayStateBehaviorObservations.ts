import type { CartridgeGameplayReport } from "./cartridgeGameplay.js";
import type {
  GameplayPlayGuideIndex,
  GameplayPlayGuideQuery,
} from "./gameplayPlayGuideTypes.js";
import type { GameplayExitActionView } from "./gameplayExitActionCards.js";
import type { GameplayInputConditionAnalysis } from "./gameplayInputConditionAnalysis.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import { gameplayOutcomeIndex } from "./gameplayOutcomeIndex.js";
import {
  projectGameplayConditionDecision,
  type GameplayConditionDecision,
} from "./gameplayConditionDecision.js";
import type {
  GameplayStateBehaviorSources,
  GameplayStateBehaviorSource,
} from "./gameplayStateBehaviorSources.js";

type Rule = CartridgeGameplayReport["conditional_rules"][number];
export type GameplayStateBehaviorView = Pick<
  GameplayExitActionView,
  "query" | "position" | "consequences" | "decision"
>;
export type GameplayStateBehaviorObservation = {
  rule: Rule;
  decision: GameplayConditionDecision | null;
  source: GameplayStateBehaviorSource;
  views: readonly GameplayStateBehaviorView[];
  candidates: readonly GameplayGameInput["outcomes"][number][];
};
type Query = GameplayPlayGuideQuery & {
  index: GameplayPlayGuideIndex;
  views: ReadonlyMap<Rule, readonly GameplayStateBehaviorView[]>;
  input_conditions?: readonly GameplayInputConditionAnalysis[];
};

function decisionSources(
  decision: GameplayConditionDecision,
  sources: GameplayStateBehaviorSources,
): readonly GameplayStateBehaviorSource[] {
  const native = decision.native;
  sources.query.allocation?.reserve(512, "state-behavior-decision-sources");
  if (native.kind === "unavailable") return [];
  if (native.kind === "comparison")
    return sources.values(
      [...native.producer.left, ...native.producer.right],
      "condition",
    );
  if (native.kind === "operation")
    return sources.values(
      native.producer.kind === "unary"
        ? native.producer.sources
        : [...native.producer.left, ...native.producer.right],
      "condition",
    );
  if (native.kind === "register-result")
    return sources.values(native.producer.sources, "condition");
  const result: GameplayStateBehaviorSource[] = [];
  for (const operand of native.kind === "memory-result"
    ? (native.producer.operand_reads ?? [])
    : "operand_reads" in native.producer
      ? native.producer.operand_reads
      : []) {
    const source = sources.read(operand.read_ref, "condition");
    if (
      source !== null &&
      source.read.point_id ===
        (native.kind === "memory-result"
          ? native.producer.point.id
          : native.producer.point_id)
    )
      result.push(source);
  }
  if (native.kind === "memory-test")
    for (const source of sources.register(native.producer.point_id))
      result.push(source);
  return result;
}
function* subjects(rule: Rule, sources: GameplayStateBehaviorSources) {
  for (const subject of rule.condition.subjects) {
    if (
      subject.kind !== "state-variable" ||
      subject.relation !== "actual-read" ||
      subject.access_ref === null ||
      !sources.query.scope.has(subject.at_point_id)
    )
      continue;
    const source = sources.read(subject.access_ref, "condition");
    if (source !== null && source.read.point_id === subject.at_point_id)
      yield source;
  }
}
function outcomesForRule(
  rule: Rule,
  views: readonly GameplayStateBehaviorView[],
  outcomes: readonly GameplayGameInput["outcomes"][number][],
  query: Query,
) {
  query.allocation?.reserve(
    256 + outcomes.length * 64,
    "state-behavior-observation-candidates",
  );
  return outcomes.filter(
    (outcome) =>
      outcome.edge_ref === rule.edge_ref &&
      views.some(
        (view) =>
          view.query.owner.relation === "condition" &&
          view.query.owner.condition_ref === rule.edge_ref &&
          view.query.owner.candidate_results.some(
            (part) =>
              part.basis === "caller-interpretation" &&
              part.verification === "unverified-meaning" &&
              query.statements.includes(part.statement) &&
              part.annotation_ids.includes(outcome.id),
          ),
      ),
  );
}
function scopedDecision(
  decision: GameplayConditionDecision | null,
  query: Pick<Query, "scope">,
): boolean {
  if (decision === null) return false;
  const native = decision.native;
  return (
    native.kind === "unavailable" ||
    query.scope.has(
      native.kind === "memory-result"
        ? native.producer.point.id
        : native.producer.point_id,
    )
  );
}
function preparedDecisions(
  query: Query,
): ReadonlyMap<Rule, GameplayConditionDecision> {
  const prepared = new Map<Rule, GameplayConditionDecision>();
  for (const analysis of query.input_conditions ?? [])
    if (
      analysis.views.every((view) =>
        query.views
          .get(analysis.formula.decision.rule)
          ?.some(
            (original) =>
              original.query === view.query &&
              original.position === view.position,
          ),
      ) &&
      scopedDecision(analysis.formula.decision, query)
    )
      prepared.set(analysis.formula.decision.rule, analysis.formula.decision);
  return prepared;
}
function selectDecision(
  rule: Rule,
  views: readonly GameplayStateBehaviorView[],
  prepared: ReadonlyMap<Rule, GameplayConditionDecision>,
  sources: GameplayStateBehaviorSources,
) {
  const retained = prepared.get(rule) ?? views[0]?.decision ?? null;
  return scopedDecision(retained, sources.query) && retained?.rule === rule
    ? retained
    : projectGameplayConditionDecision({ rule, ...sources.query });
}

/** Read-only roots terminate conditions without creating an effect or a synthetic RAM reload. */
export function gameplayStateBehaviorObservations(
  query: Query,
  sources: GameplayStateBehaviorSources,
): readonly GameplayStateBehaviorObservation[] {
  const allocation = sources.query.allocation;
  allocation?.reserve(
    512 + (query.input_conditions?.length ?? 0) * 128,
    "state-behavior-decisions",
  );
  const prepared = preparedDecisions(query),
    outcomes = gameplayOutcomeIndex(query.game, allocation),
    result: GameplayStateBehaviorObservation[] = [];
  for (const rule of query.clues.conditional_rules) {
    if (
      query.index.rules.get(rule.edge_ref) !== rule ||
      rule.admission !== "followed" ||
      !query.scope.has(rule.branch.id)
    )
      continue;
    const views = query.views.get(rule) ?? [],
      decision = selectDecision(rule, views, prepared, sources),
      interpretations = outcomesForRule(
        rule,
        views,
        outcomes.get(rule.edge_ref) ?? [],
        query,
      ),
      original = decision === null ? [] : decisionSources(decision, sources);
    allocation?.reserve(
      512 + (original.length + rule.condition.subjects.length) * 128,
      "state-behavior-observation-sources",
    );
    const candidates = [...original],
      seen = new Set<string>();
    for (const source of subjects(rule, sources)) candidates.push(source);
    for (const source of candidates) {
      if (seen.has(source.read.source_ref)) continue;
      allocation?.reserve(
        256 + source.read.source_ref.length * 2,
        "state-behavior-observation-read",
      );
      seen.add(source.read.source_ref);
      result.push({
        rule,
        decision,
        source,
        views,
        candidates: interpretations,
      });
    }
  }
  return result;
}
