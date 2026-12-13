import type { CartridgeGameplayReport } from "./cartridgeGameplay.js";
import type { GameplayStatement } from "./gameplayExplanation.js";
import type { GameplayGuardContinuation } from "./gameplayGuardContinuation.js";
import { labelIndex, type Labels } from "./gameplayDraftLabels.js";
import { machineConditionContext } from "./gameplayMachineStatements.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import {
  gameplayJoin,
  gameplayReferenceValues,
  gameplayText,
} from "./gameplayAllocationCollections.js";

type Rule = CartridgeGameplayReport["conditional_rules"][number];
type Query = {
  packet: GameplayGuardContinuation;
  from: Rule;
  to: Rule;
  labels: Labels;
  scope: ReadonlySet<string>;
};

function condition(rule: Rule, query: Query) {
  query.labels.allocation?.reserve(
    256 + rule.condition.subjects.length * 64,
    "draft-guard-context-condition",
  );
  // An adjacent path ends before this condition's outgoing region is traversed.
  return machineConditionContext(
    {
      ...rule,
      condition: {
        ...rule.condition,
        subjects: rule.condition.subjects.filter(
          (subject) =>
            subject.mask !== 0 && query.scope.has(subject.at_point_id),
        ),
      },
      region: { point_ids: [], stop_reason: "end" },
    },
    query.labels,
  );
}

function sourcePoints(rule: Rule, labels: Labels) {
  return gameplayJoin(
    labels.allocation,
    "draft-guard-context-source-points",
    gameplayReferences(
      labels.allocation,
      "draft-guard-context-source-point-index",
      gameplayReferenceValues(rule.condition.subjects, (subject) => [
        subject.at_point_id,
      ]),
    ),
    "、",
  );
}

function statement(query: Query): GameplayStatement {
  const { packet, from, to, labels } = query,
    allocation = labels.allocation,
    earlier = condition(from, query),
    later = condition(to, query),
    annotations = gameplayReferences(
      allocation,
      "draft-guard-context-annotations",
      earlier.annotation_ids,
      later.annotation_ids,
    ),
    text = gameplayText(allocation, "draft-guard-context-text"),
    ordered =
      packet.qualification === "conditional-trace-path-order"
        ? "本次条件化追踪先经过"
        : "这条局部发现路径先关联到";
  allocation?.reserve(256, "draft-guard-context-statement");
  return {
    topic: "mechanic",
    text: text`${ordered}较早判断 ${from.branch.id}（值来源点：${sourcePoints(from, labels) || "未解析"}）：${earlier.text}随后沿所列路径到达判断 ${to.branch.id}（值来源点：${sourcePoints(to, labels) || "未解析"}）：${later.text}这些条件分别属于各自分析点，不表示同时成立、持续有效或构成独占操作条件；也不证明其他输入的响应或游戏结果。`,
    basis:
      annotations.length === 0 ? "static-derivation" : "caller-interpretation",
    verification:
      annotations.length === 0 ? "machine-evidence" : "unverified-meaning",
    source_refs: gameplayReferences(
      allocation,
      "draft-guard-context-proof",
      packet.source_refs,
      earlier.source_refs,
      later.source_refs,
    ),
    annotation_ids: annotations,
    mechanic_node_ids: gameplayReferences(
      allocation,
      "draft-guard-context-nodes",
      earlier.mechanic_node_ids,
      later.mechanic_node_ids,
    ),
    guard_path: {
      from_edge_ref: packet.from_edge_ref,
      to_edge_ref: packet.to_edge_ref,
      qualification: packet.qualification,
    },
  };
}

/** Preserve the machine path separately from historical caller labels at their exact points. */
export function gameplayGuardContextNarratives(
  query: Query,
): GameplayStatement[] {
  const allocation = query.labels.allocation;
  allocation?.reserve(512, "draft-guard-context-label-owners");
  const machine = statement({
      ...query,
      labels: labelIndex(undefined, query.labels.bindings, allocation),
    }),
    interpreted = statement(query);
  return interpreted.annotation_ids.length === 0
    ? [machine]
    : [machine, interpreted];
}
