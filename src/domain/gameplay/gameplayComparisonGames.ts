import { z } from "zod";
import { prefixedDigestSchema } from "../digests.js";
import {
  gameplayDraftSchema,
  gameplayGameInputSchema,
  type GameplayGameInput,
} from "./gameplayExplanation.js";
import type {
  GameplayAccess,
  GameplayEffect,
  GameplayTransfer,
} from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayComparisonPairedEvent } from "./gameplayComparison.js";
import {
  gameplayComparisonRuleContrastSchema,
  refineGameplayComparisonRuleContrasts,
} from "./gameplayComparisonRuleContrasts.js";

const sideGame = gameplayGameInputSchema.omit({ id: true, title: true });
export const gameplayComparisonGameInputSchema = z.strictObject({
  id: z.string().min(1),
  title: z.string().min(1),
  left: sideGame,
  right: sideGame,
});
export type GameplayComparisonGameInput = z.infer<
  typeof gameplayComparisonGameInputSchema
>;
const selector = z
  .array(z.number().int().nonnegative())
  .superRefine((indices, context) => {
    if (new Set(indices).size !== indices.length)
      context.addIssue({
        code: "custom",
        message: "Game comparison selectors must be unique.",
      });
  })
  .meta({ uniqueItems: true });
const gameSide = z.strictObject({
  source_evidence_id: prefixedDigestSchema("ev"),
  draft: gameplayDraftSchema,
  comparison: z.strictObject({
    paired_event_indices: selector,
    suffix_point_indices: selector,
    suffix_effect_indices: selector,
    suffix_input_indices: selector,
    suffix_branch_indices: selector,
  }),
});
export const gameplayComparisonGameDraftSchema = z
  .strictObject({
    game_id: z.string().min(1),
    title: z.string().min(1),
    identity: z.literal("caller-defined"),
    meaning_verification: z.literal("unverified"),
    left: gameSide,
    right: gameSide,
    rule_contrasts: z
      .array(gameplayComparisonRuleContrastSchema)
      .min(1)
      .exactOptional(),
    draft_text: z.string().min(1),
    physical_gameplay_observed: z.literal(false),
    whole_game_rules_complete: z.literal(false),
  })
  .superRefine((game, context) => {
    for (const side of ["left", "right"] as const) {
      const draft = game[side].draft;
      if (
        draft.game_id !== game.game_id ||
        draft.title !== game.title ||
        draft.identity !== "caller-defined"
      )
        context.addIssue({
          code: "custom",
          path: [side, "draft"],
          message:
            "Each canonical side draft must retain its caller-selected comparison game identity.",
        });
    }
  });
export type GameplayComparisonGameDraft = z.infer<
  typeof gameplayComparisonGameDraftSchema
>;
export type GameplayComparisonGameSide = z.infer<typeof gameSide>;

/** Map each explicitly paired game without sharing the other side's annotations or points. */
export function gameplayComparisonSideGames(
  games: readonly GameplayComparisonGameInput[],
  side: "left" | "right",
  allocation?: GameplayAllocation,
  checkCancelled?: () => void,
): GameplayGameInput[] {
  checkCancelled?.();
  allocation?.reserve(256, "gameplay-comparison-side-games");
  const result: GameplayGameInput[] = [];
  for (const game of games) {
    checkCancelled?.();
    allocation?.reserve(256, "gameplay-comparison-side-game");
    result.push({ ...game[side], id: game.id, title: game.title });
  }
  return result;
}

type Suffix = {
  point_ids: readonly string[];
  effects: readonly GameplayEffect[];
  inputs: readonly { access: GameplayAccess }[];
  branches: readonly GameplayTransfer[];
};
type ComparisonReport = {
  game_drafts?: readonly GameplayComparisonGameDraft[] | undefined;
  scenarios: { left: { evidence_id: string }; right: { evidence_id: string } };
  paired_events: readonly GameplayComparisonPairedEvent[];
  suffixes: { left: Suffix; right: Suffix };
};
type SelectorField = keyof GameplayComparisonGameSide["comparison"];
function refineSelectors(
  side: GameplayComparisonGameSide,
  report: { paired_events: readonly unknown[]; suffix: Suffix },
  context: z.RefinementCtx,
  path: (string | number)[],
) {
  const scope = new Set(side.draft.scope_point_ids),
    suffix = report.suffix;
  const owners: [
    SelectorField,
    number,
    ((index: number) => string | undefined) | null,
  ][] = [
    ["paired_event_indices", report.paired_events.length, null],
    [
      "suffix_point_indices",
      suffix.point_ids.length,
      (index) => suffix.point_ids[index],
    ],
    [
      "suffix_effect_indices",
      suffix.effects.length,
      (index) => suffix.effects[index]?.point.id,
    ],
    [
      "suffix_input_indices",
      suffix.inputs.length,
      (index) => suffix.inputs[index]?.access.point_id,
    ],
    [
      "suffix_branch_indices",
      suffix.branches.length,
      (index) => suffix.branches[index]?.from,
    ],
  ];
  for (const [field, length, pointAt] of owners) {
    const indices = new Set(side.comparison[field]);
    let valid = side.comparison[field].every((index) => index < length);
    if (pointAt !== null)
      for (let index = 0; index < length; index++)
        valid &&= indices.has(index) === scope.has(pointAt(index)!);
    if (!valid)
      context.addIssue({
        code: "custom",
        path: [...path, "comparison", field],
        message:
          "Game selectors must reference the exact side inventory and retain its complete scoped membership.",
      });
  }
}

/** Validate output navigation without rediscovering a cross-source instruction match. */
export function refineGameplayComparisonGameDrafts(
  report: ComparisonReport,
  context: z.RefinementCtx,
): void {
  const ids = new Set<string>();
  for (const [index, game] of (report.game_drafts ?? []).entries()) {
    refineGameplayComparisonRuleContrasts(
      { paired_events: report.paired_events, ...game },
      context,
      ["game_drafts", index],
    );
    if (ids.has(game.game_id))
      context.addIssue({
        code: "custom",
        path: ["game_drafts", index, "game_id"],
        message: "Caller comparison game IDs must be unique.",
      });
    ids.add(game.game_id);
    for (const side of ["left", "right"] as const) {
      if (game[side].source_evidence_id !== report.scenarios[side].evidence_id)
        context.addIssue({
          code: "custom",
          path: ["game_drafts", index, side, "source_evidence_id"],
          message:
            "A game draft must retain its exact original side Evidence identity.",
        });
      refineSelectors(
        game[side],
        { paired_events: report.paired_events, suffix: report.suffixes[side] },
        context,
        ["game_drafts", index, side],
      );
    }
  }
}
