import type { CartridgeGameplayReport } from "./cartridgeGameplay.js";
import type { GameplayPlayGuideOwnerQuery } from "./gameplayPlayGuideTypes.js";
import type { GameplayGuardContinuation } from "./gameplayGuardContinuation.js";

type Rule = CartridgeGameplayReport["conditional_rules"][number];
type Query = Omit<GameplayPlayGuideOwnerQuery, "owner">;
export type GameplayExitContinuation = {
  to_rule: Rule;
  packet: GameplayGuardContinuation;
};

/** Retain one original next-condition hop; do not import its outgoing effects. */
export function gameplayExitContinuations(
  rule: Rule,
  query: Query,
): readonly GameplayExitContinuation[] {
  const allocation = query.allocation ?? query.labels.allocation;
  if (
    query.index.rules.get(rule.edge_ref) !== rule ||
    rule.admission !== "followed" ||
    !query.scope.has(rule.branch.id)
  )
    return [];
  const packets = query.index.guard_continuations?.get(rule.edge_ref) ?? [];
  allocation?.reserve(256 + packets.length * 192, "exit-continuations");
  const result: GameplayExitContinuation[] = [],
    seen = new Set<GameplayGuardContinuation>();
  for (const packet of packets) {
    if (seen.has(packet)) continue;
    const from = query.index.rules.get(packet.from_edge_ref),
      to_rule = query.index.rules.get(packet.to_edge_ref);
    if (
      packet.from_edge_ref !== rule.edge_ref ||
      from !== rule ||
      to_rule?.edge_ref !== packet.to_edge_ref ||
      to_rule.admission !== "followed" ||
      !query.scope.has(to_rule.branch.id) ||
      packet.corridor_point_ids.some((point) => !query.scope.has(point))
    )
      continue;
    allocation?.reserve(128, "exit-continuation-entry");
    seen.add(packet);
    result.push({ to_rule, packet });
  }
  return result;
}
