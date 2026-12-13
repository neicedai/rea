import type {
  GameplayInputDataRoute,
  GameplayInputDataRouteQuery,
} from "./gameplayInputDataRoutes.js";
import type { GameplayConditionFormulaQuery } from "./gameplayConditionFormulaSuppliers.js";
import type { GameplayConditionDecision } from "./gameplayConditionDecision.js";
import type { GameplayFormulaTrace } from "./gameplayFormulaTrace.js";
import { gameplayFormulaTraceMatches } from "./gameplayFormulaTrace.js";

type Context = Pick<
  GameplayInputDataRouteQuery,
  "clues" | "index" | "scope" | "labels"
> & {
  source: GameplayInputDataRouteQuery["clues"]["source"];
  values: GameplayInputDataRouteQuery["clues"]["value_provenance"];
  flow_records: GameplayInputDataRouteQuery["clues"]["memory_flows"];
  flow_proofs: GameplayInputDataRouteQuery["index"]["memory_flow_proofs"];
};
type Original = {
  context: Context;
  trace: GameplayFormulaTrace;
  rule: GameplayConditionDecision["rule"] | null;
};
let originals: WeakMap<GameplayInputDataRoute, Original> | undefined;

/** Bind and protect only private reading wrappers; original native/canonical objects remain mutable. */
export function registerGameplayInputDataRoutes(
  routes: GameplayInputDataRoute[],
  query: GameplayInputDataRouteQuery,
): readonly GameplayInputDataRoute[] {
  const allocation = query.allocation ?? query.labels.allocation;
  allocation?.reserve(512 + routes.length * 512, "input-data-route-ownership");
  originals ??= new WeakMap();
  const context: Context = {
    clues: query.clues,
    index: query.index,
    scope: query.scope,
    labels: query.labels,
    source: query.clues.source,
    values: query.clues.value_provenance,
    flow_records: query.clues.memory_flows,
    flow_proofs: query.index.memory_flow_proofs,
  };
  for (const route of routes) {
    allocation?.reserve(
      256 +
        (route.writes.length + route.task_links.length + route.stops.length) *
          128,
      "input-data-route-private-wrappers",
    );
    for (const item of route.writes) Object.freeze(item);
    for (const item of route.task_links) Object.freeze(item);
    for (const item of route.stops) Object.freeze(item);
    Object.freeze(route.writes);
    Object.freeze(route.task_links);
    Object.freeze(route.stops);
    Object.freeze(route.candidates);
    Object.freeze(route.source_refs);
    Object.freeze(route.context);
    Object.freeze(route.target);
    Object.freeze(route.graph.nodes);
    Object.freeze(route.graph.edges);
    Object.freeze(route.graph.roots);
    Object.freeze(route.graph);
    originals.set(route, {
      context,
      trace:
        route.target.kind === "condition"
          ? route.target.analysis.formula.trace
          : route.target.analysis.trace,
      rule:
        route.target.kind === "condition"
          ? route.target.analysis.formula.decision.rule
          : null,
    });
    Object.freeze(route);
  }
  return Object.freeze(routes);
}

function unchangedFlows(
  original: Context,
  query: GameplayConditionFormulaQuery,
): boolean {
  const records = query.clues.memory_flows,
    proofs = original.flow_proofs;
  return (
    records === original.flow_records &&
    proofs === query.index.memory_flow_proofs &&
    (records === undefined
      ? proofs === undefined
      : proofs !== undefined &&
        records.length === proofs.length &&
        records.every((packet, index) => proofs[index] === packet))
  );
}

/** New views consume original prepared routes instead of rebuilding byte-DAG admission. */
export function gameplayInputDataRouteMatches(
  route: GameplayInputDataRoute,
  query: GameplayConditionFormulaQuery,
): boolean {
  const original = originals?.get(route),
    context = original?.context,
    trace =
      route.target.kind === "condition"
        ? route.target.analysis.formula.trace
        : route.target.analysis.trace,
    rule =
      route.target.kind === "condition"
        ? route.target.analysis.formula.decision.rule
        : null;
  return (
    original !== undefined &&
    context !== undefined &&
    original.trace === trace &&
    original.rule === rule &&
    context.clues === query.clues &&
    context.index === query.index &&
    context.scope === query.scope &&
    context.labels === query.labels &&
    context.source === query.clues.source &&
    context.values === query.clues.value_provenance &&
    unchangedFlows(context, query) &&
    query.index.accesses.get(route.read.source_ref) === route.read &&
    query.index.inputs.get(route.read.source_ref) === route.input &&
    query.scope.has(route.read.point_id) &&
    gameplayFormulaTraceMatches(trace, query)
  );
}
