import type {
  CartridgeGameplayReport,
  GameplayAccess,
} from "./cartridgeGameplay.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayText } from "./gameplayAllocationCollections.js";
import { controlDescription, type Labels } from "./gameplayDraftLabels.js";
import type { GameplayStatement } from "./gameplayExplanation.js";
import type { GameplayInputUse } from "./gameplayInputConditionNarrative.js";
import { gameplayInputId, gameplayRuleId } from "./gameplayMechanicGraph.js";

type Rule = CartridgeGameplayReport["conditional_rules"][number];
type DirectInput = { statement: GameplayStatement; use: GameplayInputUse };
type InputAccessContext = {
  scope: ReadonlySet<string>;
  accesses: ReadonlyMap<string, GameplayAccess>;
};

/** A carried input keeps its original actual read even at a later condition point. */
export function gameplayInputAccessInScope(
  access_ref: string,
  query: InputAccessContext,
): boolean {
  const read = query.accesses.get(access_ref);
  return (
    read?.kind === "read" &&
    read.purpose === "data" &&
    read.source_ref === access_ref &&
    query.scope.has(read.point_id)
  );
}

/** Describe only the original condition subjects; no new path or data-flow discovery. */
export function* gameplayRuleSummaryDirectInputs(query: {
  rule: Rule;
  guards: readonly Rule[];
  labels: Labels;
  scope: ReadonlySet<string>;
  accesses: ReadonlyMap<string, GameplayAccess>;
}): Generator<DirectInput> {
  const allocation = query.labels.allocation;
  function* conditionInputs(
    rule: Rule,
    guard: boolean,
  ): Generator<DirectInput> {
    for (const subject of rule.condition.subjects) {
      if (
        subject.kind !== "input-read" ||
        subject.mask === 0 ||
        !query.scope.has(subject.at_point_id)
      )
        continue;
      if (!gameplayInputAccessInScope(subject.access_ref, query)) continue;
      const control = controlDescription(subject, query.labels, "来源字节掩码"),
        role =
          subject.role === "lhs"
            ? "比较左侧输入"
            : subject.role === "rhs"
              ? "右侧操作数"
              : subject.role === "bit-input"
                ? "按位测试的输入"
                : subject.role === "bit-operand"
                  ? "按位测试的操作数"
                  : "被测试的结果来源";
      allocation?.reserve(512, "draft-rule-summary-direct-input");
      const source_refs = gameplayReferences(
          allocation,
          "draft-rule-summary-direct-input-refs",
          [subject.access_ref, rule.edge_ref, rule.branch.analysis_ref],
          rule.condition.producer_refs,
          rule.condition.predicate_refs,
          subject.source_refs,
          control.source_refs,
        ),
        mechanic_node_ids = [
          gameplayInputId(subject.access_ref),
          gameplayRuleId(rule.edge_ref),
        ];
      yield {
        statement: {
          topic: "controls",
          text: gameplayText(
            allocation,
            "draft-rule-summary-direct-input-text",
          )`${guard ? "已保留路径条件" : "此条件"}的输入来源：${control.text}（${role}；${subject.relation === "actual-read" ? "实际读取" : "经已保留的局部值传递"}${subject.mask === null ? "；来源字节未限定掩码" : ""}）。该参与关系不单独证明输入位改变会改变整个判断或游戏结果。`,
          basis:
            control.annotations.length === 0
              ? "static-derivation"
              : "caller-interpretation",
          verification:
            control.annotations.length === 0
              ? "machine-evidence"
              : "unverified-meaning",
          source_refs,
          annotation_ids: control.annotations,
          mechanic_node_ids,
        },
        use: {
          access_ref: subject.access_ref,
          mask: subject.mask,
          source_refs,
          mechanic_node_ids,
        },
      };
    }
  }
  yield* conditionInputs(query.rule, false);
  for (const guard of query.guards) yield* conditionInputs(guard, true);
}
