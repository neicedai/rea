import type {
  CartridgeGameplayReport,
  GameplayAccess,
} from "./cartridgeGameplay.js";
import type {
  GameplayGameInput,
  GameplayStatement,
} from "./gameplayExplanation.js";
import type { Labels } from "./gameplayDraftLabels.js";
import type { GameplayEffectControl } from "./gameplayEffectControl.js";
import type { GameplayControlTargetFrontier } from "./gameplayControlTarget.js";
import type { GameplayInputUse } from "./gameplayInputConditionNarrative.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayEffectControlNarratives } from "./gameplayEffectControlNarrative.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import { machineStatement } from "./gameplayMachineStatements.js";
import { gameplayRuleSummaryStateUses } from "./gameplayRuleSummaryStateUses.js";
import {
  attachGameplayRuleSummaryInput,
  buildGameplayRuleSummary,
  type PendingGameplayRuleSummary,
} from "./gameplayRuleSummaries.js";

type Query = {
  clues: Pick<
    CartridgeGameplayReport,
    | "guard_effect_controls"
    | "conditional_rules"
    | "state_changes"
    | "control_target_frontiers"
  >;
  summaries: readonly PendingGameplayRuleSummary[];
  scope: ReadonlySet<string>;
  accesses: ReadonlyMap<string, GameplayAccess>;
  labels: Labels;
  game: GameplayGameInput | undefined;
  outcome_supports: ReadonlyMap<string, GameplayStatement>;
};

/** Every examined local point, including the shared frontier, belongs to this view. */
export function gameplayEffectControlInScope(
  packet: GameplayEffectControl,
  scope: ReadonlySet<string>,
  frontiers?: ReadonlyMap<string, GameplayControlTargetFrontier>,
): boolean {
  return (
    scope.has(packet.effect_point_id) &&
    packet.region_point_ids.every((id) => scope.has(id)) &&
    packet.boundary_point_ids.every((id) => scope.has(id)) &&
    packet.witness_point_ids.every((id) => scope.has(id)) &&
    packet.boundary_transfer_refs.every((ref) => {
      const certificate = frontiers?.get(ref);
      return (
        certificate !== undefined &&
        certificate.edge_ref === ref &&
        scope.has(certificate.from_point_id) &&
        packet.region_point_ids.includes(certificate.from_point_id) &&
        certificate.source_refs.every((proof) =>
          packet.source_refs.includes(proof),
        )
      );
    })
  );
}

function originalMembership(query: Query) {
  const allocation = query.labels.allocation;
  allocation?.reserve(
    256 +
      query.clues.state_changes.reduce(
        (bytes, effect) => bytes + 192 + effect.point.id.length * 2,
        0,
      ) +
      query.summaries.length * 128,
    "draft-effect-control-membership",
  );
  const effects = new Map(
    query.clues.state_changes.map((effect) => [
      gameplayEffectId(effect.point.id),
      effect,
    ]),
  );
  return new Map(
    query.summaries.map((owner) => {
      allocation?.reserve(
        128 +
          owner.state_changes.reduce(
            (n, part) => n + part.mechanic_node_ids.length * 128,
            0,
          ),
        "draft-effect-control-original-owners",
      );
      const ids = new Set<string>();
      for (const part of owner.state_changes)
        for (const id of part.mechanic_node_ids) {
          const effect = effects.get(id);
          if (effect !== undefined) ids.add(effect.point.id);
        }
      return [owner, ids] as const;
    }),
  );
}

function plainOwner(
  query: Query,
  guard: Query["clues"]["conditional_rules"][number],
  summaries: PendingGameplayRuleSummary[],
  statements: GameplayStatement[],
) {
  const found = summaries.find(
    (owner) =>
      owner.relation === "condition" && owner.condition_ref === guard.edge_ref,
  );
  if (found !== undefined) return found;
  const support = machineStatement(
    { ...guard, effects: [] },
    query.labels,
    query.accesses,
  );
  const owner = buildGameplayRuleSummary({
    rule: guard,
    relation: "condition",
    qualification: null,
    labels: query.labels,
    scope: query.scope,
    accesses: query.accesses,
    support,
    inputs: [],
    input_refs: [],
    guards: [],
    changes: [],
    boundaries: [],
    outcomes:
      query.game?.outcomes.filter(
        (outcome) => outcome.edge_ref === guard.edge_ref,
      ) ?? [],
    outcome_supports: query.outcome_supports,
  });
  query.labels.allocation?.reserve(128, "draft-effect-control-plain-owner");
  summaries.push(owner);
  statements.push(support);
  return owner;
}

/** Original qualifications stay separate; a gate adds no second hardware use of the same byte/mask. */
function gateInputUses(
  existing: readonly GameplayInputUse[],
  incoming: readonly GameplayInputUse[],
  allocation?: GameplayAllocation,
): readonly GameplayInputUse[] {
  allocation?.reserve(
    256 + (existing.length + incoming.length) * 192,
    "draft-effect-control-input-membership",
  );
  const seen = new Map<string, Set<number | null>>(),
    added: GameplayInputUse[] = [];
  for (const use of existing) {
    const masks = seen.get(use.access_ref) ?? new Set<number | null>();
    masks.add(use.mask);
    seen.set(use.access_ref, masks);
  }
  for (const use of incoming) {
    const masks = seen.get(use.access_ref) ?? new Set<number | null>();
    if (masks.has(use.mask)) continue;
    masks.add(use.mask);
    seen.set(use.access_ref, masks);
    added.push(use);
  }
  if (added.length === 0) return existing;
  allocation?.reserve(
    128 + (existing.length + added.length) * 64,
    "draft-effect-control-added-inputs",
  );
  return [...existing, ...added];
}

function attach(
  query: Query,
  owner: PendingGameplayRuleSummary,
  item: {
    packet: GameplayEffectControl;
    narrative: ReturnType<typeof gameplayEffectControlNarratives>;
    effect: Query["clues"]["state_changes"][number];
  },
) {
  const { packet, narrative, effect } = item;
  const allocation = query.labels.allocation;
  for (const statement of [...narrative.controls, ...narrative.effects])
    attachGameplayRuleSummaryInput(owner, statement, statement, allocation);
  const uses = gameplayRuleSummaryStateUses(
    {
      rule: narrative.guard,
      guards: [],
      changes: [effect],
      scope: query.scope,
      accesses: query.accesses,
    },
    allocation,
  );
  allocation?.reserve(
    256 +
      ((owner.effect_controls?.length ?? 0) +
        owner.input_uses.length +
        narrative.input_uses.length +
        owner.state_uses.length +
        uses.length) *
        128,
    "draft-effect-control-owner",
  );
  owner.effect_controls = [...(owner.effect_controls ?? []), packet];
  owner.input_uses = gateInputUses(
    owner.input_uses,
    narrative.input_uses,
    allocation,
  );
  owner.state_uses = [
    ...owner.state_uses,
    ...uses.map((use) =>
      use.role === "tested-value" &&
      owner.condition_ref !== narrative.guard.edge_ref
        ? { ...use, role: "guard-value" as const }
        : use,
    ),
  ];
}

/** Freeze original effect membership before adding any gate excerpts or plain views. */
export function gameplayDraftEffectControls(query: Query) {
  const allocation = query.labels.allocation,
    packets = query.clues.guard_effect_controls ?? [];
  allocation?.reserve(
    256 +
      (query.clues.conditional_rules.length +
        query.clues.state_changes.length +
        query.summaries.length +
        (query.clues.control_target_frontiers?.length ?? 0)) *
        192,
    "draft-effect-controls",
  );
  const rules = new Map(
    query.clues.conditional_rules.map((rule) => [rule.edge_ref, rule]),
  );
  const effects = new Map(
    query.clues.state_changes.map((effect) => [effect.point.id, effect]),
  );
  const frontiers = new Map(
    (query.clues.control_target_frontiers ?? []).map((certificate) => [
      certificate.edge_ref,
      certificate,
    ]),
  );
  const membership = originalMembership(query),
    summaries = [...query.summaries],
    statements: GameplayStatement[] = [];
  for (const packet of packets) {
    const guard = rules.get(packet.guard_edge_ref),
      opposite = rules.get(packet.opposite_edge_ref),
      effect = effects.get(packet.effect_point_id);
    if (
      guard?.admission !== "followed" ||
      opposite?.admission !== "followed" ||
      guard.branch.id !== opposite.branch.id ||
      effect === undefined ||
      !query.scope.has(guard.branch.id) ||
      !gameplayEffectControlInScope(packet, query.scope, frontiers)
    )
      continue;
    const narrative = gameplayEffectControlNarratives({
      packet,
      guard,
      effect,
      labels: query.labels,
      scope: query.scope,
      accesses: query.accesses,
    });
    const plain = plainOwner(query, narrative.guard, summaries, statements);
    allocation?.reserve(
      128 + (narrative.controls.length + narrative.effects.length) * 64,
      "draft-effect-control-canonical-statements",
    );
    statements.push(...narrative.controls, ...narrative.effects);
    for (const owner of summaries)
      if (owner === plain || membership.get(owner)?.has(effect.point.id))
        attach(query, owner, { packet, narrative, effect });
  }
  return { statements, summaries };
}
