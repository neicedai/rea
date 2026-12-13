import type { GameplayEffect } from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayEffectControl } from "./gameplayEffectControl.js";
import type { GameplayPlayGuideOwnerQuery } from "./gameplayPlayGuideTypes.js";
import type { GameplayPlayGuideControl } from "./gameplayPlayGuideInputs.js";
import type { PendingGameplayRuleSummary } from "./gameplayRuleSummaries.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";

export type GameplayStoredGateView = {
  query: GameplayPlayGuideOwnerQuery;
  position: number;
  controls: readonly GameplayPlayGuideControl[];
};
export type GameplayStoredGateOwner = {
  owner: PendingGameplayRuleSummary;
  position: number;
};
export type GameplayStoredGate = {
  control: GameplayPlayGuideControl;
  views: readonly GameplayStoredGateOwner[];
};
export type GameplayStoredGateOwners = ReadonlyMap<
  GameplayEffect,
  readonly GameplayStoredGate[]
>;

function viewPolicy(
  views: readonly GameplayStoredGateView[],
  allocation: GameplayAllocation | undefined,
) {
  return (
    allocation ??
    views[0]?.query.allocation ??
    views[0]?.query.labels.allocation
  );
}
function originalControl(
  view: GameplayStoredGateView,
  control: GameplayPlayGuideControl,
  membership: ReadonlySet<GameplayEffectControl>,
) {
  const { query } = view,
    { packet, effect, guard } = control;
  return (
    Number.isSafeInteger(view.position) &&
    view.position >= 0 &&
    membership.has(packet) &&
    query.index.effects.get(gameplayEffectId(packet.effect_point_id)) ===
      effect &&
    packet.effect_point_id === effect.point.id &&
    query.scope.has(effect.point.id) &&
    guard.edge_ref === packet.guard_edge_ref &&
    guard.admission === "followed" &&
    query.scope.has(guard.branch.id) &&
    query.index.rules.get(packet.guard_edge_ref)?.branch === guard.branch
  );
}

function ownerPackets(
  owner: PendingGameplayRuleSummary,
  memberships: Map<
    PendingGameplayRuleSummary,
    ReadonlySet<GameplayEffectControl>
  >,
  policy: GameplayAllocation | undefined,
) {
  const previous = memberships.get(owner);
  if (previous !== undefined) return previous;
  policy?.reserve(
    256 + (owner.effect_controls?.length ?? 0) * 64,
    "draft-stored-gate-membership",
  );
  const selected = new Set(owner.effect_controls ?? []);
  memberships.set(owner, selected);
  return selected;
}

/** Index already admitted controls once, without promoting their views to effect membership. */
export function indexGameplayStoredGateOwners(
  views: readonly GameplayStoredGateView[],
  allocation?: GameplayAllocation,
): GameplayStoredGateOwners {
  const policy = viewPolicy(views, allocation);
  policy?.reserve(256 + views.length * 128, "draft-stored-gate-index");
  const memberships = new Map<
    PendingGameplayRuleSummary,
    ReadonlySet<GameplayEffectControl>
  >();
  const events = new Map<
    GameplayEffect,
    Map<
      GameplayEffectControl,
      {
        control: GameplayPlayGuideControl;
        views: GameplayStoredGateOwner[];
        positions: Map<PendingGameplayRuleSummary, Set<number>>;
      }
    >
  >();
  for (const view of views) {
    const { query } = view;
    if (view.controls.length === 0) continue;
    const membership = ownerPackets(query.owner, memberships, policy);
    for (const control of view.controls) {
      const { packet, effect } = control;
      policy?.reserve(
        128 + packet.effect_point_id.length * 2,
        "draft-stored-gate-event-key",
      );
      if (!originalControl(view, control, membership)) continue;
      let packets = events.get(effect);
      if (packets === undefined) {
        policy?.reserve(256, "draft-stored-gate-event");
        packets = new Map();
        events.set(effect, packets);
      }
      let entry = packets.get(packet);
      if (entry === undefined) {
        policy?.reserve(640, "draft-stored-gate-certificate");
        entry = { control, views: [], positions: new Map() };
        packets.set(packet, entry);
      }
      let positions = entry.positions.get(query.owner);
      if (positions?.has(view.position)) continue;
      if (positions === undefined) {
        policy?.reserve(256, "draft-stored-gate-owner-positions");
        positions = new Set();
        entry.positions.set(query.owner, positions);
      }
      policy?.reserve(256, "draft-stored-gate-view");
      positions.add(view.position);
      entry.views.push({ owner: query.owner, position: view.position });
    }
  }
  policy?.reserve(128 + events.size * 128, "draft-stored-gate-events");
  const result = new Map<GameplayEffect, readonly GameplayStoredGate[]>();
  for (const [effect, packets] of events) {
    policy?.reserve(128 + packets.size * 192, "draft-stored-gate-certificates");
    result.set(
      effect,
      [...packets.values()].map(({ control, views }) => ({ control, views })),
    );
  }
  return result;
}
