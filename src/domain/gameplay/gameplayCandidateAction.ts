import type { GameplayPlayGuideOwnerQuery } from "./gameplayPlayGuideTypes.js";
import type { GameplayPlayGuideControl } from "./gameplayPlayGuideInputs.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import { gameplayPlayGuideEffectText } from "./gameplayPlayGuideStateValues.js";
import { scopedGameplayEffectControlRule } from "./gameplayEffectControlNarrative.js";
import { machineConditionContext } from "./gameplayMachineStatements.js";
import type { GameplayEffect } from "./cartridgeGameplay.js";
import { gameplayComparisonMemorySourceNarratives } from "./gameplayComparisonMemorySourceNarrative.js";
import { gameplayComparisonStatePredicateNarrative } from "./gameplayComparisonStatePredicateNarrative.js";
import {
  gameplayComparisonStateTransitionNarratives,
  type GameplayComparisonStateTransitionNarrative,
} from "./gameplayComparisonStateTransitionNarrative.js";

import type { GameplayComparisonStateTransition } from "./gameplayComparisonStateTransition.js";

type Query = GameplayPlayGuideOwnerQuery & {
  controls: readonly GameplayPlayGuideControl[];
  candidates: readonly string[];
  substitutions?: readonly GameplayComparisonStateTransition[];
};

function eventLines(
  effect: GameplayEffect,
  gates: readonly GameplayPlayGuideControl[],
  query: Query,
  transitions: ReadonlyMap<
    GameplayEffect,
    readonly GameplayComparisonStateTransitionNarrative[]
  >,
): string[] {
  const description = gameplayPlayGuideEffectText(effect, query);
  if (description === undefined) return [];
  query.allocation?.reserve(256, "draft-candidate-action-event");
  const text = gameplayText(query.allocation, "draft-candidate-action-text"),
    lines = [text`原更新候选 ${effect.point.id}：${description}`];
  for (const transition of transitions.get(effect) ?? []) {
    query.allocation?.reserve(64, "draft-candidate-condition-substitution");
    lines.push(transition.text);
  }
  const sources = gameplayComparisonMemorySourceNarratives(effect, query);
  if (sources !== null) {
    query.allocation?.reserve(
      128 + sources.length * 64,
      "draft-candidate-comparison-sources",
    );
    if (sources.length === 0)
      lines.push(
        "比较输入来源：未知；尚无该写入到本视图原比较输入的逐字节来源证书。",
      );
    else for (const source of sources) lines.push(source.text);
  }
  if (gates.length === 0) {
    lines.push(
      "局部条件：未知；本视图其他输入与先前记录未作为这条更新的前提。",
    );
    return lines;
  }
  lines.push("局部条件（各自保留，不表示同时必要或保证执行）：");
  for (const gate of gates) {
    const condition = machineConditionContext(gate.guard, query.labels);
    lines.push(
      text`${gate.guard.branch.id}：${condition.text}${gate.guard.condition.outcome_basis === "caller-branch-choice" ? "含调用者显式选路假设。" : ""}`,
    );
  }
  return lines;
}

function conditionLine(query: Query): string {
  const rule = query.index.rules.get(query.owner.condition_ref);
  if (rule?.admission !== "followed" || !query.scope.has(rule.branch.id))
    return "同视图判断：未知。";
  query.allocation?.reserve(
    256 + rule.condition.subjects.length * 128,
    "draft-candidate-action-condition",
  );
  const scoped = scopedGameplayEffectControlRule({
    guard: rule,
    scope: query.scope,
    accesses: query.index.accesses,
  });
  return gameplayText(
    query.allocation,
    "draft-candidate-action-text",
  )`同视图判断：${machineConditionContext(scoped, query.labels).text}${rule.condition.outcome_basis === "caller-branch-choice" ? "含调用者显式选路假设。" : ""}`;
}

function effectControls(controls: readonly GameplayPlayGuideControl[]) {
  const result = new Map<GameplayEffect, GameplayPlayGuideControl[]>();
  for (const control of controls) {
    let entries = result.get(control.effect);
    if (entries === undefined) {
      entries = [];
      result.set(control.effect, entries);
    }
    entries.push(control);
  }
  return result;
}

/** A reading view of exact original events, not a new action or causal fact. */
export function gameplayCandidateActionText(original: Query): string | null {
  const allocation = original.allocation ?? original.labels.allocation;
  let query = original;
  if (
    original.allocation !== allocation ||
    original.labels.allocation !== allocation
  ) {
    allocation?.reserve(256, "draft-candidate-action-query");
    query = {
      ...original,
      allocation,
      labels:
        original.labels.allocation === allocation
          ? original.labels
          : { ...original.labels, allocation },
    };
  }
  let references = 0;
  for (const part of query.owner.state_changes)
    references += part.mechanic_node_ids.length;
  query.allocation?.reserve(
    512 +
      references * 192 +
      query.controls.length * 192 +
      query.candidates.length * 64,
    "draft-candidate-action",
  );
  const controls = effectControls(query.controls),
    seen = new Set<string>(),
    lines: string[] = [],
    transitions = gameplayComparisonStateTransitionNarratives(
      query,
      query.substitutions,
    );
  for (const part of query.owner.state_changes)
    for (const id of part.mechanic_node_ids) {
      const effect = query.index.effects.get(id);
      if (
        effect === undefined ||
        !query.scope.has(effect.point.id) ||
        seen.has(effect.point.id)
      )
        continue;
      seen.add(effect.point.id);
      for (const line of eventLines(
        effect,
        controls.get(effect) ?? [],
        query,
        transitions,
      ))
        lines.push(line);
    }
  if (lines.length === 0) return null;
  const statePredicate = gameplayComparisonStatePredicateNarrative(query);
  if (statePredicate !== null) {
    query.allocation?.reserve(64, "draft-candidate-state-predicate");
    lines.push(statePredicate.text);
  }
  lines.push(conditionLine(query));
  for (const candidate of query.candidates) lines.push(candidate);
  if (query.candidates.length === 0)
    lines.push("结果含义：未知；尚无调用者候选结果。");
  return gameplayJoin(
    query.allocation,
    "draft-candidate-action-block",
    [
      "候选动作摘要",
      ...lines,
      "这些更新与判断来自同一关联视图；尚未逐项确认哪次更新决定该判断，按键作用、状态用途及胜负含义仍待验证。",
    ],
    "\n",
  );
}
