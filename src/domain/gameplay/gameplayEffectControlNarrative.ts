import type {
  CartridgeGameplayReport,
  GameplayAccess,
  GameplayEffect,
} from "./cartridgeGameplay.js";
import type { GameplayEffectControl } from "./gameplayEffectControl.js";
import type { GameplayStatement } from "./gameplayExplanation.js";
import { labelIndex, type Labels } from "./gameplayDraftLabels.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayText } from "./gameplayAllocationCollections.js";
import { machineConditionContext } from "./gameplayMachineStatements.js";
import { gameplayStateChangeDescription } from "./gameplayStateChangeStatements.js";
import { gameplayEffectId, gameplayRuleId } from "./gameplayMechanicGraph.js";
import { gameplayRuleSummaryDirectInputs } from "./gameplayRuleSummaryDirectInputs.js";

type Rule = CartridgeGameplayReport["conditional_rules"][number];
type Query = {
  packet: GameplayEffectControl;
  guard: Rule;
  effect: GameplayEffect;
  labels: Labels;
  scope: ReadonlySet<string>;
  accesses: ReadonlyMap<string, GameplayAccess>;
};

export function scopedGameplayEffectControlRule(
  query: Pick<Query, "guard" | "scope" | "accesses">,
): Rule {
  return {
    ...query.guard,
    condition: {
      ...query.guard.condition,
      subjects: query.guard.condition.subjects.filter((subject) => {
        if (subject.mask === 0 || !query.scope.has(subject.at_point_id))
          return false;
        if (
          subject.kind === "state-variable" &&
          subject.relation !== "actual-read"
        )
          return true;
        if (subject.access_ref === null) return false;
        const read = query.accesses.get(subject.access_ref);
        return (
          read?.kind === "read" &&
          read.purpose === "data" &&
          query.scope.has(read.point_id)
        );
      }),
    },
  };
}
function statements(query: Query, guard: Rule, labels: Labels) {
  const { packet, effect } = query,
    allocation = labels.allocation;
  allocation?.reserve(
    128 + (packet.guard_edge_ref.length + effect.point.id.length) * 2,
    "draft-effect-control-identities",
  );
  const condition = machineConditionContext(guard, labels),
    description = gameplayStateChangeDescription(effect, {
      labels,
      accesses: query.accesses,
    });
  const identity = {
    guard_edge_ref: packet.guard_edge_ref,
    effect_point_id: packet.effect_point_id,
    qualification: packet.qualification,
  };
  const nodes = gameplayReferences(
    allocation,
    "draft-effect-control-nodes",
    condition.mechanic_node_ids,
    [gameplayRuleId(packet.guard_edge_ref), gameplayEffectId(effect.point.id)],
  );
  const refs = gameplayReferences(
    allocation,
    "draft-effect-control-proof",
    packet.source_refs,
    condition.source_refs,
    effect.source_refs,
  );
  const make = (text: string, annotations: string[]): GameplayStatement => ({
    topic: "mechanic",
    text,
    basis:
      annotations.length === 0 ? "static-derivation" : "caller-interpretation",
    verification:
      annotations.length === 0 ? "machine-evidence" : "unverified-meaning",
    source_refs: refs,
    annotation_ids: annotations,
    mechanic_node_ids: nodes,
    effect_control: identity,
  });
  allocation?.reserve(512, "draft-effect-control-statements");
  return {
    control: make(
      gameplayText(
        allocation,
        "draft-effect-control-text",
      )`局部 ROM 门控：${condition.text}${guard.condition.outcome_basis === "caller-branch-choice" ? "此出口含调用者显式选路假设。" : ""}在共享 ROM 代码边界之前，仅该侧可到这条原更新候选指令 ${effect.point.id}（${effect.point.mnemonic ?? "指令名未知"}）；仍可能受后续条件限制，不保证执行。此关系不单独证明输入位的充分或必要作用，也不确认游戏结果。`,
      condition.annotation_ids,
    ),
    effect: make(
      gameplayText(
        allocation,
        "draft-effect-control-candidate",
      )`原更新候选指令记录：${description.text}。保留原写入是否确定和数值知识；局部门控不保证执行，也不增加真实更新计数。`,
      description.annotations,
    ),
  };
}

/** Full predicates and candidate effects retain distinct machine and caller statements. */
export function gameplayEffectControlNarratives(query: Query) {
  query.labels.allocation?.reserve(
    256 + query.guard.condition.subjects.length * 128,
    "draft-effect-control-scoped-subjects",
  );
  const guard = scopedGameplayEffectControlRule(query),
    allocation = query.labels.allocation;
  const machine = statements(
    query,
    guard,
    labelIndex(undefined, query.labels.bindings, allocation),
  );
  const interpreted = statements(query, guard, query.labels);
  allocation?.reserve(
    512 + guard.condition.subjects.length * 256,
    "draft-effect-control-inputs",
  );
  const controls =
    interpreted.control.annotation_ids.length === 0
      ? [machine.control]
      : [machine.control, interpreted.control];
  const effects =
    interpreted.effect.annotation_ids.length === 0
      ? [machine.effect]
      : [machine.effect, interpreted.effect];
  const input_uses = [
    ...gameplayRuleSummaryDirectInputs({
      rule: guard,
      guards: [],
      labels: query.labels,
      scope: query.scope,
      accesses: query.accesses,
    }),
  ].map((input) => input.use);
  return {
    guard,
    controls,
    effects,
    input_uses,
  };
}
