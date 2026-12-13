import type { GameplayAllocation } from "./gameplayAllocation.js";
import type {
  GameplayValueByte,
  GameplayValueNode,
  GameplayValueStore,
  GameplayValueCondition,
  GameplayValueComparison,
  GameplayValueRegisterResult,
  GameplayMemoryRegisterOperand,
  GameplayValueMemoryTest,
} from "./gameplayValueProvenance.js";
import { gameplayValueByteInputs } from "./gameplayValueByteInputs.js";

type Query = {
  nodes: readonly GameplayValueNode[];
  stores: readonly GameplayValueStore[];
  conditions?: readonly GameplayValueCondition[];
  comparisons?: readonly GameplayValueComparison[];
  register_results?: readonly GameplayValueRegisterResult[];
  memory_register_operands?: readonly GameplayMemoryRegisterOperand[];
  memory_tests?: readonly GameplayValueMemoryTest[];
};

function* ordinaryRoots(
  query: Query,
  tests: ReadonlySet<string>,
  nodes: ReadonlyMap<string, GameplayValueNode>,
  allocation?: GameplayAllocation,
): Generator<GameplayValueByte> {
  for (const store of query.stores)
    for (const write of store.writes) yield write.source;
  for (const comparison of query.comparisons ?? []) {
    yield* comparison.left;
    yield* comparison.right;
  }
  for (const result of query.register_results ?? [])
    for (const source of result.sources) if (source !== null) yield source;
  for (const root of query.conditions ?? [])
    if ("operation_id" in root) {
      const node = nodes.get(root.operation_id);
      if (node === undefined) continue;
      allocation?.reserve(256, "draft-value-operation-input-roots");
      yield { node_id: node.id, byte_position: 0 };
      if (node.width_bits === 16) yield { node_id: node.id, byte_position: 1 };
    }
  for (const operand of query.memory_register_operands ?? [])
    if (!tests.has(operand.point_id)) yield* operand.sources;
}

function* testRoots(
  query: Query,
  points: ReadonlySet<string>,
): Generator<GameplayValueByte> {
  for (const operand of query.memory_register_operands ?? [])
    if (points.has(operand.point_id)) yield* operand.sources;
  for (const test of query.memory_tests ?? [])
    if ("operator" in test && "operand_sources" in test)
      yield* test.operand_sources;
}

/** Identity reach only; no mask, sampled value or Boolean sensitivity is evaluated. */
function reads(
  roots: Iterable<GameplayValueByte>,
  nodes: ReadonlyMap<string, GameplayValueNode>,
  allocation?: GameplayAllocation,
) {
  allocation?.reserve(256, "draft-value-input-reach");
  const pending: GameplayValueByte[] = [],
    seen = new Set<string>(),
    result = new Set<string>();
  for (const root of roots) {
    allocation?.reserve(96, "draft-value-input-root");
    pending.push(root);
  }
  for (
    let source = pending.pop();
    source !== undefined;
    source = pending.pop()
  ) {
    allocation?.reserve(
      192 + source.node_id.length * 2,
      "draft-value-input-node",
    );
    const key = `${source.byte_position}:${source.node_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const node = nodes.get(source.node_id);
    if (
      node === undefined ||
      (node.width_bits === 8 && source.byte_position !== 0)
    )
      continue;
    if (node.kind === "read") result.add(node.read_ref);
    for (const input of gameplayValueByteInputs(node, source.byte_position)) {
      allocation?.reserve(96, "draft-value-input-edge");
      pending.push(input);
    }
  }
  return result;
}

/** BIT-only retained sources are evidence, not another condition-mask/control interpretation. */
export function gameplayBitTestOnlyInputRefs(
  query: Query,
  allocation?: GameplayAllocation,
): ReadonlySet<string> | null {
  if (!query.memory_tests?.some((test) => "operator" in test)) return null;
  allocation?.reserve(
    512 + (query.nodes.length + query.memory_tests.length) * 256,
    "draft-value-input-roles",
  );
  const points = new Set<string>(),
    nodes = new Map<string, GameplayValueNode>();
  for (const node of query.nodes) nodes.set(node.id, node);
  for (const test of query.memory_tests)
    if ("operator" in test) {
      points.add(test.point_id);
    }
  const tested = reads(testRoots(query, points), nodes, allocation),
    ordinary = reads(
      ordinaryRoots(query, points, nodes, allocation),
      nodes,
      allocation,
    );
  for (const test of query.memory_tests)
    if ("operator" in test && "operand_reads" in test)
      for (const read of test.operand_reads) {
        allocation?.reserve(128, "draft-bit-input-read-role");
        tested.add(read.read_ref);
      }
  for (const ref of ordinary) tested.delete(ref);
  return tested;
}
