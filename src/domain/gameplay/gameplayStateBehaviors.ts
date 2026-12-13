import type {
  CartridgeGameplayReport,
  GameplayAccess,
  GameplayEffect,
} from "./cartridgeGameplay.js";
import type {
  GameplayPlayGuideQuery,
  GameplayPlayGuideIndex,
  GameplayPlayGuideOwnerQuery,
} from "./gameplayPlayGuideTypes.js";
import type {
  GameplayFlowDraftCard,
  GameplayFlowDraftExit,
} from "./gameplayFlowDraftCards.js";
import type { GameplayExitActionCard } from "./gameplayExitActionCards.js";
import type {
  GameplayInputRoleClue,
  GameplayInputRole,
} from "./gameplayInputRoleClues.js";
import type { GameplayInputConditionAnalysis } from "./gameplayInputConditionAnalysis.js";
import type {
  GameplayExitConsequenceProjection,
  GameplayExitConsequenceItem,
  GameplayExitConsequenceRelation,
} from "./gameplayExitConsequences.js";
import {
  projectGameplayFlowDraftUpdate,
  type GameplayFlowDraftUpdate,
} from "./gameplayFlowDraftUpdate.js";
import {
  GameplayStateBehaviorSources,
  type GameplayStateBehaviorSource,
  type GameplayStateBehaviorBefore,
  gameplayStateBehaviorSubstitution,
  type GameplayStateBehaviorSubstitution,
} from "./gameplayStateBehaviorSources.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayReferenceValues } from "./gameplayAllocationCollections.js";
import {
  gameplayStateBehaviorObservations,
  type GameplayStateBehaviorObservation,
  type GameplayStateBehaviorView,
} from "./gameplayStateBehaviorObservations.js";
export type {
  GameplayStateBehaviorObservation,
  GameplayStateBehaviorView,
} from "./gameplayStateBehaviorObservations.js";

import {
  projectGameplayStateUpdateRelations,
  type GameplayStateUpdateRelation,
} from "./gameplayStateUpdateRelations.js";

type Rule = CartridgeGameplayReport["conditional_rules"][number];
export type GameplayStateBehaviorRoute =
  | {
      kind: "condition";
      card: GameplayFlowDraftCard;
      exit: GameplayFlowDraftExit;
      substitutions: readonly GameplayStateBehaviorSubstitution[];
    }
  | {
      kind: "exit-region";
      projection: GameplayExitConsequenceProjection;
      item: GameplayExitConsequenceItem;
      relation: GameplayExitConsequenceRelation;
    };
export type GameplayStateBehaviorEvent = {
  effect: GameplayEffect;
  writes: readonly { write: GameplayAccess; slot: 0 | 1 | null }[];
  update: GameplayFlowDraftUpdate | null;
  before: readonly GameplayStateBehaviorBefore[];
  relations: readonly GameplayStateUpdateRelation[];
  sources: readonly GameplayStateBehaviorSource[];
  inputs: readonly { clue: GameplayInputRoleClue; role: GameplayInputRole }[];
  routes: readonly GameplayStateBehaviorRoute[];
  source_refs: readonly string[];
};
export type GameplayStateBehavior = {
  space: "nes-ram" | "snes-wram";
  address: number;
  writes: readonly {
    event: GameplayStateBehaviorEvent;
    write: GameplayAccess;
  }[];
  reads: readonly {
    event: GameplayStateBehaviorEvent;
    source: GameplayStateBehaviorSource;
  }[];
  observations: readonly GameplayStateBehaviorObservation[];
};
export type GameplayStateBehaviors = {
  context: Pick<
    GameplayPlayGuideOwnerQuery,
    "index" | "scope" | "labels" | "control_target_frontiers"
  >;
  events: readonly GameplayStateBehaviorEvent[];
  observations: readonly GameplayStateBehaviorObservation[];
  states: readonly GameplayStateBehavior[];
};
type Query = GameplayPlayGuideQuery & {
  index: GameplayPlayGuideIndex;
  views: readonly GameplayStateBehaviorView[];
  cards: readonly GameplayFlowDraftCard[];
  actions: readonly GameplayExitActionCard[];
  input_clues?: readonly GameplayInputRoleClue[];
  input_conditions?: readonly GameplayInputConditionAnalysis[];
};
type Building = Omit<GameplayStateBehaviorEvent, "inputs" | "routes"> & {
  inputs: GameplayStateBehaviorEvent["inputs"][number][];
  routes: GameplayStateBehaviorRoute[];
};
type State = {
  space: GameplayStateBehavior["space"];
  address: number;
  writes: GameplayStateBehavior["writes"][number][];
  reads: GameplayStateBehavior["reads"][number][];
  observations: GameplayStateBehaviorObservation[];
};
function* routeReferences(
  route: GameplayStateBehaviorRoute,
): Generator<string> {
  if (route.kind === "exit-region") {
    yield* route.projection.source_refs;
    yield* route.item.source_refs;
    return;
  }
  yield route.exit.rule.edge_ref;
  yield* route.exit.rule.condition.producer_refs;
  yield* route.exit.rule.condition.predicate_refs;
  for (const evidence of route.exit.evidence) {
    if (evidence.kind === "stored-register") yield* evidence.recipe.source_refs;
    else if (evidence.kind === "comparison-memory")
      for (const binding of evidence.bindings)
        yield* binding.packet.source_refs;
    else if (evidence.kind === "memory-result")
      yield* evidence.root.source_refs;
    else for (const use of evidence.uses) yield* use.flow.source_refs;
  }
  for (const substitution of route.substitutions)
    yield* substitution.source_refs;
}

class StateBehaviors {
  readonly query: Query;
  readonly sources: GameplayStateBehaviorSources;
  readonly events: Map<GameplayEffect, Building>;
  readonly observations: GameplayStateBehaviorObservation[];
  readonly states: Map<string, Map<number, State>>;
  readonly views: Map<Rule, GameplayStateBehaviorView[]>;
  constructor(original: Query) {
    const allocation = original.allocation ?? original.labels.allocation;
    allocation?.reserve(1536 + original.views.length * 192, "state-behaviors");
    this.events = new Map();
    this.observations = [];
    this.states = new Map();
    this.views = new Map();
    this.query = { ...original, allocation };
    this.sources = new GameplayStateBehaviorSources(
      {
        ...this.query,
        control_target_frontiers: original.clues.control_target_frontiers,
      },
      original.clues.store_before_reads,
    );
    for (const view of original.views) {
      if (!this.view(view)) continue;
      const rule = original.index.rules.get(view.query.owner.condition_ref);
      if (rule === undefined) continue;
      allocation?.reserve(192, "state-behavior-view");
      const views = this.views.get(rule) ?? [];
      views.push(view);
      this.views.set(rule, views);
    }
  }
  private view(
    view: Pick<GameplayStateBehaviorView, "query" | "position">,
  ): boolean {
    const q = view.query;
    return (
      Number.isSafeInteger(view.position) &&
      view.position >= 0 &&
      this.query.owners[view.position] === q.owner &&
      q.index === this.query.index &&
      q.scope === this.query.scope &&
      q.labels === this.query.labels &&
      q.control_target_frontiers === this.query.clues.control_target_frontiers
    );
  }
  private effect(effect: GameplayEffect): boolean {
    this.query.allocation?.reserve(
      64 + effect.point.id.length * 2,
      "state-behavior-effect-key",
    );
    return (
      this.query.scope.has(effect.point.id) &&
      this.query.index.effects.get(gameplayEffectId(effect.point.id)) === effect
    );
  }
  private eventSources(
    effect: GameplayEffect,
    update: GameplayFlowDraftUpdate | null,
  ): GameplayStateBehaviorSource[] {
    this.query.allocation?.reserve(
      256 + (effect.operand_reads?.length ?? 0) * 192,
      "state-behavior-event-sources",
    );
    const sources: GameplayStateBehaviorSource[] = [];
    for (const operand of effect.operand_reads ?? []) {
      const source = this.sources.read(operand.read_ref, "operand");
      if (source !== null && source.read.point_id === effect.point.id)
        sources.push(source);
    }
    for (const save of update?.saves ?? [])
      for (const mapping of save.mappings)
        for (const source of this.sources.values(
          [mapping.source],
          "saved-value",
          mapping.write,
        )) {
          this.query.allocation?.reserve(64, "state-behavior-saved-source");
          sources.push(source);
        }
    for (const source of this.sources.register(effect.point.id))
      sources.push(source);
    return sources;
  }
  collectEvents() {
    for (const effect of this.query.clues.state_changes) {
      if (!this.effect(effect) || this.events.has(effect)) continue;
      this.query.allocation?.reserve(
        768 + effect.writes.length * 192,
        "state-behavior-event",
      );
      const writes: GameplayStateBehaviorEvent["writes"][number][] = [];
      for (const write of effect.writes) {
        if (!this.sources.actual(write) || write.kind !== "write") continue;
        const fact = effect.write_facts.find(
          (entry) => entry.write_ref === write.source_ref,
        );
        if (fact?.phase === "rmw-dummy") continue;
        writes.push({ write, slot: fact?.byte_position ?? null });
      }
      if (writes.length === 0) continue;
      const update = projectGameplayFlowDraftUpdate(
          effect,
          writes.map(({ write, slot }) => ({
            write,
            write_byte_position: slot,
          })),
          this.sources.query,
        ),
        sources = this.eventSources(effect, update);
      const event: Building = {
        effect,
        writes,
        update,
        before: writes.map(({ write, slot }) => ({
          write,
          slot,
          proof: this.sources.before(effect, write, slot),
        })),
        relations: [],
        sources,
        inputs: [],
        routes: [],
        source_refs: gameplayReferences(
          this.query.allocation,
          "state-behavior-event-proof",
          effect.source_refs,
          gameplayReferenceValues(sources, (source) => source.source_refs),
        ),
      };
      event.relations = projectGameplayStateUpdateRelations(
        effect,
        event.before,
        { ...this.query, sources: this.sources },
      );
      this.events.set(effect, event);
    }
  }
  collectRoutes() {
    for (const card of this.query.cards) {
      const event = this.events.get(card.effect);
      if (event === undefined) continue;
      for (const exit of card.exits) {
        if (
          !exit.views.some(
            ({ owner, position }) =>
              this.query.owners[position] === owner &&
              this.views
                .get(exit.rule)
                ?.some(
                  (view) =>
                    view.query.owner === owner && view.position === position,
                ),
          )
        )
          continue;
        if (
          this.query.index.rules.get(exit.rule.edge_ref) !== exit.rule ||
          !this.query.scope.has(exit.rule.branch.id)
        )
          continue;
        this.query.allocation?.reserve(128, "state-behavior-condition-route");
        const substitutions: GameplayStateBehaviorSubstitution[] = [];
        this.query.allocation?.reserve(
          128 + exit.substitutions.length * 128,
          "state-behavior-before-substitutions",
        );
        for (const original of exit.substitutions) {
          if (original.effect !== event.effect) continue;
          const substitution = gameplayStateBehaviorSubstitution(
            original,
            event.before,
            this.query.allocation,
          );
          if (substitution !== null) substitutions.push(substitution);
        }
        event.routes.push({ kind: "condition", card, exit, substitutions });
      }
    }
    const projections = new Set<GameplayExitConsequenceProjection>();
    for (const views of this.views.values())
      for (const view of views) this.region(view.consequences, projections);
    for (const action of this.query.actions)
      if (action.views.some((view) => this.view(view)))
        this.region(action.projection, projections);
  }
  private region(
    projection: GameplayExitConsequenceProjection | null,
    seen: Set<GameplayExitConsequenceProjection>,
  ) {
    const q = this.query;
    if (
      projection === null ||
      seen.has(projection) ||
      projection.context.index !== q.index ||
      projection.context.scope !== q.scope ||
      projection.context.labels !== q.labels ||
      projection.context.frontiers !== q.clues.control_target_frontiers ||
      projection.source !== (q.index.source ?? null)
    )
      return;
    q.allocation?.reserve(128, "state-behavior-region");
    seen.add(projection);
    for (const item of projection.items) {
      const event = this.events.get(item.effect);
      if (event === undefined) continue;
      for (const relation of item.relations) {
        q.allocation?.reserve(192, "state-behavior-region-route");
        event.routes.push({ kind: "exit-region", projection, item, relation });
      }
    }
  }
  collectInputs() {
    for (const clue of this.query.input_clues ?? [])
      for (const role of clue.roles) {
        if (
          this.query.index.accesses.get(clue.read.source_ref) !== clue.read ||
          !this.query.scope.has(clue.read.point_id)
        )
          continue;
        let effect: GameplayEffect | null = null;
        if (role.kind === "gate") effect = role.control.effect;
        else if (role.kind === "region") effect = role.effect;
        else if (role.kind === "data") effect = role.detail.effect;
        if (effect === null || !role.views.every((view) => this.view(view)))
          continue;
        const event = this.events.get(effect);
        if (event === undefined) continue;
        this.query.allocation?.reserve(192, "state-behavior-input");
        event.inputs.push({ clue, role });
      }
  }
  collectObservations() {
    for (const observation of gameplayStateBehaviorObservations(
      { ...this.query, views: this.views },
      this.sources,
    ))
      this.observations.push(observation);
  }
  private state(access: GameplayAccess): State | null {
    if (
      access.address === null ||
      (access.space !== "nes-ram" && access.space !== "snes-wram")
    )
      return null;
    let addresses = this.states.get(access.space);
    if (addresses === undefined) {
      this.query.allocation?.reserve(192, "state-behavior-space");
      addresses = new Map();
      this.states.set(access.space, addresses);
    }
    let state = addresses.get(access.address);
    if (state === undefined) {
      this.query.allocation?.reserve(384, "state-behavior-cell");
      state = {
        space: access.space,
        address: access.address,
        writes: [],
        reads: [],
        observations: [],
      };
      addresses.set(access.address, state);
    }
    return state;
  }
  finish(): GameplayStateBehaviors {
    const states: GameplayStateBehavior[] = [],
      events: GameplayStateBehaviorEvent[] = [];
    this.query.allocation?.reserve(
      256 + this.events.size * 128,
      "state-behavior-result",
    );
    for (const event of this.events.values()) {
      event.source_refs = gameplayReferences(
        this.query.allocation,
        "state-behavior-complete-proof",
        event.source_refs,
        gameplayReferenceValues(event.before, (before) =>
          before.proof.kind === "store-read"
            ? before.proof.packet.source_refs
            : before.proof.kind === "rmw-read"
              ? [before.proof.read.source_ref]
              : [],
        ),
        gameplayReferenceValues(event.inputs, ({ role }) => role.source_refs),
        gameplayReferenceValues(event.routes, routeReferences),
      );
      events.push(event);
      for (const { write } of event.writes) {
        this.query.allocation?.reserve(128, "state-behavior-write-navigation");
        this.state(write)?.writes.push({ event, write });
      }
      for (const source of event.sources) {
        this.query.allocation?.reserve(128, "state-behavior-read-navigation");
        this.state(source.read)?.reads.push({ event, source });
      }
    }
    for (const observation of this.observations) {
      this.query.allocation?.reserve(64, "state-behavior-test-navigation");
      this.state(observation.source.read)?.observations.push(observation);
    }
    for (const addresses of this.states.values())
      for (const state of addresses.values()) {
        this.query.allocation?.reserve(64, "state-behavior-cell-result");
        states.push(state);
      }
    return {
      context: this.sources.query,
      events,
      observations: this.observations,
      states,
    };
  }
}

/** Reading-only event routes; physical cells provide navigation, never temporal identity. */
export function projectGameplayStateBehaviors(
  query: Query,
): GameplayStateBehaviors {
  const projection = new StateBehaviors(query);
  projection.collectEvents();
  projection.collectRoutes();
  projection.collectInputs();
  projection.collectObservations();
  return projection.finish();
}
