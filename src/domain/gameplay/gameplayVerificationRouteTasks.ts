import type {
  GameplayGameInput,
  GameplayStatement,
} from "./gameplayExplanation.js";
import type {
  GameplayInputRole,
  GameplayInputRoleClue,
} from "./gameplayInputRoleClues.js";
import type { GameplayVerificationTask } from "./gameplayVerificationTaskContract.js";
import type {
  GameplayVerificationRouteGraph,
  GameplayVerificationRouteRule as Rule,
} from "./gameplayVerificationRouteGraph.js";
import { gameplayVerificationInputAnchors } from "./gameplayVerificationInputAnchors.js";
import type { PendingGameplayRuleSummary } from "./gameplayRuleSummaries.js";
export type GameplayVerificationRouteMode =
  | "target-ancestors"
  | "input-forward"
  | "navigation";
export type GameplayVerificationRouteCandidate = {
  rule: Rule;
  outcome: GameplayGameInput["outcomes"][number];
};
type InputRole = Extract<GameplayInputRole, { kind: "condition" | "gate" }>;
export type GameplayVerificationRouteAnchor = {
  kind: "condition" | "gate" | "navigation";
  rule: Rule;
  input: GameplayInputRoleClue | null;
  role: InputRole | null;
};
export type GameplayVerificationRouteTask = {
  graph: GameplayVerificationRouteGraph;
  task: GameplayVerificationTask;
  statements: Set<GameplayStatement>;
};

function uniqueIndices(
  values: readonly number[],
  maximum: number | null,
  graph: GameplayVerificationRouteGraph,
) {
  graph.allocation?.reserve(
    256 + values.length * 96,
    "verification-route-task-indices",
  );
  const seen = new Set<number>();
  for (const value of values) {
    if (
      !Number.isSafeInteger(value) ||
      value < 0 ||
      seen.has(value) ||
      (maximum !== null && value >= maximum)
    )
      return false;
    seen.add(value);
  }
  return true;
}

export function gameplayVerificationRouteTask(
  graph: GameplayVerificationRouteGraph,
  task: GameplayVerificationTask,
): GameplayVerificationRouteTask | null {
  const { query, allocation } = graph;
  allocation?.reserve(
    512 + task.statement_indices.length * 192 + task.source_refs.length * 96,
    "verification-route-task-support",
  );
  const statements = new Set<GameplayStatement>(),
    refs = new Set<string>(),
    positions = new Set<number>();
  for (const position of task.statement_indices) {
    const statement = query.statements[position];
    if (
      !Number.isSafeInteger(position) ||
      statement === undefined ||
      positions.has(position)
    )
      return null;
    positions.add(position);
    statements.add(statement);
    for (const ref of statement.source_refs) {
      allocation?.reserve(
        64 + ref.length * 2,
        "verification-route-support-ref",
      );
      refs.add(ref);
    }
  }
  if (
    task.status !== "unverified" ||
    statements.size === 0 ||
    !uniqueIndices(task.rule_summary_indices, query.owners.length, graph) ||
    !uniqueIndices(task.state_summary_indices, null, graph)
  )
    return null;
  for (const ref of task.source_refs) if (!refs.delete(ref)) return null;
  if (refs.size !== 0) return null;
  return { graph, task, statements };
}

function annotation(
  owner: GameplayVerificationRouteTask,
  id: string,
  topic: GameplayStatement["topic"],
  reference?: string,
) {
  for (const statement of owner.statements)
    if (
      statement.topic === topic &&
      statement.basis === "caller-interpretation" &&
      statement.verification === "unverified-meaning" &&
      statement.annotation_ids.includes(id) &&
      (reference === undefined || statement.source_refs.includes(reference))
    )
      return true;
  return false;
}

export function gameplayVerificationRouteCandidatePart(
  part: PendingGameplayRuleSummary["candidate_results"][number],
  rule: Rule,
  id: string,
) {
  return (
    part.basis === "caller-interpretation" &&
    part.verification === "unverified-meaning" &&
    part.annotation_ids.includes(id) &&
    part.statement.basis === "caller-interpretation" &&
    part.statement.verification === "unverified-meaning" &&
    part.statement.annotation_ids.includes(id) &&
    part.statement.source_refs.includes(rule.edge_ref)
  );
}

function supportedOutcome(
  graph: GameplayVerificationRouteGraph,
  rule: Rule,
  id: string,
  support: ReadonlySet<GameplayStatement>,
) {
  const node = graph.nodes.get(rule);
  return (
    node?.views.some(
      (view) =>
        view.query.owner.condition_ref === rule.edge_ref &&
        view.query.owner.candidate_results.some(
          (part) =>
            support.has(part.statement) &&
            gameplayVerificationRouteCandidatePart(part, rule, id),
        ),
    ) === true
  );
}

function outcomeAnchor(
  owner: GameplayVerificationRouteTask,
): GameplayVerificationRouteAnchor[] {
  const target = owner.task.target;
  if (target.type !== "outcome-meaning") return [];
  const { query, allocation } = owner.graph,
    outcome = query.game?.outcomes.find(
      (value) =>
        value.id === target.annotation_id &&
        value.edge_ref === target.edge_ref &&
        value.kind === target.kind,
    ),
    rule = query.index.rules.get(target.edge_ref);
  if (
    outcome === undefined ||
    rule === undefined ||
    !owner.graph.nodes.has(rule) ||
    !annotation(
      owner,
      outcome.id,
      outcome.kind === "win" || outcome.kind === "loss"
        ? "win-loss"
        : "progression",
      outcome.edge_ref,
    ) ||
    !supportedOutcome(owner.graph, rule, outcome.id, owner.statements)
  )
    return [];
  allocation?.reserve(128, "verification-route-outcome-anchor");
  return [{ kind: "navigation", rule, input: null, role: null }];
}

function controlAnchors(
  owner: GameplayVerificationRouteTask,
): GameplayVerificationRouteAnchor[] {
  const target = owner.task.target;
  if (target.type !== "control-meaning") return [];
  const { graph } = owner,
    { query, allocation } = graph,
    control = query.game?.controls.find(
      (value) =>
        value.id === target.annotation_id &&
        value.access_ref === target.access_ref &&
        value.mask === target.mask,
    );
  if (
    control === undefined ||
    !annotation(owner, control.id, "controls", control.access_ref)
  )
    return [];
  allocation?.reserve(
    256 + query.input_clues.length * 128,
    "verification-route-input-anchors",
  );
  const result: GameplayVerificationRouteAnchor[] = [];
  for (const clue of query.input_clues) {
    if (
      !clue.mask_known ||
      clue.mask !== target.mask ||
      clue.read.source_ref !== target.access_ref
    )
      continue;
    for (const anchor of gameplayVerificationInputAnchors(
      graph,
      clue,
      owner.statements,
    ))
      result.push(anchor);
  }
  return result;
}

function navigationTarget(owner: GameplayVerificationRouteTask): boolean {
  const { task, graph } = owner,
    { query, allocation } = graph,
    target = task.target;
  switch (target.type) {
    case "rule-behavior":
      return (
        task.rule_summary_indices.length === 1 &&
        task.rule_summary_indices[0] === target.rule_summary_index
      );
    case "controller-layout": {
      const statement = query.statements[target.statement_index];
      return (
        statement?.input_layout !== undefined && owner.statements.has(statement)
      );
    }
    case "state-meaning": {
      allocation?.reserve(
        256 + target.at_point_ids.length * 128,
        "verification-route-state-target",
      );
      const points = new Set(target.at_point_ids);
      return (
        points.size === target.at_point_ids.length &&
        target.at_point_ids.every((point) => query.scope.has(point)) &&
        annotation(owner, target.annotation_id, "state") &&
        query.game?.variables.some(
          (variable) =>
            variable.id === target.annotation_id &&
            variable.space === target.space &&
            variable.address === target.address &&
            variable.at_point_ids.length === points.size &&
            variable.at_point_ids.every((point) => points.has(point)),
        ) === true
      );
    }
    default:
      return false;
  }
}

function navigationAnchors(
  owner: GameplayVerificationRouteTask,
): GameplayVerificationRouteAnchor[] {
  if (!navigationTarget(owner)) return [];
  const { graph, task } = owner,
    { query, allocation } = graph;
  allocation?.reserve(
    256 + task.rule_summary_indices.length * 192,
    "verification-route-navigation-anchors",
  );
  const result: GameplayVerificationRouteAnchor[] = [],
    seen = new Set<Rule>();
  for (const position of task.rule_summary_indices) {
    const pending = query.owners[position],
      rule =
        pending === undefined
          ? undefined
          : query.index.rules.get(pending.condition_ref);
    if (
      rule === undefined ||
      pending === undefined ||
      seen.has(rule) ||
      !graph.nodes.has(rule) ||
      !owner.statements.has(pending.condition.statement)
    )
      continue;
    if (
      task.target.type === "rule-behavior" &&
      task.target.rule_summary_index !== position
    )
      continue;
    seen.add(rule);
    result.push({ kind: "navigation", rule, input: null, role: null });
  }
  return result;
}

export function gameplayVerificationRouteAnchors(
  owner: GameplayVerificationRouteTask,
) {
  switch (owner.task.target.type) {
    case "outcome-meaning":
      return outcomeAnchor(owner);
    case "control-meaning":
      return controlAnchors(owner);
    default:
      return navigationAnchors(owner);
  }
}

type CandidateSupport = {
  statements: ReadonlySet<GameplayStatement>;
  target: Extract<
    GameplayVerificationTask["target"],
    { type: "outcome-meaning" }
  > | null;
};
function candidates(
  graph: GameplayVerificationRouteGraph,
  selected: ReadonlySet<Rule>,
  support: CandidateSupport,
) {
  const { query, allocation } = graph;
  allocation?.reserve(
    256 + (query.game?.outcomes.length ?? 0) * 192,
    "verification-route-candidates",
  );
  const result: GameplayVerificationRouteCandidate[] = [];
  for (const outcome of query.game?.outcomes ?? []) {
    const rule = query.index.rules.get(outcome.edge_ref);
    if (
      rule === undefined ||
      !selected.has(rule) ||
      !supportedOutcome(graph, rule, outcome.id, support.statements)
    )
      continue;
    const target = support.target;
    if (target !== null) {
      if (
        outcome.id !== target.annotation_id ||
        outcome.edge_ref !== target.edge_ref ||
        outcome.kind !== target.kind
      )
        continue;
    } else if (
      (graph.outgoing.get(rule) ?? []).some((edge) => selected.has(edge.to))
    )
      continue;
    result.push({ rule, outcome });
  }
  return result;
}

/** Forward endpoints retain canonical caller support without requiring a caller control annotation. */
export function gameplayVerificationForwardCandidates(
  graph: GameplayVerificationRouteGraph,
  selected: ReadonlySet<Rule>,
): GameplayVerificationRouteCandidate[] {
  return candidates(graph, selected, {
    statements: graph.statements,
    target: null,
  });
}

export function gameplayVerificationRouteCandidates(
  owner: GameplayVerificationRouteTask,
  selected: ReadonlySet<Rule>,
  mode: GameplayVerificationRouteMode,
) {
  const { graph, task } = owner;
  if (mode === "navigation") {
    graph.allocation?.reserve(
      256 + (graph.query.game?.outcomes.length ?? 0) * 192,
      "verification-route-candidates",
    );
    return [];
  }
  return candidates(graph, selected, {
    statements:
      mode === "target-ancestors" ? owner.statements : graph.statements,
    target: task.target.type === "outcome-meaning" ? task.target : null,
  });
}
