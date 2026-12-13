import type { GameplayStateBehaviorEvent } from "./gameplayStateBehaviors.js";
import type { GameplayFlowDraftEvidence } from "./gameplayFlowDraftCards.js";
import type {
  GameplayExplanationEntryCondition,
  GameplayExplanationEntryQuery,
  GameplayExplanationEntryWrite,
} from "./gameplayExplanationEntries.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayReferenceValues } from "./gameplayAllocationCollections.js";
import { gameplayInputRoleViewMatches } from "./gameplayInputRoleViews.js";
import { gameplayVerificationRouteCandidatePart } from "./gameplayVerificationRouteTasks.js";

type Rule = GameplayExplanationEntryCondition["rule"];
function originalRule(rule: Rule, query: GameplayExplanationEntryQuery) {
  return (
    query.index.rules.get(rule.edge_ref) === rule &&
    rule.admission === "followed" &&
    query.scope.has(rule.branch.id)
  );
}
function candidates(rule: Rule, query: GameplayExplanationEntryQuery) {
  query.allocation?.reserve(
    256 + (query.game?.outcomes.length ?? 0) * 128,
    "explanation-entry-candidates",
  );
  return (query.game?.outcomes ?? []).filter(
    (outcome) =>
      outcome.edge_ref === rule.edge_ref &&
      query.views.some(
        (view) =>
          gameplayInputRoleViewMatches(view, query) &&
          view.query.owner.condition_ref === rule.edge_ref &&
          view.query.owner.candidate_results.some(
            (part) =>
              query.statements.includes(part.statement) &&
              gameplayVerificationRouteCandidatePart(part, rule, outcome.id),
          ),
      ),
  );
}
function evidenceWrites(
  evidence: GameplayFlowDraftEvidence,
  event: GameplayStateBehaviorEvent,
  query: GameplayExplanationEntryQuery,
): GameplayExplanationEntryWrite[] {
  const count =
    evidence.kind === "stored-register"
      ? evidence.recipe.bindings.length
      : evidence.kind === "comparison-memory"
        ? evidence.bindings.length
        : evidence.kind === "memory-result"
          ? evidence.writes.length
          : evidence.uses.length;
  query.allocation?.reserve(
    256 + count * 192,
    "explanation-entry-evidence-writes",
  );
  if (evidence.kind === "stored-register")
    return evidence.recipe.bindings.map((binding) => ({
      write: binding.write,
      slot: binding.packet.write_byte_position,
    }));
  if (evidence.kind === "comparison-memory")
    return evidence.bindings.map((binding) => ({
      write: binding.write,
      slot: binding.packet.write_byte_position,
    }));
  if (evidence.kind === "memory-result")
    return evidence.writes.map((item) => ({
      write: item.write,
      slot: item.write_byte_position,
    }));
  return evidence.uses.map((use) => ({
    write: use.write,
    slot:
      event.writes.find(
        (item) => item.write.source_ref === use.write.source_ref,
      )?.slot ?? null,
  }));
}
function evidenceReads(evidence: GameplayFlowDraftEvidence) {
  if (evidence.kind === "stored-register" || evidence.kind === "memory-result")
    return [];
  return evidence.kind === "comparison-memory"
    ? evidence.bindings.map((binding) => binding.read)
    : evidence.uses.map((use) => use.read);
}

function evidenceReferences(
  evidence: GameplayFlowDraftEvidence,
): Iterable<string> {
  if (evidence.kind === "stored-register") return evidence.recipe.source_refs;
  if (evidence.kind === "comparison-memory")
    return gameplayReferenceValues(
      evidence.bindings,
      (binding) => binding.packet.source_refs,
    );
  if (evidence.kind === "memory-result") return evidence.root.source_refs;
  return gameplayReferenceValues(evidence.uses, (use) => use.flow.source_refs);
}
function direction(evidence: GameplayFlowDraftEvidence) {
  return evidence.kind === "stored-register"
    ? ("register-to-condition" as const)
    : evidence.kind === "memory-result"
      ? ("producer-to-condition" as const)
      : ("write-to-condition" as const);
}

function dataReads(
  route: GameplayExplanationEntryQuery["input_data_routes"][number],
  write: GameplayExplanationEntryQuery["input_data_routes"][number]["writes"][number],
  query: GameplayExplanationEntryQuery,
) {
  query.allocation?.reserve(
    256 + route.graph.edges.length * 128 + route.graph.nodes.length * 96,
    "explanation-entry-data-reads",
  );
  const nodes = new Map(route.graph.nodes.map((node) => [node.id, node])),
    result: NonNullable<ReturnType<typeof evidenceReads>> = [],
    seen = new Set<object>();
  for (const edge of route.graph.edges) {
    if (
      edge.kind !== "supplier" ||
      edge.supplier === null ||
      edge.from !== write.node ||
      edge.supplier.write !== write.output.write
    )
      continue;
    const source = nodes.get(edge.to)?.origin;
    if (
      source?.kind !== "read" ||
      seen.has(source.access) ||
      query.index.accesses.get(source.access.source_ref) !== source.access ||
      edge.supplier.flow.read_ref !== source.access.source_ref
    )
      continue;
    seen.add(source.access);
    result.push(source.access);
  }
  return result;
}

type ConditionRoute = Extract<
  GameplayStateBehaviorEvent["routes"][number],
  { kind: "condition" }
>;
type RegionRoute = Extract<
  GameplayStateBehaviorEvent["routes"][number],
  { kind: "exit-region" }
>;

function cardConditions(
  event: GameplayStateBehaviorEvent,
  route: ConditionRoute,
  query: GameplayExplanationEntryQuery,
): GameplayExplanationEntryCondition[] {
  query.allocation?.reserve(
    256 + route.exit.evidence.length * 256,
    "explanation-entry-card-conditions",
  );
  const result: GameplayExplanationEntryCondition[] = [];
  if (
    !query.cards.includes(route.card) ||
    route.card.effect !== event.effect ||
    !route.card.exits.includes(route.exit) ||
    !originalRule(route.exit.rule, query)
  )
    return result;
  for (const evidence of route.exit.evidence) {
    query.allocation?.reserve(
      384 + event.writes.length * 128,
      "explanation-entry-condition",
    );
    const writes = evidenceWrites(evidence, event, query).filter((item) =>
      event.writes.some(
        (write) =>
          write.write.source_ref === item.write.source_ref &&
          (item.slot === null || item.slot === write.slot),
      ),
    );
    if (writes.length === 0) continue;
    result.push({
      kind: "flow-card",
      direction: direction(evidence),
      route,
      evidence,
      writes,
      reads: evidenceReads(evidence),
      rule: route.exit.rule,
      candidates: candidates(route.exit.rule, query),
      source_refs: gameplayReferences(
        query.allocation,
        "explanation-entry-condition-proof",
        [route.exit.rule.edge_ref],
        evidenceReferences(evidence),
      ),
    });
  }
  return result;
}
function regionCondition(
  event: GameplayStateBehaviorEvent,
  route: RegionRoute,
  query: GameplayExplanationEntryQuery,
): GameplayExplanationEntryCondition | null {
  const projection = route.projection;
  if (
    route.item.effect !== event.effect ||
    !projection.items.includes(route.item) ||
    !route.item.relations.includes(route.relation) ||
    !originalRule(projection.rule, query) ||
    projection.context.index !== query.index ||
    projection.context.scope !== query.scope ||
    projection.context.labels !== query.labels ||
    projection.context.frontiers !== query.clues.control_target_frontiers ||
    projection.source !== (query.index.source ?? null) ||
    !query.views.some(
      (view) =>
        view.consequences === projection &&
        gameplayInputRoleViewMatches(view, query),
    )
  )
    return null;
  query.allocation?.reserve(256, "explanation-entry-guard");
  return {
    kind: "exit-region",
    direction: "condition-to-update",
    route,
    rule: projection.rule,
    candidates: candidates(projection.rule, query),
    writes: event.writes,
    reads: [],
    source_refs: gameplayReferences(
      query.allocation,
      "explanation-entry-guard-proof",
      projection.source_refs,
      route.item.source_refs,
    ),
  };
}
function dataConditions(
  event: GameplayStateBehaviorEvent,
  route: GameplayExplanationEntryQuery["input_data_routes"][number],
  query: GameplayExplanationEntryQuery,
): GameplayExplanationEntryCondition[] {
  query.allocation?.reserve(
    256 + route.writes.length * 192,
    "explanation-entry-data-conditions",
  );
  const result: GameplayExplanationEntryCondition[] = [];
  if (route.target.kind !== "condition") return result;
  const rule = route.target.analysis.formula.decision.rule;
  if (!originalRule(rule, query)) return result;
  for (const write of route.writes) {
    if (
      write.analysis.effect !== event.effect ||
      !event.writes.some(
        (item) =>
          item.write.source_ref === write.output.write.source_ref &&
          item.slot === write.output.write_byte_position,
      )
    )
      continue;
    query.allocation?.reserve(384, "explanation-entry-data-condition");
    const reads = dataReads(route, write, query);
    if (reads.length === 0) continue;
    result.push({
      kind: "data-path",
      direction: "write-to-condition",
      route,
      write,
      rule,
      candidates: candidates(rule, query),
      reads,
      writes: [
        { write: write.output.write, slot: write.output.write_byte_position },
      ],
      source_refs: route.source_refs,
    });
  }
  return result;
}

/** The already-admitted evidence arm determines direction; co-location never supplies an edge. */
export function gameplayExplanationEntryConditions(
  event: GameplayStateBehaviorEvent,
  query: GameplayExplanationEntryQuery,
): readonly GameplayExplanationEntryCondition[] {
  query.allocation?.reserve(
    512 + event.routes.length * 256 + query.input_data_routes.length * 128,
    "explanation-entry-conditions",
  );
  const result: GameplayExplanationEntryCondition[] = [];
  for (const route of event.routes) {
    if (route.kind === "condition") {
      for (const condition of cardConditions(event, route, query))
        result.push(condition);
    } else {
      const condition = regionCondition(event, route, query);
      if (condition !== null) result.push(condition);
    }
  }
  for (const route of query.input_data_routes)
    for (const condition of dataConditions(event, route, query))
      result.push(condition);
  return result;
}
