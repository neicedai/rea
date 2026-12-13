import type { GameplayClues } from "./cartridgeGameplayProjection.js";
import type { GameplayMechanicGraph } from "./gameplayExplanation.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayAccess } from "./cartridgeGameplay.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { appendGameplayAddressSelectionGraph } from "./gameplayAddressSelectionGraph.js";
import {
  appendGameplayRegisterResultGraph,
  gameplayRegisterResultId,
} from "./gameplayRegisterResultGraph.js";
import {
  gameplayInputId,
  gameplayMemoryReadId,
  gameplayMemoryWriteId,
  gameplayRuleId,
  gameplayEffectId,
} from "./gameplayMechanicGraph.js";
import type {
  GameplayValueByte,
  GameplayValueNode,
  GameplayValueMemoryTest,
} from "./gameplayValueProvenance.js";

export const gameplayValueId = (
  id: string,
  allocation?: GameplayAllocation,
) => {
  allocation?.reserve(64 + id.length * 2, "graph-value-identity");
  return `value:${id}`;
};
export const gameplayMemoryTestId = (
  id: string,
  allocation?: GameplayAllocation,
) => {
  allocation?.reserve(64 + id.length * 2, "graph-memory-test-identity");
  return `memory-test:${id}`;
};

export const gameplayComparisonId = (
  id: string,
  allocation?: GameplayAllocation,
) => {
  allocation?.reserve(64 + id.length * 2, "graph-comparison-identity");
  return `comparison:${id}`;
};

type Node = GameplayMechanicGraph["nodes"][number];
type Link = GameplayMechanicGraph["links"][number];
type Owner = {
  add: (node: Node) => void;
  links: Link[];
  allocation?: GameplayAllocation | undefined;
};
type Clues = Pick<
  GameplayClues,
  | "value_provenance"
  | "memory_accesses"
  | "input_candidates"
  | "conditional_rules"
  | "state_changes"
>;

function operands(node: GameplayValueNode): Iterable<{
  source: GameplayValueByte;
  role: "lhs" | "rhs" | "result";
  position: 0 | 1;
}> {
  function* entries() {
    if (node.kind === "transport")
      yield {
        source: node.source,
        role: "result" as const,
        position: 0 as const,
      };
    else if (node.kind === "unary")
      for (const [index, source] of node.sources.entries())
        yield {
          source,
          role: "lhs" as const,
          position: index === 0 ? (0 as const) : (1 as const),
        };
    else if (node.kind === "arithmetic" || node.kind === "logical")
      for (const role of ["lhs", "rhs"] as const) {
        const values = role === "lhs" ? node.left : node.right;
        for (const [index, source] of values.entries())
          yield {
            source,
            role,
            position: index === 0 ? (0 as const) : (1 as const),
          };
      }
  }
  return entries();
}

type ReadSources = {
  accesses: ReadonlyMap<string, GameplayAccess>;
  inputs: ReadonlySet<string>;
};
function actualReadSource(
  ref: string,
  point: string,
  sources: ReadSources,
  owner: Owner,
) {
  const read = sources.accesses.get(ref);
  if (
    read?.kind !== "read" ||
    read.purpose !== "data" ||
    read.point_id !== point
  )
    throw new TypeError("Value graph read has no actual source access");
  const input = sources.inputs.has(ref),
    from = input ? gameplayInputId(ref) : gameplayMemoryReadId(ref);
  if (!input)
    owner.add({
      id: from,
      kind: "memory-read",
      point_id: read.point_id,
      space:
        read.space === "nes-ram" || read.space === "snes-wram"
          ? read.space
          : null,
      address: read.address,
      source_refs: [read.source_ref],
    });
  return from;
}

/** Value identity is producer-owned; a physical cell never chooses a value edge. */
export function appendGameplayValueProvenanceGraph(clues: Clues, owner: Owner) {
  const provenance = clues.value_provenance;
  if (provenance === undefined) return;
  owner.allocation?.reserve(
    256 + (clues.memory_accesses.length + clues.input_candidates.length) * 128,
    "graph-value-index",
  );
  const accesses = new Map(
      clues.memory_accesses.map((access) => [access.source_ref, access]),
    ),
    inputs = new Set(clues.input_candidates.map((input) => input.access_ref)),
    sources = { accesses, inputs };
  for (const node of provenance.nodes) {
    owner.allocation?.reserve(
      512 +
        node.id.length * 2 +
        node.point_id.length * 2 +
        (node.kind === "read" ? node.read_ref.length * 2 : 0),
      "graph-value-node",
    );
    owner.add({
      id: gameplayValueId(node.id, owner.allocation),
      kind: "value",
      point_id: node.point_id,
      space: null,
      address: null,
      source_refs: node.source_refs,
    });
    if (node.kind === "read") {
      const from = actualReadSource(
        node.read_ref,
        node.point_id,
        sources,
        owner,
      );
      owner.allocation?.reserve(256, "graph-value-read");
      owner.links.push({
        from,
        to: gameplayValueId(node.id, owner.allocation),
        kind: "value-read",
        at_point_id: node.point_id,
        relation: "actual-read",
        role: null,
        byte_position: 0,
        mask: null,
        source_refs: node.source_refs,
      });
    }
    for (const operand of operands(node)) {
      owner.allocation?.reserve(320, "graph-value-operand");
      owner.links.push({
        from: gameplayValueId(operand.source.node_id, owner.allocation),
        to: gameplayValueId(node.id, owner.allocation),
        kind: "value-operand",
        at_point_id: node.point_id,
        relation: provenance.qualification,
        role: operand.role,
        byte_position: operand.position,
        mask: null,
        value_mapping: {
          source_byte_position: operand.source.byte_position,
          target_byte_position: operand.position,
        },
        source_refs: node.source_refs,
      });
    }
  }
  appendStores(provenance, owner);
  appendMemoryRegisterOperands(clues, owner);
  appendComparisons(provenance, owner);
  appendMemoryTests(provenance, sources, owner);
  appendGameplayRegisterResultGraph(
    provenance.register_results ?? [],
    provenance.qualification,
    owner,
  );
  appendConditions(clues, owner);
  appendGameplayAddressSelectionGraph(
    provenance.address_selections ?? [],
    accesses,
    owner,
  );
}

function appendMemoryRegisterOperands(clues: Clues, owner: Owner) {
  const provenance = clues.value_provenance!,
    records = provenance.memory_register_operands;
  if (records === undefined || records.length === 0) return;
  owner.allocation?.reserve(
    256 + clues.state_changes.length * 128,
    "graph-memory-register-operand-effects",
  );
  const effects = new Set(clues.state_changes.map((effect) => effect.point.id));
  for (const record of records)
    for (const [position, source] of record.sources.entries()) {
      if (!effects.has(record.point_id)) continue;
      owner.allocation?.reserve(
        384 + record.point_id.length * 2,
        "graph-memory-register-operand",
      );
      owner.links.push({
        from: gameplayValueId(source.node_id, owner.allocation),
        to: gameplayEffectId(record.point_id),
        kind: "memory-register-operand",
        at_point_id: record.point_id,
        relation: provenance.qualification,
        register: record.register,
        role: null,
        byte_position: null,
        mask: null,
        operand_mapping: {
          source_byte_position: source.byte_position,
          register_byte_position: position === 0 ? 0 : 1,
        },
        source_refs: record.source_refs,
      });
    }
}

function appendConditions(clues: Clues, owner: Owner) {
  const provenance = clues.value_provenance!;
  owner.allocation?.reserve(
    256 + (provenance.conditions?.length ?? 0) * 192,
    "graph-value-condition-index",
  );
  const conditions = new Map<
    string,
    NonNullable<typeof provenance.conditions>[number]
  >();
  for (const condition of provenance.conditions ?? []) {
    const key = `${condition.point_id}:${condition.flag}`;
    owner.allocation?.reserve(
      128 + key.length * 2,
      "graph-value-condition-key",
    );
    conditions.set(key, condition);
  }
  for (const rule of clues.conditional_rules) {
    const condition = conditions.get(
      `${rule.branch.id}:${rule.condition.flag}`,
    );
    if (condition === undefined) continue;
    owner.allocation?.reserve(320, "graph-value-condition");
    owner.links.push({
      from:
        "operation_id" in condition
          ? gameplayValueId(condition.operation_id, owner.allocation)
          : "comparison_id" in condition
            ? gameplayComparisonId(condition.comparison_id, owner.allocation)
            : "memory_test_id" in condition
              ? gameplayMemoryTestId(condition.memory_test_id, owner.allocation)
              : gameplayRegisterResultId(
                  condition.register_result_id,
                  owner.allocation,
                ),
      to: gameplayRuleId(rule.edge_ref),
      kind: "value-condition",
      at_point_id: condition.point_id,
      relation: provenance.qualification,
      flag: condition.flag,
      role: null,
      byte_position: null,
      mask: null,
      source_refs: condition.source_refs,
    });
  }
}

function appendMemoryTestOperands(
  test: GameplayValueMemoryTest,
  context: {
    relation: NonNullable<Clues["value_provenance"]>["qualification"];
    sources: ReadSources;
    owner: Owner;
  },
) {
  const { owner, relation, sources } = context,
    id = gameplayMemoryTestId(test.id, owner.allocation);
  if ("operand_sources" in test) {
    for (const [position, source] of test.operand_sources.entries()) {
      owner.allocation?.reserve(384, "graph-memory-test-literal");
      owner.links.push({
        from: gameplayValueId(source.node_id, owner.allocation),
        to: id,
        kind: "memory-test-literal",
        at_point_id: test.point_id,
        relation,
        role: null,
        byte_position: null,
        mask: null,
        operand_mapping: {
          source_byte_position: source.byte_position,
          operand_byte_position: position === 0 ? 0 : 1,
        },
        source_refs: test.source_refs,
      });
    }
    return;
  }
  for (const read of test.operand_reads) {
    owner.allocation?.reserve(
      384 + read.read_ref.length * 2,
      "graph-memory-test-operand",
    );
    owner.links.push({
      from: actualReadSource(read.read_ref, test.point_id, sources, owner),
      to: id,
      kind: "memory-test-operand",
      at_point_id: test.point_id,
      relation,
      role: null,
      byte_position: null,
      mask: null,
      operand_mapping: { memory_byte_position: read.byte_position },
      source_refs: test.source_refs,
    });
  }
}

function appendMemoryTests(
  provenance: NonNullable<Clues["value_provenance"]>,
  sources: ReadSources,
  owner: Owner,
) {
  const tests = provenance.memory_tests;
  if (tests === undefined || tests.length === 0) return;
  const operands = provenance.memory_register_operands ?? [];
  owner.allocation?.reserve(
    256 + operands.length * 192,
    "graph-memory-test-register-index",
  );
  const registers = new Map(
    operands.map((record) => [record.point_id, record]),
  );
  for (const test of tests) {
    owner.allocation?.reserve(1024, "graph-memory-test");
    const id = gameplayMemoryTestId(test.id, owner.allocation);
    owner.add({
      id,
      kind: "memory-test",
      point_id: test.point_id,
      space: null,
      address: null,
      source_refs: test.source_refs,
    });
    appendMemoryTestOperands(test, {
      relation: provenance.qualification,
      sources,
      owner,
    });
    const register = registers.get(test.point_id);
    for (const [position, source] of (register?.sources ?? []).entries()) {
      owner.allocation?.reserve(384, "graph-memory-test-register");
      owner.links.push({
        from: gameplayValueId(source.node_id, owner.allocation),
        to: id,
        kind: "memory-test-register",
        at_point_id: test.point_id,
        relation: provenance.qualification,
        register: "a",
        role: null,
        byte_position: null,
        mask: null,
        operand_mapping: {
          source_byte_position: source.byte_position,
          register_byte_position: position === 0 ? 0 : 1,
        },
        source_refs: gameplayReferences(
          owner.allocation,
          "graph-memory-test-register-proof",
          test.source_refs,
          register!.source_refs,
        ),
      });
    }
  }
}

function appendComparisons(
  provenance: NonNullable<Clues["value_provenance"]>,
  owner: Owner,
) {
  for (const comparison of provenance.comparisons ?? []) {
    owner.allocation?.reserve(512, "graph-comparison-node");
    const id = gameplayComparisonId(comparison.id, owner.allocation);
    owner.add({
      id,
      kind: "comparison",
      point_id: comparison.point_id,
      space: null,
      address: null,
      source_refs: comparison.source_refs,
    });
    for (const role of ["lhs", "rhs"] as const) {
      const values = role === "lhs" ? comparison.left : comparison.right;
      for (const [index, source] of values.entries()) {
        owner.allocation?.reserve(320, "graph-comparison-operand");
        const position = index === 0 ? 0 : 1;
        owner.links.push({
          from: gameplayValueId(source.node_id, owner.allocation),
          to: id,
          kind: "comparison-operand",
          at_point_id: comparison.point_id,
          relation: provenance.qualification,
          role,
          byte_position: position,
          mask: null,
          value_mapping: {
            source_byte_position: source.byte_position,
            target_byte_position: position,
          },
          source_refs: comparison.source_refs,
        });
      }
    }
  }
}

function appendStores(
  provenance: NonNullable<Clues["value_provenance"]>,
  owner: Owner,
) {
  for (const store of provenance.stores)
    for (const write of store.writes) {
      owner.allocation?.reserve(320, "graph-value-write");
      owner.links.push({
        from: gameplayValueId(write.source.node_id, owner.allocation),
        to: gameplayMemoryWriteId(write.write_ref),
        kind: "value-write",
        at_point_id: store.point_id,
        relation: provenance.qualification,
        role: "result",
        byte_position: write.byte_position,
        mask: null,
        value_mapping: {
          source_byte_position: write.source.byte_position,
          target_byte_position: write.byte_position,
        },
        source_refs: gameplayReferences(
          owner.allocation,
          "graph-value-write-proof",
          store.source_refs,
          [write.write_ref],
        ),
      });
    }
}
