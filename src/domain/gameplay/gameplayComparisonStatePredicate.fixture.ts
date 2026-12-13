import { gameplayComparisonMemoryFixture } from "./gameplayComparisonMemorySources.fixture.js";
import { projectCartridgeGameplayClues } from "./cartridgeGameplayProjection.js";
import { GameplayCausalIndex } from "./gameplayCausalSlice.js";
import { labelIndex } from "./gameplayDraftLabels.js";
import { gameplayInputWriteStatements } from "./gameplayInputStatements.js";
import { gameplayUpdateChainStatements } from "./gameplayUpdateChainStatements.js";
import { indexGameplayPlayGuideFacts } from "./gameplayPlayGuideFacts.js";
import { gameplayLocalConditionNarratives } from "./gameplayConditionNarratives.js";
import { indexGameplayRegisterInputNarratives } from "./gameplayRegisterInputStatements.js";
import { memoryFlowStatements } from "./gameplayMachineStatements.js";
import type {
  GameplayPlayGuideOwnerQuery,
  GameplayPlayGuideQuery,
} from "./gameplayPlayGuideTypes.js";

/** Actual native source and the same Pending update owners consumed by the guide. */
export async function gameplayComparisonStateFixture(
  program: readonly number[],
  options?: Parameters<typeof gameplayComparisonMemoryFixture>[1],
) {
  const sample = await gameplayComparisonMemoryFixture(program, options),
    clues = projectCartridgeGameplayClues(sample.source),
    scope = new Set(sample.source.nodes.map((node) => node.point.id)),
    labels = labelIndex(undefined, new Map()),
    rules = clues.conditional_rules.filter(
      (rule) => rule.admission === "followed",
    ),
    causal = new GameplayCausalIndex(clues),
    inputWrites = gameplayInputWriteStatements(
      clues.input_state_links,
      labels,
      scope,
    ),
    updates = gameplayUpdateChainStatements({
      index: causal,
      rules,
      labels,
      scope,
      game: undefined,
      outcome_supports: new Map(),
      inputWrites,
    }),
    direct = memoryFlowStatements({
      clues,
      rules,
      labels,
      scope,
      game: undefined,
      outcome_supports: new Map(),
      inputWrites,
      skipReads: updates.coveredReads,
    }),
    local = gameplayLocalConditionNarratives(
      {
        labels,
        scope,
        accesses: causal.accesses,
        rules,
        game: undefined,
        outcome_supports: new Map(),
        causal,
      },
      indexGameplayRegisterInputNarratives([], labels),
    ),
    guide: GameplayPlayGuideQuery = {
      clues,
      owners: [...updates.summaries, ...direct.summaries, ...local.summaries],
      statements: [
        ...updates.statements,
        ...direct.statements,
        ...local.statements,
      ],
      game: undefined,
      labels,
      scope,
    },
    index = indexGameplayPlayGuideFacts(guide),
    queries: GameplayPlayGuideOwnerQuery[] = guide.owners.map((owner) => ({
      owner,
      scope,
      labels,
      index,
    }));
  return { ...sample, clues, scope, guide, queries, rules };
}
