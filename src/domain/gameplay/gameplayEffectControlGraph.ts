import type { GameplayClues } from "./cartridgeGameplayProjection.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayMechanicGraph } from "./gameplayExplanation.js";
import { gameplayEffectId, gameplayRuleId } from "./gameplayMechanicGraph.js";

/** The existing effect node keeps its sole native owner; this edge proves a local gate. */
export function appendGameplayEffectControlGraph(
  clues: Pick<
    GameplayClues,
    "guard_effect_controls" | "conditional_rules" | "state_changes"
  >,
  links: GameplayMechanicGraph["links"],
  allocation?: GameplayAllocation,
) {
  if (clues.guard_effect_controls === undefined) return;
  allocation?.reserve(
    256 + (clues.conditional_rules.length + clues.state_changes.length) * 128,
    "graph-effect-control-index",
  );
  const rules = new Map(
    clues.conditional_rules.map((rule) => [rule.edge_ref, rule]),
  );
  const effects = new Map(
    clues.state_changes.map((effect) => [effect.point.id, effect]),
  );
  for (const packet of clues.guard_effect_controls) {
    const guard = rules.get(packet.guard_edge_ref),
      opposite = rules.get(packet.opposite_edge_ref),
      effect = effects.get(packet.effect_point_id);
    if (
      guard?.admission !== "followed" ||
      opposite?.admission !== "followed" ||
      guard.branch.id !== opposite.branch.id ||
      effect === undefined
    )
      throw new TypeError(
        "Effect control requires its original outcomes and candidate effect",
      );
    allocation?.reserve(
      512 + (guard.edge_ref.length + effect.point.id.length) * 2,
      "graph-effect-control",
    );
    links.push({
      from: gameplayRuleId(guard.edge_ref),
      to: gameplayEffectId(effect.point.id),
      kind: "effect-control",
      at_point_id: effect.point.id,
      relation: packet.qualification,
      role: null,
      byte_position: null,
      mask: null,
      effect_control: {
        guard_edge_ref: packet.guard_edge_ref,
        effect_point_id: packet.effect_point_id,
        qualification: packet.qualification,
      },
      source_refs: packet.source_refs,
    });
  }
}
