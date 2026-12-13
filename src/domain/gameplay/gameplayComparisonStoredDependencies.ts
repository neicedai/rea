import type { GameplayComparisonStoredDependency } from "./gameplayComparisonStoredDependency.js";
import type {
  GameplayStoredResultIndex,
  StoredResultBinding,
} from "./gameplayStoredResultIndex.js";
import type {
  GameplayValueByte,
  GameplayValueComparison,
  GameplayValueNode,
} from "./gameplayValueProvenance.js";
import { gameplayValueByteInputs } from "./gameplayValueByteInputs.js";
import { gameplayReferences } from "./gameplayAllocation.js";

type History = NonNullable<
  ReturnType<GameplayStoredResultIndex["order"]["between"]>
>;
type Candidate = {
  binding: StoredResultBinding;
  history: History;
  ordinals: ReadonlyMap<string, number>;
  anchors: ReadonlySet<string>;
};
type Seed = {
  comparison: GameplayValueComparison;
  role: "lhs" | "rhs";
  position: 0 | 1;
  source: GameplayValueByte;
};
type Step = {
  source: GameplayValueByte;
  parent: number | null;
  transform: boolean;
};
type Task = {
  source: GameplayValueByte;
  parent: number | null;
  cursor_rank: number;
  operation_rank: number;
  transformations: number;
};
type Recipe = {
  operand_path: GameplayValueByte[];
  transformation_path_indices: number[];
  tail_order_refs: readonly string[];
};

function anchors(
  binding: StoredResultBinding,
  index: GameplayStoredResultIndex,
) {
  index.allocation?.reserve(128, "stored-dependency-anchor-index");
  const result = new Set<string>();
  for (
    let path: typeof binding.path | null = binding.path;
    path !== null;
    path = path.next
  ) {
    index.allocation?.reserve(128, "stored-dependency-anchor-entry");
    result.add(index.paths.key(path.source));
  }
  return result;
}

function candidates(
  comparison: GameplayValueComparison,
  index: GameplayStoredResultIndex,
) {
  index.allocation?.reserve(256, "stored-dependency-candidates");
  const result: Candidate[] = [];
  for (const binding of index.bindings) {
    const history = index.order.between(
      binding.store.point_id,
      comparison.point_id,
    );
    if (history === null) continue;
    index.allocation?.reserve(
      256 + history.point_ids.length * 192,
      "stored-dependency-history-ranks",
    );
    result.push({
      binding,
      history,
      ordinals: new Map(history.point_ids.map((point, rank) => [point, rank])),
      anchors: anchors(binding, index),
    });
  }
  return result;
}

function* references(index: GameplayStoredResultIndex, recipe: Recipe) {
  for (const source of recipe.operand_path)
    yield* index.nodes.get(source.node_id)!.source_refs;
  yield* recipe.tail_order_refs;
}

function materialize(
  steps: readonly Step[],
  parent: number | null,
  tail: NonNullable<ReturnType<GameplayStoredResultIndex["paths"]["identity"]>>,
  index: GameplayStoredResultIndex,
): Omit<Recipe, "tail_order_refs"> | null {
  let length = 0;
  for (let at = parent; at !== null; at = steps[at]!.parent) length++;
  const suffix = index.paths.materialize(tail);
  index.allocation?.reserve(
    512 + (length + suffix.length) * 256,
    "stored-dependency-recipe",
  );
  const prefix: Step[] = [];
  for (let at = parent; at !== null; at = steps[at]!.parent)
    prefix.push(steps[at]!);
  prefix.reverse();
  const operand_path: GameplayValueByte[] = [],
    transformation_path_indices: number[] = [],
    nodes = new Set<string>();
  for (const step of prefix) {
    if (nodes.has(step.source.node_id)) return null;
    nodes.add(step.source.node_id);
    if (step.transform) transformation_path_indices.push(operand_path.length);
    operand_path.push(step.source);
  }
  for (const source of suffix) {
    if (nodes.has(source.node_id)) return null;
    nodes.add(source.node_id);
    operand_path.push(source);
  }
  return { operand_path, transformation_path_indices };
}

function sameByte(left: GameplayValueByte, right: GameplayValueByte) {
  return (
    left.node_id === right.node_id && left.byte_position === right.byte_position
  );
}

/** A new identity prefix needs actual order until it joins the owned stored-value tail. */
function checkedTail(
  tail: NonNullable<ReturnType<GameplayStoredResultIndex["paths"]["identity"]>>,
  task: Task,
  candidate: Candidate,
  index: GameplayStoredResultIndex,
): readonly string[] | null {
  index.allocation?.reserve(256, "stored-dependency-tail-order");
  let previous = candidate.history.point_ids[task.cursor_rank]!,
    earliest: string | null = null;
  for (let path: typeof tail | null = tail; path !== null; path = path.next) {
    if (candidate.anchors.has(index.paths.key(path.source))) {
      if (earliest === null) return [];
      const beforeStore = index.order.compare(
        earliest,
        candidate.binding.store.point_id,
      );
      return beforeStore === null
        ? null
        : beforeStore < 0
          ? (index.order.between(earliest, candidate.binding.store.point_id)
              ?.source_refs ?? null)
          : [];
    }
    const node = index.nodes.get(path.source.node_id);
    if (node?.kind !== "transport") return null;
    const order = index.order.compare(node.point_id, previous);
    if (order === null || order > 0) return null;
    previous = node.point_id;
    earliest = node.point_id;
  }
  return null;
}
function operation(node: GameplayValueNode, index: GameplayStoredResultIndex) {
  return (
    node.kind === "logical" ||
    ((node.kind === "arithmetic" || node.kind === "unary") &&
      (node.model === "nes-2a03") === index.nes)
  );
}

function nextStep(
  node: GameplayValueNode,
  task: Task,
  candidate: Candidate,
  index: GameplayStoredResultIndex,
) {
  const rank = candidate.ordinals.get(node.point_id);
  if (rank === undefined || rank > task.cursor_rank) return null;
  const transform = operation(node, index);
  if (!transform && node.kind !== "transport") return null;
  return transform && (rank === 0 || rank >= task.operation_rank)
    ? null
    : { rank, transform };
}

/** Each candidate has independent temporal bounds; a shared DAG node alone cannot retire another path. */
function recipe(
  seed: Seed,
  candidate: Candidate,
  index: GameplayStoredResultIndex,
): Recipe | null {
  index.allocation?.reserve(512, "stored-dependency-walk");
  const tasks: Task[] = [],
    steps: Step[] = [],
    seen = new Set<string>(),
    last = candidate.history.point_ids.length - 1;
  const enqueue = (task: Task) => {
    index.allocation?.reserve(
      320 + task.source.node_id.length * 2,
      "stored-dependency-work",
    );
    tasks.push(task);
  };
  enqueue({
    source: seed.source,
    parent: null,
    cursor_rank: last,
    operation_rank: last,
    transformations: 0,
  });
  for (let task = tasks.pop(); task !== undefined; task = tasks.pop()) {
    const node = index.nodes.get(task.source.node_id);
    if (
      node === undefined ||
      task.source.byte_position >= node.width_bits / 8 ||
      node.kind === "unknown"
    )
      continue;
    index.allocation?.reserve(
      192 + task.source.node_id.length * 2,
      "stored-dependency-visited",
    );
    const key = `${index.paths.key(task.source)}:${task.cursor_rank}:${task.operation_rank}:${task.transformations === 0 ? 0 : 1}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const tail = index.paths.identity(task.source);
    if (tail !== null && sameByte(tail.shared, candidate.binding.path.shared)) {
      if (task.transformations === 0) continue;
      const tail_order_refs = checkedTail(tail, task, candidate, index);
      if (tail_order_refs === null) continue;
      const selected = materialize(steps, task.parent, tail, index);
      if (selected !== null) return { ...selected, tail_order_refs };
      continue;
    }
    const next = nextStep(node, task, candidate, index);
    if (next === null) continue;
    const { rank, transform } = next;
    index.allocation?.reserve(256, "stored-dependency-path-step");
    const parent = steps.length;
    steps.push({ source: task.source, parent: task.parent, transform });
    for (const input of gameplayValueByteInputs(
      node,
      task.source.byte_position,
    ))
      enqueue({
        source: input,
        parent,
        cursor_rank: rank,
        operation_rank: transform ? rank : task.operation_rank,
        transformations: task.transformations + Number(transform),
      });
  }
  return null;
}

function certificate(
  seed: Seed,
  candidate: Candidate,
  selected: Recipe,
  index: GameplayStoredResultIndex,
): GameplayComparisonStoredDependency {
  const { binding, history } = candidate,
    { comparison } = seed;
  index.allocation?.reserve(2048, "stored-dependency-certificate");
  return {
    comparison_id: comparison.id,
    comparison_point_id: comparison.point_id,
    role: seed.role,
    operand_byte_position: seed.position,
    operand_source: seed.source,
    effect_point_id: binding.effect.point.id,
    write_ref: binding.write.write_ref,
    write_byte_position: binding.write.byte_position,
    stored_source: binding.path.source,
    shared_source: binding.path.shared,
    operand_path: selected.operand_path,
    transformation_path_indices: selected.transformation_path_indices,
    store_path: index.paths.materialize(binding.path),
    history: {
      point_ids: history.point_ids,
      transfer_refs: history.transfer_refs,
    },
    qualification: index.nes
      ? "conditional-trace-register-value"
      : "local-discovery-register-value",
    order_qualification: index.nes
      ? "conditional-trace-path-order"
      : "local-discovery-path-order",
    source_refs: gameplayReferences(
      index.allocation,
      "stored-dependency-proof",
      comparison.source_refs,
      binding.store.source_refs,
      binding.effect.source_refs,
      [binding.write.write_ref],
      references(index, selected),
      index.paths.references(binding.path),
      history.source_refs,
    ),
  };
}

function collectSeed(
  seed: Seed,
  selected: readonly Candidate[],
  index: GameplayStoredResultIndex,
) {
  index.allocation?.reserve(128, "stored-dependency-seed-results");
  const result: GameplayComparisonStoredDependency[] = [];
  for (const candidate of selected) {
    const value = recipe(seed, candidate, index);
    if (value !== null) result.push(certificate(seed, candidate, value, index));
  }
  return result;
}

function collectComparison(
  comparison: GameplayValueComparison,
  index: GameplayStoredResultIndex,
) {
  const selected = candidates(comparison, index),
    result: GameplayComparisonStoredDependency[] = [];
  for (const role of ["lhs", "rhs"] as const)
    for (const [position, source] of (role === "lhs"
      ? comparison.left
      : comparison.right
    ).entries()) {
      if (position >= comparison.width_bits / 8) continue;
      index.allocation?.reserve(128, "stored-dependency-seed");
      const seed: Seed = {
        comparison,
        role,
        position: position === 0 ? 0 : 1,
        source,
      };
      for (const packet of collectSeed(seed, selected, index)) {
        index.allocation?.reserve(64, "stored-dependency-seed-output-entry");
        result.push(packet);
      }
    }
  return result;
}

/** A bounded positive recipe per original write/operand byte, never a Boolean influence proof. */
export function gameplayComparisonStoredDependencies(
  index: GameplayStoredResultIndex,
): GameplayComparisonStoredDependency[] {
  index.allocation?.reserve(256, "stored-dependency-results");
  const result: GameplayComparisonStoredDependency[] = [];
  for (const comparison of index.comparisons) {
    if ((comparison.model === "nes-2a03") !== index.nes) continue;
    for (const packet of collectComparison(comparison, index)) {
      index.allocation?.reserve(64, "stored-dependency-output-entry");
      result.push(packet);
    }
  }
  return result;
}
