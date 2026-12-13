import type { GameplayEffect } from "./cartridgeGameplay.js";
import type { GameplayPlayGuideOwnerQuery } from "./gameplayPlayGuideTypes.js";
import {
  gameplayComparisonStateTransitions,
  type GameplayComparisonStateTransition,
  type GameplayComparisonStateTransitionReason,
} from "./gameplayComparisonStateTransition.js";
import { gameplayText } from "./gameplayAllocationCollections.js";

type Query = GameplayPlayGuideOwnerQuery;
type Context = Pick<Query, "allocation" | "labels">;
export type GameplayComparisonStateTransitionNarrative = {
  text: string;
  source_refs: readonly string[];
};

const reasons = {
  "unknown-value": "对应原生字节值未知",
  "store-has-no-before": "存储没有保留目标原前值",
  "unmatched-operand": "对应实际操作数未保留",
  "unknown-coordinate": "原字节位置未明确",
} as const;

function satisfaction(
  value: boolean | null,
  reason: GameplayComparisonStateTransitionReason,
  query: Context,
): string {
  if (value !== null) return value ? "满足" : "不满足";
  return reason === "complete"
    ? "未知"
    : gameplayText(
        query.allocation,
        "draft-comparison-transition-status",
      )`未知（${reasons[reason]}）`;
}

/** Format retained substitution facts without computing another transition. */
export function gameplayComparisonStateTransitionNarrative(
  transition: GameplayComparisonStateTransition,
  original: Context,
): GameplayComparisonStateTransitionNarrative {
  const allocation = original.allocation ?? original.labels.allocation;
  let query = original;
  if (
    original.allocation !== allocation ||
    original.labels.allocation !== allocation
  ) {
    allocation?.reserve(256, "draft-comparison-transition-row-query");
    query = {
      ...original,
      allocation,
      labels:
        original.labels.allocation === allocation
          ? original.labels
          : { ...original.labels, allocation },
    };
  }
  const before = satisfaction(
      transition.before_satisfies,
      transition.before_reason,
      query,
    ),
    after = satisfaction(
      transition.after_satisfies,
      transition.after_reason,
      query,
    ),
    assumption =
      transition.state.rule.condition.outcome_basis === "caller-branch-choice"
        ? "；沿用调用者原选路假设"
        : "";
  query.allocation?.reserve(128, "draft-comparison-transition-row");
  return {
    text: gameplayText(
      query.allocation,
      "draft-comparison-transition-text",
    )`条件代入：原操作前对应字节代入${before}；原结果字节代入${after}（按保留比较输入排列代入同一条件${assumption}；仅计算代入，并非执行前后两次判断）。`,
    source_refs: transition.source_refs,
  };
}

/** One owner-level projection, keyed by the exact original effect objects. */
export function gameplayComparisonStateTransitionNarratives(
  original: Query,
  retained?: readonly GameplayComparisonStateTransition[],
): ReadonlyMap<
  GameplayEffect,
  readonly GameplayComparisonStateTransitionNarrative[]
> {
  const allocation = original.allocation ?? original.labels.allocation;
  let query = original;
  if (
    original.allocation !== allocation ||
    original.labels.allocation !== allocation
  ) {
    allocation?.reserve(256, "draft-comparison-transition-query");
    query = {
      ...original,
      allocation,
      labels:
        original.labels.allocation === allocation
          ? original.labels
          : { ...original.labels, allocation },
    };
  }
  const transitions =
    retained === undefined
      ? gameplayComparisonStateTransitions(query)
      : retained;
  allocation?.reserve(
    128 + transitions.length * 256,
    "draft-comparison-transition-narratives",
  );
  const result = new Map<
    GameplayEffect,
    GameplayComparisonStateTransitionNarrative[]
  >();
  for (const transition of transitions) {
    const rows = result.get(transition.effect) ?? [];
    rows.push(gameplayComparisonStateTransitionNarrative(transition, query));
    result.set(transition.effect, rows);
  }
  return result;
}
