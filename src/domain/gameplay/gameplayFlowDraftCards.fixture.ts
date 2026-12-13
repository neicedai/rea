import type { GameplaySource } from "./cartridgeGameplay.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import { gameplayStoredGateConnectionViews } from "./gameplayStoredGateConnection.fixture.js";
import { gameplayComparisonStoredResultNarratives } from "./gameplayComparisonStoredResultNarrative.js";
import { projectGameplayFlowDraftCards } from "./gameplayFlowDraftCards.js";

/** Original Pending producers and symbolic rows; no synthetic cards or effect membership. */
export function gameplayFlowDraftCardsFixture(
  source: GameplaySource,
  game?: GameplayGameInput,
) {
  const original = gameplayStoredGateConnectionViews(source, game),
    views = original.views.map((view) => ({
      ...view,
      stored: gameplayComparisonStoredResultNarratives(
        view.query,
        original.gates,
      ),
    })),
    cards = projectGameplayFlowDraftCards(views, original.gates, game);
  return { ...original, views, cards };
}
