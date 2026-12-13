import type {
  CartridgeGameplayReport,
  GameplaySource,
} from "./cartridgeGameplay.js";
import type { Labels } from "./gameplayDraftLabels.js";
import type {
  GameplayGameInput,
  GameplayStatement,
} from "./gameplayExplanation.js";
import { gameplayDraftEffectControls } from "./gameplayDraftEffectControls.js";
import { gameplayInputLayoutNarratives } from "./gameplayInputLayoutStatements.js";
import { attachGameplayGuardContexts } from "./gameplayGuardContext.js";
import {
  attachGameplayRuleSummaryInput,
  type PendingGameplayRuleSummary,
} from "./gameplayRuleSummaries.js";

type Query = {
  index: {
    source: GameplaySource;
    accesses: ReadonlyMap<
      string,
      CartridgeGameplayReport["memory_accesses"][number]
    >;
  };
  clues: Pick<
    CartridgeGameplayReport,
    | "input_candidates"
    | "input_state_links"
    | "conditional_rules"
    | "memory_flows"
    | "state_changes"
    | "guard_continuations"
    | "guard_effect_controls"
    | "control_target_frontiers"
  >;
  scope: ReadonlySet<string>;
  summaries: readonly PendingGameplayRuleSummary[];
  labels: Labels;
  game: GameplayGameInput | undefined;
  outcome_supports: ReadonlyMap<string, GameplayStatement>;
};

/** Attach independently qualified path order and layouts without changing input participation. */
export function gameplayDraftRuleInputs(query: Query) {
  const allocation = query.labels.allocation,
    controls = gameplayDraftEffectControls({
      ...query,
      accesses: query.index.accesses,
    }),
    contexts = attachGameplayGuardContexts({
      source: query.index.source,
      rules: query.clues.conditional_rules,
      continuations: query.clues.guard_continuations ?? [],
      scope: query.scope,
      labels: query.labels,
      summaries: controls.summaries,
      allocation,
    });
  allocation?.reserve(
    256 +
      controls.summaries.reduce(
        (bytes, summary) => bytes + summary.input_uses.length * 128,
        0,
      ),
    "draft-rule-layout-uses",
  );
  const layout = gameplayInputLayoutNarratives(
    query.clues,
    query.scope,
    controls.summaries.flatMap((owner) =>
      owner.input_uses.map((use) => ({ owner, use })),
    ),
    allocation,
  );
  for (const input of layout.rule_inputs)
    attachGameplayRuleSummaryInput(
      input.owner,
      input.summary,
      input.support,
      allocation,
    );
  return {
    layout: layout.statements,
    contexts,
    controls: controls.statements,
    summaries: controls.summaries,
  };
}
