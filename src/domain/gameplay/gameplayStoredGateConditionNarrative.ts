import type { GameplayEffect } from "./cartridgeGameplay.js";
import type { GameplayPlayGuideOwnerQuery } from "./gameplayPlayGuideTypes.js";
import type {
  GameplayStoredGate,
  GameplayStoredGateOwners,
} from "./gameplayStoredGateOwners.js";
import { gameplayStoredComparisonContext } from "./gameplayStoredComparisonBindings.js";
import { machineConditionContext } from "./gameplayMachineStatements.js";
import { gameplayMemoryFlowQualificationText } from "./gameplayMemoryFlow.js";
import {
  gameplayJoin,
  gameplayText,
  gameplayReferenceValues,
} from "./gameplayAllocationCollections.js";
import { gameplayReferences } from "./gameplayAllocation.js";

const relations = {
  "state-update-chain": "更新来源链",
  "memory-flow": "实际写读关联",
  condition: "原条件记录",
};

/** An independent scoped gate excerpt; it never adds an input or effect to this owner. */
export function gameplayStoredGateConditionNarrative(
  effect: GameplayEffect,
  current: GameplayPlayGuideOwnerQuery,
  index: GameplayStoredGateOwners,
): { text: string; source_refs: readonly string[] } | null {
  const query = gameplayStoredComparisonContext(current),
    entries = index.get(effect) ?? [];
  if (!query.scope.has(effect.point.id)) return null;
  query.allocation?.reserve(
    256 + entries.length * 256,
    "draft-stored-gate-narrative",
  );
  const gates: GameplayStoredGate[] = [];
  for (const entry of entries)
    if (
      entry.control.effect === effect &&
      !entry.views.some((view) => view.owner === current.owner)
    )
      gates.push(entry);
  if (gates.length === 0) return null;
  const text = gameplayText(query.allocation, "draft-stored-gate-text"),
    lines: string[] = [],
    proofs: Iterable<string>[] = [];
  for (const gate of gates) {
    query.allocation?.reserve(
      256 + gate.views.length * 128,
      "draft-stored-gate-view-list",
    );
    const views = gate.views.map(
        ({ owner, position }) =>
          text`见关联视图 ${position + 1} / ${relations[owner.relation]} / ${owner.qualification === null ? "原视图保留范围" : gameplayMemoryFlowQualificationText(owner.qualification)}`,
      ),
      context = machineConditionContext(gate.control.guard, query.labels);
    lines.push(
      text`${gameplayJoin(query.allocation, "draft-stored-gate-views", views, "、")}：${context.text}${gate.control.guard.condition.outcome_basis === "caller-branch-choice" ? "含调用者显式选路假设。" : ""}`,
    );
    proofs.push(gate.control.packet.source_refs, context.source_refs);
  }
  return {
    text: text`已存结果门控关联：原写入 ${effect.point.id} 的独立局部 ROM 门控：${gameplayJoin(query.allocation, "draft-stored-gate-conditions", lines, "；")}各门控分别保留原资格；在首次共享 ROM 代码边界前仅相应出口一侧可到该原写入候选，仍可能受后续条件限制。相邻已存结果条件是独立关联，不表示这些门控同时必要或保证执行，也不证明按键的充分或必要作用、输入影响或胜负；AND #0 的结构性消费也不证明输入影响。`,
    source_refs: gameplayReferences(
      query.allocation,
      "draft-stored-gate-proof",
      gameplayReferenceValues(proofs, (proof) => proof),
    ),
  };
}
