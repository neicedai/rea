import type { GameplayAccess } from "./cartridgeGameplay.js";
import type { GameplayInputRoleClue } from "./gameplayInputRoleClues.js";
import type {
  GameplayVerificationRouteGraph,
  GameplayVerificationRouteQuery,
  GameplayVerificationRouteNode,
  GameplayVerificationRouteHop,
  GameplayVerificationRouteStop,
} from "./gameplayVerificationRouteGraph.js";
import type { GameplayVerificationRouteAnchor } from "./gameplayVerificationRouteTasks.js";
import {
  gameplayVerificationForwardCandidates,
  gameplayVerificationRouteCandidatePart,
  type GameplayVerificationRouteCandidate,
} from "./gameplayVerificationRouteTasks.js";
import {
  gameplayVerificationInputAnchors,
  type GameplayVerificationInputAnchor,
} from "./gameplayVerificationInputAnchors.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayReferenceValues } from "./gameplayAllocationCollections.js";

export type GameplaySourceInputRoute = {
  context: Pick<GameplayVerificationRouteQuery, "index" | "scope" | "labels">;
  input: GameplayInputRoleClue;
  anchors: readonly GameplayVerificationInputAnchor[];
  nodes: readonly GameplayVerificationRouteNode[];
  hops: readonly GameplayVerificationRouteHop[];
  candidates: readonly GameplayVerificationRouteCandidate[];
  stops: readonly GameplayVerificationRouteStop[];
  source_refs: readonly string[];
};
type Proof = Pick<
  GameplaySourceInputRoute,
  "nodes" | "hops" | "candidates" | "stops"
> & { anchors: readonly GameplayVerificationRouteAnchor[] };

/** Shared proof ordering preserves the existing task reading while source readings add no fake task. */
export function gameplayVerificationRouteProof(
  graph: GameplayVerificationRouteGraph,
  route: Proof,
  initial: Iterable<string>,
) {
  function* proofs() {
    yield* initial;
    for (const node of route.nodes) {
      yield node.rule.edge_ref;
      yield* node.rule.condition.producer_refs;
      yield* node.rule.condition.predicate_refs;
      for (const event of node.events) yield* event.event.source_refs;
      for (const decision of node.decisions) yield* decision.source_refs;
    }
    yield* gameplayReferenceValues(route.hops, (hop) => hop.packet.source_refs);
    for (const stop of route.stops) yield* stop.packet?.source_refs ?? [];
    for (const anchor of route.anchors) yield* anchor.role?.source_refs ?? [];
    for (const candidate of route.candidates)
      for (const view of graph.nodes.get(candidate.rule)?.views ?? [])
        for (const part of view.query.owner.candidate_results)
          if (
            graph.statements.has(part.statement) &&
            gameplayVerificationRouteCandidatePart(
              part,
              candidate.rule,
              candidate.outcome.id,
            )
          )
            yield* part.statement.source_refs;
  }
  return gameplayReferences(
    graph.allocation,
    "verification-route-proof",
    proofs(),
  );
}

function projectInput(
  graph: GameplayVerificationRouteGraph,
  input: GameplayInputRoleClue,
  anchors: readonly GameplayVerificationInputAnchor[],
): GameplaySourceInputRoute {
  graph.allocation?.reserve(
    512 + anchors.length * 128,
    "source-input-route-seeds",
  );
  const seeds = anchors.map((anchor) => anchor.rule),
    selected = graph.reach(seeds, "forward"),
    { nodes, hops, stops } = graph.select(selected, false, false),
    route: Omit<GameplaySourceInputRoute, "source_refs"> = {
      context: {
        index: graph.query.index,
        scope: graph.query.scope,
        labels: graph.query.labels,
      },
      input,
      anchors,
      nodes,
      hops,
      candidates: gameplayVerificationForwardCandidates(graph, selected),
      stops,
    };
  return {
    ...route,
    source_refs: gameplayVerificationRouteProof(
      graph,
      route,
      input.source_refs,
    ),
  };
}

/** Original condition/gate input roles seed forward reading; other source roles keep their own meaning. */
export function gameplaySourceInputRoutes(
  graph: GameplayVerificationRouteGraph,
): readonly GameplaySourceInputRoute[] {
  const { query, allocation } = graph;
  allocation?.reserve(
    512 + query.input_clues.length * 256,
    "source-input-routes",
  );
  const result: GameplaySourceInputRoute[] = [],
    retained = new Map<GameplayAccess, Set<number | null>>();
  for (const input of query.input_clues) {
    if (!input.mask_known || retained.get(input.read)?.has(input.mask))
      continue;
    const anchors = gameplayVerificationInputAnchors(
      graph,
      input,
      graph.statements,
    );
    if (anchors.length === 0) continue;
    allocation?.reserve(384, "source-input-route-identity");
    const masks = retained.get(input.read) ?? new Set<number | null>();
    masks.add(input.mask);
    retained.set(input.read, masks);
    result.push(projectInput(graph, input, anchors));
  }
  return result;
}
