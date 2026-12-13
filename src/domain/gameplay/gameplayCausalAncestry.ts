import type { GameplayAllocation } from "./gameplayAllocation.js";
import type {
  GameplayCausalSlice,
  GameplayCausalStop,
} from "./gameplayCausalSlice.js";
import { combineGameplayMemoryFlowQualifications } from "./gameplayMemoryFlow.js";
import { gameplayValueOperationFlag } from "./gameplayValueProvenance.js";

export function gameplayCausalKey(
  kind:
    | "read"
    | "write"
    | "update"
    | "value"
    | "comparison"
    | "address"
    | "register-result"
    | "memory-test"
    | "pointer-read",
  ref: string,
  allocation?: GameplayAllocation,
) {
  allocation?.reserve(
    128 + (kind.length + ref.length) * 2,
    "causal-value-visited",
  );
  return `${kind}:${ref}`;
}

/** Select updates for exact terminal reads or flags without repeating shared prefixes. */
export class GameplayCausalAncestry {
  private readonly children = new Map<string, Set<string>>();
  private readonly parents = new Map<string, Set<string>>();
  private readonly updates = new Set<string>();
  constructor(private readonly allocation?: GameplayAllocation) {}
  private bucket(index: Map<string, Set<string>>, key: string) {
    let values = index.get(key);
    if (values === undefined) {
      this.allocation?.reserve(256, "causal-value-dependencies");
      values = new Set();
      index.set(key, values);
    }
    return values;
  }
  link(parent: string, child: string) {
    const children = this.bucket(this.children, parent);
    if (children.has(child)) return;
    this.allocation?.reserve(128, "causal-value-dependency");
    children.add(child);
    this.bucket(this.parents, child).add(parent);
  }
  update(key: string) {
    if (this.updates.has(key)) return;
    this.allocation?.reserve(64, "causal-value-update");
    this.updates.add(key);
  }
  private reach(
    roots: Iterable<string>,
    edges: ReadonlyMap<string, ReadonlySet<string>>,
    stop?: ReadonlySet<string>,
  ) {
    this.allocation?.reserve(256, "causal-value-selection");
    const selected = new Set<string>(),
      pending: string[] = [];
    const enqueue = (key: string) => {
      this.allocation?.reserve(64, "causal-value-selection-work");
      pending.push(key);
    };
    for (const root of roots) enqueue(root);
    while (pending.length > 0) {
      const key = pending.pop()!;
      if (selected.has(key) || stop?.has(key)) continue;
      this.allocation?.reserve(64, "causal-value-selected");
      selected.add(key);
      for (const next of edges.get(key) ?? []) enqueue(next);
    }
    return selected;
  }
  select(seeds: Iterable<string>) {
    const ancestors = this.reach(this.updates, this.parents);
    this.allocation?.reserve(256, "causal-value-eligible-seeds");
    const roots = new Set<string>();
    for (const seed of seeds) {
      if (!ancestors.has(seed)) continue;
      this.allocation?.reserve(64, "causal-value-eligible-seed");
      roots.add(seed);
    }
    return { nodes: this.reach(roots, this.children), roots };
  }
  useDependencies(seeds: Iterable<string>, uses: Iterable<string>) {
    const ancestors = this.reach(uses, this.parents);
    this.allocation?.reserve(256, "causal-address-roots");
    const roots = new Set<string>();
    for (const seed of seeds)
      if (ancestors.has(seed)) {
        this.allocation?.reserve(64, "causal-address-root");
        roots.add(seed);
      }
    return { roots, nodes: this.reach(roots, this.children) };
  }
  dependencies(roots: Iterable<string>, stop?: ReadonlySet<string>) {
    return this.reach(roots, this.children, stop);
  }
  contextAncestors(roots: ReadonlySet<string>, baseline: Iterable<string>) {
    function* eligible() {
      for (const seed of baseline) if (roots.has(seed)) yield seed;
    }
    const covered = this.reach(eligible(), this.children),
      updates = this.updates;
    function* independent() {
      for (const update of updates) if (!covered.has(update)) yield update;
    }
    return this.reach(independent(), this.parents);
  }
}

function retainConditions(result: GameplayCausalSlice) {
  const operations = new Map(
      result.value_nodes
        .filter(
          (node) =>
            node.kind === "arithmetic" ||
            node.kind === "logical" ||
            node.kind === "unary",
        )
        .map((node) => [node.id, node]),
    ),
    comparisons = new Set(
      result.value_comparisons.map((comparison) => comparison.id),
    );
  result.value_conditions = result.value_conditions.filter((condition) => {
    if ("comparison_id" in condition)
      return comparisons.has(condition.comparison_id);
    if ("register_result_id" in condition)
      return result.register_results.some(
        (record) => record.id === condition.register_result_id,
      );
    if ("memory_test_id" in condition)
      return result.memory_tests.some(
        (record) => record.id === condition.memory_test_id,
      );
    const operation = operations.get(condition.operation_id);
    return (
      operation !== undefined &&
      gameplayValueOperationFlag(operation, condition.flag) !== undefined
    );
  });
}

function retainValueRecords(
  result: GameplayCausalSlice,
  has: (
    kind:
      | "value"
      | "comparison"
      | "register-result"
      | "memory-test"
      | "address"
      | "update",
    ref: string,
  ) => boolean,
) {
  result.memory_tests = result.memory_tests.filter((record) =>
    has("memory-test", record.id),
  );
  const tests = new Set(result.memory_tests.map((record) => record.point_id));
  result.memory_register_operands = result.memory_register_operands.filter(
    (record) => has("update", record.point_id) || tests.has(record.point_id),
  );
  result.value_nodes = result.value_nodes.filter((node) =>
    has("value", node.id),
  );
  result.value_comparisons = result.value_comparisons.filter((comparison) =>
    has("comparison", comparison.id),
  );
  result.register_results = result.register_results.filter((record) =>
    has("register-result", record.id),
  );
  result.address_selections = result.address_selections.filter((selection) =>
    has("address", selection.id),
  );
  retainConditions(result);
}

function retainValueInputs(result: GameplayCausalSlice) {
  const reads = new Set<string>();
  for (const test of result.memory_tests)
    if ("operand_reads" in test)
      for (const read of test.operand_reads) reads.add(read.read_ref);
  for (const node of result.value_nodes)
    if (node.kind === "read") reads.add(node.read_ref);
  result.value_inputs = result.value_inputs.filter((read) =>
    reads.has(read.source_ref),
  );
}

/** Retain dependencies of terminal reads or flags with their own proved update ancestry. */
export function retainGameplayCausalSlice(
  result: GameplayCausalSlice,
  selected: ReadonlySet<string>,
  owner: {
    stopOwners: ReadonlyMap<GameplayCausalStop, string>;
    terminalFrontiers: ReadonlySet<GameplayCausalStop>;
    terminalSeeds: ReadonlySet<string>;
    updateRoots: ReadonlySet<string>;
    allocation?: GameplayAllocation | undefined;
  },
) {
  const { allocation } = owner;
  allocation?.reserve(
    1024 +
      (result.changes.length +
        result.flows.length +
        result.inputs.length +
        result.register_inputs.length +
        result.memory_register_operands.length +
        result.memory_tests.length +
        result.value_nodes.length +
        result.value_inputs.length +
        result.value_stores.length +
        result.value_conditions.length +
        (result.memory_result === null ? 0 : 1) +
        result.value_comparisons.length +
        result.register_results.length +
        result.stops.length) *
        192,
    "causal-value-retained",
  );
  const has = (
    kind:
      | "read"
      | "write"
      | "update"
      | "value"
      | "comparison"
      | "address"
      | "register-result"
      | "memory-test"
      | "pointer-read",
    ref: string,
  ) => selected.has(gameplayCausalKey(kind, ref, allocation));
  result.terminal_flows = result.terminal_flows.filter((flow) =>
    owner.terminalSeeds.has(
      gameplayCausalKey("read", flow.read_ref, allocation),
    ),
  );
  result.flows = result.flows.filter(
    (flow) => has("read", flow.read_ref) || has("pointer-read", flow.read_ref),
  );
  result.address_reads = result.address_reads.filter((read) =>
    has("pointer-read", read.source_ref),
  );
  result.changes = result.changes.filter((change) =>
    change.writes.some((write) => has("write", write.source_ref)),
  );
  result.inputs = result.inputs.filter((input) =>
    has("write", input.write_ref),
  );
  result.register_inputs = result.register_inputs.filter((input) =>
    has("update", input.point_id),
  );
  retainValueRecords(result, has);
  if (
    result.memory_result !== null &&
    !result.memory_result.result_write_refs.every((ref) => has("write", ref))
  )
    result.memory_result = null;
  retainValueInputs(result);
  result.value_stores = result.value_stores.filter((store) => {
    store.writes = store.writes.filter((write) =>
      has("write", write.write_ref),
    );
    return store.writes.length > 0;
  });
  if (selected.size > 0)
    result.stops = result.stops.filter(
      (stop) =>
        selected.has(owner.stopOwners.get(stop) ?? "") ||
        owner.terminalFrontiers.has(stop),
    );
  result.has_update =
    owner.updateRoots.size > 0 &&
    (result.terminal_flows.length > 0 ||
      result.value_conditions.length > 0 ||
      result.memory_result !== null);
  result.value_context &&= result.value_conditions.length > 0;
  result.cyclic = result.stops.some((stop) => stop.reason === "cycle");
  result.qualification = null;
  for (const flow of result.flows)
    result.qualification = combineGameplayMemoryFlowQualifications(
      result.qualification,
      flow.qualification,
    );
}
