import type { GameplayClues } from "./cartridgeGameplayProjection.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayMechanicGraph } from "./gameplayExplanation.js";
import { gameplayRuleId } from "./gameplayMechanicGraph.js";

/** Path order is a separate relation; it never expands direct effect ownership. */
export function appendGameplayGuardContinuationGraph(
  clues: Pick<GameplayClues, "conditional_rules" | "guard_continuations">,
  links: GameplayMechanicGraph["links"],
  allocation?: GameplayAllocation,
): void {
  if (clues.guard_continuations === undefined) return;
  allocation?.reserve(
    128 + clues.conditional_rules.length * 128,
    "graph-guard-rule-index",
  );
  const rules = new Map(
    clues.conditional_rules.map((rule) => [rule.edge_ref, rule]),
  );
  for (const packet of clues.guard_continuations) {
    const from = rules.get(packet.from_edge_ref),
      to = rules.get(packet.to_edge_ref);
    if (from?.admission !== "followed" || to?.admission !== "followed")
      throw new TypeError(
        "Guard continuation requires its original followed conditions",
      );
    allocation?.reserve(512, "graph-guard-continuation");
    links.push({
      from: gameplayRuleId(from.edge_ref),
      to: gameplayRuleId(to.edge_ref),
      kind: "guard-continuation",
      relation: packet.qualification,
      at_point_id: to.branch.id,
      role: null,
      byte_position: null,
      mask: null,
      guard_path: {
        from_edge_ref: packet.from_edge_ref,
        to_edge_ref: packet.to_edge_ref,
        qualification: packet.qualification,
      },
      source_refs: packet.source_refs,
    });
  }
}
