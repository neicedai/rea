import type {
  CartridgeGameplayReport,
  GameplayAccess,
} from "./cartridgeGameplay.js";
import type {
  GameplayPlayGuideQuery,
  GameplayPlayGuideIndex,
  GameplayPlayGuideOwnerQuery,
} from "./gameplayPlayGuideTypes.js";
import type { GameplayConditionDecision } from "./gameplayConditionDecision.js";
import type { GameplayExitConsequenceProjection } from "./gameplayExitConsequences.js";
import type { GameplayPlayGuideControl } from "./gameplayPlayGuideInputs.js";
import type { GameplayGuardContinuation } from "./gameplayGuardContinuation.js";
import type {
  GameplayStateBehaviors,
  GameplayStateBehaviorEvent,
  GameplayStateBehaviorRoute,
} from "./gameplayStateBehaviors.js";
import type { GameplayInputRoleClue } from "./gameplayInputRoleClues.js";
import type { GameplayVerificationTask } from "./gameplayVerificationTaskContract.js";
import type { GameplayStatement } from "./gameplayExplanation.js";
import type { GameplayControlTargetFrontier } from "./gameplayControlTarget.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";

export type GameplayVerificationRouteRule =
  CartridgeGameplayReport["conditional_rules"][number];
export type GameplayVerificationRouteView = {
  query: GameplayPlayGuideOwnerQuery;
  position: number;
  decision: GameplayConditionDecision | null;
  consequences: GameplayExitConsequenceProjection | null;
  controls: readonly GameplayPlayGuideControl[];
};
export type GameplayVerificationRouteNode = {
  rule: GameplayVerificationRouteRule;
  views: readonly GameplayVerificationRouteView[];
  decisions: readonly GameplayConditionDecision[];
  consequences: readonly GameplayExitConsequenceProjection[];
  events: readonly {
    event: GameplayStateBehaviorEvent;
    route: GameplayStateBehaviorRoute;
  }[];
};
export type GameplayVerificationRouteHop = {
  from: GameplayVerificationRouteRule;
  to: GameplayVerificationRouteRule;
  packet: GameplayGuardContinuation;
};
export type GameplayVerificationRouteStop = {
  rule: GameplayVerificationRouteRule | null;
  reason:
    | "missing-anchor"
    | "navigation-only"
    | "missing-continuation"
    | "invalid-continuation"
    | "qualification"
    | "cycle"
    | "invalid-task";
  packet?: GameplayGuardContinuation;
};
export type GameplayVerificationRouteQuery = GameplayPlayGuideQuery & {
  index: GameplayPlayGuideIndex;
  views: readonly GameplayVerificationRouteView[];
  behaviors: GameplayStateBehaviors;
  input_clues: readonly GameplayInputRoleClue[];
  tasks: readonly GameplayVerificationTask[];
};
type Building = {
  rule: GameplayVerificationRouteRule;
  views: GameplayVerificationRouteView[];
  decisions: GameplayConditionDecision[];
  consequences: GameplayExitConsequenceProjection[];
  events: GameplayVerificationRouteNode["events"][number][];
};

/** Original continuation packets are the sole edges; value suppliers never enter this graph. */
export class GameplayVerificationRouteGraph {
  readonly allocation;
  readonly nodes: Map<GameplayVerificationRouteRule, Building>;
  readonly outgoing: Map<
    GameplayVerificationRouteRule,
    GameplayVerificationRouteHop[]
  >;
  readonly incoming: Map<
    GameplayVerificationRouteRule,
    GameplayVerificationRouteHop[]
  >;
  readonly stops: GameplayVerificationRouteStop[];
  readonly views: Set<object>;
  readonly statements: Set<GameplayStatement>;
  readonly accesses: Set<GameplayAccess>;
  readonly inputs: Set<GameplayInputRoleClue["input"]>;
  readonly frontiers: Map<string, GameplayControlTargetFrontier>;
  private readonly originalRules: Set<GameplayVerificationRouteRule>;
  private readonly packets: Set<GameplayGuardContinuation>;

  constructor(readonly query: GameplayVerificationRouteQuery) {
    this.allocation = query.allocation ?? query.labels.allocation;
    const rules = query.clues.conditional_rules,
      packets = query.clues.guard_continuations ?? [];
    this.allocation?.reserve(
      2048 +
        rules.length * 640 +
        packets.length * 512 +
        query.views.length * 384 +
        query.statements.length * 128 +
        query.clues.memory_accesses.length * 128 +
        query.clues.input_candidates.length * 128,
      "verification-route-graph",
    );
    this.nodes = new Map();
    this.outgoing = new Map();
    this.incoming = new Map();
    this.stops = [];
    this.views = new Set();
    this.statements = new Set(query.statements);
    this.accesses = new Set(query.clues.memory_accesses);
    this.inputs = new Set(query.clues.input_candidates);
    this.frontiers = new Map();
    for (const packet of query.clues.control_target_frontiers ?? []) {
      this.allocation?.reserve(
        128 + packet.edge_ref.length * 2,
        "verification-route-frontier",
      );
      this.frontiers.set(packet.edge_ref, packet);
    }
    this.originalRules = new Set(rules);
    this.packets = new Set(packets);
    for (const rule of rules)
      if (this.originalRule(rule))
        this.nodes.set(rule, {
          rule,
          views: [],
          decisions: [],
          consequences: [],
          events: [],
        });
    for (const view of query.views) this.retainView(view);
    this.edges();
    this.events();
  }

  originalRule(rule: GameplayVerificationRouteRule): boolean {
    return (
      this.originalRules.has(rule) &&
      this.query.index.rules.get(rule.edge_ref) === rule &&
      rule.admission === "followed" &&
      this.query.scope.has(rule.branch.id)
    );
  }

  private viewMatches(view: GameplayVerificationRouteView) {
    const q = this.query,
      owner = view.query;
    return (
      Number.isSafeInteger(view.position) &&
      view.position >= 0 &&
      q.owners[view.position] === owner.owner &&
      owner.index === q.index &&
      owner.scope === q.scope &&
      owner.labels === q.labels &&
      owner.control_target_frontiers === q.clues.control_target_frontiers
    );
  }

  private projectionMatches(
    projection: GameplayExitConsequenceProjection,
    rule: GameplayVerificationRouteRule,
  ) {
    const q = this.query;
    return (
      projection.rule === rule &&
      projection.context.index === q.index &&
      projection.context.scope === q.scope &&
      projection.context.labels === q.labels &&
      projection.context.frontiers === q.clues.control_target_frontiers &&
      projection.source === (q.index.source ?? null) &&
      projection.source === (q.clues.source ?? null)
    );
  }

  private retainView(view: GameplayVerificationRouteView) {
    if (!this.viewMatches(view)) return;
    const rule = this.query.index.rules.get(view.query.owner.condition_ref),
      node = rule === undefined ? undefined : this.nodes.get(rule);
    if (node === undefined || this.views.has(view)) return;
    this.allocation?.reserve(256, "verification-route-view");
    this.views.add(view);
    node.views.push(view);
    const decision = view.decision;
    if (
      decision !== null &&
      decision.rule === rule &&
      !node.decisions.includes(decision)
    )
      node.decisions.push(decision);
    const projection = view.consequences;
    if (
      projection !== null &&
      this.projectionMatches(projection, node.rule) &&
      !node.consequences.includes(projection)
    )
      node.consequences.push(projection);
  }

  private qualified(packet: GameplayGuardContinuation) {
    const source = this.query.clues.source;
    if (source === undefined || source !== this.query.index.source)
      return false;
    return packet.qualification === "conditional-trace-path-order"
      ? source.operation === "trace_nes_code" && source.platform === "nes"
      : (source.operation === "discover_nes_code" &&
          source.platform === "nes") ||
          (source.operation === "discover_snes_code" &&
            source.platform === "snes");
  }

  private edges() {
    for (const [rule] of this.nodes) {
      this.allocation?.reserve(256, "verification-route-hop-identities");
      const seen = new Set<GameplayGuardContinuation>();
      for (const packet of this.query.index.guard_continuations?.get(
        rule.edge_ref,
      ) ?? []) {
        if (seen.has(packet)) continue;
        this.allocation?.reserve(192, "verification-route-index-entry");
        seen.add(packet);
        const to = this.query.index.rules.get(packet.to_edge_ref);
        if (!this.qualified(packet)) {
          this.stops.push({ rule, reason: "qualification" });
          continue;
        }
        if (
          !this.packets.has(packet) ||
          packet.from_edge_ref !== rule.edge_ref ||
          to === undefined ||
          !this.nodes.has(to) ||
          packet.corridor_point_ids.some(
            (point) => !this.query.scope.has(point),
          )
        ) {
          this.stops.push({ rule, reason: "invalid-continuation" });
          continue;
        }
        const outgoing = this.outgoing.get(rule) ?? [];
        this.allocation?.reserve(384, "verification-route-hop");
        const hop = { from: rule, to, packet },
          incoming = this.incoming.get(to) ?? [];
        outgoing.push(hop);
        incoming.push(hop);
        this.outgoing.set(rule, outgoing);
        this.incoming.set(to, incoming);
      }
    }
  }

  private eventRule(route: GameplayStateBehaviorRoute) {
    return route.kind === "condition" ? route.exit.rule : route.projection.rule;
  }

  private eventMatches(
    route: GameplayStateBehaviorRoute,
    node: Building,
    event: GameplayStateBehaviorEvent,
  ): boolean {
    if (route.kind === "exit-region")
      return (
        route.item.effect === event.effect &&
        node.consequences.includes(route.projection) &&
        route.projection.items.includes(route.item) &&
        route.item.relations.includes(route.relation)
      );
    return (
      route.card.effect === event.effect &&
      route.card.exits.includes(route.exit) &&
      route.exit.views.some((view) =>
        node.views.some(
          (original) =>
            original.query.owner === view.owner &&
            original.position === view.position,
        ),
      )
    );
  }

  private events() {
    const q = this.query,
      context = q.behaviors.context;
    if (
      context.index !== q.index ||
      context.scope !== q.scope ||
      context.labels !== q.labels ||
      context.control_target_frontiers !== q.clues.control_target_frontiers
    )
      return;
    for (const event of q.behaviors.events) {
      this.allocation?.reserve(
        128 + event.effect.point.id.length * 2,
        "verification-route-effect-key",
      );
      if (
        q.index.effects.get(gameplayEffectId(event.effect.point.id)) !==
          event.effect ||
        !q.scope.has(event.effect.point.id)
      )
        continue;
      for (const route of event.routes) {
        const node = this.nodes.get(this.eventRule(route));
        if (node === undefined || !this.eventMatches(route, node, event))
          continue;
        this.allocation?.reserve(192, "verification-route-event");
        node.events.push({ event, route });
      }
    }
  }

  reach(
    seeds: Iterable<GameplayVerificationRouteRule>,
    direction: "forward" | "backward",
  ): Set<GameplayVerificationRouteRule> {
    this.allocation?.reserve(
      256 + this.nodes.size * 192,
      "verification-route-reach",
    );
    const seen = new Set<GameplayVerificationRouteRule>(),
      queue: GameplayVerificationRouteRule[] = [];
    for (const rule of seeds)
      if (this.nodes.has(rule) && !seen.has(rule)) {
        seen.add(rule);
        queue.push(rule);
      }
    for (let position = 0; position < queue.length; position++) {
      const rule = queue[position]!;
      for (const edge of (direction === "forward"
        ? this.outgoing
        : this.incoming
      ).get(rule) ?? []) {
        const next = direction === "forward" ? edge.to : edge.from;
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    return seen;
  }
  select(
    selected: ReadonlySet<GameplayVerificationRouteRule>,
    navigation: boolean,
    backward: boolean,
  ) {
    this.allocation?.reserve(
      512 + selected.size * 256,
      "verification-route-selection",
    );
    const cuts = navigation
        ? new Set<GameplayVerificationRouteHop>()
        : this.cycleCuts(selected, backward),
      nodes: GameplayVerificationRouteNode[] = [],
      hops: GameplayVerificationRouteHop[] = [],
      stops: GameplayVerificationRouteStop[] = [];
    for (const [rule, node] of this.nodes) {
      if (!selected.has(rule)) continue;
      nodes.push(node);
      if (navigation) continue;
      for (const edge of this.outgoing.get(rule) ?? []) {
        if (!selected.has(edge.to)) continue;
        this.allocation?.reserve(128, "verification-route-selected-hop");
        if (cuts.has(edge))
          stops.push({ rule, reason: "cycle", packet: edge.packet });
        else hops.push(edge);
      }
      if ((this.outgoing.get(rule)?.length ?? 0) === 0)
        stops.push({ rule, reason: "missing-continuation" });
    }
    for (const stop of this.stops)
      if (stop.rule !== null && selected.has(stop.rule)) stops.push(stop);
    return { nodes, hops, stops };
  }

  /** Drop only active-path back edges, preserving diamond merges and their original certificates. */
  private cycleCuts(
    selected: ReadonlySet<GameplayVerificationRouteRule>,
    backward: boolean,
  ) {
    this.allocation?.reserve(
      512 + selected.size * 320,
      "verification-route-cycle-walk",
    );
    const colors = new Map<GameplayVerificationRouteRule, "active" | "done">(),
      cut = new Set<GameplayVerificationRouteHop>();
    type Frame = {
      rule: GameplayVerificationRouteRule;
      edges: readonly GameplayVerificationRouteHop[];
      position: number;
    };
    const adjacency = backward ? this.incoming : this.outgoing;
    for (const rule of selected) {
      if (colors.has(rule)) continue;
      const frames: Frame[] = [
        { rule, edges: adjacency.get(rule) ?? [], position: 0 },
      ];
      colors.set(rule, "active");
      while (frames.length > 0) {
        const frame = frames[frames.length - 1]!,
          edge = frame.edges[frame.position++];
        if (edge === undefined) {
          colors.set(frame.rule, "done");
          frames.pop();
          continue;
        }
        const next = backward ? edge.from : edge.to;
        if (!selected.has(next)) continue;
        const color = colors.get(next);
        if (color === "active") {
          cut.add(edge);
          continue;
        }
        if (color === "done") continue;
        colors.set(next, "active");
        frames.push({
          rule: next,
          edges: adjacency.get(next) ?? [],
          position: 0,
        });
      }
    }
    return cut;
  }
}
