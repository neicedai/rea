import type {
  CartridgeGameplayReport,
  GameplayAccess,
  GameplayEffect,
} from "./cartridgeGameplay.js";
import type {
  GameplayPlayGuideOwnerQuery,
  GameplayStoredComparisonAssociation,
} from "./gameplayPlayGuideTypes.js";
import type {
  GameplayValueComparison,
  GameplayValueCondition,
} from "./gameplayValueProvenance.js";
import {
  gameplayComparisonId,
  gameplayValueId,
} from "./gameplayValueProvenanceGraph.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";

type Rule = CartridgeGameplayReport["conditional_rules"][number];
export type GameplayStoredComparisonQuery = Omit<
  GameplayPlayGuideOwnerQuery,
  "owner"
>;
type Query = GameplayStoredComparisonQuery;
type Packet = GameplayStoredComparisonAssociation["packet"];
type Write = GameplayAccess & {
  space: "nes-ram" | "snes-wram";
  address: number;
};
export type GameplayStoredComparisonBinding =
  GameplayStoredComparisonAssociation & {
    rule: Rule;
    condition: Extract<GameplayValueCondition, { comparison_id: string }>;
    comparison: GameplayValueComparison;
    effect: GameplayEffect;
    write: Write;
  };

export function gameplayStoredComparisonContext(original: Query): Query {
  const allocation = original.allocation ?? original.labels.allocation;
  if (
    original.allocation === allocation &&
    original.labels.allocation === allocation
  )
    return original;
  allocation?.reserve(256, "draft-stored-result-query");
  return {
    ...original,
    allocation,
    labels:
      original.labels.allocation === allocation
        ? original.labels
        : { ...original.labels, allocation },
  };
}

function originalComparison(rule: Rule, query: Query) {
  if (rule.admission !== "followed" || !query.scope.has(rule.branch.id))
    return null;
  const condition = query.index.value_conditions
    ?.get(rule.branch.id)
    ?.get(rule.condition.flag);
  if (
    condition === undefined ||
    condition.point_id !== rule.branch.id ||
    condition.flag !== rule.condition.flag ||
    !("comparison_id" in condition)
  )
    return null;
  const comparison = query.index.comparisons.get(
    gameplayComparisonId(condition.comparison_id, query.allocation),
  );
  return comparison === undefined || !query.scope.has(comparison.point_id)
    ? null
    : { condition, comparison };
}

function scopedPacket(packet: Packet, query: Query) {
  if (
    !query.scope.has(packet.effect_point_id) ||
    !query.scope.has(packet.comparison_point_id) ||
    !packet.history.point_ids.every((point) => query.scope.has(point))
  )
    return false;
  for (const path of [packet.operand_path, packet.store_path])
    for (const source of path) {
      const node = query.index.values.get(
        gameplayValueId(source.node_id, query.allocation),
      );
      if (node === undefined || !query.scope.has(node.point_id)) return false;
    }
  return true;
}

function scopedOperations(
  association: GameplayStoredComparisonAssociation,
  query: Query,
) {
  if (association.kind === "identity") return true;
  for (const index of association.packet.transformation_path_indices) {
    const source = association.packet.operand_path[index];
    if (source === undefined) return false;
    const node = query.index.values.get(
      gameplayValueId(source.node_id, query.allocation),
    );
    if (
      node === undefined ||
      !query.scope.has(node.point_id) ||
      (node.kind !== "arithmetic" &&
        node.kind !== "logical" &&
        node.kind !== "unary")
    )
      return false;
  }
  return true;
}

function actualStore(packet: Packet, query: Query) {
  query.allocation?.reserve(
    64 + packet.effect_point_id.length * 2,
    "draft-stored-result-effect-id",
  );
  const effect = query.index.effects.get(
      gameplayEffectId(packet.effect_point_id),
    ),
    write = query.index.accesses.get(packet.write_ref);
  if (
    effect === undefined ||
    effect.point.id !== packet.effect_point_id ||
    write?.kind !== "write" ||
    write.purpose !== "data" ||
    write.source_ref !== packet.write_ref ||
    write.point_id !== effect.point.id ||
    !query.scope.has(write.point_id) ||
    (write.space !== "nes-ram" && write.space !== "snes-wram") ||
    write.address === null
  )
    return null;
  const fact = effect.write_facts.find(
    (item) => item.write_ref === write.source_ref,
  );
  return fact?.phase === "store" &&
    fact.certainty === "definite" &&
    fact.byte_position === packet.write_byte_position &&
    effect.writes.some(
      (item) =>
        item.source_ref === write.source_ref &&
        item.point_id === effect.point.id,
    )
    ? { effect, write: write as Write }
    : null;
}

/** Select scoped admitted certificates, without rebuilding identity or history proofs. */
export function gameplayScopedStoredComparisonBindings(
  rule: Rule,
  originalQuery: Query,
): readonly GameplayStoredComparisonBinding[] {
  const query = gameplayStoredComparisonContext(originalQuery);
  query.allocation?.reserve(128, "draft-stored-result-binding-context");
  const original = originalComparison(rule, query);
  if (original === null) return [];
  const associations =
    query.index.stored_comparisons?.get(original.comparison.id) ?? [];
  query.allocation?.reserve(
    128 + associations.length * 256,
    "draft-stored-result-bindings",
  );
  const result: GameplayStoredComparisonBinding[] = [];
  for (const association of associations) {
    const { packet } = association;
    if (
      packet.comparison_id !== original.comparison.id ||
      packet.comparison_point_id !== original.comparison.point_id ||
      !scopedPacket(packet, query) ||
      !scopedOperations(association, query)
    )
      continue;
    const store = actualStore(packet, query);
    if (store !== null)
      result.push({ ...association, rule, ...original, ...store });
  }
  return result;
}
