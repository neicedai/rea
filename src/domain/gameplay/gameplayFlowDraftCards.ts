import type {
  CartridgeGameplayReport,
  GameplayAccess,
  GameplayEffect,
} from "./cartridgeGameplay.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayPlayGuideOwnerQuery } from "./gameplayPlayGuideTypes.js";
import type { PendingGameplayRuleSummary } from "./gameplayRuleSummaries.js";
import type {
  GameplayStoredGate,
  GameplayStoredGateOwners,
} from "./gameplayStoredGateOwners.js";
import type { GameplayStoredComparisonNarrative } from "./gameplayComparisonStoredResultNarrative.js";
import type { GameplayStoredComparisonRecipe } from "./gameplayStoredComparisonRecipes.js";
import type { GameplayStoredComparisonBinding as Binding } from "./gameplayStoredComparisonBindings.js";
import {
  gameplayFlowDraftShortCondition,
  type GameplayFlowDraftShortCondition,
} from "./gameplayFlowDraftShortCondition.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import { gameplayComparisonId } from "./gameplayValueProvenanceGraph.js";
import {
  projectGameplayFlowDraftPhysical,
  type GameplayFlowDraftPhysicalEvidence,
} from "./gameplayFlowDraftPhysical.js";
import type {
  GameplayComparisonStatePredicateByte,
  GameplayComparisonStatePredicateOperand,
} from "./gameplayComparisonStatePredicate.js";
import {
  projectGameplayFlowDraftUpdate,
  type GameplayFlowDraftUpdate,
} from "./gameplayFlowDraftUpdate.js";
import type { GameplayConditionDecision } from "./gameplayConditionDecision.js";
import type { GameplayComparisonStateTransition } from "./gameplayComparisonStateTransition.js";
import {
  appendGameplayFlowDraftDecisions,
  gameplayFlowDraftDecisionView,
  type GameplayFlowDraftDecisionView,
} from "./gameplayFlowDraftDecisions.js";
import type { GameplayExitConsequenceProjection } from "./gameplayExitConsequences.js";
import { GameplayExitConsequenceViews } from "./gameplayExitConsequenceViews.js";
import type { GameplayStoredConditionSensitivity } from "./gameplayStoredConditionSensitivity.js";
import { gameplayOutcomeIndex } from "./gameplayOutcomeIndex.js";

type Rule = CartridgeGameplayReport["conditional_rules"][number];
type Outcome = GameplayGameInput["outcomes"][number];
export type GameplayFlowDraftView = {
  query: GameplayPlayGuideOwnerQuery;
  position: number;
  stored: readonly GameplayStoredComparisonNarrative[];
  decision?: GameplayConditionDecision | null;
  substitutions?: readonly GameplayComparisonStateTransition[];
  consequences?: GameplayExitConsequenceProjection | null;
};
export type GameplayFlowDraftEvidence =
  | {
      kind: "stored-register";
      recipe: GameplayStoredComparisonRecipe;
      short: GameplayFlowDraftShortCondition;
      sensitivity?: GameplayStoredConditionSensitivity;
    }
  | GameplayFlowDraftPhysicalEvidence;
export type GameplayFlowDraftExit = {
  rule: Rule;
  evidence: readonly GameplayFlowDraftEvidence[];
  views: readonly { owner: PendingGameplayRuleSummary; position: number }[];
  candidates: readonly Outcome[];
  decisions: readonly GameplayConditionDecision[];
  substitutions: readonly GameplayComparisonStateTransition[];
  consequences: readonly GameplayExitConsequenceProjection[];
};
export type GameplayFlowDraftCard = {
  effect: GameplayEffect;
  comparison: Binding["comparison"] | null;
  branch: Rule["branch"];
  flag: Rule["condition"]["flag"];
  gates: readonly GameplayStoredGate[];
  writes: readonly {
    write: GameplayAccess;
    write_byte_position: 0 | 1 | null;
  }[];
  exits: readonly GameplayFlowDraftExit[];
  update: GameplayFlowDraftUpdate | null;
};
type BuildingExit = Omit<
  GameplayFlowDraftExit,
  | "views"
  | "candidates"
  | "evidence"
  | "decisions"
  | "substitutions"
  | "consequences"
> & {
  evidence: GameplayFlowDraftEvidence[];
  views: { owner: PendingGameplayRuleSummary; position: number }[];
  positions: Map<PendingGameplayRuleSummary, Set<number>>;
  annotations: Set<string>;
  decisions: GameplayConditionDecision[];
  substitutions: GameplayComparisonStateTransition[];
  consequences: GameplayExitConsequenceProjection[];
};
type BuildingCard = Omit<
  GameplayFlowDraftCard,
  "writes" | "exits" | "update"
> & {
  context: GameplayPlayGuideOwnerQuery;
  writes: {
    write: GameplayAccess;
    write_byte_position: 0 | 1 | null;
  }[];
  writeRefs: Set<string>;
  exits: Map<string, BuildingExit>;
};
type Branches = Map<string, Map<Rule["condition"]["flag"], BuildingCard>>;

function originalRecipe(
  view: GameplayFlowDraftView,
  recipe: GameplayStoredComparisonRecipe,
  allocation: GameplayAllocation | undefined,
) {
  const { query, position } = view,
    { rule, effect, comparison } = recipe.binding;
  allocation?.reserve(128 + effect.point.id.length * 2, "draft-flow-event-key");
  return (
    Number.isSafeInteger(position) &&
    position >= 0 &&
    query.owner.relation === "condition" &&
    rule === query.index.rules.get(query.owner.condition_ref) &&
    rule.admission === "followed" &&
    effect === query.index.effects.get(gameplayEffectId(effect.point.id)) &&
    comparison ===
      query.index.comparisons.get(
        gameplayComparisonId(comparison.id, allocation),
      ) &&
    query.scope.has(effect.point.id) &&
    query.scope.has(comparison.point_id) &&
    query.scope.has(rule.branch.id)
  );
}

/** Own the reading groups; source event and comparison objects are never reconstructed. */
class FlowCards {
  readonly events = new Map<
    GameplayEffect,
    Map<Binding["comparison"] | null, Branches>
  >();
  readonly cards: BuildingCard[] = [];
  constructor(
    readonly gates: GameplayStoredGateOwners,
    readonly allocation: GameplayAllocation | undefined,
  ) {
    allocation?.reserve(512, "draft-flow-groups");
  }
  context(original: GameplayPlayGuideOwnerQuery) {
    if (
      original.allocation === this.allocation &&
      original.labels.allocation === this.allocation
    )
      return original;
    this.allocation?.reserve(256, "draft-flow-context");
    return {
      ...original,
      allocation: this.allocation,
      labels:
        original.labels.allocation === this.allocation
          ? original.labels
          : { ...original.labels, allocation: this.allocation },
    };
  }
  card(
    binding: {
      effect: GameplayEffect;
      comparison: Binding["comparison"] | null;
      rule: Rule;
    },
    context: GameplayPlayGuideOwnerQuery,
  ) {
    const { effect, comparison, rule } = binding;
    let comparisons = this.events.get(effect);
    if (comparisons === undefined) {
      this.allocation?.reserve(256, "draft-flow-event");
      comparisons = new Map();
      this.events.set(effect, comparisons);
    }
    let branches = comparisons.get(comparison);
    if (branches === undefined) {
      this.allocation?.reserve(256, "draft-flow-comparison");
      branches = new Map();
      comparisons.set(comparison, branches);
    }
    let flags = branches.get(rule.branch.id);
    if (flags === undefined) {
      this.allocation?.reserve(
        256 + rule.branch.id.length * 2,
        "draft-flow-branch",
      );
      flags = new Map();
      branches.set(rule.branch.id, flags);
    }
    let card = flags.get(rule.condition.flag);
    if (card === undefined) {
      this.allocation?.reserve(1024, "draft-flow-card");
      card = {
        effect,
        comparison,
        branch: rule.branch,
        flag: rule.condition.flag,
        context,
        gates: this.gates.get(effect) ?? [],
        writes: [],
        writeRefs: new Set(),
        exits: new Map(),
      };
      flags.set(rule.condition.flag, card);
      this.cards.push(card);
    }
    return card;
  }
  add(
    view: GameplayFlowDraftDecisionView,
    recipe: GameplayStoredComparisonRecipe,
    sensitivity: GameplayStoredConditionSensitivity | undefined,
  ) {
    if (!originalRecipe(view, recipe, this.allocation)) return;
    const card = this.card(recipe.binding, this.context(view.query));
    for (const binding of recipe.bindings) {
      const ref = binding.write.source_ref;
      if (card.writeRefs.has(ref)) continue;
      this.allocation?.reserve(192 + ref.length * 2, "draft-flow-write");
      card.writeRefs.add(ref);
      card.writes.push({
        write: binding.write,
        write_byte_position: binding.packet.write_byte_position,
      });
    }
    const exit = this.exit(card, recipe.binding.rule);
    if (!exit.evidence.some((proof) => proof.kind === "stored-register")) {
      this.allocation?.reserve(192, "draft-flow-stored-evidence");
      exit.evidence.push({
        kind: "stored-register",
        recipe,
        short: gameplayFlowDraftShortCondition(recipe, this.allocation),
        ...(sensitivity?.recipe === recipe ? { sensitivity } : {}),
      });
    }
    this.view(exit, view, card);
  }
  exit(card: BuildingCard, rule: Rule) {
    let exit = card.exits.get(rule.edge_ref);
    if (exit !== undefined) return exit;
    this.allocation?.reserve(832, "draft-flow-exit");
    exit = {
      rule,
      evidence: [],
      views: [],
      positions: new Map(),
      annotations: new Set(),
      decisions: [],
      substitutions: [],
      consequences: [],
    };
    card.exits.set(rule.edge_ref, exit);
    return exit;
  }
  physical(view: GameplayFlowDraftDecisionView) {
    if (!Number.isSafeInteger(view.position) || view.position < 0) return;
    const context = this.context(view.query);
    for (const binding of projectGameplayFlowDraftPhysical(context)) {
      const card = this.card(binding, context),
        exit = this.exit(card, binding.rule);
      for (const write of binding.writes) {
        const ref = write.write.source_ref;
        if (card.writeRefs.has(ref)) continue;
        this.allocation?.reserve(192 + ref.length * 2, "draft-flow-write");
        card.writeRefs.add(ref);
        card.writes.push(write);
      }
      if (
        !exit.evidence.some((proof) =>
          samePhysicalEvidence(proof, binding.evidence),
        )
      ) {
        this.allocation?.reserve(192, "draft-flow-physical-evidence");
        exit.evidence.push(binding.evidence);
      }
      this.view(exit, view, card);
    }
  }
  view(
    exit: BuildingExit,
    view: GameplayFlowDraftDecisionView,
    card: BuildingCard,
  ) {
    let positions = exit.positions.get(view.query.owner);
    if (positions?.has(view.position)) return;
    if (positions === undefined) {
      this.allocation?.reserve(256, "draft-flow-owner");
      positions = new Set();
      exit.positions.set(view.query.owner, positions);
    }
    this.allocation?.reserve(192, "draft-flow-view");
    positions.add(view.position);
    exit.views.push({ owner: view.query.owner, position: view.position });
    appendGameplayFlowDraftDecisions(exit, card, view, this.allocation);
    if (
      view.consequences !== null &&
      view.consequences !== undefined &&
      view.consequences.rule === exit.rule &&
      !exit.consequences.includes(view.consequences)
    ) {
      this.allocation?.reserve(128, "draft-flow-consequence");
      exit.consequences.push(view.consequences);
    }
    for (const part of view.query.owner.candidate_results) {
      if (
        part.basis !== "caller-interpretation" ||
        part.verification !== "unverified-meaning"
      )
        continue;
      for (const id of part.annotation_ids) {
        if (exit.annotations.has(id)) continue;
        this.allocation?.reserve(64 + id.length * 2, "draft-flow-candidate-id");
        exit.annotations.add(id);
      }
    }
  }
}

function samePhysicalEvidence(
  left: GameplayFlowDraftEvidence,
  right: GameplayFlowDraftPhysicalEvidence,
): boolean {
  if (left.kind !== right.kind) return false;
  switch (left.kind) {
    case "comparison-memory":
      return (
        right.kind === "comparison-memory" &&
        left.bindings.length === right.bindings.length &&
        left.bindings.every(
          (binding, index) => binding.packet === right.bindings[index]!.packet,
        ) &&
        sameState(left.state, right.state)
      );
    case "actual-read-condition":
      return (
        right.kind === "actual-read-condition" &&
        left.uses.length === right.uses.length &&
        left.uses.every((use, index) => {
          const other = right.uses[index]!;
          return (
            use.flow === other.flow &&
            use.used_mask === other.used_mask &&
            use.subjects.length === other.subjects.length &&
            use.subjects.every(
              (subject, position) => subject === other.subjects[position],
            )
          );
        })
      );
    case "memory-result":
      return right.kind === "memory-result" && left.root === right.root;
    case "memory-test-read":
      return (
        right.kind === "memory-test-read" &&
        left.root === right.root &&
        left.test === right.test &&
        left.uses.length === right.uses.length &&
        left.uses.every(
          (use, index) =>
            use.flow === right.uses[index]!.flow &&
            use.read === right.uses[index]!.read &&
            use.write === right.uses[index]!.write,
        )
      );
  }
}

function sameStateByte(
  left: GameplayComparisonStatePredicateByte,
  right: GameplayComparisonStatePredicateByte,
): boolean {
  if (left.kind === "ram")
    return (
      right.kind === "ram" &&
      left.packet === right.packet &&
      left.read === right.read
    );
  return (
    right.kind === "constant" &&
    left.value === right.value &&
    left.path.length === right.path.length &&
    left.path.every((source, index) => source === right.path[index])
  );
}
function sameStateOperand(
  left: GameplayComparisonStatePredicateOperand,
  right: GameplayComparisonStatePredicateOperand,
): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === "original")
    return right.kind === "original" && left.sources === right.sources;
  if (left.kind === "ram-byte")
    return right.kind === "ram-byte" && sameStateByte(left.byte, right.byte);
  if (right.kind === "original" || right.kind === "ram-byte") return false;
  return (
    left.bytes.length === right.bytes.length &&
    left.bytes.every((byte, index) => sameStateByte(byte, right.bytes[index]!))
  );
}
function sameState(
  left: Extract<
    GameplayFlowDraftPhysicalEvidence,
    { kind: "comparison-memory" }
  >["state"],
  right: Extract<
    GameplayFlowDraftPhysicalEvidence,
    { kind: "comparison-memory" }
  >["state"],
): boolean {
  if (left === right) return true;
  return (
    left !== null &&
    right !== null &&
    left.rule === right.rule &&
    left.comparison === right.comparison &&
    sameStateOperand(left.lhs, right.lhs) &&
    sameStateOperand(left.rhs, right.rhs)
  );
}

function finish(
  card: BuildingCard,
  candidates: ReadonlyMap<string, readonly Outcome[]>,
  allocation: GameplayAllocation | undefined,
): GameplayFlowDraftCard {
  allocation?.reserve(256 + card.exits.size * 256, "draft-flow-final-card");
  const exits: GameplayFlowDraftExit[] = [];
  for (const exit of card.exits.values()) {
    const options = candidates.get(exit.rule.edge_ref) ?? [];
    allocation?.reserve(64 + options.length * 64, "draft-flow-exit-candidates");
    exits.push({
      rule: exit.rule,
      evidence: exit.evidence,
      views: exit.views,
      decisions: exit.decisions,
      substitutions: exit.substitutions,
      consequences: exit.consequences,
      candidates: options.filter((candidate) =>
        exit.annotations.has(candidate.id),
      ),
    });
  }
  return {
    effect: card.effect,
    comparison: card.comparison,
    branch: card.branch,
    flag: card.flag,
    gates: card.gates,
    writes: card.writes,
    exits,
    update: projectGameplayFlowDraftUpdate(
      card.effect,
      card.writes,
      card.context,
    ),
  };
}

/** A per-game organization of already admitted recipes; it adds no action or inferred exit. */
export function projectGameplayFlowDraftCards(
  views: readonly GameplayFlowDraftView[],
  gates: GameplayStoredGateOwners,
  game: GameplayGameInput | undefined,
  allocation?: GameplayAllocation,
): readonly GameplayFlowDraftCard[] {
  const policy =
      allocation ??
      views[0]?.query.allocation ??
      views[0]?.query.labels.allocation,
    groups = new FlowCards(gates, policy),
    candidates = gameplayOutcomeIndex(game, policy),
    consequences = new GameplayExitConsequenceViews(gates, policy);
  policy?.reserve(128 + views.length * 256, "draft-flow-decision-views");
  const prepared = views.map((view) => {
    const context = groups.context(view.query),
      valid = Number.isSafeInteger(view.position) && view.position >= 0;
    return gameplayFlowDraftDecisionView(
      {
        ...view,
        consequences:
          view.consequences === undefined
            ? valid
              ? consequences.get(context)
              : null
            : view.consequences,
      },
      context,
    );
  });
  for (const view of prepared)
    for (const row of view.stored)
      if (row.recipe !== undefined)
        groups.add(view, row.recipe, row.sensitivity);
  for (const view of prepared) groups.physical(view);
  policy?.reserve(64 + groups.cards.length * 64, "draft-flow-card-list");
  return groups.cards.map((card) => finish(card, candidates, policy));
}
