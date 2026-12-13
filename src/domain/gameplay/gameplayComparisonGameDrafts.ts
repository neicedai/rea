import type { GameplayAllocation } from "./gameplayAllocation.js";
import type {
  CartridgeGameplayComparisonReport,
  GameplayComparisonQuery,
} from "./gameplayComparison.js";
import type { GameplayComparisonIndex } from "./gameplayComparisonFacts.js";
import {
  gameplayComparisonSideGames,
  type GameplayComparisonGameDraft,
  type GameplayComparisonGameSide,
} from "./gameplayComparisonGames.js";
import { gameplayComparisonGameText } from "./gameplayComparisonGameText.js";
import {
  gameplaySourceIdentity,
  projectCartridgeGameplayClues,
} from "./cartridgeGameplayProjection.js";
import { buildGameplayDrafts } from "./gameplayDrafts.js";
import type { GameplayDraft } from "./gameplayExplanation.js";
import { buildGameplayComparisonRuleContrasts } from "./gameplayComparisonRuleContrasts.js";
import { projectGameplayComparisonVerificationPlans } from "./gameplayComparisonVerificationPlans.js";

type Report = Omit<
  CartridgeGameplayComparisonReport,
  "summary_text" | "game_drafts"
>;
type Indices = {
  left: GameplayComparisonIndex;
  right: GameplayComparisonIndex;
};

/** Existing draft owners expose allocation boundaries; preserve cancellation at each boundary. */
function draftAllocation(
  query: GameplayComparisonQuery,
): GameplayAllocation | undefined {
  if (query.checkCancelled === undefined) return query.allocation;
  query.allocation?.reserve(256, "gameplay-comparison-game-allocation");
  return {
    reserve(bytes, phase) {
      query.checkCancelled?.();
      query.allocation?.reserve(bytes, phase);
      query.checkCancelled?.();
    },
    checkString(length, phase) {
      query.checkCancelled?.();
      query.allocation?.checkString?.(length, phase);
    },
  };
}
function sideDrafts(
  query: GameplayComparisonQuery,
  side: "left" | "right",
  allocation: GameplayAllocation | undefined,
): GameplayDraft[] {
  const games = gameplayComparisonSideGames(
    query.games!,
    side,
    allocation,
    query.checkCancelled,
  );
  query.checkCancelled?.();
  const clues = projectCartridgeGameplayClues(query[side].source, allocation);
  query.checkCancelled?.();
  const drafts = buildGameplayDrafts(
    query[side].source,
    {
      ...clues,
      source: gameplaySourceIdentity(
        query[side].source,
        query[side].parent.evidence_id,
      ),
    },
    games,
    allocation,
  );
  query.checkCancelled?.();
  return drafts;
}
function select<T>(
  values: readonly T[],
  belongs: (value: T) => boolean,
  query: GameplayComparisonQuery,
): number[] {
  query.allocation?.reserve(256, "gameplay-comparison-game-selectors");
  const result: number[] = [];
  for (const [index, value] of values.entries()) {
    query.checkCancelled?.();
    if (!belongs(value)) continue;
    query.allocation?.reserve(64, "gameplay-comparison-game-selector");
    result.push(index);
  }
  return result;
}
function gameSide(
  query: GameplayComparisonQuery,
  context: {
    side: "left" | "right";
    draft: GameplayDraft;
    index: GameplayComparisonIndex;
  },
  report: Report,
): GameplayComparisonGameSide {
  const { side, draft, index } = context;
  query.allocation?.reserve(
    1024 + draft.scope_point_ids.length * 64,
    "gameplay-comparison-game-membership",
  );
  const scope = new Set(draft.scope_point_ids),
    suffix = report.suffixes[side];
  return {
    source_evidence_id: query[side].parent.evidence_id,
    draft,
    comparison: {
      paired_event_indices: select(
        report.paired_events,
        (event) => {
          const node = index.nodes.get(
            side === "left" ? event.left_ref : event.right_ref,
          );
          if (node === undefined)
            throw new TypeError(
              "Game comparison event has no original side instruction owner",
            );
          return scope.has(node.point.id);
        },
        query,
      ),
      suffix_point_indices: select(
        suffix.point_ids,
        (point) => scope.has(point),
        query,
      ),
      suffix_effect_indices: select(
        suffix.effects,
        (effect) => scope.has(effect.point.id),
        query,
      ),
      suffix_input_indices: select(
        suffix.inputs,
        (input) => scope.has(input.access.point_id),
        query,
      ),
      suffix_branch_indices: select(
        suffix.branches,
        (branch) => scope.has(branch.from),
        query,
      ),
    },
  };
}

/** Keep canonical side drafts intact and select facts only inside each original side scope. */
export function buildGameplayComparisonGameDrafts(
  query: GameplayComparisonQuery,
  report: Report,
  indices: Indices,
): GameplayComparisonGameDraft[] | undefined {
  query.checkCancelled?.();
  if (query.games === undefined) return undefined;
  query.allocation?.reserve(256, "gameplay-comparison-game-drafts");
  if (query.games.length === 0) return [];
  const allocation = draftAllocation(query),
    left = sideDrafts(query, "left", allocation),
    right = sideDrafts(query, "right", allocation),
    result: GameplayComparisonGameDraft[] = [];
  for (const [index, game] of query.games.entries()) {
    query.checkCancelled?.();
    query.allocation?.reserve(1024, "gameplay-comparison-game-draft");
    const l = left[index],
      r = right[index];
    if (l === undefined || r === undefined)
      throw new TypeError("Missing canonical comparison game draft");
    const facts: Omit<GameplayComparisonGameDraft, "draft_text"> = {
      game_id: game.id,
      title: game.title,
      identity: "caller-defined",
      meaning_verification: "unverified",
      left: gameSide(
        query,
        { side: "left", draft: l, index: indices.left },
        report,
      ),
      right: gameSide(
        query,
        { side: "right", draft: r, index: indices.right },
        report,
      ),
      physical_gameplay_observed: false,
      whole_game_rules_complete: false,
    };
    const rule_contrasts = buildGameplayComparisonRuleContrasts(
      {
        paired_events: report.paired_events,
        left: facts.left,
        right: facts.right,
      },
      { allocation, checkCancelled: query.checkCancelled },
    );
    if (rule_contrasts !== undefined) facts.rule_contrasts = rule_contrasts;
    const plans = projectGameplayComparisonVerificationPlans({
      report,
      left: { ...facts.left, index: indices.left },
      right: { ...facts.right, index: indices.right },
      allocation,
      checkCancelled: query.checkCancelled,
    });
    result.push({
      ...facts,
      draft_text: gameplayComparisonGameText(facts, report, indices, {
        allocation,
        checkCancelled: query.checkCancelled,
        plans,
      }),
    });
  }
  return result;
}
