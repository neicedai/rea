import type { GameplayGameInput } from "./gameplayExplanation.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayPlayGuideOwnerQuery } from "./gameplayPlayGuideTypes.js";
import type { GameplayConditionDecision } from "./gameplayConditionDecision.js";
import type { GameplayExitConsequenceProjection } from "./gameplayExitConsequences.js";
import type { GameplayFlowDraftCard } from "./gameplayFlowDraftCards.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import { gameplayOutcomeIndex } from "./gameplayOutcomeIndex.js";

export type GameplayExitActionView = {
  query: GameplayPlayGuideOwnerQuery;
  position: number;
  consequences: GameplayExitConsequenceProjection | null;
  decision: GameplayConditionDecision | null;
  input: { inputs: readonly string[] };
};
type Outcome = GameplayGameInput["outcomes"][number];
export type GameplayExitActionCard = {
  projection: GameplayExitConsequenceProjection;
  views: readonly GameplayExitActionView[];
  decisions: readonly GameplayConditionDecision[];
  candidates: readonly Outcome[];
};
type Query = {
  views: readonly GameplayExitActionView[];
  covered: readonly GameplayFlowDraftCard[];
  game: GameplayGameInput | undefined;
  allocation?: GameplayAllocation | undefined;
};
type Building = {
  projection: GameplayExitConsequenceProjection;
  views: GameplayExitActionView[];
  decisions: GameplayConditionDecision[];
  positions: Map<GameplayPlayGuideOwnerQuery["owner"], Set<number>>;
  seenDecisions: Set<GameplayConditionDecision>;
  annotations: Set<string>;
};

function coveredProjections(
  cards: readonly GameplayFlowDraftCard[],
  allocation: GameplayAllocation | undefined,
) {
  allocation?.reserve(256 + cards.length * 64, "exit-action-covered");
  const result = new Set<GameplayExitConsequenceProjection>();
  for (const card of cards)
    for (const exit of card.exits) {
      allocation?.reserve(
        128 + exit.consequences.length * 128,
        "exit-action-covered-exit",
      );
      for (const projection of exit.consequences)
        if (projection.rule === exit.rule) result.add(projection);
    }
  return result;
}

function originalProjection(
  view: GameplayExitActionView,
  allocation: GameplayAllocation | undefined,
): GameplayExitConsequenceProjection | null {
  const projection = view.consequences,
    { query } = view;
  if (
    projection === null ||
    projection.items.length === 0 ||
    !Number.isSafeInteger(view.position) ||
    view.position < 0 ||
    query.owner.condition_ref !== projection.rule.edge_ref ||
    query.index.rules.get(projection.rule.edge_ref) !== projection.rule ||
    projection.rule.admission !== "followed" ||
    !query.scope.has(projection.rule.branch.id) ||
    projection.context.index !== query.index ||
    projection.context.scope !== query.scope ||
    projection.context.labels !== query.labels ||
    projection.context.frontiers !== query.control_target_frontiers ||
    projection.source !== (query.index.source ?? null)
  )
    return null;
  for (const item of projection.items) {
    allocation?.reserve(
      64 + item.effect.point.id.length * 2,
      "exit-action-effect-key",
    );
    if (
      !query.scope.has(item.effect.point.id) ||
      query.index.effects.get(gameplayEffectId(item.effect.point.id)) !==
        item.effect
    )
      return null;
  }
  return projection;
}

function retainView(
  card: Building,
  view: GameplayExitActionView,
  allocation: GameplayAllocation | undefined,
) {
  const { owner } = view.query;
  let positions = card.positions.get(owner);
  if (positions?.has(view.position)) return;
  if (positions === undefined) {
    allocation?.reserve(256, "exit-action-owner");
    positions = new Set();
    card.positions.set(owner, positions);
  }
  allocation?.reserve(192, "exit-action-view");
  positions.add(view.position);
  card.views.push(view);
  if (
    view.decision !== null &&
    view.decision.rule === card.projection.rule &&
    !card.seenDecisions.has(view.decision)
  ) {
    allocation?.reserve(192, "exit-action-decision");
    card.seenDecisions.add(view.decision);
    card.decisions.push(view.decision);
  }
  for (const part of owner.candidate_results) {
    if (
      part.basis !== "caller-interpretation" ||
      part.verification !== "unverified-meaning"
    )
      continue;
    for (const id of part.annotation_ids) {
      if (card.annotations.has(id)) continue;
      allocation?.reserve(128 + id.length * 2, "exit-action-annotation");
      card.annotations.add(id);
    }
  }
}

/** Fill uncovered reading views using original outlet projections, without adding causal facts. */
export function projectGameplayExitActionCards(
  query: Query,
): readonly GameplayExitActionCard[] {
  const allocation =
    query.allocation ??
    query.views[0]?.query.allocation ??
    query.views[0]?.query.labels.allocation;
  allocation?.reserve(512 + query.views.length * 192, "exit-action-cards");
  const covered = coveredProjections(query.covered, allocation),
    outcomes = gameplayOutcomeIndex(query.game, allocation),
    cards = new Map<GameplayExitConsequenceProjection, Building>();
  for (const view of query.views) {
    const projection = originalProjection(view, allocation);
    if (projection === null || covered.has(projection)) continue;
    let card = cards.get(projection);
    if (card === undefined) {
      allocation?.reserve(1024, "exit-action-card");
      card = {
        projection,
        views: [],
        decisions: [],
        positions: new Map(),
        seenDecisions: new Set(),
        annotations: new Set(),
      };
      cards.set(projection, card);
    }
    retainView(card, view, allocation);
  }
  allocation?.reserve(128 + cards.size * 192, "exit-action-final");
  const result: GameplayExitActionCard[] = [];
  for (const card of cards.values()) {
    const options = outcomes.get(card.projection.rule.edge_ref) ?? [];
    allocation?.reserve(128 + options.length * 64, "exit-action-candidates");
    result.push({
      projection: card.projection,
      views: card.views,
      decisions: card.decisions,
      candidates: options.filter((outcome) => card.annotations.has(outcome.id)),
    });
  }
  return result;
}
