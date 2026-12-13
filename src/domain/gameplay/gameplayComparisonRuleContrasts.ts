import { z } from "zod";
import type { GameplayTransfer } from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayComparisonPairedEvent } from "./gameplayComparison.js";
import type { GameplayDraft } from "./gameplayExplanation.js";

const indices = z
  .array(z.number().int().nonnegative())
  .refine((values) => new Set(values).size === values.length, {
    message: "Rule contrast selectors must be unique.",
  })
  .meta({ uniqueItems: true });
const sideSchema = z.strictObject({
  condition_ref: z.string().startsWith("/"),
  point_id: z.string().min(1),
  rule_summary_indices: indices,
  state_summary_indices: indices,
  verification_task_indices: indices,
});

/** Navigation stays within each original conditional scenario and canonical draft. */
export const gameplayComparisonRuleContrastSchema = z
  .strictObject({
    paired_event_index: z.number().int().nonnegative(),
    outcome_comparison: z
      .enum(["same-selected-branch", "different-selected-branch", "unpaired"])
      .nullable(),
    left: sideSchema.nullable(),
    right: sideSchema.nullable(),
  })
  .refine((row) => row.left !== null || row.right !== null, {
    message: "A rule contrast requires an original scoped branch.",
  })
  .refine(
    (row) =>
      (row.left !== null && row.right !== null) ===
      (row.outcome_comparison !== null),
    {
      path: ["outcome_comparison"],
      message: "An outcome comparison requires both original scoped branches.",
    },
  );
export type GameplayComparisonRuleContrast = z.infer<
  typeof gameplayComparisonRuleContrastSchema
>;
type SideContrast = NonNullable<GameplayComparisonRuleContrast["left"]>;
type Side = {
  draft: Pick<
    GameplayDraft,
    | "scope_point_ids"
    | "rule_summaries"
    | "state_summaries"
    | "verification_tasks"
  >;
  comparison: { paired_event_indices: readonly number[] };
};
type Query = {
  paired_events: readonly GameplayComparisonPairedEvent[];
  left: Side;
  right: Side;
};
type Owner = {
  allocation?: GameplayAllocation | undefined;
  checkCancelled?: (() => void) | undefined;
};
type Group = {
  rules: number[];
  states: Set<number>;
  tasks: Set<number>;
};
type SideIndex = {
  scope: ReadonlySet<string>;
  events: ReadonlySet<number>;
  conditions: ReadonlyMap<string, Group>;
};

function appendNavigation(
  draft: Side["draft"],
  conditions: ReadonlyMap<string, Group>,
  owner: Owner,
) {
  const { allocation, checkCancelled } = owner,
    groupForRule = (index: number) => {
      const rule = draft.rule_summaries[index];
      // A malformed canonical draft is rejected by its own contract, not repaired here.
      return rule === undefined
        ? undefined
        : conditions.get(rule.condition_ref);
    };
  for (const [index, state] of draft.state_summaries.entries()) {
    checkCancelled?.();
    for (const related of state.related_rules) {
      checkCancelled?.();
      const states = groupForRule(related.rule_summary_index)?.states;
      if (states === undefined || states.has(index)) continue;
      allocation?.reserve(64, "gameplay-comparison-rule-contrast-state");
      states.add(index);
    }
  }
  for (const [index, task] of draft.verification_tasks.entries()) {
    checkCancelled?.();
    for (const related of task.rule_summary_indices) {
      checkCancelled?.();
      const tasks = groupForRule(related)?.tasks;
      if (tasks === undefined || tasks.has(index)) continue;
      allocation?.reserve(64, "gameplay-comparison-rule-contrast-task");
      tasks.add(index);
    }
  }
}

function sideIndex(side: Side, owner: Owner): SideIndex {
  const { allocation, checkCancelled } = owner,
    { draft } = side;
  checkCancelled?.();
  allocation?.reserve(
    1024 +
      (draft.scope_point_ids.length +
        side.comparison.paired_event_indices.length +
        draft.rule_summaries.length) *
        128,
    "gameplay-comparison-rule-contrast-index",
  );
  const scope = new Set(draft.scope_point_ids),
    events = new Set(side.comparison.paired_event_indices),
    conditions = new Map<string, Group>();
  for (const [index, rule] of draft.rule_summaries.entries()) {
    checkCancelled?.();
    let group = conditions.get(rule.condition_ref);
    if (group === undefined) {
      allocation?.reserve(512, "gameplay-comparison-rule-contrast-condition");
      group = { rules: [], states: new Set(), tasks: new Set() };
      conditions.set(rule.condition_ref, group);
    }
    allocation?.reserve(64, "gameplay-comparison-rule-contrast-rule");
    group.rules.push(index);
  }
  appendNavigation(draft, conditions, owner);
  return { scope, events, conditions };
}

function selectSide(
  event: {
    index: number;
    instruction_ref: string;
    branch: GameplayTransfer | null;
  },
  index: SideIndex,
  owner: Owner,
): SideContrast | null {
  const { branch } = event;
  if (
    !index.events.has(event.index) ||
    branch === null ||
    branch.source_ref !== event.instruction_ref ||
    branch.admission !== "followed" ||
    branch.condition === null ||
    (branch.kind !== "branch-taken" && branch.kind !== "branch-not-taken") ||
    !index.scope.has(branch.from)
  )
    return null;
  const group = index.conditions.get(branch.source_ref);
  owner.allocation?.reserve(
    512 +
      ((group?.rules.length ?? 0) +
        (group?.states.size ?? 0) +
        (group?.tasks.size ?? 0)) *
        64,
    "gameplay-comparison-rule-contrast-side",
  );
  return {
    condition_ref: branch.source_ref,
    point_id: branch.from,
    rule_summary_indices: group === undefined ? [] : [...group.rules],
    state_summary_indices: group === undefined ? [] : [...group.states],
    verification_task_indices: group === undefined ? [] : [...group.tasks],
  };
}

/** Original paired branches select canonical rules; evidence membership never selects owners. */
export function buildGameplayComparisonRuleContrasts(
  query: Query,
  owner: Owner = {},
): GameplayComparisonRuleContrast[] | undefined {
  owner.checkCancelled?.();
  owner.allocation?.reserve(256, "gameplay-comparison-rule-contrasts");
  const left = sideIndex(query.left, owner),
    right = sideIndex(query.right, owner),
    result: GameplayComparisonRuleContrast[] = [];
  for (const [index, event] of query.paired_events.entries()) {
    owner.checkCancelled?.();
    if (event.branch === null) continue;
    const l = selectSide(
        { index, instruction_ref: event.left_ref, branch: event.branch.left },
        left,
        owner,
      ),
      r = selectSide(
        { index, instruction_ref: event.right_ref, branch: event.branch.right },
        right,
        owner,
      );
    if (l === null && r === null) continue;
    owner.allocation?.reserve(256, "gameplay-comparison-rule-contrast");
    result.push({
      paired_event_index: index,
      outcome_comparison:
        l === null || r === null ? null : event.branch.outcome_comparison,
      left: l,
      right: r,
    });
  }
  return result.length === 0 ? undefined : result;
}

function sameIndices(left: readonly number[], right: readonly number[]) {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}
function sameSide(left: SideContrast | null, right: SideContrast | null) {
  return left === null || right === null
    ? left === right
    : left.condition_ref === right.condition_ref &&
        left.point_id === right.point_id &&
        sameIndices(left.rule_summary_indices, right.rule_summary_indices) &&
        sameIndices(left.state_summary_indices, right.state_summary_indices) &&
        sameIndices(
          left.verification_task_indices,
          right.verification_task_indices,
        );
}

/** Validate complete original navigation, including omission when no scoped pair exists. */
export function refineGameplayComparisonRuleContrasts(
  query: Query & {
    rule_contrasts?: readonly GameplayComparisonRuleContrast[] | undefined;
  },
  context: z.RefinementCtx,
  path: (string | number)[] = [],
): void {
  const expected = buildGameplayComparisonRuleContrasts(query),
    actual = query.rule_contrasts;
  if (
    expected === undefined
      ? actual !== undefined
      : actual === undefined ||
        actual.length !== expected.length ||
        expected.some((value, index) => {
          const row = actual[index];
          return (
            row === undefined ||
            row.paired_event_index !== value.paired_event_index ||
            row.outcome_comparison !== value.outcome_comparison ||
            !sameSide(row.left, value.left) ||
            !sameSide(row.right, value.right)
          );
        })
  )
    context.addIssue({
      code: "custom",
      path: [...path, "rule_contrasts"],
      message:
        "Rule contrasts must retain exactly the scoped original paired branches and all canonical side navigation.",
    });
}
