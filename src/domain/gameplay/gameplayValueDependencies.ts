import type {
  GameplayAccess,
  GameplayEffect,
  GameplayMemoryFlow,
  GameplaySource,
} from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayMemoryFlowSourceMatches } from "./gameplayMemoryFlow.js";
import { gameplayAddressSelectionIndexSources } from "./gameplayAddressSelectionIndex.js";
import {
  gameplayValueNodeInputs,
  type GameplayAddressSelection,
  type GameplayValueByte,
  type GameplayValueNode,
  type GameplayValueProvenance,
  type GameplayMemoryRegisterOperand,
  type GameplayValueMemoryTest,
} from "./gameplayValueProvenance.js";

type Query = {
  source: GameplaySource;
  value: GameplayValueProvenance;
  nodes: ReadonlyMap<string, GameplayValueNode>;
  accesses: ReadonlyMap<string, GameplayAccess>;
  changes: ReadonlyMap<string, GameplayEffect>;
  selections: ReadonlyMap<string, GameplayAddressSelection>;
};
type Ref = { kind: "value" | "write" | "memory-test"; id: string };

/** Numeric expressions and explicitly owned address/physical edges share one cycle owner. */
class Dependencies {
  private readonly stores = new Map<string, GameplayValueByte>();
  private readonly effects = new Map<string, GameplayEffect>();
  private readonly flows = new Map<string, GameplayMemoryFlow>();
  private readonly memoryTests = new Map<string, GameplayValueMemoryTest>();
  private readonly registerOperands = new Map<
    string,
    GameplayMemoryRegisterOperand
  >();
  constructor(
    private readonly query: Query,
    private readonly allocation?: GameplayAllocation,
  ) {
    allocation?.reserve(
      512 + query.nodes.size * 256,
      "gameplay-value-components",
    );
    for (const operand of query.value.memory_register_operands ?? []) {
      allocation?.reserve(192, "gameplay-value-register-dependency");
      this.registerOperands.set(operand.point_id, operand);
    }
    for (const test of query.value.memory_tests ?? []) {
      allocation?.reserve(192, "gameplay-memory-test-dependency");
      this.memoryTests.set(test.id, test);
    }
    if (this.registerOperands.size > 0) this.indexPhysical();
    else
      for (const selection of query.selections.values())
        if (selection.addressing_mode === "indirect") {
          this.indexPhysical();
          break;
        }
  }
  private indexPhysical() {
    const { value, source, changes } = this.query;
    this.allocation?.reserve(
      512 +
        value.stores.length * 256 +
        (source.memory_flows?.length ?? 0) * 128,
      "gameplay-pointer-dependency-indices",
    );
    for (const store of value.stores)
      for (const write of store.writes)
        this.stores.set(write.write_ref, write.source);
    for (const effect of changes.values())
      for (const fact of effect.write_facts)
        if (fact.phase === "rmw-result" && fact.certainty === "definite") {
          this.allocation?.reserve(128, "gameplay-pointer-dependency-rmw");
          this.effects.set(fact.write_ref, effect);
        }
    for (const flow of source.memory_flows ?? []) {
      if (this.flows.has(flow.read_ref))
        throw new TypeError(
          `Inconsistent original memory flow ${flow.read_ref}`,
        );
      this.flows.set(flow.read_ref, flow);
    }
  }
  ref(kind: Ref["kind"], id: string): Ref {
    this.allocation?.reserve(
      128 + id.length * 2,
      "gameplay-value-component-edge",
    );
    return { kind, id };
  }
  key(ref: Ref) {
    this.allocation?.reserve(
      128 + ref.id.length * 2,
      "gameplay-value-component-key",
    );
    return `${ref.kind}:${ref.id}`;
  }
  *roots(): Generator<Ref> {
    for (const node of this.query.nodes.values())
      yield this.ref("value", node.id);
    for (const test of this.memoryTests.values())
      yield this.ref("memory-test", test.id);
  }
  private *testChildren(id: string): Generator<Ref> {
    const test = this.memoryTests.get(id)!,
      operand = this.registerOperands.get(test.point_id)!;
    for (const source of operand.sources)
      yield this.ref("value", source.node_id);
    if ("operand_sources" in test)
      for (const source of test.operand_sources)
        yield this.ref("value", source.node_id);
    for (const read of "operand_reads" in test ? test.operand_reads : []) {
      const flow = this.flow(read.read_ref);
      if (flow !== undefined) yield this.ref("write", flow.write_ref);
    }
  }
  private flow(readRef: string) {
    const flow = this.flows.get(readRef);
    if (flow === undefined) return undefined;
    const read = this.query.accesses.get(readRef),
      write = this.query.accesses.get(flow.write_ref);
    if (
      !gameplayMemoryFlowSourceMatches(this.query.source, flow) ||
      read?.kind !== "read" ||
      read.purpose !== "data" ||
      read.point_id !== flow.read_point_id ||
      read.space !== flow.space ||
      read.address !== flow.address ||
      write?.kind !== "write" ||
      write.purpose !== "data" ||
      write.point_id !== flow.write_point_id ||
      write.space !== flow.space ||
      write.address !== flow.address
    )
      throw new TypeError(
        `Inconsistent original pointer dependency flow ${readRef}`,
      );
    return flow;
  }
  private *writeChildren(id: string): Generator<Ref> {
    const stored = this.stores.get(id);
    if (stored !== undefined) yield this.ref("value", stored.node_id);
    else {
      const effect = this.effects.get(id);
      for (const read of effect?.operand_reads ?? []) {
        const flow = this.flow(read.read_ref);
        if (flow !== undefined) yield this.ref("write", flow.write_ref);
      }
      if (effect !== undefined)
        for (const source of this.registerOperands.get(effect.point.id)
          ?.sources ?? [])
          yield this.ref("value", source.node_id);
    }
  }
  *children(ref: Ref): Generator<Ref> {
    if (ref.kind === "write") {
      yield* this.writeChildren(ref.id);
      return;
    }
    if (ref.kind === "memory-test") {
      yield* this.testChildren(ref.id);
      return;
    }
    const node = this.query.nodes.get(ref.id);
    if (node === undefined)
      throw new TypeError(`Missing original value byte ${ref.id}`);
    for (const input of gameplayValueNodeInputs(node))
      yield this.ref("value", input.node_id);
    if (node.kind !== "read") return;
    const flow = this.flow(node.read_ref);
    if (flow !== undefined) yield this.ref("write", flow.write_ref);
    const selection = this.query.selections.get(node.read_ref);
    if (selection === undefined) return;
    for (const input of gameplayAddressSelectionIndexSources(selection))
      if (input !== null) yield this.ref("value", input.node_id);
    if (selection.addressing_mode === "indirect")
      for (const slot of selection.pointer.reads)
        if (slot.flow !== null) yield this.ref("write", slot.flow.write_ref);
  }
}

/** Iterative three-color traversal includes pointer→writer→store/RMW ancestry. */
export function validateGameplayValueDependencies(
  query: Query,
  allocation?: GameplayAllocation,
) {
  const graph = new Dependencies(query, allocation),
    done = new Set<string>(),
    active = new Set<string>();
  for (const root of graph.roots()) {
    if (done.has(graph.key(root))) continue;
    allocation?.reserve(128, "gameplay-value-component-work");
    const pending: { ref: Ref; exit: boolean }[] = [{ ref: root, exit: false }];
    while (pending.length > 0) {
      const current = pending.pop()!,
        key = graph.key(current.ref);
      if (current.exit) {
        active.delete(key);
        done.add(key);
        continue;
      }
      if (done.has(key)) continue;
      if (active.has(key))
        throw new TypeError(
          `Cyclic original value provenance ${current.ref.id}`,
        );
      active.add(key);
      allocation?.reserve(128, "gameplay-value-component-work");
      pending.push({ ref: current.ref, exit: true });
      for (const child of graph.children(current.ref)) {
        allocation?.reserve(128, "gameplay-value-component-work");
        pending.push({ ref: child, exit: false });
      }
    }
  }
}
