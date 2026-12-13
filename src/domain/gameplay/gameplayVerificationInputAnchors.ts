import type { GameplayStatement } from "./gameplayExplanation.js";
import type {
  GameplayInputRole,
  GameplayInputRoleClue,
} from "./gameplayInputRoleClues.js";
import type {
  GameplayVerificationRouteGraph,
  GameplayVerificationRouteRule,
} from "./gameplayVerificationRouteGraph.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import { gameplayEffectControlInScope } from "./gameplayDraftEffectControls.js";

type InputRole = Extract<GameplayInputRole, { kind: "condition" | "gate" }>;
export type GameplayVerificationInputAnchor = {
  kind: "condition" | "gate";
  rule: GameplayVerificationRouteRule;
  input: GameplayInputRoleClue;
  role: InputRole;
};

function originalInput(
  graph: GameplayVerificationRouteGraph,
  clue: GameplayInputRoleClue,
) {
  const { query } = graph;
  return (
    graph.accesses.has(clue.read) &&
    graph.inputs.has(clue.input) &&
    query.index.accesses.get(clue.read.source_ref) === clue.read &&
    query.index.inputs.get(clue.read.source_ref) === clue.input &&
    clue.input.access_ref === clue.read.source_ref &&
    clue.input.point_id === clue.read.point_id &&
    clue.read.kind === "read" &&
    clue.read.purpose === "data" &&
    query.scope.has(clue.read.point_id)
  );
}

function originalRole(
  graph: GameplayVerificationRouteGraph,
  clue: GameplayInputRoleClue,
  role: InputRole,
  support: ReadonlySet<GameplayStatement>,
) {
  const { query } = graph;
  if (
    !graph.nodes.has(role.rule) ||
    !role.rule.condition.subjects.includes(role.subject) ||
    role.subject.access_ref !== clue.read.source_ref ||
    role.subject.mask !== clue.mask ||
    role.subject.mask === 0 ||
    !query.scope.has(role.subject.at_point_id) ||
    role.views.length === 0 ||
    role.views.some((view) => !graph.views.has(view))
  )
    return false;
  const views = role.views;
  if (role.kind === "condition")
    return views.some(
      (view) =>
        view.query.owner.condition_ref === role.rule.edge_ref &&
        support.has(view.query.owner.condition.statement),
    );
  const { control } = role;
  graph.allocation?.reserve(
    64 + control.effect.point.id.length * 2,
    "verification-route-gate-key",
  );
  return (
    control.packet.guard_edge_ref === role.rule.edge_ref &&
    control.guard.branch === role.rule.branch &&
    gameplayEffectControlInScope(
      control.packet,
      query.scope,
      graph.frontiers,
    ) &&
    query.scope.has(control.effect.point.id) &&
    query.index.effects.get(gameplayEffectId(control.effect.point.id)) ===
      control.effect &&
    views.some(
      (view) =>
        view.controls.includes(control) &&
        view.query.owner.effect_controls?.includes(control.packet),
    )
  );
}

/** Caller tasks and source readings share admission, while retaining their own support authority. */
export function gameplayVerificationInputAnchors(
  graph: GameplayVerificationRouteGraph,
  clue: GameplayInputRoleClue,
  support: ReadonlySet<GameplayStatement>,
): GameplayVerificationInputAnchor[] {
  graph.allocation?.reserve(
    128 + clue.roles.length * 64,
    "verification-input-anchors",
  );
  const result: GameplayVerificationInputAnchor[] = [];
  if (!clue.mask_known || !originalInput(graph, clue)) return result;
  for (const role of clue.roles)
    if (
      (role.kind === "condition" || role.kind === "gate") &&
      originalRole(graph, clue, role, support)
    ) {
      graph.allocation?.reserve(192, "verification-route-input-anchor");
      result.push({ kind: role.kind, rule: role.rule, input: clue, role });
    }
  return result;
}
