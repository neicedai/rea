import type { GameplayAccess, GameplayEffect } from "./cartridgeGameplay.js";
import type { GameplayStatement } from "./gameplayExplanation.js";
import type { Labels } from "./gameplayDraftLabels.js";
import type {
  GameplayRuleSummaryPartFacts,
  PendingGameplayRuleSummaryPart,
} from "./gameplayRuleSummaries.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import { gameplayText } from "./gameplayAllocationCollections.js";
import {
  gameplayStateChangeDescription,
  gameplayStateChangeMeanings,
} from "./gameplayStateChangeStatements.js";
type Query = {
  changes: readonly GameplayEffect[];
  accesses: ReadonlyMap<string, GameplayAccess>;
  labels: Labels;
  values?: readonly GameplayStatement[];
};

export function gameplayRuleSummaryStateParts(
  query: Query,
  parts: {
    add: (
      facts: GameplayRuleSummaryPartFacts,
    ) => PendingGameplayRuleSummaryPart;
  },
) {
  const allocation = query.labels.allocation;
  allocation?.reserve(
    128 + query.changes.length * 128,
    "draft-rule-summary-state-parts",
  );
  const result: PendingGameplayRuleSummaryPart[] = [];
  for (const change of query.changes) {
    for (const write of change.writes)
      if (
        !query.accesses.has(write.source_ref) ||
        !change.write_facts.some((fact) => fact.write_ref === write.source_ref)
      )
        throw new TypeError(
          "Rule summary state write is absent from its owner",
        );
    const description = gameplayStateChangeDescription(change, {
      accesses: query.accesses,
      allocation,
    });
    result.push(
      parts.add({
        text: gameplayText(
          allocation,
          "draft-rule-summary-state-text",
        )`${description.text}。`,
        source_refs: change.source_refs,
        mechanic_node_ids: [gameplayEffectId(change.point.id)],
      }),
    );
    for (const meaning of gameplayStateChangeMeanings(
      change,
      query.labels,
      query.accesses,
    ))
      result.push(
        parts.add({
          text: gameplayText(
            allocation,
            "draft-rule-summary-state-meaning",
          )`此状态变化的${meaning.role === "write-target" ? "写入目标" : "实际操作数"}调用者标签：${meaning.text}；仅适用于所指定的分析点。`,
          basis: "caller-interpretation",
          source_refs: meaning.source_refs,
          annotation_ids: meaning.annotation_ids,
          mechanic_node_ids: [gameplayEffectId(change.point.id)],
        }),
      );
  }
  for (const value of query.values ?? [])
    result.push(
      parts.add({
        text: value.text,
        basis: value.basis,
        verification: value.verification,
        source_refs: value.source_refs,
        annotation_ids: value.annotation_ids,
        mechanic_node_ids: value.mechanic_node_ids,
      }),
    );
  return result;
}
