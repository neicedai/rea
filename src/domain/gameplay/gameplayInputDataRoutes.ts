import type {
  GameplayAccess,
  CartridgeGameplayReport,
} from "./cartridgeGameplay.js";
import type {
  GameplayPlayGuideQuery,
  GameplayPlayGuideIndex,
} from "./gameplayPlayGuideTypes.js";
import type { GameplayInputConditionAnalysis } from "./gameplayInputConditionAnalysis.js";
import type {
  GameplayWriteOutput,
  GameplayWriteOutputByte,
} from "./gameplayWriteOutput.js";
import type { GameplayFormulaTrace } from "./gameplayFormulaTrace.js";
import type {
  GameplayVerificationRoute,
  GameplayVerificationRouteView,
} from "./gameplayVerificationRoutes.js";
import type { GameplayVerificationTask } from "./gameplayVerificationTaskContract.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import {
  GameplayConditionFormulaSuppliers,
  type GameplayConditionFormulaReason,
} from "./gameplayConditionFormulaSuppliers.js";
import { gameplayFormulaTraceMatches } from "./gameplayFormulaTrace.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayReferenceValues } from "./gameplayAllocationCollections.js";
import { gameplayInputRoleViewMatches } from "./gameplayInputRoleViews.js";
import { gameplayVerificationRouteCandidatePart } from "./gameplayVerificationRouteTasks.js";
import { registerGameplayInputDataRoutes } from "./gameplayInputDataRouteContext.js";

export type GameplayInputDataRoute = {
  context: Pick<GameplayPlayGuideQuery, "scope" | "labels"> & {
    index: GameplayPlayGuideIndex;
  };
  read: GameplayAccess;
  input: CartridgeGameplayReport["input_candidates"][number];
  target:
    | { kind: "condition"; analysis: GameplayInputConditionAnalysis }
    | {
        kind: "write";
        analysis: GameplayWriteOutput;
        output: GameplayWriteOutputByte;
      };
  graph: GameplayFormulaTrace;
  writes: readonly {
    analysis: GameplayWriteOutput;
    output: GameplayWriteOutputByte;
    node: number;
  }[];
  analysis: GameplayInputConditionAnalysis | null;
  candidates: readonly GameplayGameInput["outcomes"][number][];
  task_links: readonly {
    task: GameplayVerificationTask;
    position: number;
    mask: number | null;
  }[];
  stops: readonly {
    reason: GameplayConditionFormulaReason | "write-only";
    node: number | null;
  }[];
  source_refs: readonly string[];
};
export type GameplayInputDataRouteQuery = GameplayPlayGuideQuery & {
  index: GameplayPlayGuideIndex;
  views: readonly GameplayVerificationRouteView[];
  write_outputs: readonly GameplayWriteOutput[];
  input_conditions: readonly GameplayInputConditionAnalysis[];
  verification_routes: readonly GameplayVerificationRoute[];
  tasks: readonly GameplayVerificationTask[];
};

type Target = GameplayInputDataRoute["target"];
type TraceNode = GameplayFormulaTrace["nodes"][number];
type Write = GameplayInputDataRoute["writes"][number];

/** Correlate original byte ports; none of these data edges becomes an execution continuation. */
class DataRoutes {
  readonly allocation;
  private readonly suppliers: GameplayConditionFormulaSuppliers;
  private readonly accesses: Set<GameplayAccess>;
  private readonly effects: Set<
    CartridgeGameplayReport["state_changes"][number]
  >;
  private readonly flows: Set<CartridgeGameplayReport["memory_flows"][number]>;
  private readonly values: Set<
    NonNullable<CartridgeGameplayReport["value_provenance"]>["nodes"][number]
  >;
  private readonly inputs: Set<
    CartridgeGameplayReport["input_candidates"][number]
  >;
  private readonly outputs: Map<
    GameplayAccess,
    { analysis: GameplayWriteOutput; output: GameplayWriteOutputByte }[]
  >;
  private readonly covered: Map<GameplayAccess, Set<GameplayWriteOutputByte>>;
  constructor(readonly query: GameplayInputDataRouteQuery) {
    this.allocation = query.allocation ?? query.labels.allocation;
    this.allocation?.reserve(
      2048 +
        query.clues.memory_accesses.length * 128 +
        query.clues.state_changes.length * 128 +
        (query.clues.memory_flows?.length ?? 0) * 128 +
        (query.clues.value_provenance?.nodes.length ?? 0) * 128 +
        query.clues.input_candidates.length * 128 +
        query.write_outputs.length * 384,
      "input-data-routes-index",
    );
    this.accesses = new Set(query.clues.memory_accesses);
    this.suppliers = new GameplayConditionFormulaSuppliers(query);
    this.effects = new Set(query.clues.state_changes);
    this.flows = new Set(query.clues.memory_flows ?? []);
    this.values = new Set(query.clues.value_provenance?.nodes ?? []);
    this.inputs = new Set(query.clues.input_candidates);
    this.outputs = new Map();
    this.covered = new Map();
    for (const analysis of query.write_outputs) {
      if (!gameplayFormulaTraceMatches(analysis.trace, query)) continue;
      for (const output of analysis.outputs) {
        this.allocation?.reserve(256, "input-data-route-write-index");
        const entries = this.outputs.get(output.write) ?? [];
        entries.push({ analysis, output });
        this.outputs.set(output.write, entries);
      }
    }
  }
  private access(read: GameplayAccess) {
    return (
      this.accesses.has(read) &&
      this.query.index.accesses.get(read.source_ref) === read &&
      this.query.scope.has(read.point_id) &&
      read.purpose === "data"
    );
  }
  private effect(effect: CartridgeGameplayReport["state_changes"][number]) {
    this.allocation?.reserve(
      128 + effect.point.id.length * 2,
      "input-data-route-effect-key",
    );
    return (
      this.effects.has(effect) &&
      this.query.scope.has(effect.point.id) &&
      this.query.index.effects.get(gameplayEffectId(effect.point.id)) === effect
    );
  }
  private originalNode(node: TraceNode): boolean {
    const origin = node.origin;
    if (origin.kind === "read") return this.access(origin.access);
    if (origin.kind === "write")
      return (
        this.effect(origin.effect) &&
        this.suppliers.finalWrite(
          origin.effect,
          origin.write.source_ref,
          origin.write_byte_position,
        )?.write === origin.write
      );
    if (origin.kind === "value")
      return (
        this.values.has(origin.node) &&
        this.query.scope.has(origin.node.point_id)
      );
    if (origin.kind === "memory" || origin.kind === "register")
      return this.effect(origin.effect);
    if (origin.kind === "flag-producer") {
      const producer = origin.producer;
      return producer.kind === "value"
        ? this.values.has(producer.node) &&
            this.query.scope.has(producer.node.point_id)
        : producer.kind === "memory"
          ? this.effect(producer.effect)
          : producer.kind === "unknown";
    }
    return true;
  }
  private original(trace: GameplayFormulaTrace) {
    if (!gameplayFormulaTraceMatches(trace, this.query)) return false;
    for (const node of trace.nodes) if (!this.originalNode(node)) return false;
    return trace.edges.every((edge) => this.originalEdge(trace, edge));
  }
  private originalEdge(
    trace: GameplayFormulaTrace,
    edge: GameplayFormulaTrace["edges"][number],
  ): boolean {
    if (
      trace.nodes[edge.from]?.id !== edge.from ||
      trace.nodes[edge.to]?.id !== edge.to
    )
      return false;
    if (edge.kind !== "supplier") return true;
    const supplier = edge.supplier,
      from = trace.nodes[edge.from]!.origin,
      to = trace.nodes[edge.to]!.origin;
    if (
      supplier === null ||
      !this.flows.has(supplier.flow) ||
      from.kind !== "write" ||
      to.kind !== "read" ||
      from.write !== supplier.write ||
      from.effect !== supplier.effect ||
      supplier.flow.write_ref !== from.write.source_ref ||
      supplier.flow.read_ref !== to.access.source_ref ||
      supplier.flow.write_point_id !== from.effect.point.id ||
      supplier.flow.read_point_id !== to.access.point_id
    )
      return false;
    const current = this.suppliers.read(to.access);
    if (
      current.kind !== "writer" ||
      current.writer.write !== from.write ||
      current.writer.effect !== from.effect ||
      current.writer.position !== from.write_byte_position
    )
      return false;
    return true;
  }
  private input(read: GameplayAccess) {
    const input = this.query.index.inputs.get(read.source_ref);
    return read.kind === "read" &&
      this.access(read) &&
      input !== undefined &&
      this.inputs.has(input) &&
      input.access_ref === read.source_ref &&
      input.point_id === read.point_id
      ? input
      : null;
  }
  private graph(
    trace: GameplayFormulaTrace,
    read: GameplayAccess,
    roots: readonly number[],
  ): GameplayFormulaTrace | null {
    this.allocation?.reserve(
      1024 + trace.nodes.length * 512 + trace.edges.length * 256,
      "input-data-route-reach",
    );
    const outgoing = new Map<number, number[]>(),
      incoming = new Map<number, number[]>();
    for (const edge of trace.edges) {
      const next = outgoing.get(edge.from) ?? [];
      next.push(edge.to);
      outgoing.set(edge.from, next);
      const previous = incoming.get(edge.to) ?? [];
      previous.push(edge.from);
      incoming.set(edge.to, previous);
    }
    const seeds = trace.nodes
      .filter(
        (node) => node.origin.kind === "read" && node.origin.access === read,
      )
      .map((node) => node.id);
    const reach = (
      start: readonly number[],
      edges: ReadonlyMap<number, readonly number[]>,
    ) => {
      const seen = new Set(start),
        queue = [...start];
      for (let i = 0; i < queue.length; i++)
        for (const next of edges.get(queue[i]!) ?? [])
          if (!seen.has(next)) {
            seen.add(next);
            queue.push(next);
          }
      return seen;
    };
    const forward = reach(seeds, outgoing),
      backward = reach(roots, incoming);
    if (!roots.some((root) => forward.has(root))) return null;
    const selected = new Set([...forward].filter((id) => backward.has(id)));
    return {
      context: trace.context,
      nodes: trace.nodes.filter((node) => selected.has(node.id)),
      edges: trace.edges.filter(
        (edge) => selected.has(edge.from) && selected.has(edge.to),
      ),
      roots: trace.roots.filter(
        (root) => roots.includes(root.node) && selected.has(root.node),
      ),
    };
  }
  private writes(graph: GameplayFormulaTrace): Write[] {
    this.allocation?.reserve(
      256 + graph.nodes.length * 192,
      "input-data-route-writes",
    );
    const result: Write[] = [];
    for (const node of graph.nodes) {
      const origin = node.origin;
      if (origin.kind !== "write") continue;
      const entries = this.outputs.get(origin.write) ?? [];
      for (const entry of entries)
        if (
          entry.analysis.effect === origin.effect &&
          entry.output.write_byte_position === origin.write_byte_position
        )
          result.push({ ...entry, node: node.id });
    }
    return result;
  }
  private candidates(target: Target): GameplayInputDataRoute["candidates"] {
    if (target.kind !== "condition") return [];
    const rule = target.analysis.formula.decision.rule;
    this.allocation?.reserve(
      256 + (this.query.game?.outcomes.length ?? 0) * 128,
      "input-data-route-candidates",
    );
    return (this.query.game?.outcomes ?? []).filter(
      (outcome) =>
        outcome.edge_ref === rule.edge_ref &&
        this.query.views.some(
          (view) =>
            gameplayInputRoleViewMatches(view, this.query) &&
            view.query.owner.condition_ref === rule.edge_ref &&
            view.query.owner.candidate_results.some(
              (part) =>
                this.query.statements.includes(part.statement) &&
                gameplayVerificationRouteCandidatePart(part, rule, outcome.id),
            ),
        ),
    );
  }
  private tasks(
    read: GameplayAccess,
    target: Target,
  ): GameplayInputDataRoute["task_links"] {
    this.allocation?.reserve(
      256 + this.query.verification_routes.length * 192,
      "input-data-route-task-links",
    );
    const result: GameplayInputDataRoute["task_links"][number][] = [];
    for (const route of this.query.verification_routes) {
      if (
        route.context.index !== this.query.index ||
        route.context.scope !== this.query.scope ||
        route.context.labels !== this.query.labels ||
        this.query.tasks[route.task_position] !== route.task ||
        route.stops.some((stop) => stop.reason === "invalid-task")
      )
        continue;
      const task = route.task,
        endpoint = task.target;
      if (
        endpoint.type === "control-meaning" &&
        endpoint.access_ref === read.source_ref
      ) {
        const control = this.query.game?.controls.find(
          (control) =>
            control.id === endpoint.annotation_id &&
            control.access_ref === endpoint.access_ref &&
            control.mask === endpoint.mask,
        );
        if (control !== undefined)
          result.push({
            task,
            position: route.task_position,
            mask: endpoint.mask,
          });
      } else if (
        endpoint.type === "outcome-meaning" &&
        target.kind === "condition" &&
        endpoint.edge_ref === target.analysis.formula.decision.rule.edge_ref &&
        this.candidates(target).some(
          (outcome) => outcome.id === endpoint.annotation_id,
        )
      )
        result.push({ task, position: route.task_position, mask: null });
    }
    return result;
  }
  private add(
    trace: GameplayFormulaTrace,
    target: Target,
    roots: readonly number[],
    result: GameplayInputDataRoute[],
  ) {
    for (const node of trace.nodes) {
      if (node.origin.kind !== "read") continue;
      const read = node.origin.access,
        input = this.input(read);
      if (input === null) continue;
      const graph = this.graph(trace, read, roots);
      if (graph === null) continue;
      const writes = this.writes(graph),
        candidates = this.candidates(target),
        task_links = this.tasks(read, target);
      if (target.kind === "write") {
        if (this.covered.get(read)?.has(target.output)) continue;
      } else
        for (const write of writes) {
          this.allocation?.reserve(128, "input-data-route-covered-write");
          const covered =
            this.covered.get(read) ?? new Set<GameplayWriteOutputByte>();
          covered.add(write.output);
          this.covered.set(read, covered);
        }
      this.allocation?.reserve(
        768 + graph.nodes.length * 128 + graph.edges.length * 128,
        "input-data-route",
      );
      result.push({
        context: {
          index: this.query.index,
          scope: this.query.scope,
          labels: this.query.labels,
        },
        read,
        input,
        target,
        graph,
        writes,
        analysis: target.kind === "condition" ? target.analysis : null,
        candidates,
        task_links,
        stops: [
          ...(target.kind === "write"
            ? [{ reason: "write-only" as const, node: null }]
            : []),
          ...trace.nodes
            .filter((item) => item.reason !== null)
            .map((item) => ({ reason: item.reason!, node: item.id })),
        ],
        source_refs: gameplayReferences(
          this.allocation,
          "input-data-route-proof",
          [read.source_ref],
          gameplayReferenceValues(graph.nodes, (item) => item.source_refs),
          gameplayReferenceValues(graph.edges, (edge) => edge.source_refs),
          target.kind === "condition"
            ? target.analysis.formula.source_refs
            : target.analysis.source_refs,
        ),
      });
    }
  }
  project(): GameplayInputDataRoute[] {
    const result: GameplayInputDataRoute[] = [];
    for (const analysis of this.query.input_conditions) {
      const formula = analysis.formula,
        rule = formula.decision.rule;
      if (
        this.query.index.rules.get(rule.edge_ref) !== rule ||
        rule.admission !== "followed" ||
        !this.query.scope.has(rule.branch.id) ||
        !this.original(formula.trace)
      )
        continue;
      this.add(
        formula.trace,
        { kind: "condition", analysis },
        formula.trace.roots.map((root) => root.node),
        result,
      );
    }
    for (const analysis of this.query.write_outputs) {
      if (!this.original(analysis.trace) || !this.effect(analysis.effect))
        continue;
      for (const output of analysis.outputs) {
        const roots = analysis.trace.nodes
          .filter(
            (node) =>
              node.origin.kind === "write" &&
              node.origin.effect === analysis.effect &&
              node.origin.write === output.write &&
              node.origin.write_byte_position === output.write_byte_position,
          )
          .map((node) => node.id);
        if (roots.length > 0)
          this.add(
            analysis.trace,
            { kind: "write", analysis, output },
            roots,
            result,
          );
      }
    }
    return result;
  }
}

export function projectGameplayInputDataRoutes(
  query: GameplayInputDataRouteQuery,
): readonly GameplayInputDataRoute[] {
  const allocation = query.allocation ?? query.labels.allocation;
  allocation?.reserve(
    1024 + (query.write_outputs.length + query.input_conditions.length) * 256,
    "input-data-routes",
  );
  return registerGameplayInputDataRoutes(
    new DataRoutes(query).project(),
    query,
  );
}
