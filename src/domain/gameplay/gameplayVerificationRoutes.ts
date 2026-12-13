import type { GameplayVerificationTask } from "./gameplayVerificationTaskContract.js";
import {
  GameplayVerificationRouteGraph,
  type GameplayVerificationRouteQuery,
  type GameplayVerificationRouteNode,
  type GameplayVerificationRouteHop,
  type GameplayVerificationRouteStop,
} from "./gameplayVerificationRouteGraph.js";
import {
  gameplayVerificationRouteTask,
  gameplayVerificationRouteAnchors,
  gameplayVerificationRouteCandidates,
  type GameplayVerificationRouteAnchor,
  type GameplayVerificationRouteMode,
  type GameplayVerificationRouteCandidate,
} from "./gameplayVerificationRouteTasks.js";
import {
  gameplaySourceInputRoutes,
  gameplayVerificationRouteProof,
  type GameplaySourceInputRoute,
} from "./gameplaySourceInputRoutes.js";
export type { GameplaySourceInputRoute } from "./gameplaySourceInputRoutes.js";
export type {
  GameplayVerificationRouteQuery,
  GameplayVerificationRouteView,
  GameplayVerificationRouteNode,
  GameplayVerificationRouteHop,
  GameplayVerificationRouteStop,
} from "./gameplayVerificationRouteGraph.js";
export type { GameplayVerificationRouteAnchor } from "./gameplayVerificationRouteTasks.js";
export type GameplayVerificationRoute = {
  context: Pick<GameplayVerificationRouteQuery, "index" | "scope" | "labels">;
  task: GameplayVerificationTask;
  task_position: number;
  mode: GameplayVerificationRouteMode;
  anchors: readonly GameplayVerificationRouteAnchor[];
  nodes: readonly GameplayVerificationRouteNode[];
  hops: readonly GameplayVerificationRouteHop[];
  candidates: readonly GameplayVerificationRouteCandidate[];
  stops: readonly GameplayVerificationRouteStop[];
  source_refs: readonly string[];
};
function projectTask(
  graph: GameplayVerificationRouteGraph,
  task: GameplayVerificationTask,
  task_position: number,
): GameplayVerificationRoute {
  const owner = gameplayVerificationRouteTask(graph, task),
    mode =
      task.target.type === "outcome-meaning"
        ? "target-ancestors"
        : task.target.type === "control-meaning"
          ? "input-forward"
          : "navigation",
    original = owner === null ? [] : gameplayVerificationRouteAnchors(owner),
    seeds = original.map((anchor) => anchor.rule),
    selected =
      mode === "navigation"
        ? new Set(seeds)
        : graph.reach(
            seeds,
            mode === "target-ancestors" ? "backward" : "forward",
          ),
    { nodes, hops, stops } = graph.select(
      selected,
      mode === "navigation",
      mode === "target-ancestors",
    );
  if (owner === null) stops.push({ rule: null, reason: "invalid-task" });
  else if (original.length === 0)
    stops.push({ rule: null, reason: "missing-anchor" });
  if (mode === "navigation")
    stops.push({ rule: null, reason: "navigation-only" });
  const route: Omit<GameplayVerificationRoute, "source_refs"> = {
    context: {
      index: graph.query.index,
      scope: graph.query.scope,
      labels: graph.query.labels,
    },
    task,
    task_position,
    mode,
    anchors: original,
    nodes,
    hops,
    candidates:
      owner === null
        ? []
        : gameplayVerificationRouteCandidates(owner, selected, mode),
    stops,
  };
  return {
    ...route,
    source_refs:
      owner === null
        ? []
        : gameplayVerificationRouteProof(graph, route, route.task.source_refs),
  };
}

function reserveTaskRoutes(query: GameplayVerificationRouteQuery) {
  const allocation = query.allocation ?? query.labels.allocation,
    edges = query.clues.guard_continuations?.length ?? 0;
  allocation?.reserve(
    1024 +
      query.tasks.length *
        (512 + query.clues.conditional_rules.length * 640 + edges * 384),
    "verification-routes",
  );
}

/** Per-target navigation over finite original path certificates, without claiming feasibility. */
export function projectGameplayVerificationRoutes(
  query: GameplayVerificationRouteQuery,
): readonly GameplayVerificationRoute[] {
  if (query.tasks.length === 0) return [];
  reserveTaskRoutes(query);
  const graph = new GameplayVerificationRouteGraph(query);
  return query.tasks.map((task, position) =>
    projectTask(graph, task, position),
  );
}

/** Both reading families share one original graph; source readings never receive caller task authority. */
export function projectGameplayVerificationReadings(
  query: GameplayVerificationRouteQuery,
): {
  routes: readonly GameplayVerificationRoute[];
  source_input_routes: readonly GameplaySourceInputRoute[];
} {
  const allocation = query.allocation ?? query.labels.allocation;
  allocation?.reserve(512, "verification-readings");
  if (query.tasks.length === 0 && query.input_clues.length === 0)
    return { routes: [], source_input_routes: [] };
  if (query.tasks.length > 0) reserveTaskRoutes(query);
  const graph = new GameplayVerificationRouteGraph(query),
    routes = query.tasks.map((task, position) =>
      projectTask(graph, task, position),
    );
  return { routes, source_input_routes: gameplaySourceInputRoutes(graph) };
}
