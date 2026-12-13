import type {
  CartridgeGameplayReport,
  GameplayEffect,
} from "./cartridgeGameplay.js";
import type { GameplayPlayGuideOwnerQuery } from "./gameplayPlayGuideTypes.js";
import type {
  GameplayMemoryFlags,
  GameplayMemoryResult,
} from "./gameplayMemoryFlags.js";
import {
  gameplayValueOperationFlag,
  type GameplayValueComparison,
  type GameplayValueCondition,
  type GameplayValueFlagOperation,
  type GameplayValueProvenance,
  type GameplayValueRegisterResult,
  type GameplayValueMemoryTest,
} from "./gameplayValueProvenance.js";
import {
  gameplayValueId,
  gameplayComparisonId,
  gameplayMemoryTestId,
} from "./gameplayValueProvenanceGraph.js";
import { gameplayRegisterResultId } from "./gameplayRegisterResultGraph.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import {
  gameplayMemoryFlag,
  gameplayMemoryResultEffect,
} from "./gameplayMemoryResult.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayMemoryTestSourceMatches } from "./gameplayValueSourceQualification.js";

type Context = Pick<
  GameplayPlayGuideOwnerQuery,
  "index" | "scope" | "labels" | "allocation"
>;
type Query = Context &
  (
    | { owner: GameplayPlayGuideOwnerQuery["owner"]; rule?: never }
    | { rule: Rule; owner?: never }
  );
type Rule = CartridgeGameplayReport["conditional_rules"][number];
type Root = GameplayValueCondition;
type Native = GameplayMemoryFlags["z"];
type Qualification = GameplayValueProvenance["qualification"] | null;
export type GameplayConditionDecisionReason =
  | "missing-root"
  | "missing-producer"
  | "missing-native-flag"
  | "unscoped"
  | "invalid"
  | "ambiguous";
type ValueNative<Kind, Binding, Producer> = {
  kind: Kind;
  root: Binding;
  producer: Producer;
  native: Native;
  qualification: Qualification;
};
export type GameplayConditionDecisionNative =
  | ValueNative<
      "memory-test",
      Extract<Root, { memory_test_id: string }>,
      GameplayValueMemoryTest
    >
  | ValueNative<
      "comparison",
      Extract<Root, { comparison_id: string }>,
      GameplayValueComparison
    >
  | ValueNative<
      "operation",
      Extract<Root, { operation_id: string }>,
      GameplayValueFlagOperation
    >
  | ValueNative<
      "register-result",
      Extract<Root, { register_result_id: string }>,
      GameplayValueRegisterResult
    >
  | {
      kind: "memory-result";
      root: GameplayMemoryResult;
      producer: GameplayEffect;
      native: Native;
      qualification: GameplayMemoryResult["qualification"];
    }
  | { kind: "unavailable"; reason: GameplayConditionDecisionReason };
export type GameplayConditionDecision = {
  rule: Rule;
  native: GameplayConditionDecisionNative;
  source_refs: readonly string[];
};

const unavailable = (
  reason: GameplayConditionDecisionReason,
): GameplayConditionDecisionNative => ({ kind: "unavailable", reason });

function common(
  rule: Rule,
  root: Root | GameplayMemoryResult,
  native: Native | undefined,
): GameplayConditionDecisionReason | null {
  if (native === undefined) return "missing-native-flag";
  if (
    !root.source_refs.includes(native.source_ref) ||
    (native.value !== null && native.value !== rule.condition.value)
  )
    return "invalid";
  return null;
}

function operationDecision(
  root: Extract<Root, { operation_id: string }>,
  rule: Rule,
  query: Context,
): GameplayConditionDecisionNative {
  const qualification = query.index.value_qualification ?? null;
  const producer = query.index.values.get(
    gameplayValueId(root.operation_id, query.allocation),
  );
  if (producer === undefined) return unavailable("missing-producer");
  if (!query.scope.has(producer.point_id)) return unavailable("unscoped");
  if (
    producer.kind !== "arithmetic" &&
    producer.kind !== "logical" &&
    producer.kind !== "unary"
  )
    return unavailable("invalid");
  const native = gameplayValueOperationFlag(producer, root.flag),
    reason = common(rule, root, native);
  if (reason !== null) return unavailable(reason);
  return native !== undefined && producer.id === root.operation_id
    ? { kind: "operation", root, producer, native, qualification }
    : unavailable("invalid");
}

function memoryTestDecision(
  root: Extract<Root, { memory_test_id: string }>,
  rule: Rule,
  query: Context,
): GameplayConditionDecisionNative {
  const qualification = query.index.value_qualification ?? null;

  const producer = query.index.memory_tests?.get(
    gameplayMemoryTestId(root.memory_test_id, query.allocation),
  );
  if (producer === undefined) return unavailable("missing-producer");
  if (
    !gameplayMemoryTestSourceMatches(
      producer,
      query.index.source,
      qualification,
    )
  )
    return unavailable("invalid");
  if (!query.scope.has(producer.point_id)) return unavailable("unscoped");
  const native = producer.flags_after.z,
    reason = common(rule, root, native);
  if (reason !== null) return unavailable(reason);
  return producer.id === root.memory_test_id && root.flag === "z"
    ? { kind: "memory-test", root, producer, native, qualification }
    : unavailable("invalid");
}

function valueDecision(
  root: Root,
  rule: Rule,
  query: Context,
): GameplayConditionDecisionNative {
  if (root.point_id !== rule.branch.id || root.flag !== rule.condition.flag)
    return unavailable("invalid");
  const qualification = query.index.value_qualification ?? null;
  if ("operation_id" in root) return operationDecision(root, rule, query);
  if ("memory_test_id" in root) return memoryTestDecision(root, rule, query);
  if ("comparison_id" in root) {
    const producer = query.index.comparisons.get(
      gameplayComparisonId(root.comparison_id, query.allocation),
    );
    if (producer === undefined) return unavailable("missing-producer");
    if (!query.scope.has(producer.point_id)) return unavailable("unscoped");
    const native = producer.flags_after[root.flag],
      reason = common(rule, root, native);
    if (reason !== null) return unavailable(reason);
    return producer.id === root.comparison_id
      ? { kind: "comparison", root, producer, native, qualification }
      : unavailable("invalid");
  }
  const producer = query.index.register_results.get(
    gameplayRegisterResultId(root.register_result_id, query.allocation),
  );
  if (producer === undefined) return unavailable("missing-producer");
  if (!query.scope.has(producer.point_id)) return unavailable("unscoped");
  const native = producer.flags_after[root.flag],
    reason = common(rule, root, native);
  if (reason !== null) return unavailable(reason);
  return producer.id === root.register_result_id
    ? { kind: "register-result", root, producer, native, qualification }
    : unavailable("invalid");
}

function memoryDecision(
  root: GameplayMemoryResult,
  rule: Rule,
  query: Context,
): GameplayConditionDecisionNative {
  query.allocation?.reserve(
    64 + root.effect_point_id.length * 2,
    "condition-decision-effect-key",
  );
  const producer = query.index.effects.get(
    gameplayEffectId(root.effect_point_id),
  );
  if (producer === undefined) return unavailable("missing-producer");
  if (!query.scope.has(producer.point.id)) return unavailable("unscoped");
  query.allocation?.reserve(
    256 + root.effect_point_id.length * 2,
    "condition-decision-effect-map",
  );
  const effects = new Map([[root.effect_point_id, producer]]),
    native = gameplayMemoryFlag(producer.flags_after, rule.condition.flag);
  if (native === undefined) return unavailable("missing-native-flag");
  const reason = common(rule, root, native);
  if (reason !== null) return unavailable(reason);
  return producer.point.id === root.effect_point_id &&
    gameplayMemoryResultEffect(root, rule.condition.flag, effects) ===
      producer &&
    rule.condition.predicate_refs.includes(native.source_ref)
    ? {
        kind: "memory-result",
        root,
        producer,
        native,
        qualification: root.qualification,
      }
    : unavailable("invalid");
}

function selectedRule(original: Query): Rule | null {
  const rule =
    original.rule ??
    (original.owner === undefined
      ? undefined
      : original.index.rules.get(original.owner.condition_ref));
  if (
    (original.rule !== undefined && original.owner !== undefined) ||
    rule?.admission !== "followed" ||
    original.index.rules.get(rule.edge_ref) !== rule ||
    !original.scope.has(rule.branch.id)
  )
    return null;
  return rule;
}

/** Read only an explicit original flag use, independently of upstream actions and branch choice. */
export function projectGameplayConditionDecision(
  original: Query,
): GameplayConditionDecision | null {
  const rule = selectedRule(original);
  if (rule === null) return null;
  const allocation = original.allocation ?? original.labels.allocation;
  allocation?.reserve(768, "condition-decision");
  const query =
      original.allocation === allocation
        ? original
        : { ...original, allocation },
    root = query.index.value_conditions
      ?.get(rule.branch.id)
      ?.get(rule.condition.flag),
    memory = rule.condition.memory_result,
    native =
      root !== undefined && memory !== undefined
        ? unavailable("ambiguous")
        : root !== undefined
          ? valueDecision(root, rule, query)
          : memory !== undefined
            ? memoryDecision(memory, rule, query)
            : unavailable("missing-root");
  return {
    rule,
    native,
    source_refs: gameplayReferences(
      allocation,
      "condition-decision-proof",
      [rule.edge_ref],
      rule.condition.producer_refs,
      rule.condition.predicate_refs,
      root?.source_refs ?? [],
      memory?.source_refs ?? [],
      native.kind === "unavailable" ? [] : native.producer.source_refs,
    ),
  };
}
