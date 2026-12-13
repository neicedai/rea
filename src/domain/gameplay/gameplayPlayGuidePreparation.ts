import type {
  GameplayPlayGuideQuery,
  GameplayPlayGuideOwnerQuery,
} from "./gameplayPlayGuideTypes.js";
import type { GameplayStatement } from "./gameplayExplanation.js";
import { indexGameplayPlayGuideFacts } from "./gameplayPlayGuideFacts.js";
import { gameplayPlayGuideInputs } from "./gameplayPlayGuideInputs.js";
import {
  gameplayComparisonStoredResultNarratives,
  type GameplayStoredComparisonNarrative,
} from "./gameplayComparisonStoredResultNarrative.js";
import { projectGameplayFlowDraftCards } from "./gameplayFlowDraftCards.js";
import { indexGameplayStoredGateOwners } from "./gameplayStoredGateOwners.js";
import {
  projectGameplayConditionDecision,
  type GameplayConditionDecision,
} from "./gameplayConditionDecision.js";
import {
  gameplayComparisonStateTransitions,
  type GameplayComparisonStateTransition,
} from "./gameplayComparisonStateTransition.js";
import type { GameplayExitConsequenceProjection } from "./gameplayExitConsequences.js";
import { GameplayExitConsequenceViews } from "./gameplayExitConsequenceViews.js";
import { projectGameplayExitActionCards } from "./gameplayExitActionCards.js";
import { projectGameplayInputRoleClues } from "./gameplayInputRoleClues.js";
import { gameplayInputConditionAnalyses } from "./gameplayInputConditionAnalysis.js";
import { projectGameplayStateBehaviors } from "./gameplayStateBehaviors.js";
import type { GameplayVerificationTask } from "./gameplayVerificationTaskContract.js";
import { projectGameplayVerificationReadings } from "./gameplayVerificationRoutes.js";
import { gameplayWriteOutputs } from "./gameplayWriteOutput.js";
import { projectGameplayInputDataRoutes } from "./gameplayInputDataRoutes.js";
import { projectGameplayExplanationEntries } from "./gameplayExplanationEntries.js";

export type GameplayPlayGuideView = {
  query: GameplayPlayGuideOwnerQuery;
  position: number;
  input: ReturnType<typeof gameplayPlayGuideInputs>;
  controls: ReturnType<typeof gameplayPlayGuideInputs>["scoped_controls"];
  stored: readonly GameplayStoredComparisonNarrative[];
  decision: GameplayConditionDecision | null;
  substitutions: readonly GameplayComparisonStateTransition[];
  consequences: GameplayExitConsequenceProjection | null;
};

function ownerViews(
  query: GameplayPlayGuideQuery,
  index: GameplayPlayGuideOwnerQuery["index"],
): GameplayPlayGuideView[] {
  query.allocation?.reserve(
    128 + query.owners.length * 384,
    "draft-play-guide-owner-views",
  );
  return query.owners.map((owner, position) => {
    const ownerQuery: GameplayPlayGuideOwnerQuery = {
        owner,
        index,
        scope: query.scope,
        labels: query.labels,
        allocation: query.allocation,
        control_target_frontiers: query.clues.control_target_frontiers,
      },
      input = gameplayPlayGuideInputs(ownerQuery);
    return {
      query: ownerQuery,
      position,
      input,
      controls: input.scoped_controls,
      stored: [],
      decision: projectGameplayConditionDecision(ownerQuery),
      substitutions: gameplayComparisonStateTransitions(ownerQuery),
      consequences: null,
    };
  });
}

function statementIndex(query: GameplayPlayGuideQuery) {
  query.allocation?.reserve(
    256 + query.statements.length * 192,
    "draft-play-guide-statement-index",
  );
  const indices = new Map<GameplayStatement, number[]>();
  for (const [index, statement] of query.statements.entries()) {
    let positions = indices.get(statement);
    if (positions === undefined) {
      positions = [];
      indices.set(statement, positions);
    }
    query.allocation?.reserve(64, "draft-play-guide-statement-position");
    positions.push(index);
  }
  return indices;
}
export function prepareGameplayPlayGuideFacts(
  query: GameplayPlayGuideQuery,
  tasks: readonly GameplayVerificationTask[],
) {
  const index = indexGameplayPlayGuideFacts(query),
    positions = statementIndex(query),
    views = ownerViews(query, index),
    gates = indexGameplayStoredGateOwners(views, query.allocation),
    consequences = new GameplayExitConsequenceViews(gates, query.allocation);
  for (const view of views) {
    view.stored = gameplayComparisonStoredResultNarratives(view.query, gates);
    view.consequences = consequences.get(view.query);
  }
  const cards = projectGameplayFlowDraftCards(
      views,
      gates,
      query.game,
      query.allocation,
    ),
    actions = projectGameplayExitActionCards({
      views,
      covered: cards,
      game: query.game,
      allocation: query.allocation,
    }),
    inputClues = projectGameplayInputRoleClues({ ...query, index, views }),
    inputConditions = gameplayInputConditionAnalyses({
      ...query,
      index,
      views,
    }),
    behaviors = projectGameplayStateBehaviors({
      ...query,
      index,
      views,
      cards,
      actions,
      input_clues: inputClues,
      input_conditions: inputConditions,
    }),
    writeOutputs = gameplayWriteOutputs({ ...query, index }),
    { routes, source_input_routes } = projectGameplayVerificationReadings({
      ...query,
      index,
      views,
      behaviors,
      input_clues: inputClues,
      tasks,
    }),
    inputDataRoutes = projectGameplayInputDataRoutes({
      ...query,
      index,
      views,
      tasks,
      write_outputs: writeOutputs,
      input_conditions: inputConditions,
      verification_routes: routes,
    }),
    explanationEntries = projectGameplayExplanationEntries({
      ...query,
      index,
      behaviors,
      input_data_routes: inputDataRoutes,
      cards,
      actions,
      views,
    });
  query.allocation?.reserve(512, "draft-play-guide-prepared-products");
  return {
    index,
    positions,
    views,
    cards,
    actions,
    inputClues,
    inputConditions,
    behaviors,
    writeOutputs,
    routes,
    source_input_routes,
    inputDataRoutes,
    explanationEntries,
  };
}
