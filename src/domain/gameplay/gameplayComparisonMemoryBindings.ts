import type {
  CartridgeGameplayReport,
  GameplayAccess,
  GameplayEffect,
} from "./cartridgeGameplay.js";
import type { GameplayPlayGuideOwnerQuery } from "./gameplayPlayGuideTypes.js";
import type { GameplayComparisonMemorySource } from "./gameplayComparisonMemorySource.js";
import type { GameplayValueComparison } from "./gameplayValueProvenance.js";
import {
  gameplayComparisonId,
  gameplayValueId,
} from "./gameplayValueProvenanceGraph.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";

type Query = GameplayPlayGuideOwnerQuery;
export type GameplayComparisonMemoryBinding = {
  packet: GameplayComparisonMemorySource;
  read: GameplayAccess;
  write: GameplayAccess;
  effect: GameplayEffect;
  comparison: GameplayValueComparison;
  rule: CartridgeGameplayReport["conditional_rules"][number];
};

/** Original member effects retain their canonical object identity and raw point lookup. */
export function gameplayOwnerEffects(
  query: Query,
): ReadonlyMap<string, GameplayEffect> {
  const allocation = query.allocation ?? query.labels.allocation;
  let references = 0;
  for (const part of query.owner.state_changes)
    references += part.mechanic_node_ids.length;
  allocation?.reserve(256 + references * 192, "draft-physical-owner-effects");
  const effects = new Map<string, GameplayEffect>();
  for (const part of query.owner.state_changes)
    for (const id of part.mechanic_node_ids) {
      const effect = query.index.effects.get(id);
      if (effect === undefined || !query.scope.has(effect.point.id)) continue;
      allocation?.reserve(
        64 + effect.point.id.length * 2,
        "draft-comparison-source-effect-id",
      );
      if (query.index.effects.get(gameplayEffectId(effect.point.id)) === effect)
        effects.set(effect.point.id, effect);
    }
  return effects;
}

/** Only an original final definite physical write can anchor an actual read relation. */
export function gameplayPhysicalWrite(
  effect: GameplayEffect,
  write: GameplayAccess,
  bytePosition?: 0 | 1 | null,
): boolean {
  const fact = effect.write_facts.find(
    (item) => item.write_ref === write.source_ref,
  );
  return (
    write.kind === "write" &&
    write.purpose === "data" &&
    write.point_id === effect.point.id &&
    fact?.certainty === "definite" &&
    (fact.phase === "store" || fact.phase === "rmw-result") &&
    (bytePosition === undefined || fact.byte_position === bytePosition) &&
    effect.writes.some(
      (item) =>
        item.source_ref === write.source_ref &&
        item.point_id === write.point_id &&
        item.space === write.space &&
        item.address === write.address,
    )
  );
}

function originalComparison(query: Query) {
  const rule = query.index.rules.get(query.owner.condition_ref);
  if (rule?.admission !== "followed" || !query.scope.has(rule.branch.id))
    return null;
  const condition = query.index.value_conditions
    ?.get(rule.branch.id)
    ?.get(rule.condition.flag);
  return condition !== undefined &&
    condition.point_id === rule.branch.id &&
    condition.flag === rule.condition.flag &&
    "comparison_id" in condition
    ? { rule, condition }
    : null;
}

function pathInScope(packet: GameplayComparisonMemorySource, query: Query) {
  for (const byte of packet.value_path) {
    const node = query.index.values.get(
      gameplayValueId(
        byte.node_id,
        query.allocation ?? query.labels.allocation,
      ),
    );
    if (node === undefined || !query.scope.has(node.point_id)) return false;
  }
  return true;
}

function actualAccesses(
  packet: GameplayComparisonMemorySource,
  effect: GameplayEffect,
  query: Query,
) {
  const read = query.index.accesses.get(packet.read_ref),
    write = query.index.accesses.get(packet.write_ref);
  return read?.kind === "read" &&
    read.purpose === "data" &&
    read.point_id === packet.read_point_id &&
    query.scope.has(read.point_id) &&
    write !== undefined &&
    query.scope.has(write.point_id) &&
    (read.space === "nes-ram" || read.space === "snes-wram") &&
    read.address !== null &&
    read.space === write.space &&
    read.address === write.address &&
    gameplayPhysicalWrite(effect, write, packet.write_byte_position)
    ? { read, write }
    : null;
}

function qualified(
  packet: GameplayComparisonMemorySource,
  comparison: GameplayValueComparison,
  read: GameplayAccess,
) {
  const nes = comparison.model === "nes-2a03";
  return (
    packet.qualification ===
      (nes
        ? "conditional-trace-register-value"
        : "local-discovery-register-value") &&
    read.space === (nes ? "nes-ram" : "snes-wram") &&
    (nes
      ? packet.memory_qualification === "conditional-trace-last-writer"
      : packet.memory_qualification === "local-path-last-writer" ||
        packet.memory_qualification === "local-join-last-writer") &&
    packet.source_refs.includes(packet.read_ref) &&
    packet.source_refs.includes(packet.write_ref)
  );
}

/** Shared selection for the original narrative and leading physical card; no new recipe proof. */
export function gameplayComparisonMemoryBindings(
  effect: GameplayEffect,
  query: Query,
  owned: ReadonlyMap<string, GameplayEffect> = gameplayOwnerEffects(query),
): readonly GameplayComparisonMemoryBinding[] | null {
  if (owned.get(effect.point.id) !== effect) return null;
  const selected = originalComparison(query);
  if (selected === null) return null;
  const allocation = query.allocation ?? query.labels.allocation,
    comparison = query.index.comparisons.get(
      gameplayComparisonId(selected.condition.comparison_id, allocation),
    ),
    packets =
      query.index.comparison_memory_sources
        ?.get(selected.condition.comparison_id)
        ?.get(effect.point.id) ?? [];
  allocation?.reserve(
    128 + packets.length * 256,
    "draft-comparison-source-narratives",
  );
  const bindings: GameplayComparisonMemoryBinding[] = [];
  if (comparison === undefined || !query.scope.has(comparison.point_id))
    return bindings;
  for (const packet of packets) {
    if (
      packet.comparison_id !== comparison.id ||
      packet.effect_point_id !== effect.point.id ||
      !pathInScope(packet, query)
    )
      continue;
    const accesses = actualAccesses(packet, effect, query);
    if (accesses !== null && qualified(packet, comparison, accesses.read))
      bindings.push({
        packet,
        ...accesses,
        effect,
        comparison,
        rule: selected.rule,
      });
  }
  return bindings;
}
