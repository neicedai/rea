import type { GameplayAccess } from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayComparisonIndex } from "./gameplayComparisonFacts.js";
import type { GameplayComparisonGameSide } from "./gameplayComparisonGames.js";
import {
  gameplayDraftReading,
  type GameplayDraftReading,
} from "./gameplayDraftReadings.js";
import type { GameplayExplanationEntry } from "./gameplayExplanationEntries.js";
import type { GameplayStateBehaviorEvent } from "./gameplayStateBehaviors.js";
import type {
  GameplayVerificationRoute,
  GameplayVerificationRouteAnchor,
} from "./gameplayVerificationRoutes.js";
import { GameplayVerificationRouteGraph } from "./gameplayVerificationRouteGraph.js";
import {
  gameplayVerificationRouteTask,
  gameplayVerificationRouteAnchors,
  gameplayVerificationForwardCandidates,
} from "./gameplayVerificationRouteTasks.js";
import { gameplayInputDataRouteMatches } from "./gameplayInputDataRouteContext.js";
import type { GameplaySourceInputRoute } from "./gameplaySourceInputRoutes.js";
import { gameplayVerificationInputAnchors } from "./gameplayVerificationInputAnchors.js";

export type GameplayComparisonPlanSideInput = GameplayComparisonGameSide & {
  index: GameplayComparisonIndex;
};
type Route = GameplayVerificationRoute | GameplaySourceInputRoute;
type Owner = {
  allocation?: GameplayAllocation | undefined;
  checkCancelled?: (() => void) | undefined;
};

/** Reuse the existing route admission owner; never derive a route from display references. */
export class GameplayComparisonPlanSources {
  readonly reading: GameplayDraftReading | null;
  readonly allocation: GameplayAllocation | undefined;
  private readonly graph: GameplayVerificationRouteGraph | null;
  private readonly entries: Map<
    GameplayStateBehaviorEvent,
    GameplayExplanationEntry
  >;
  constructor(
    readonly side: GameplayComparisonPlanSideInput,
    readonly owner: Owner,
  ) {
    owner.checkCancelled?.();
    const reading = gameplayDraftReading(
      side.draft,
      side.index.scenario.source,
      owner.allocation,
    );
    this.allocation =
      owner.allocation ??
      reading?.query.allocation ??
      reading?.query.labels.allocation;
    this.allocation?.reserve(1024, "comparison-plan-side-owner");
    this.reading = this.readingMatches(reading) ? reading : null;
    this.entries = new Map();
    this.graph = this.reading === null ? null : this.buildGraph(this.reading);
    if (this.reading !== null)
      for (const entry of this.reading.explanation_entries) {
        owner.checkCancelled?.();
        if (!this.entryMatches(entry, this.reading)) continue;
        this.allocation?.reserve(128, "comparison-plan-entry-index");
        this.entries.set(entry.event, entry);
      }
  }
  private readingMatches(
    reading: GameplayDraftReading | null,
  ): reading is GameplayDraftReading {
    if (reading === null) return false;
    const { query, index } = reading,
      source = this.side.index.scenario.source,
      identity = query.clues.source,
      flows = query.clues.memory_flows,
      proofs = index.memory_flow_proofs;
    return (
      this.side.source_evidence_id ===
        this.side.index.scenario.parent.evidence_id &&
      identity !== undefined &&
      identity === index.source &&
      identity.evidence_id === this.side.source_evidence_id &&
      identity.platform === source.platform &&
      identity.operation === source.operation &&
      identity.artifact === source.artifact &&
      (flows === undefined
        ? proofs === undefined
        : proofs !== undefined &&
          flows.length === proofs.length &&
          flows.every((packet, position) => proofs[position] === packet))
    );
  }
  private buildGraph(reading: GameplayDraftReading) {
    const allocation = this.allocation;
    allocation?.reserve(256, "comparison-plan-route-context");
    return new GameplayVerificationRouteGraph({
      ...reading.query,
      allocation,
      index: reading.index,
      views: reading.views,
      behaviors: reading.behaviors,
      tasks: reading.tasks,
      input_clues: reading.input_clues,
    });
  }
  input(
    access: GameplayAccess | null,
    instruction: string,
  ): access is GameplayAccess {
    if (access === null) return false;
    const { index } = this.side,
      node = index.nodes.get(instruction);
    return (
      index.accesses.get(access.source_ref) === access &&
      node !== undefined &&
      node.point.id === access.point_id &&
      node.accesses.includes(access) &&
      node.input_candidates.includes(access.id) &&
      access.kind === "read" &&
      access.purpose === "data"
    );
  }
  private entryMatches(
    entry: GameplayExplanationEntry,
    reading: GameplayDraftReading,
  ) {
    const query = reading.query;
    return (
      entry.context.index === reading.index &&
      entry.context.scope === query.scope &&
      entry.context.labels === query.labels &&
      reading.behaviors.events.includes(entry.event) &&
      query.scope.has(entry.event.effect.point.id) &&
      entry.conditions.every(
        (condition) =>
          condition.kind !== "data-path" ||
          (this.graph !== null &&
            gameplayInputDataRouteMatches(condition.route, this.graph.query)),
      )
    );
  }
  entry(event: GameplayStateBehaviorEvent): GameplayExplanationEntry | null {
    return this.entries.get(event) ?? null;
  }
  private routeMatches(
    route: Route,
    reading: GameplayDraftReading,
    graph: GameplayVerificationRouteGraph,
  ) {
    const q = reading.query;
    if (
      route.context.index !== reading.index ||
      route.context.scope !== q.scope ||
      route.context.labels !== q.labels
    )
      return false;
    for (const node of route.nodes) {
      this.owner.checkCancelled?.();
      const original = graph.nodes.get(node.rule);
      if (
        original === undefined ||
        node.views.some((view) => !original.views.includes(view)) ||
        node.events.some(
          (link) =>
            !original.events.some(
              (value) =>
                value.event === link.event && value.route === link.route,
            ),
        )
      )
        return false;
    }
    for (const hop of route.hops) {
      this.owner.checkCancelled?.();
      if (
        !graph.outgoing
          .get(hop.from)
          ?.some(
            (original) =>
              original.to === hop.to && original.packet === hop.packet,
          )
      )
        return false;
    }
    for (const stop of route.stops)
      if (
        stop.packet !== undefined &&
        (stop.rule === null ||
          !graph.outgoing
            .get(stop.rule)
            ?.some((hop) => hop.packet === stop.packet))
      )
        return false;
    return true;
  }
  private connected(
    route: Route,
    anchors: readonly GameplayVerificationRouteAnchor[],
    graph: GameplayVerificationRouteGraph,
  ) {
    this.allocation?.reserve(
      1024 + (route.nodes.length + route.hops.length + anchors.length) * 512,
      "comparison-plan-route-reach",
    );
    const selected = new Set(route.nodes.map((node) => node.rule)),
      reached = new Set(anchors.map((anchor) => anchor.rule)),
      pending = [...reached],
      outgoing = new Map<
        (typeof route.nodes)[number]["rule"],
        (typeof route.hops)[number][]
      >();
    for (const hop of route.hops) {
      if (!selected.has(hop.from) || !selected.has(hop.to)) return false;
      const group = outgoing.get(hop.from) ?? [];
      group.push(hop);
      outgoing.set(hop.from, group);
    }
    while (pending.length > 0) {
      this.owner.checkCancelled?.();
      const rule = pending.pop()!;
      for (const hop of outgoing.get(rule) ?? []) {
        if (reached.has(hop.to)) continue;
        reached.add(hop.to);
        pending.push(hop.to);
      }
    }
    if (
      selected.size !== route.nodes.length ||
      [...selected].some((rule) => !reached.has(rule))
    )
      return false;
    const candidates = gameplayVerificationForwardCandidates(graph, selected);
    return (
      candidates.length === route.candidates.length &&
      route.candidates.every((candidate) =>
        candidates.some(
          (original) =>
            original.rule === candidate.rule &&
            original.outcome === candidate.outcome,
        ),
      )
    );
  }
  anchors(
    route: GameplayVerificationRoute,
    input: GameplayAccess,
  ): GameplayVerificationRouteAnchor[] | null {
    const reading = this.reading,
      graph = this.graph;
    if (
      reading === null ||
      graph === null ||
      route.mode !== "input-forward" ||
      reading.tasks[route.task_position] !== route.task ||
      !reading.routes.includes(route) ||
      !this.routeMatches(route, reading, graph) ||
      reading.index.accesses.get(input.source_ref) !== input
    )
      return null;
    const task = gameplayVerificationRouteTask(graph, route.task);
    if (task === null) return null;
    const admitted = gameplayVerificationRouteAnchors(task),
      result: GameplayVerificationRouteAnchor[] = [];
    this.allocation?.reserve(
      256 + route.anchors.length * 128,
      "comparison-plan-original-anchors",
    );
    for (const anchor of route.anchors)
      if (
        anchor.input?.read === input &&
        admitted.some(
          (value) =>
            value.kind === anchor.kind &&
            value.rule === anchor.rule &&
            value.input === anchor.input &&
            value.role === anchor.role,
        )
      )
        result.push(anchor);
    return result.length === 0 || this.connected(route, result, graph)
      ? result
      : null;
  }
  *sourceMasks(input: GameplayAccess): Generator<number | null> {
    const reading = this.reading,
      graph = this.graph;
    if (reading === null || graph === null) return;
    for (const clue of reading.input_clues) {
      this.owner.checkCancelled?.();
      if (clue.read !== input || !clue.mask_known) continue;
      if (
        gameplayVerificationInputAnchors(graph, clue, graph.statements).length >
        0
      )
        yield clue.mask;
    }
  }
  sourceAnchors(
    route: GameplaySourceInputRoute,
    input: GameplayAccess,
  ): GameplayVerificationRouteAnchor[] | null {
    const reading = this.reading,
      graph = this.graph;
    if (
      reading === null ||
      graph === null ||
      !reading.source_input_routes.includes(route) ||
      !reading.input_clues.includes(route.input) ||
      route.input.read !== input ||
      reading.index.accesses.get(input.source_ref) !== input ||
      !this.routeMatches(route, reading, graph)
    )
      return null;
    const admitted = gameplayVerificationInputAnchors(
      graph,
      route.input,
      graph.statements,
    );
    this.allocation?.reserve(
      256 + route.anchors.length * 128,
      "comparison-plan-source-anchors",
    );
    const result: GameplayVerificationRouteAnchor[] = [];
    for (const anchor of route.anchors) {
      this.owner.checkCancelled?.();
      if (
        !admitted.some(
          (value) =>
            value.kind === anchor.kind &&
            value.rule === anchor.rule &&
            value.input === anchor.input &&
            value.role === anchor.role,
        )
      )
        return null;
      result.push(anchor);
    }
    return result.length === 0 || this.connected(route, result, graph)
      ? result
      : null;
  }
}
