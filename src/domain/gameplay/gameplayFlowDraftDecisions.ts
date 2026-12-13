import type { GameplayFlowDraftView } from "./gameplayFlowDraftCards.js";
import type { GameplayPlayGuideOwnerQuery } from "./gameplayPlayGuideTypes.js";
import type { GameplayEffect } from "./cartridgeGameplay.js";
import type { GameplayValueComparison } from "./gameplayValueProvenance.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import {
  projectGameplayConditionDecision,
  type GameplayConditionDecision,
} from "./gameplayConditionDecision.js";
import {
  gameplayComparisonStateTransitions,
  type GameplayComparisonStateTransition,
} from "./gameplayComparisonStateTransition.js";

export type GameplayFlowDraftDecisionView = GameplayFlowDraftView & {
  decision: GameplayConditionDecision | null;
  substitutions: readonly GameplayComparisonStateTransition[];
};
type Target = {
  rule: GameplayConditionDecision["rule"];
  decisions: GameplayConditionDecision[];
  substitutions: GameplayComparisonStateTransition[];
};

/** Prepare once per original view; explicit empty projections retain their omission semantics. */
export function gameplayFlowDraftDecisionView(
  view: GameplayFlowDraftView,
  query: GameplayPlayGuideOwnerQuery,
): GameplayFlowDraftDecisionView {
  query.allocation?.reserve(256, "draft-flow-decision-view");
  const valid = Number.isSafeInteger(view.position) && view.position >= 0;
  return {
    ...view,
    query,
    decision: valid
      ? view.decision === undefined
        ? projectGameplayConditionDecision(query)
        : view.decision
      : null,
    substitutions: valid
      ? (view.substitutions ?? gameplayComparisonStateTransitions(query))
      : [],
  };
}

function sameDecision(
  left: GameplayConditionDecision,
  right: GameplayConditionDecision,
) {
  if (left.rule !== right.rule || left.native.kind !== right.native.kind)
    return false;
  const a = left.native,
    b = right.native;
  if (a.kind === "unavailable")
    return b.kind === "unavailable" && a.reason === b.reason;
  return (
    b.kind !== "unavailable" &&
    a.root === b.root &&
    a.producer === b.producer &&
    a.native === b.native &&
    a.qualification === b.qualification
  );
}

function sameReferences(left: readonly string[], right: readonly string[]) {
  return (
    left.length === right.length &&
    left.every((reference, position) => reference === right[position])
  );
}

function sameSubstitution(
  left: GameplayComparisonStateTransition,
  right: GameplayComparisonStateTransition,
): boolean {
  return (
    left.effect === right.effect &&
    left.state.rule === right.state.rule &&
    left.state.comparison === right.state.comparison &&
    left.role === right.role &&
    left.input_width_bits === right.input_width_bits &&
    left.operation_width_bits === right.operation_width_bits &&
    left.before_input_value === right.before_input_value &&
    left.after_input_value === right.after_input_value &&
    left.before_satisfies === right.before_satisfies &&
    left.after_satisfies === right.after_satisfies &&
    left.before_reason === right.before_reason &&
    left.after_reason === right.after_reason &&
    left.byte_mapping.length === right.byte_mapping.length &&
    left.byte_mapping.every((mapping, position) => {
      const other = right.byte_mapping[position]!;
      return (
        mapping.operand_slot === other.operand_slot &&
        mapping.write_ref === other.write_ref &&
        mapping.write_byte_position === other.write_byte_position &&
        left.result_writes[position] === right.result_writes[position] &&
        left.before_reads?.[position] === right.before_reads?.[position]
      );
    }) &&
    sameReferences(left.source_refs, right.source_refs)
  );
}

/** Mathematical substitutions belong only to their exact original event and comparison. */
export function appendGameplayFlowDraftDecisions(
  target: Target,
  card: { effect: GameplayEffect; comparison: GameplayValueComparison | null },
  view: GameplayFlowDraftDecisionView,
  allocation?: GameplayAllocation,
) {
  const { decision } = view;
  if (
    decision !== null &&
    decision.rule === target.rule &&
    !target.decisions.some(
      (previous) =>
        sameDecision(previous, decision) &&
        sameReferences(previous.source_refs, decision.source_refs),
    )
  ) {
    allocation?.reserve(128, "draft-flow-decision");
    target.decisions.push(decision);
  }
  for (const substitution of view.substitutions) {
    if (
      substitution.effect !== card.effect ||
      substitution.state.rule !== target.rule ||
      substitution.state.comparison !== card.comparison ||
      target.substitutions.some((previous) =>
        sameSubstitution(previous, substitution),
      )
    )
      continue;
    allocation?.reserve(128, "draft-flow-substitution");
    target.substitutions.push(substitution);
  }
}
