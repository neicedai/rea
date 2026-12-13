import type {
  GameplayAccess,
  GameplayEffect,
  GameplayMemoryFlow,
} from "./cartridgeGameplay.js";
import type {
  GameplayFormulaTrace,
  GameplayFormulaTraceNode,
} from "./gameplayFormulaTrace.js";
import {
  GameplayConditionFormulaSuppliers,
  type GameplayConditionFormulaQuery,
} from "./gameplayConditionFormulaSuppliers.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";

/** Current fact qualification only; the calling producer owns the original full or selected graph identity. */
export class GameplayFormulaTraceScope {
  private suppliers: GameplayConditionFormulaSuppliers | undefined;
  constructor(readonly query: GameplayConditionFormulaQuery) {
    (query.allocation ?? query.labels.allocation)?.reserve(
      128,
      "formula-trace-scope",
    );
  }
  private provider() {
    return (this.suppliers ??= new GameplayConditionFormulaSuppliers(
      this.query,
    ));
  }
  actual(read: GameplayAccess) {
    const q = this.query;
    (q.allocation ?? q.labels.allocation)?.reserve(
      128 + read.source_ref.length * 2,
      "formula-trace-scope-read-key",
    );
    return (
      this.provider().actual(read) && q.clues.memory_accesses.includes(read)
    );
  }
  private effect(effect: GameplayEffect) {
    const q = this.query;
    (q.allocation ?? q.labels.allocation)?.reserve(
      128 + effect.point.id.length * 2,
      "formula-trace-scope-effect-key",
    );
    return (
      q.clues.state_changes.includes(effect) &&
      q.scope.has(effect.point.id) &&
      q.index.effects.get(gameplayEffectId(effect.point.id)) === effect
    );
  }
  private origin(origin: GameplayFormulaTraceNode["origin"]): boolean {
    const q = this.query;
    if (origin.kind === "read") return this.actual(origin.access);
    if (origin.kind === "write") {
      (q.allocation ?? q.labels.allocation)?.reserve(
        128 + origin.write.source_ref.length * 2,
        "formula-trace-scope-write-key",
      );
      return (
        this.effect(origin.effect) &&
        this.provider().finalWrite(
          origin.effect,
          origin.write.source_ref,
          origin.write_byte_position,
        )?.write === origin.write
      );
    }
    if (origin.kind === "memory" || origin.kind === "register")
      return this.effect(origin.effect);
    if (origin.kind === "value")
      return (
        q.scope.has(origin.node.point_id) &&
        q.clues.value_provenance?.nodes.includes(origin.node) === true
      );
    if (origin.kind === "flag-producer") return this.origin(origin.producer);
    return true;
  }
  private supplier(
    edge: GameplayFormulaTrace["edges"][number],
    nodes: ReadonlyMap<number, GameplayFormulaTraceNode>,
  ) {
    if (edge.kind !== "supplier") return true;
    const from = nodes.get(edge.from)?.origin,
      to = nodes.get(edge.to)?.origin,
      supplier = edge.supplier;
    if (supplier === null || from?.kind !== "write" || to?.kind !== "read")
      return false;
    const q = this.query,
      flow = supplier.flow;
    (q.allocation ?? q.labels.allocation)?.reserve(
      128 + flow.read_ref.length * 2,
      "formula-trace-scope-supplier-key",
    );
    if (!this.supplierIdentity(supplier, from, to) || !this.indexed(flow))
      return false;
    const current = this.provider().read(to.access);
    return (
      current.kind === "writer" &&
      current.writer.write === from.write &&
      current.writer.effect === from.effect &&
      current.writer.position === from.write_byte_position
    );
  }
  private indexed(flow: GameplayMemoryFlow) {
    const q = this.query,
      indexed = q.index.memory_flows?.get(flow.read_ref);
    return (
      q.clues.memory_flows?.includes(flow) === true &&
      indexed?.length === 1 &&
      indexed[0] === flow
    );
  }
  private supplierIdentity(
    supplier: NonNullable<GameplayFormulaTrace["edges"][number]["supplier"]>,
    from: Extract<GameplayFormulaTraceNode["origin"], { kind: "write" }>,
    to: Extract<GameplayFormulaTraceNode["origin"], { kind: "read" }>,
  ) {
    return (
      supplier.write === from.write &&
      supplier.effect === from.effect &&
      supplier.flow.write_ref === from.write.source_ref &&
      supplier.flow.read_ref === to.access.source_ref &&
      supplier.flow.write_point_id === from.effect.point.id &&
      supplier.flow.read_point_id === to.access.point_id
    );
  }
  matches(trace: GameplayFormulaTrace): boolean {
    const q = this.query;
    (q.allocation ?? q.labels.allocation)?.reserve(
      512 + trace.nodes.length * 192 + trace.edges.length * 128,
      "formula-trace-scope-proof",
    );
    const nodes = new Map<number, GameplayFormulaTraceNode>();
    for (const node of trace.nodes) {
      if (nodes.has(node.id) || !this.origin(node.origin)) return false;
      nodes.set(node.id, node);
    }
    for (const edge of trace.edges)
      if (
        !nodes.has(edge.from) ||
        !nodes.has(edge.to) ||
        !this.supplier(edge, nodes)
      )
        return false;
    return trace.roots.every((root) => nodes.has(root.node));
  }
}
