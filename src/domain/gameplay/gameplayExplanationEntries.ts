import type { GameplayAccess, GameplayEffect } from "./cartridgeGameplay.js";
import type {
  GameplayPlayGuideQuery,
  GameplayPlayGuideIndex,
} from "./gameplayPlayGuideTypes.js";
import type {
  GameplayStateBehaviors,
  GameplayStateBehaviorEvent,
} from "./gameplayStateBehaviors.js";
import type { GameplayInputDataRoute } from "./gameplayInputDataRoutes.js";
import type {
  GameplayFlowDraftCard,
  GameplayFlowDraftEvidence,
} from "./gameplayFlowDraftCards.js";
import type { GameplayExitActionCard } from "./gameplayExitActionCards.js";
import type {
  GameplayInputRoleClue,
  GameplayInputRole,
  GameplayInputRoleView,
} from "./gameplayInputRoleClues.js";
import type { GameplayStateBehaviorRoute } from "./gameplayStateBehaviors.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayReferenceValues } from "./gameplayAllocationCollections.js";
import { gameplayInputRoleViewMatches } from "./gameplayInputRoleViews.js";
import { gameplayExplanationEntryConditions } from "./gameplayExplanationEntryUses.js";
import { gameplayInputDataRouteMatches } from "./gameplayInputDataRouteContext.js";
import { gameplayHardwareUsesForEvent } from "./gameplayHardwareUseViews.js";
import type { GameplayHardwareUse } from "./gameplayHardwareUses.js";

type Rule = GameplayFlowDraftCard["exits"][number]["rule"];
type Outcome = GameplayGameInput["outcomes"][number];
type ConditionRoute = Extract<
  GameplayStateBehaviorRoute,
  { kind: "condition" }
>;
type RegionRoute = Extract<GameplayStateBehaviorRoute, { kind: "exit-region" }>;
export type GameplayExplanationEntryInput =
  | {
      kind: "data";
      clue: GameplayInputRoleClue;
      role: Extract<GameplayInputRole, { kind: "data" }>;
    }
  | {
      kind: "gate";
      clue: GameplayInputRoleClue;
      role: Extract<GameplayInputRole, { kind: "gate" }>;
    }
  | {
      kind: "region";
      clue: GameplayInputRoleClue;
      role: Extract<GameplayInputRole, { kind: "region" }>;
    }
  | {
      kind: "data-path";
      route: GameplayInputDataRoute;
      write: GameplayInputDataRoute["writes"][number];
    };
export type GameplayExplanationEntryWrite = {
  write: GameplayAccess;
  slot: 0 | 1 | null;
};
type CommonCondition = {
  rule: Rule;
  candidates: readonly Outcome[];
  writes: readonly GameplayExplanationEntryWrite[];
  reads: readonly GameplayAccess[];
  source_refs: readonly string[];
};
export type GameplayExplanationEntryCondition = CommonCondition &
  (
    | {
        kind: "flow-card";
        direction:
          | "write-to-condition"
          | "register-to-condition"
          | "producer-to-condition";
        route: ConditionRoute;
        evidence: GameplayFlowDraftEvidence;
      }
    | {
        kind: "data-path";
        direction: "write-to-condition";
        route: GameplayInputDataRoute;
        write: GameplayInputDataRoute["writes"][number];
      }
    | {
        kind: "exit-region";
        direction: "condition-to-update";
        route: RegionRoute;
      }
  );
export type GameplayExplanationEntryGap =
  | "input-unlinked"
  | "target-before-unknown"
  | "update-unqualified"
  | "source-partial"
  | "following-condition-unlinked"
  | "candidate-missing";
export type GameplayExplanationEntry = {
  context: Pick<GameplayPlayGuideQuery, "scope" | "labels"> & {
    index: GameplayPlayGuideIndex;
  };
  event: GameplayStateBehaviorEvent;
  position: number;
  inputs: readonly GameplayExplanationEntryInput[];
  change: Pick<GameplayStateBehaviorEvent, "relations" | "update" | "before">;
  conditions: readonly GameplayExplanationEntryCondition[];
  hardware_uses?: readonly GameplayHardwareUse[];
  meanings: readonly {
    condition: GameplayExplanationEntryCondition;
    outcome: Outcome;
  }[];
  gaps: readonly GameplayExplanationEntryGap[];
  source_refs: readonly string[];
};
export type GameplayExplanationEntryQuery = GameplayPlayGuideQuery & {
  index: GameplayPlayGuideIndex;
  behaviors: GameplayStateBehaviors;
  input_data_routes: readonly GameplayInputDataRoute[];
  cards: readonly GameplayFlowDraftCard[];
  actions: readonly GameplayExitActionCard[];
  views: readonly GameplayInputRoleView[];
};

function context(query: GameplayExplanationEntryQuery): boolean {
  const original = query.behaviors.context;
  return (
    original.index === query.index &&
    original.scope === query.scope &&
    original.labels === query.labels &&
    original.control_target_frontiers ===
      query.clues.control_target_frontiers &&
    query.clues.source === query.index.source
  );
}
function eventMatches(
  event: GameplayStateBehaviorEvent,
  query: GameplayExplanationEntryQuery,
) {
  query.allocation?.reserve(
    128 + event.effect.point.id.length * 2,
    "explanation-entry-event-key",
  );
  return (
    query.index.effects.get(gameplayEffectId(event.effect.point.id)) ===
      event.effect &&
    query.clues.state_changes.includes(event.effect) &&
    query.scope.has(event.effect.point.id)
  );
}
function inputEffect(role: GameplayInputRole): GameplayEffect | null {
  if (role.kind === "data") return role.detail.effect;
  if (role.kind === "gate") return role.control.effect;
  return role.kind === "region" ? role.effect : null;
}
function inputs(
  event: GameplayStateBehaviorEvent,
  query: GameplayExplanationEntryQuery,
) {
  query.allocation?.reserve(
    256 + event.inputs.length * 192 + query.input_data_routes.length * 128,
    "explanation-entry-inputs",
  );
  const result: GameplayExplanationEntryInput[] = [];
  for (const { clue, role } of event.inputs) {
    if (
      (role.kind !== "data" &&
        role.kind !== "gate" &&
        role.kind !== "region") ||
      inputEffect(role) !== event.effect ||
      query.index.accesses.get(clue.read.source_ref) !== clue.read ||
      !query.scope.has(clue.read.point_id) ||
      !role.views.every((view) => gameplayInputRoleViewMatches(view, query))
    )
      continue;
    if (role.kind === "data") result.push({ kind: "data", clue, role });
    else if (role.kind === "gate") result.push({ kind: "gate", clue, role });
    else result.push({ kind: "region", clue, role });
  }
  for (const route of query.input_data_routes) {
    for (const write of route.writes)
      if (
        write.analysis.effect === event.effect &&
        event.writes.some(
          (item) =>
            item.write.source_ref === write.output.write.source_ref &&
            item.slot === write.output.write_byte_position,
        )
      ) {
        query.allocation?.reserve(192, "explanation-entry-data-input");
        result.push({ kind: "data-path", route, write });
      }
  }
  return result;
}
function meaningsFor(
  conditions: readonly GameplayExplanationEntryCondition[],
  query: GameplayExplanationEntryQuery,
): GameplayExplanationEntry["meanings"] {
  let count = 0;
  for (const condition of conditions) count += condition.candidates.length;
  query.allocation?.reserve(256 + count * 256, "explanation-entry-meanings");
  const seen = new Map<
      Rule,
      Map<GameplayExplanationEntryCondition["direction"], Set<Outcome>>
    >(),
    result: GameplayExplanationEntry["meanings"][number][] = [];
  for (const condition of conditions) {
    if (condition.candidates.length === 0) continue;
    const directions = seen.get(condition.rule) ?? new Map(),
      outcomes = directions.get(condition.direction) ?? new Set<Outcome>();
    seen.set(condition.rule, directions);
    directions.set(condition.direction, outcomes);
    for (const outcome of condition.candidates) {
      if (outcomes.has(outcome)) continue;
      outcomes.add(outcome);
      result.push({ condition, outcome });
    }
  }
  return result;
}

function gaps(
  event: GameplayStateBehaviorEvent,
  input: readonly GameplayExplanationEntryInput[],
  conditions: readonly GameplayExplanationEntryCondition[],
  meanings: GameplayExplanationEntry["meanings"],
): GameplayExplanationEntryGap[] {
  const result: GameplayExplanationEntryGap[] = [];
  if (input.length === 0) result.push("input-unlinked");
  if (event.before.some((part) => part.proof.kind === "unknown"))
    result.push("target-before-unknown");
  if (event.update === null) result.push("update-unqualified");
  if (event.relations.some((relation) => relation.bits.unknown_mask !== 0))
    result.push("source-partial");
  if (
    !conditions.some(
      (condition) => condition.direction !== "condition-to-update",
    )
  )
    result.push("following-condition-unlinked");
  if (
    !meanings.some(
      (meaning) => meaning.condition.direction !== "condition-to-update",
    )
  )
    result.push("candidate-missing");
  return result;
}

/** One reading entry per original physical event; direction and old qualifications remain explicit. */
export function projectGameplayExplanationEntries(
  original: GameplayExplanationEntryQuery,
): readonly GameplayExplanationEntry[] {
  const allocation = original.allocation ?? original.labels.allocation;
  allocation?.reserve(
    1024 + original.behaviors.events.length * 512,
    "explanation-entries",
  );
  const query = { ...original, allocation };
  if (!context(query)) return [];
  allocation?.reserve(
    256 + original.input_data_routes.length * 128,
    "explanation-entry-data-contexts",
  );
  query.input_data_routes = original.input_data_routes.filter((route) =>
    gameplayInputDataRouteMatches(route, query),
  );
  const result: GameplayExplanationEntry[] = [];
  for (const [position, event] of query.behaviors.events.entries()) {
    if (!eventMatches(event, query)) continue;
    allocation?.reserve(768, "explanation-entry");
    const input = inputs(event, query),
      conditions = gameplayExplanationEntryConditions(event, query),
      meanings = meaningsFor(conditions, query),
      hardware_uses = gameplayHardwareUsesForEvent(event, query);
    result.push({
      context: { index: query.index, scope: query.scope, labels: query.labels },
      event,
      position,
      inputs: input,
      change: {
        relations: event.relations,
        update: event.update,
        before: event.before,
      },
      conditions,
      ...(hardware_uses.length === 0 ? {} : { hardware_uses }),
      meanings,
      gaps: gaps(event, input, conditions, meanings),
      source_refs: gameplayReferences(
        allocation,
        "explanation-entry-proof",
        event.source_refs,
        gameplayReferenceValues(input, (item) =>
          item.kind === "data-path"
            ? item.route.source_refs
            : item.role.source_refs,
        ),
        gameplayReferenceValues(
          conditions,
          (condition) => condition.source_refs,
        ),
        gameplayReferenceValues(hardware_uses, (use) => use.source_refs),
      ),
    });
  }
  return result;
}
