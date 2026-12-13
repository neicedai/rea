import type {
  CartridgeGameplayReport,
  GameplayAccess,
  GameplayEffect,
  GameplayMemoryFlow,
} from "./cartridgeGameplay.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import type {
  GameplayValueByte,
  GameplayValueComparison,
  GameplayValueNode,
  GameplayValueProvenance,
} from "./gameplayValueProvenance.js";
import type { GameplayComparisonMemorySource } from "./gameplayComparisonMemorySource.js";
import { gameplayValueByteInputs } from "./gameplayValueByteInputs.js";

type Clues = Pick<
  CartridgeGameplayReport,
  "memory_accesses" | "state_changes" | "memory_flows" | "value_provenance"
>;
type Writer = {
  effect: GameplayEffect;
  write: GameplayAccess;
  fact: GameplayEffect["write_facts"][number];
};
type Index = {
  nodes: Map<string, GameplayValueNode>;
  accesses: Map<string, GameplayAccess>;
  flows: Map<string, GameplayMemoryFlow>;
  writers: Map<string, Writer>;
};
type Path = { source: GameplayValueByte; parent: number | null };
type Task =
  | { kind: "visit"; source: GameplayValueByte; parent: number | null }
  | { kind: "exit"; node_id: string };
type Seed = {
  comparison: GameplayValueComparison;
  role: "lhs" | "rhs";
  position: 0 | 1;
  qualification: GameplayValueProvenance["qualification"];
};

function indices(clues: Clues, allocation?: GameplayAllocation): Index {
  let writes = 0,
    facts = 0;
  for (const effect of clues.state_changes) {
    writes += effect.writes.length;
    facts += effect.write_facts.length;
  }
  allocation?.reserve(
    1024 +
      (clues.memory_accesses.length +
        clues.memory_flows.length +
        (clues.value_provenance?.nodes.length ?? 0)) *
        256 +
      (writes + facts) * 256,
    "comparison-memory-source-indices",
  );
  const nodes = new Map<string, GameplayValueNode>(),
    accesses = new Map<string, GameplayAccess>(),
    flows = new Map<string, GameplayMemoryFlow>(),
    writers = new Map<string, Writer>();
  for (const node of clues.value_provenance?.nodes ?? []) {
    if (nodes.has(node.id))
      throw new TypeError(`Duplicate comparison value ${node.id}`);
    nodes.set(node.id, node);
  }
  for (const access of clues.memory_accesses) {
    if (accesses.has(access.source_ref))
      throw new TypeError(`Duplicate comparison access ${access.source_ref}`);
    accesses.set(access.source_ref, access);
  }
  for (const flow of clues.memory_flows) {
    if (flows.has(flow.read_ref))
      throw new TypeError(`Duplicate comparison flow ${flow.read_ref}`);
    flows.set(flow.read_ref, flow);
  }
  for (const effect of clues.state_changes) {
    const byRef = new Map<string, GameplayEffect["write_facts"][number]>();
    for (const fact of effect.write_facts) {
      if (byRef.has(fact.write_ref))
        throw new TypeError(
          `Duplicate comparison write fact ${fact.write_ref}`,
        );
      byRef.set(fact.write_ref, fact);
    }
    for (const write of effect.writes) {
      const fact = byRef.get(write.source_ref);
      if (fact === undefined) continue;
      if (writers.has(write.source_ref))
        throw new TypeError(`Duplicate comparison writer ${write.source_ref}`);
      writers.set(write.source_ref, { effect, write, fact });
    }
  }
  return { nodes, accesses, flows, writers };
}

function actualRead(
  node: Extract<GameplayValueNode, { kind: "read" }>,
  read: GameplayAccess,
  flow: GameplayMemoryFlow,
) {
  return (
    read.kind === "read" &&
    read.purpose === "data" &&
    read.source_ref === node.read_ref &&
    read.point_id === node.point_id &&
    flow.read_ref === read.source_ref &&
    flow.read_point_id === read.point_id &&
    read.address === flow.address &&
    read.space === flow.space
  );
}
function actualWrite(
  writer: Writer,
  actual: GameplayAccess,
  flow: GameplayMemoryFlow,
) {
  const { effect, write, fact } = writer;
  return (
    fact.certainty === "definite" &&
    (fact.phase === "store" || fact.phase === "rmw-result") &&
    write.kind === "write" &&
    write.purpose === "data" &&
    actual.kind === "write" &&
    actual.purpose === "data" &&
    actual.source_ref === write.source_ref &&
    write.source_ref === flow.write_ref &&
    effect.point.id === flow.write_point_id &&
    write.point_id === flow.write_point_id &&
    actual.point_id === flow.write_point_id &&
    write.space === flow.space &&
    actual.space === flow.space &&
    write.address === flow.address &&
    actual.address === flow.address
  );
}
function qualifiedFlow(
  flow: GameplayMemoryFlow,
  qualification: GameplayValueProvenance["qualification"],
) {
  const nes = qualification === "conditional-trace-register-value";
  return nes
    ? flow.space === "nes-ram" &&
        flow.qualification === "conditional-trace-last-writer"
    : flow.space === "snes-wram" &&
        (flow.qualification === "local-path-last-writer" ||
          flow.qualification === "local-join-last-writer");
}
function lastWriter(
  index: Index,
  node: Extract<GameplayValueNode, { kind: "read" }>,
  qualification: GameplayValueProvenance["qualification"],
) {
  const read = index.accesses.get(node.read_ref),
    flow = index.flows.get(node.read_ref);
  if (
    read === undefined ||
    flow === undefined ||
    !actualRead(node, read, flow) ||
    !qualifiedFlow(flow, qualification)
  )
    return null;
  const writer = index.writers.get(flow.write_ref),
    actual = index.accesses.get(flow.write_ref);
  if (
    writer === undefined ||
    actual === undefined ||
    !actualWrite(writer, actual, flow)
  )
    return null;
  return { read, flow, writer };
}

function valuePath(
  paths: readonly Path[],
  position: number,
  allocation?: GameplayAllocation,
) {
  let size = 0,
    characters = 0;
  for (let at: number | null = position; at !== null; at = paths[at]!.parent) {
    size++;
    characters += paths[at]!.source.node_id.length;
  }
  allocation?.reserve(
    128 + size * 128 + characters * 2,
    "comparison-memory-source-path",
  );
  const result: GameplayValueByte[] = [];
  for (let at: number | null = position; at !== null; at = paths[at]!.parent)
    result.push(paths[at]!.source);
  return result.reverse();
}

function* pathReferences(index: Index, path: readonly GameplayValueByte[]) {
  for (const source of path)
    yield* index.nodes.get(source.node_id)!.source_refs;
}

/** Each operand seed has one bounded witness per exact read/writer pair, ending at that writer. */
function record(
  seed: Seed,
  linked: NonNullable<ReturnType<typeof lastWriter>>,
  context: {
    index: Index;
    path: GameplayValueByte[];
    allocation: GameplayAllocation | undefined;
  },
): GameplayComparisonMemorySource {
  const { comparison, role, position, qualification } = seed,
    { effect, fact } = linked.writer,
    { index, path, allocation } = context;
  const refs = gameplayReferences(
    allocation,
    "comparison-memory-source-proof",
    comparison.source_refs,
    pathReferences(index, path),
    [linked.read.source_ref, linked.flow.write_ref],
    linked.flow.source_refs,
    effect.source_refs,
  );
  allocation?.reserve(
    512 + comparison.id.length * 2,
    "comparison-memory-source-record",
  );
  return {
    comparison_id: comparison.id,
    role,
    operand_byte_position: position,
    operand_source: (role === "lhs" ? comparison.left : comparison.right)[
      position
    ]!,
    read_ref: linked.read.source_ref,
    read_point_id: linked.read.point_id,
    effect_point_id: effect.point.id,
    write_ref: linked.flow.write_ref,
    write_byte_position: fact.byte_position,
    value_path: path,
    qualification,
    memory_qualification: linked.flow.qualification,
    source_refs: refs,
  };
}
function originalModel(
  node: GameplayValueNode,
  qualification: GameplayValueProvenance["qualification"],
) {
  return (
    (node.kind !== "arithmetic" && node.kind !== "unary") ||
    (node.model === "nes-2a03") ===
      (qualification === "conditional-trace-register-value")
  );
}
function collect(
  index: Index,
  seed: Seed,
  result: GameplayComparisonMemorySource[],
  allocation?: GameplayAllocation,
) {
  allocation?.reserve(1024, "comparison-memory-source-seed");
  const { comparison, role, position, qualification } = seed;
  const source = (role === "lhs" ? comparison.left : comparison.right)[
      position
    ]!,
    tasks: Task[] = [],
    paths: Path[] = [],
    seen = new Set<string>(),
    active = new Set<string>(),
    emitted = new Set<string>();
  const enqueue = (selected: GameplayValueByte, parent: number | null) => {
    allocation?.reserve(
      192 + selected.node_id.length * 2,
      "comparison-memory-source-work",
    );
    tasks.push({ kind: "visit", source: selected, parent });
  };
  enqueue(source, null);
  for (let task = tasks.pop(); task !== undefined; task = tasks.pop()) {
    if (task.kind === "exit") {
      active.delete(task.node_id);
      continue;
    }
    const node = index.nodes.get(task.source.node_id);
    if (
      node === undefined ||
      (node.width_bits === 8 && task.source.byte_position !== 0) ||
      active.has(node.id)
    )
      continue;
    if (!originalModel(node, qualification)) continue;
    allocation?.reserve(
      192 + node.id.length * 2,
      "comparison-memory-source-visited",
    );
    const key = `${task.source.byte_position}:${node.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    active.add(node.id);
    allocation?.reserve(256, "comparison-memory-source-step");
    const current = paths.length;
    paths.push({ source: task.source, parent: task.parent });
    tasks.push({ kind: "exit", node_id: node.id });
    if (node.kind !== "read") {
      for (const input of gameplayValueByteInputs(
        node,
        task.source.byte_position,
      ))
        enqueue(input, current);
      continue;
    }
    const linked = lastWriter(index, node, qualification);
    if (linked === null) continue;
    allocation?.reserve(
      256 + (linked.read.source_ref.length + linked.flow.write_ref.length) * 2,
      "comparison-memory-source-pair",
    );
    // The index rejects multiple flows per actual read, so this identifies its exact pair.
    const pair = linked.read.source_ref;
    if (emitted.has(pair)) continue;
    emitted.add(pair);
    const path = valuePath(paths, current, allocation);
    allocation?.reserve(128, "comparison-memory-source-context");
    result.push(record(seed, linked, { index, path, allocation }));
  }
}

/** Derive numeric operand sources only; address selection is never traversed as value data. */
export function gameplayComparisonMemorySources(
  clues: Clues,
  allocation?: GameplayAllocation,
): GameplayComparisonMemorySource[] {
  const provenance = clues.value_provenance;
  if (provenance === undefined || (provenance.comparisons?.length ?? 0) === 0)
    return [];
  const index = indices(clues, allocation);
  allocation?.reserve(
    256 + (provenance.comparisons?.length ?? 0) * 128,
    "comparison-memory-sources",
  );
  const result: GameplayComparisonMemorySource[] = [],
    comparisonIds = new Set<string>();
  for (const comparison of provenance.comparisons ?? []) {
    if (comparisonIds.has(comparison.id))
      throw new TypeError(`Duplicate source comparison ${comparison.id}`);
    comparisonIds.add(comparison.id);
    if (
      (comparison.model === "nes-2a03") !==
      (provenance.qualification === "conditional-trace-register-value")
    )
      continue;
    allocation?.reserve(128, "comparison-memory-source-operand-sides");
    for (const role of ["lhs", "rhs"] as const)
      for (const [position] of (role === "lhs"
        ? comparison.left
        : comparison.right
      ).entries())
        if (position < comparison.width_bits / 8) {
          allocation?.reserve(256, "comparison-memory-source-seed-identity");
          collect(
            index,
            {
              comparison,
              role,
              position: position === 0 ? 0 : 1,
              qualification: provenance.qualification,
            },
            result,
            allocation,
          );
        }
  }
  return result;
}
