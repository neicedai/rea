import type {
  CartridgeGameplayReport,
  GameplayConditionSubject,
  GameplayEffect,
} from "./cartridgeGameplay.js";
import type {
  GameplayPlayGuideOwnerQuery,
  GameplayPlayGuideQuery,
  GameplayPlayGuideIndex,
} from "./gameplayPlayGuideTypes.js";
import type { GameplayPlayGuideControl } from "./gameplayPlayGuideInputs.js";
import type {
  GameplayExitConsequenceProjection,
  GameplayExitConsequenceItem,
  GameplayExitConsequenceRelation,
} from "./gameplayExitConsequences.js";
import type { GameplayGuardContinuation } from "./gameplayGuardContinuation.js";
import type { GameplayInputUse } from "./gameplayInputConditionNarrative.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import { gameplayEffectControlInScope } from "./gameplayDraftEffectControls.js";
import { gameplayGuardPathIdentityMatches } from "./gameplayGuardContinuation.js";
import { gameplayReferences } from "./gameplayAllocation.js";

export type GameplayInputRoleView = {
  query: GameplayPlayGuideOwnerQuery;
  position: number;
  consequences: GameplayExitConsequenceProjection | null;
  controls: readonly GameplayPlayGuideControl[];
};
type Rule = CartridgeGameplayReport["conditional_rules"][number];
type Subject = Extract<GameplayConditionSubject, { kind: "input-read" }>;
type Common = {
  views: readonly GameplayInputRoleView[];
  source_refs: readonly string[];
};
export type GameplayInputViewRole = Common &
  (
    | {
        kind: "condition";
        rule: Rule;
        subject: Subject;
        candidates: readonly GameplayGameInput["outcomes"][number][];
      }
    | {
        kind: "region";
        rule: Rule;
        subject: Subject;
        item: GameplayExitConsequenceItem;
        relation: Extract<GameplayExitConsequenceRelation, { kind: "region" }>;
        effect: GameplayEffect;
      }
    | {
        kind: "gate";
        rule: Rule;
        subject: Subject;
        control: GameplayPlayGuideControl;
      }
    | {
        kind: "history";
        rule: Rule;
        subject: Subject;
        packet: GameplayGuardContinuation | null;
      }
    | { kind: "association"; use: GameplayInputUse }
  );
export type GameplayInputRoleContext = GameplayPlayGuideQuery & {
  index: GameplayPlayGuideIndex;
  views: readonly GameplayInputRoleView[];
};
export type GameplayInputRoleClaim = {
  input_ref: string;
  mask: number | null;
  mask_known: boolean;
  role: GameplayInputViewRole;
};

export function gameplayInputRoleViewMatches(
  view: GameplayInputRoleView,
  query: GameplayInputRoleContext,
) {
  return (
    Number.isSafeInteger(view.position) &&
    view.position >= 0 &&
    query.owners[view.position] === view.query.owner &&
    view.query.index === query.index &&
    view.query.scope === query.scope &&
    view.query.labels === query.labels &&
    view.query.control_target_frontiers === query.clues.control_target_frontiers
  );
}
function originalRule(
  rule: Rule | undefined,
  query: GameplayPlayGuideOwnerQuery,
): rule is Rule {
  return (
    rule !== undefined &&
    query.index.rules.get(rule.edge_ref) === rule &&
    rule.admission === "followed" &&
    query.scope.has(rule.branch.id)
  );
}
function* subjects(
  rule: Rule,
  query: GameplayPlayGuideOwnerQuery,
): Generator<Subject> {
  for (const subject of rule.condition.subjects) {
    if (subject.kind !== "input-read" || subject.mask === 0) continue;
    const read = query.index.accesses.get(subject.access_ref),
      input = query.index.inputs.get(subject.access_ref);
    if (
      read?.kind === "read" &&
      read.purpose === "data" &&
      input?.point_id === read.point_id &&
      query.scope.has(read.point_id) &&
      query.scope.has(subject.at_point_id)
    )
      yield subject;
  }
}
function candidates(
  view: GameplayInputRoleView,
  rule: Rule,
  query: GameplayInputRoleContext,
) {
  if (
    view.query.owner.relation !== "condition" ||
    view.query.owner.condition_ref !== rule.edge_ref
  )
    return [];
  const allocation = query.allocation ?? query.labels.allocation;
  allocation?.reserve(
    256 + view.query.owner.candidate_results.length * 128,
    "input-role-candidates",
  );
  const ids = new Set<string>();
  for (const part of view.query.owner.candidate_results)
    if (
      part.basis === "caller-interpretation" &&
      part.verification === "unverified-meaning" &&
      query.statements.includes(part.statement)
    )
      for (const id of part.annotation_ids) {
        allocation?.reserve(64 + id.length * 2, "input-role-candidate-id");
        ids.add(id);
      }
  allocation?.reserve(
    128 + (query.game?.outcomes.length ?? 0) * 64,
    "input-role-candidate-result",
  );
  return (query.game?.outcomes ?? []).filter(
    (outcome) => outcome.edge_ref === rule.edge_ref && ids.has(outcome.id),
  );
}
function originalProjection(view: GameplayInputRoleView) {
  const p = view.consequences,
    q = view.query;
  return p !== null &&
    p.context.index === q.index &&
    p.context.scope === q.scope &&
    p.context.labels === q.labels &&
    p.context.frontiers === q.control_target_frontiers &&
    p.source === (q.index.source ?? null) &&
    p.rule.edge_ref === q.owner.condition_ref &&
    originalRule(p.rule, q)
    ? p
    : null;
}

class ViewClaims {
  readonly allocation;
  readonly result: GameplayInputRoleClaim[];
  constructor(readonly query: GameplayInputRoleContext) {
    this.allocation = query.allocation ?? query.labels.allocation;
    this.allocation?.reserve(
      512 + query.views.length * 192,
      "input-role-views",
    );
    this.result = [];
  }
  add(subject: Subject, role: GameplayInputViewRole) {
    this.allocation?.reserve(384, "input-role-view-claim");
    this.result.push({
      input_ref: subject.access_ref,
      mask: subject.mask,
      mask_known: true,
      role,
    });
  }
  proof(rule: Rule, subject: Subject, extra: readonly string[] = []) {
    return gameplayReferences(
      this.allocation,
      "input-role-condition-proof",
      [rule.edge_ref],
      subject.source_refs,
      rule.condition.producer_refs,
      rule.condition.predicate_refs,
      extra,
    );
  }
  region(view: GameplayInputRoleView, rule: Rule, subject: Subject) {
    for (const item of originalProjection(view)?.items ?? []) {
      if (
        view.query.index.effects.get(gameplayEffectId(item.effect.point.id)) !==
          item.effect ||
        !view.query.scope.has(item.effect.point.id)
      )
        continue;
      for (const relation of item.relations)
        if (relation.kind === "region")
          this.add(subject, {
            kind: "region",
            rule,
            subject,
            item,
            relation,
            effect: item.effect,
            views: [view],
            source_refs: this.proof(rule, subject, relation.source_refs),
          });
    }
  }
  current(view: GameplayInputRoleView) {
    const rule = view.query.index.rules.get(view.query.owner.condition_ref);
    if (!originalRule(rule, view.query)) return;
    const outcomes = candidates(view, rule, this.query);
    for (const subject of subjects(rule, view.query)) {
      this.add(subject, {
        kind: "condition",
        rule,
        subject,
        candidates: outcomes,
        views: [view],
        source_refs: this.proof(rule, subject),
      });
      this.region(view, rule, subject);
    }
  }
  gates(view: GameplayInputRoleView) {
    const q = view.query;
    this.allocation?.reserve(
      256 + (q.control_target_frontiers?.length ?? 0) * 128,
      "input-role-frontiers",
    );
    const frontiers = new Map(
      q.control_target_frontiers?.map((packet) => [packet.edge_ref, packet]),
    );
    for (const control of view.controls) {
      const { packet, effect, guard } = control,
        canonical = q.index.rules.get(packet.guard_edge_ref);
      if (
        !q.owner.effect_controls?.includes(packet) ||
        !originalRule(canonical, q) ||
        canonical.branch !== guard.branch ||
        q.index.effects.get(gameplayEffectId(packet.effect_point_id)) !==
          effect ||
        effect.point.id !== packet.effect_point_id ||
        !gameplayEffectControlInScope(packet, q.scope, frontiers)
      )
        continue;
      for (const subject of subjects(canonical, q))
        if (guard.condition.subjects.includes(subject))
          this.add(subject, {
            kind: "gate",
            rule: canonical,
            subject,
            control,
            views: [view],
            source_refs: this.proof(canonical, subject, packet.source_refs),
          });
    }
  }
  history(view: GameplayInputRoleView) {
    for (const rule of view.query.owner.context_rules) {
      if (
        rule.edge_ref === view.query.owner.condition_ref ||
        !originalRule(rule, view.query)
      )
        continue;
      for (const subject of subjects(rule, view.query))
        this.add(subject, {
          kind: "history",
          rule,
          subject,
          packet: null,
          views: [view],
          source_refs: this.proof(rule, subject),
        });
    }
  }
  paths(view: GameplayInputRoleView) {
    const q = view.query;
    for (const part of q.owner.inputs_and_guards) {
      const path = part.guard_path;
      if (
        path === undefined ||
        !this.query.statements.includes(part.statement) ||
        !gameplayGuardPathIdentityMatches(path, part.statement.guard_path)
      )
        continue;
      const from = q.index.rules.get(path.from_edge_ref),
        to = q.index.rules.get(path.to_edge_ref);
      if (!originalRule(from, q) || !originalRule(to, q)) continue;
      for (const packet of q.index.guard_continuations?.get(
        path.from_edge_ref,
      ) ?? []) {
        if (
          !gameplayGuardPathIdentityMatches(path, packet) ||
          !packet.corridor_point_ids.every((point) => q.scope.has(point))
        )
          continue;
        for (const subject of subjects(from, q))
          this.add(subject, {
            kind: "history",
            rule: from,
            subject,
            packet,
            views: [view],
            source_refs: this.proof(from, subject, packet.source_refs),
          });
      }
    }
  }
}
/** Preserve each original role and its view; no co-owner association becomes control. */
export function gameplayInputRoleViewClaims(
  query: GameplayInputRoleContext,
): GameplayInputRoleClaim[] {
  const owner = new ViewClaims(query);
  for (const view of query.views) {
    if (!gameplayInputRoleViewMatches(view, query)) continue;
    owner.current(view);
    owner.gates(view);
    owner.history(view);
    owner.paths(view);
  }
  return owner.result;
}
