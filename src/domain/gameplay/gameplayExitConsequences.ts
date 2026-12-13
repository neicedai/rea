import type {
  CartridgeGameplayReport,
  GameplayEffect,
} from "./cartridgeGameplay.js";
import type { GameplayPlayGuideOwnerQuery } from "./gameplayPlayGuideTypes.js";
import type {
  GameplayStoredGate,
  GameplayStoredGateOwners,
} from "./gameplayStoredGateOwners.js";
import type { GameplayEffectControl } from "./gameplayEffectControl.js";
import type { GameplayControlTargetFrontier } from "./gameplayControlTarget.js";
import { gameplayEffectControlInScope } from "./gameplayDraftEffectControls.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import { gameplayConditionalEffectReferences } from "./gameplayCallContextProof.js";
import { gameplayStateChangeDescription } from "./gameplayStateChangeStatements.js";
import {
  gameplayExitContinuations,
  type GameplayExitContinuation,
} from "./gameplayExitContinuations.js";
import { gameplayReferences } from "./gameplayAllocation.js";

type Query = Omit<GameplayPlayGuideOwnerQuery, "owner">;
type Rule = CartridgeGameplayReport["conditional_rules"][number];
export type GameplayExitConsequenceRelation =
  | { kind: "region"; source_refs: readonly string[] }
  | { kind: "local-gate"; gate: GameplayStoredGate };
export type GameplayExitConsequenceItem = {
  effect: GameplayEffect;
  description: ReturnType<typeof gameplayStateChangeDescription>;
  relations: readonly GameplayExitConsequenceRelation[];
  source_refs: readonly string[];
};
export type GameplayExitConsequenceProjection = {
  context: {
    index: Query["index"];
    scope: Query["scope"];
    labels: Query["labels"];
    frontiers: Query["control_target_frontiers"];
  };
  rule: Rule;
  source: CartridgeGameplayReport["source"] | null;
  region: Rule["region"];
  view_stop: { reason: "unscoped"; point_id: string } | null;
  items: readonly GameplayExitConsequenceItem[];
  next: readonly GameplayExitContinuation[];
  source_refs: readonly string[];
};
type BuildingItem = Omit<
  GameplayExitConsequenceItem,
  "relations" | "source_refs"
> & {
  relations: GameplayExitConsequenceRelation[];
};

function normalize(original: Query): Query {
  const allocation = original.allocation ?? original.labels.allocation;
  if (
    original.allocation === allocation &&
    original.labels.allocation === allocation
  )
    return original;
  allocation?.reserve(256, "exit-consequence-query");
  return {
    ...original,
    allocation,
    labels:
      original.labels.allocation === allocation
        ? original.labels
        : { ...original.labels, allocation },
  };
}

function* relationReferences(
  relations: readonly GameplayExitConsequenceRelation[],
) {
  for (const relation of relations)
    yield* relation.kind === "region"
      ? relation.source_refs
      : relation.gate.control.packet.source_refs;
}

function* projectionReferences(
  items: readonly GameplayExitConsequenceItem[],
  next: readonly GameplayExitContinuation[],
) {
  for (const item of items) yield* item.source_refs;
  for (const continuation of next) yield* continuation.packet.source_refs;
}

/** Organize original outlet evidence; regional continuity and local gates retain separate owners. */
export class GameplayExitConsequenceIndex {
  private readonly context: GameplayExitConsequenceProjection["context"];
  private readonly query: Query;
  private readonly gates: ReadonlyMap<string, readonly GameplayStoredGate[]>;
  private readonly cache: Map<Rule, GameplayExitConsequenceProjection>;

  constructor(original: Query, gates: GameplayStoredGateOwners) {
    const query = normalize(original);
    query.allocation?.reserve(512 + gates.size * 128, "exit-consequence-index");
    query.allocation?.reserve(256, "exit-consequence-context-owner");
    this.context = {
      index: original.index,
      scope: original.scope,
      labels: original.labels,
      frontiers: original.control_target_frontiers,
    };
    this.query = query;
    this.gates = this.reverseGates(gates);
    this.cache = new Map();
  }

  private canonicalEffect(effect: GameplayEffect): boolean {
    const { query } = this;
    query.allocation?.reserve(
      64 + effect.point.id.length * 2,
      "exit-consequence-effect-key",
    );
    return (
      query.scope.has(effect.point.id) &&
      query.index.effects.get(gameplayEffectId(effect.point.id)) === effect
    );
  }

  private gateInScope(
    effect: GameplayEffect,
    gate: GameplayStoredGate,
    frontiers: ReadonlyMap<string, GameplayControlTargetFrontier>,
  ) {
    const { query } = this,
      { control } = gate,
      { packet, guard } = control,
      original = query.index.rules.get(packet.guard_edge_ref);
    return (
      control.effect === effect &&
      packet.effect_point_id === effect.point.id &&
      this.canonicalEffect(effect) &&
      guard.edge_ref === packet.guard_edge_ref &&
      original?.admission === "followed" &&
      original.branch === guard.branch &&
      query.scope.has(guard.branch.id) &&
      gameplayEffectControlInScope(packet, query.scope, frontiers)
    );
  }

  private reverseGates(gates: GameplayStoredGateOwners) {
    const { query } = this,
      certificates = query.control_target_frontiers ?? [];
    query.allocation?.reserve(
      256 + certificates.length * 128,
      "exit-consequence-frontiers",
    );
    const frontiers = new Map(
        certificates.map((certificate) => [certificate.edge_ref, certificate]),
      ),
      result = new Map<string, GameplayStoredGate[]>(),
      seen = new Map<string, Set<GameplayEffectControl>>();
    for (const [effect, entries] of gates) {
      query.allocation?.reserve(
        128 + entries.length * 128,
        "exit-consequence-gates",
      );
      for (const gate of entries) {
        if (!this.gateInScope(effect, gate, frontiers)) continue;
        const packet = gate.control.packet,
          edge = packet.guard_edge_ref;
        let packets = seen.get(edge),
          group = result.get(edge);
        if (packets === undefined || group === undefined) {
          query.allocation?.reserve(384, "exit-consequence-gate-group");
          packets = new Set();
          group = [];
          seen.set(edge, packets);
          result.set(edge, group);
        }
        if (packets.has(packet)) continue;
        query.allocation?.reserve(128, "exit-consequence-gate");
        packets.add(packet);
        group.push(gate);
      }
    }
    return result;
  }

  private item(
    effect: GameplayEffect,
    items: Map<GameplayEffect, BuildingItem>,
  ) {
    const previous = items.get(effect);
    if (previous !== undefined) return previous;
    const { query } = this;
    query.allocation?.reserve(384, "exit-consequence-item");
    const item: BuildingItem = {
      effect,
      description: gameplayStateChangeDescription(effect, {
        accesses: query.index.accesses,
        labels: query.labels,
        allocation: query.allocation,
      }),
      relations: [],
    };
    items.set(effect, item);
    return item;
  }

  private region(rule: Rule, items: Map<GameplayEffect, BuildingItem>) {
    const { query } = this;
    query.allocation?.reserve(
      256 + rule.effects.length * 128,
      "exit-consequence-region-index",
    );
    const effects = new Map<string, GameplayEffect>();
    for (const effect of rule.effects)
      if (this.canonicalEffect(effect)) effects.set(effect.point.id, effect);
    const references = gameplayConditionalEffectReferences(
      rule,
      query.allocation,
    );
    for (const point_id of rule.region.point_ids) {
      if (!query.scope.has(point_id))
        return { reason: "unscoped" as const, point_id };
      const effect = effects.get(point_id);
      if (effect === undefined) continue;
      query.allocation?.reserve(128, "exit-consequence-region-relation");
      this.item(effect, items).relations.push({
        kind: "region",
        source_refs: references(effect),
      });
    }
    return null;
  }

  get(rule: Rule): GameplayExitConsequenceProjection | null {
    const { query } = this;
    if (
      query.index.rules.get(rule.edge_ref) !== rule ||
      rule.admission !== "followed" ||
      !query.scope.has(rule.branch.id)
    )
      return null;
    const cached = this.cache.get(rule);
    if (cached !== undefined) return cached;
    query.allocation?.reserve(768, "exit-consequence-projection");
    const items = new Map<GameplayEffect, BuildingItem>(),
      view_stop = this.region(rule, items);
    for (const gate of this.gates.get(rule.edge_ref) ?? []) {
      query.allocation?.reserve(128, "exit-consequence-gate-relation");
      this.item(gate.control.effect, items).relations.push({
        kind: "local-gate",
        gate,
      });
    }
    query.allocation?.reserve(128 + items.size * 192, "exit-consequence-items");
    const finished = [...items.values()].map((item) => ({
        ...item,
        source_refs: gameplayReferences(
          query.allocation,
          "exit-consequence-item-proof",
          item.effect.source_refs,
          relationReferences(item.relations),
        ),
      })),
      next = gameplayExitContinuations(rule, query),
      result: GameplayExitConsequenceProjection = {
        context: this.context,
        rule,
        source: query.index.source ?? null,
        region: rule.region,
        view_stop,
        items: finished,
        next,
        source_refs: gameplayReferences(
          query.allocation,
          "exit-consequence-proof",
          [rule.edge_ref, rule.branch.analysis_ref],
          projectionReferences(finished, next),
        ),
      };
    this.cache.set(rule, result);
    return result;
  }
}
