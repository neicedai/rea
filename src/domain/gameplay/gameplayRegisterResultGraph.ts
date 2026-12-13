import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayMechanicGraph } from "./gameplayExplanation.js";
import type {
  GameplayValueProvenance,
  GameplayValueRegisterResult,
} from "./gameplayValueProvenance.js";
import { gameplayValueId } from "./gameplayValueProvenanceGraph.js";

export function gameplayRegisterResultId(
  id: string,
  allocation?: GameplayAllocation,
) {
  allocation?.reserve(96 + id.length * 2, "graph-register-result-identity");
  return `register-result:${id}`;
}

/** Full result metadata stays distinct from value production and the later flag use. */
export function appendGameplayRegisterResultGraph(
  results: readonly GameplayValueRegisterResult[],
  qualification: GameplayValueProvenance["qualification"],
  owner: {
    add: (node: GameplayMechanicGraph["nodes"][number]) => void;
    links: GameplayMechanicGraph["links"];
    allocation?: GameplayAllocation | undefined;
  },
) {
  for (const result of results) {
    owner.allocation?.reserve(512, "graph-register-result");
    const id = gameplayRegisterResultId(result.id, owner.allocation);
    owner.add({
      id,
      kind: "register-result",
      point_id: result.point_id,
      space: null,
      address: null,
      source_refs: result.source_refs,
    });
    for (const [position, source] of result.sources.entries()) {
      if (source === null) continue;
      owner.allocation?.reserve(320, "graph-register-result-source");
      owner.links.push({
        from: gameplayValueId(source.node_id, owner.allocation),
        to: id,
        kind: "register-result-source",
        at_point_id: result.point_id,
        relation: qualification,
        role: null,
        byte_position: null,
        mask: null,
        result_mapping: {
          source_byte_position: source.byte_position,
          result_byte_position: position === 0 ? 0 : 1,
        },
        source_refs: result.source_refs,
      });
    }
  }
}
