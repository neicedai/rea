import {
  gameplayCallerEvidenceIndex,
  gameplayCallerStatements,
  type GameplayCallerEvidenceIndex,
} from "./gameplayCallerStatements.js";
import { controlKey, labelIndex, type Labels } from "./gameplayDraftLabels.js";
import type {
  CartridgeGameplayReport,
  GameplaySource,
} from "./cartridgeGameplay.js";
import type {
  GameplayDraft,
  GameplayGameInput,
  GameplayStatement,
} from "./gameplayExplanation.js";
import { gameplayScopeIndex } from "./gameplayScope.js";
import { gameplayInputWriteStatements } from "./gameplayInputStatements.js";
import {
  gameplayRegisterInputNarratives,
  indexGameplayRegisterInputNarratives,
} from "./gameplayRegisterInputStatements.js";
import { gameplayInputResultStatements } from "./gameplayInputResultStatements.js";
import {
  gameplayInputBitStatements,
  gameplayInputBitConditionStatements,
} from "./gameplayInputBitStatements.js";
import {
  gameplayInputPairStatements,
  gameplayInputPairConditionStatements,
} from "./gameplayInputPairStatements.js";
import { memoryFlowStatements } from "./gameplayMachineStatements.js";
import { gameplayStateChangeStatements } from "./gameplayStateChangeStatements.js";
import {
  finalizeGameplayRuleSummaries,
  type PendingGameplayRuleSummary,
} from "./gameplayRuleSummaries.js";
import { indexGameplayInputConditionNarratives } from "./gameplayInputConditionNarrative.js";
import { GameplayCausalIndex } from "./gameplayCausalSlice.js";
import { gameplayUpdateChainStatements } from "./gameplayUpdateChainStatements.js";
import { gameplayDraftCoverageIndex } from "./gameplayDraftCoverage.js";
import { buildGameplayStateSummaries } from "./gameplayStateSummaries.js";
import { buildGameplayVerificationTasks } from "./gameplayVerificationTasks.js";
import {
  gameplayScopedDraftFacts,
  organizeGameplayDraft,
} from "./gameplayDraftOrganization.js";

import type { GameplayAllocation } from "./gameplayAllocation.js";
import { admitGameplayDrafts } from "./gameplayDraftAllocation.js";
import { gameplayDraftRuleInputs } from "./gameplayDraftRuleInputs.js";
import { projectGameplayPlayGuide } from "./gameplayPlayGuide.js";
import { registerGameplayDraftReading } from "./gameplayDraftReadings.js";
import { gameplayStoredResultConditionNarratives } from "./gameplayStoredResultConditionNarratives.js";
import {
  gameplayLocalConditionNarratives,
  type GameplayLocalConditionQuery,
} from "./gameplayConditionNarratives.js";

type Clues = Pick<
  CartridgeGameplayReport,
  | "state_variables"
  | "conditional_rules"
  | "input_candidates"
  | "memory_accesses"
  | "memory_flows"
  | "hardware_uses"
  | "input_state_links"
  | "state_changes"
  | "input_result_links"
  | "input_bit_links"
  | "input_pair_links"
  | "guard_continuations"
  | "guard_effect_controls"
  | "control_target_frontiers"
  | "value_provenance"
  | "comparison_memory_sources"
  | "comparison_stored_results"
  | "comparison_stored_dependencies"
> & { source?: CartridgeGameplayReport["source"] };
function inputBindingIndex(candidates: Clues["input_candidates"]) {
  return new Map(
    candidates.flatMap((input) =>
      input.button_mapping === null
        ? []
        : [
            [
              controlKey(input.access_ref, input.button_mapping.mask),
              input.button_mapping,
            ] as const,
          ],
    ),
  );
}

type DraftIndex = {
  source: GameplaySource;
  evidence: GameplayCallerEvidenceIndex;
  causal: GameplayCausalIndex;
  accesses: ReadonlyMap<string, Clues["memory_accesses"][number]>;
  bindings: ReturnType<typeof inputBindingIndex>;
  allocation?: GameplayAllocation | undefined;
};
type LocalQuery = GameplayLocalConditionQuery & { clues: Clues };
function localStatements(query: LocalQuery) {
  const { clues, labels, scope, accesses, rules } = query;
  const registers = gameplayRegisterInputNarratives(
    clues.state_changes.flatMap((change) =>
      change.register_inputs.map((input) => ({
        point_id: change.point.id,
        input,
      })),
    ),
    labels,
    scope,
  );
  const conditions = gameplayLocalConditionNarratives(
    query,
    indexGameplayRegisterInputNarratives(registers, labels),
  );
  const statements: GameplayStatement[] = [
    ...registers.map((input) => input.statement),
    ...gameplayInputResultStatements(
      clues.input_result_links,
      accesses,
      labels,
      scope,
    ),
    ...gameplayInputBitStatements(clues.input_bit_links, {
      accesses,
      labels,
      scope,
    }),
    ...gameplayInputPairStatements(clues.input_pair_links, {
      accesses,
      labels,
      scope,
    }),
    ...conditions.statements,
    ...gameplayStateChangeStatements({
      changes: clues.state_changes,
      accesses: clues.memory_accesses,
      labels,
      scope,
      described: new Set(
        rules.flatMap((rule) => rule.effects.map((effect) => effect.point.id)),
      ),
    }),
  ];
  return { statements, summaries: conditions.summaries };
}
function inputWriteRefs(
  clues: Clues,
  scope: ReadonlySet<string>,
  copies: ReturnType<typeof gameplayInputWriteStatements>,
) {
  return [
    ...[...copies.values()].map((input) => input.link.input_ref),
    ...clues.input_bit_links
      .filter(
        (link) =>
          scope.has(link.input_point_id) && scope.has(link.write_point_id),
      )
      .map((link) => link.input_ref),
    ...clues.input_pair_links
      .filter(
        (link) =>
          scope.has(link.earlier_input_point_id) &&
          scope.has(link.later_input_point_id) &&
          scope.has(link.write_point_id),
      )
      .flatMap((link) => [link.earlier_input_ref, link.later_input_ref]),
  ];
}
function packedConditionNarratives(query: {
  rules: Clues["conditional_rules"];
  index: DraftIndex;
  labels: ReturnType<typeof labelIndex>;
  scope: ReadonlySet<string>;
  skipReads: ReadonlyMap<string, ReadonlySet<string>>;
}) {
  return query.rules.flatMap((rule) => {
    const context = {
      rule,
      flows: query.index.causal
        .conditionFlows(rule)
        .filter(
          (flow) => !query.skipReads.get(rule.edge_ref)?.has(flow.read_ref),
        ),
      accesses: query.index.accesses,
      labels: query.labels,
      scope: query.scope,
    };
    return [
      ...gameplayInputBitConditionStatements({
        ...context,
        links: query.index.causal.bitLinks,
      }),
      ...gameplayInputPairConditionStatements({
        ...context,
        links: query.index.causal.pairLinks,
      }),
    ];
  });
}
type DraftQuery = {
  clues: Clues;
  game: GameplayGameInput | undefined;
  scope: ReadonlySet<string>;
  index: DraftIndex;
};
/** Append cell overviews before resolving every summary's final canonical indices. */
function finalizeDraftSummaries(
  query: DraftQuery,
  narrative: {
    statements: GameplayStatement[];
    summaries: PendingGameplayRuleSummary[];
    control_supports: ReadonlyMap<string, GameplayStatement>;
    variable_supports: ReadonlyMap<string, GameplayStatement>;
    outcome_supports: ReadonlyMap<string, GameplayStatement>;
    labels: Labels;
  },
) {
  const state_summaries = buildGameplayStateSummaries({
    ...query,
    ...narrative,
    accesses: query.index.accesses,
    allocation: query.index.allocation,
  });
  const stored = gameplayStoredResultConditionNarratives({
    clues: query.clues,
    owners: narrative.summaries,
    statements: narrative.statements,
    game: query.game,
    scope: query.scope,
    labels: narrative.labels,
    allocation: query.index.allocation,
    outcome_supports: narrative.outcome_supports,
  });
  query.index.allocation?.reserve(
    128 + (stored.statements.length + stored.summaries.length) * 64,
    "draft-stored-result-final-append",
  );
  for (const statement of stored.statements)
    narrative.statements.push(statement);
  for (const summary of stored.summaries) narrative.summaries.push(summary);
  const rule_summaries = finalizeGameplayRuleSummaries(
    narrative.summaries,
    narrative.statements,
    query.index.allocation,
  );
  const verification_tasks = buildGameplayVerificationTasks({
    ...narrative,
    game: query.game,
    state_summaries,
    rule_summaries,
    allocation: query.index.allocation,
  });
  const guide = projectGameplayPlayGuide(
    {
      clues: query.clues,
      owners: narrative.summaries,
      statements: narrative.statements,
      game: query.game,
      scope: query.scope,
      labels: narrative.labels,
      allocation: query.index.allocation,
    },
    verification_tasks,
  );
  return {
    state_summaries,
    rule_summaries,
    verification_tasks,
    play_guide: guide.text,
    reading: guide.reading,
  };
}
function draftRules(query: DraftQuery) {
  return query.clues.conditional_rules.filter(
    (rule) => query.scope.has(rule.branch.id) && rule.admission === "followed",
  );
}
function draftNarratives(query: DraftQuery) {
  const { clues, game, scope, index } = query,
    labels = labelIndex(game, index.bindings, index.allocation);
  const rules = draftRules(query);
  const inputWrites = gameplayInputWriteStatements(
    clues.input_state_links,
    labels,
    scope,
  );
  const caller = gameplayCallerStatements(
    game,
    index.evidence,
    index.allocation,
  );
  const local = localStatements({
    causal: index.causal,
    clues,
    labels,
    scope,
    accesses: index.accesses,
    rules,
    game,
    outcome_supports: caller.outcome_supports,
  });
  const updates = gameplayUpdateChainStatements({
    index: index.causal,
    rules,
    labels,
    scope,
    game,
    outcome_supports: caller.outcome_supports,
    inputWrites,
  });
  const packed = packedConditionNarratives({
    rules,
    index,
    labels,
    scope,
    skipReads: updates.coveredReads,
  });
  const direct = memoryFlowStatements({
    clues,
    rules,
    labels,
    scope,
    game,
    outcome_supports: caller.outcome_supports,
    inputWrites,
    skipReads: updates.coveredReads,
    input_conditions: indexGameplayInputConditionNarratives(
      packed,
      index.allocation,
    ),
  });
  const { layout, contexts, controls, summaries } = gameplayDraftRuleInputs({
    ...query,
    labels,
    summaries: local.summaries.concat(direct.summaries, updates.summaries),
    outcome_supports: caller.outcome_supports,
  });
  const statements = [
    ...[...inputWrites.values()].map(({ statement }) => statement),
    ...local.statements,
    ...direct.statements,
    ...packed.map((result) => result.statement),
    ...updates.statements,
    ...caller.statements,
    ...controls,
    ...layout,
    ...contexts,
  ];
  return {
    layout,
    statements,
    ...finalizeDraftSummaries(query, {
      statements,
      summaries,
      control_supports: caller.control_supports,
      variable_supports: caller.variable_supports,
      outcome_supports: caller.outcome_supports,
      labels,
    }),
    facts: gameplayScopedDraftFacts({
      clues,
      rules,
      scope,
      input_write_refs: inputWriteRefs(clues, scope, inputWrites),
      copied_input_refs: [
        ...direct.inputConditions.map((input) => input.input_ref),
        ...packed.flatMap((result) => result.input_refs),
      ],
      updated_input_refs: updates.inputConditions.flatMap(
        (input) => input.input_refs,
      ),
      layout_statements: layout.length,
      update_boundaries: updates.boundaries,
    }),
  };
}

/** Generate drafts per explicit caller scope; never infer game count from roots or banks. */
export function buildGameplayDrafts(
  source: GameplaySource,
  clues: Clues,
  games?: readonly GameplayGameInput[],
  allocation?: GameplayAllocation,
): GameplayDraft[] {
  admitGameplayDrafts(source, clues, games?.length ?? 1, allocation);
  const reachable = gameplayScopeIndex(source);
  const index: DraftIndex = {
    source,
    evidence: gameplayCallerEvidenceIndex(clues, allocation),
    allocation,
    causal: new GameplayCausalIndex(clues, allocation),
    accesses: new Map(
      clues.memory_accesses.map((access) => [access.source_ref, access]),
    ),
    bindings: inputBindingIndex(clues.input_candidates),
  };
  const coverageFor = gameplayDraftCoverageIndex(source);
  const scopes = games === undefined ? [undefined] : games;
  return scopes.map((game) => {
    const scope =
      game === undefined
        ? new Set(source.nodes.map((node) => node.point.id))
        : reachable(game.entry_point_ids);
    const narrative = draftNarratives({ clues, game, scope, index });
    const title = game?.title ?? "未归属玩法草稿";
    const coverage = coverageFor(scope);
    const organization = organizeGameplayDraft({
      title,
      game,
      statements: narrative.statements,
      play_guide: narrative.play_guide,
      rule_summaries: narrative.rule_summaries,
      state_summaries: narrative.state_summaries,
      verification_tasks: narrative.verification_tasks,
      coverage,
      facts: narrative.facts,
      allocation,
    });
    const draft: GameplayDraft = {
      game_id: game?.id ?? null,
      title,
      identity: game === undefined ? "unassigned" : "caller-defined",
      interpretation_origin:
        narrative.layout.length === 0
          ? game === undefined
            ? "none"
            : "caller"
          : game === undefined
            ? "hardware-layout-hypothesis"
            : "caller-and-hardware-layout-hypothesis",
      meaning_verification: "unverified",
      entry_point_ids:
        game?.entry_point_ids ??
        source.entries.flatMap((entry) =>
          entry.point_id === null ? [] : [entry.point_id],
        ),
      scope_point_ids: [...scope],
      statements: narrative.statements,
      rule_summaries: narrative.rule_summaries,
      state_summaries: narrative.state_summaries,
      verification_tasks: narrative.verification_tasks,
      coverage,
      ...organization,
      whole_game_rules_complete: false,
    };
    registerGameplayDraftReading(draft, source, narrative.reading, allocation);
    return draft;
  });
}
