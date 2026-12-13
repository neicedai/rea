import type {
  CartridgeGameplayReport,
  GameplayAccess,
} from "./cartridgeGameplay.js";
import type {
  GameplayGameInput,
  GameplayStatement,
} from "./gameplayExplanation.js";
import type { Labels } from "./gameplayDraftLabels.js";
import type { GameplayCausalIndex } from "./gameplayCausalSlice.js";
import { machineStatement } from "./gameplayMachineStatements.js";
import { buildGameplayRuleSummary } from "./gameplayRuleSummaries.js";
import { gameplayInputAccessInScope } from "./gameplayRuleSummaryDirectInputs.js";
import type { indexGameplayRegisterInputNarratives } from "./gameplayRegisterInputStatements.js";
import { gameplayValueProvenanceNarratives } from "./gameplayValueProvenanceNarrative.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import {
  gameplayJoin,
  gameplayReferenceValues,
} from "./gameplayAllocationCollections.js";
import { gameplayCausalAddressRoleQuery } from "./gameplayCausalAddressSelections.js";
import { gameplayCausalBoundaryTexts } from "./gameplayUpdateChainText.js";

export type GameplayLocalConditionQuery = {
  labels: Labels;
  scope: ReadonlySet<string>;
  accesses: ReadonlyMap<string, GameplayAccess>;
  rules: CartridgeGameplayReport["conditional_rules"];
  game: GameplayGameInput | undefined;
  outcome_supports: ReadonlyMap<string, GameplayStatement>;
  causal: GameplayCausalIndex;
};

function valueDetails(
  query: GameplayLocalConditionQuery,
  rule: GameplayLocalConditionQuery["rules"][number],
) {
  if (
    query.causal.values.addressSelections.size === 0 &&
    query.causal.values.registerResults.size === 0 &&
    query.causal.values.memoryTests.size === 0
  )
    return undefined;
  const slice = query.causal.slice(rule, query.scope);
  if (
    slice.address_selections.length === 0 &&
    slice.register_results.length === 0 &&
    slice.memory_tests.length === 0
  )
    return undefined;
  const narrative = gameplayValueProvenanceNarratives({
    nodes: slice.cyclic ? [] : slice.value_nodes,
    stores: [],
    conditions: slice.value_conditions,
    comparisons: slice.cyclic ? [] : slice.value_comparisons,
    register_results: slice.register_results,
    memory_tests: slice.memory_tests,
    memory_register_operands: slice.cyclic
      ? []
      : slice.memory_register_operands,
    inputs: slice.cyclic ? [] : slice.value_inputs,
    address_inputs: slice.cyclic ? [] : slice.address_inputs,
    address_selections: slice.address_selections,
    ...gameplayCausalAddressRoleQuery(slice, query.labels.allocation),
    scope: query.scope,
    accesses: query.accesses,
    labels: query.labels,
  });
  return { slice, narrative };
}

function conditionSupport(
  base: GameplayStatement,
  details: ReturnType<typeof valueDetails>,
  labels: Labels,
): GameplayStatement {
  if (details === undefined) return base;
  const allocation = labels.allocation;
  allocation?.reserve(
    256 +
      (details.narrative.inputs.length +
        details.narrative.values.length +
        details.narrative.meanings.length) *
        192,
    "draft-address-condition-support",
  );
  const parts = [
    ...details.narrative.inputs,
    ...details.narrative.values,
    ...details.narrative.meanings,
  ];
  const annotations = gameplayReferences(
    allocation,
    "draft-address-condition-annotations",
    base.annotation_ids,
    gameplayReferenceValues(parts, (part) => part.annotation_ids),
  );
  return {
    ...base,
    text: gameplayJoin(
      allocation,
      "draft-address-condition-text",
      [base.text, ...parts.map((part) => part.text)],
      "",
    ),
    basis: annotations.length === 0 ? base.basis : "caller-interpretation",
    verification:
      annotations.length === 0 ? base.verification : "unverified-meaning",
    annotation_ids: annotations,
    source_refs: gameplayReferences(
      allocation,
      "draft-address-condition-proof",
      base.source_refs,
      gameplayReferenceValues(parts, (part) => part.source_refs),
    ),
    mechanic_node_ids: gameplayReferences(
      allocation,
      "draft-address-condition-nodes",
      base.mechanic_node_ids,
      gameplayReferenceValues(parts, (part) => part.mechanic_node_ids),
    ),
  };
}

/** Exact value-use roots may explain lookup selection even when no update occurred. */
export function gameplayLocalConditionNarratives(
  query: GameplayLocalConditionQuery,
  registerIndex: ReturnType<typeof indexGameplayRegisterInputNarratives>,
) {
  const { labels, scope, accesses, rules } = query;
  labels.allocation?.reserve(
    256 + rules.length * 256,
    "draft-local-condition-narratives",
  );
  const conditions = [];
  for (const rule of rules) {
    const address = valueDetails(query, rule);
    if (
      rule.effects.length === 0 &&
      rule.condition.subjects.length === 0 &&
      address === undefined
    )
      continue;
    labels.allocation?.reserve(128, "draft-local-condition-owner");
    conditions.push({
      rule,
      address,
      statement: conditionSupport(
        machineStatement(rule, labels, accesses),
        address,
        labels,
      ),
    });
  }
  const summaries = conditions.map(({ rule, statement, address }) => {
    const registers = rule.effects.flatMap(
      (effect) => registerIndex.get(effect.point.id) ?? [],
    );
    labels.allocation?.reserve(
      256 + (registers.length + (address?.narrative.inputs.length ?? 0)) * 192,
      "draft-address-condition-inputs",
    );
    const inputs = [
      ...registers.map((input) => input.statement),
      ...(address?.narrative.inputs ?? []),
    ];
    return buildGameplayRuleSummary({
      rule,
      relation: "condition",
      qualification: null,
      labels,
      scope,
      accesses,
      support: statement,
      inputs,
      input_supports: new Map(
        registers.map((input) => [input.statement, input.statement]),
      ),
      input_uses: [
        ...registers.map((input) => input.input_use),
        ...(address?.narrative.input_uses ?? []),
      ],
      input_refs: gameplayReferences(
        labels.allocation,
        "draft-condition-input-refs",
        rule.condition.subjects.flatMap((subject) =>
          subject.kind === "input-read" &&
          scope.has(subject.at_point_id) &&
          gameplayInputAccessInScope(subject.access_ref, { scope, accesses })
            ? [subject.access_ref]
            : [],
        ),
        address?.narrative.input_uses.map((use) => use.access_ref) ?? [],
      ),
      guards: [],
      changes: rule.effects,
      ...(address === undefined
        ? {}
        : {
            value_nodes: address.slice.cyclic ? [] : address.slice.value_nodes,
            ...gameplayCausalAddressRoleQuery(address.slice, labels.allocation),
            values: [
              ...address.narrative.values,
              ...address.narrative.meanings,
            ],
          }),
      outcomes:
        query.game?.outcomes.filter(
          (outcome) => outcome.edge_ref === rule.edge_ref,
        ) ?? [],
      outcome_supports: query.outcome_supports,
      boundaries:
        address === undefined
          ? []
          : gameplayCausalBoundaryTexts(address.slice.stops, labels.allocation),
    });
  });
  return {
    statements: conditions.map(({ statement }) => statement),
    summaries,
  };
}
