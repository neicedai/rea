import type { GameplayAccess } from "./cartridgeGameplay.js";
import type { GameplayExplanationEntryCondition } from "./gameplayExplanationEntries.js";
import type { GameplayStateUpdateRelation } from "./gameplayStateUpdateRelations.js";
import type {
  GameplayStateUseBase,
  GameplayStateUseOwner,
} from "./gameplayStateUseClues.js";
import type {
  GameplayValueByte,
  GameplayValueNode,
  GameplayValueMemoryTest,
  GameplayMemoryRegisterOperand,
} from "./gameplayValueProvenance.js";
import type { GameplayMemoryFlow } from "./gameplayMemoryFlow.js";
import {
  gameplayValueId,
  gameplayMemoryTestId,
} from "./gameplayValueProvenanceGraph.js";
import { gameplayValueSourceQualificationMatches } from "./gameplayValueSourceQualification.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayReferenceValues } from "./gameplayAllocationCollections.js";

type Update = "forced-zero" | "forced-one" | "toggled";
export type GameplayStateBitUseClue = GameplayStateUseBase & {
  kind: "bit-update-and-test";
  basis: "static-derivation";
  relation: GameplayStateUpdateRelation;
  condition: GameplayExplanationEntryCondition;
  write: GameplayAccess;
  read: GameplayAccess;
  update: Update;
  update_mask: number;
  tested_mask: number;
  mask: number;
};
type Literal = { value: number; source_refs: readonly string[] };
type Tested = {
  flow: GameplayMemoryFlow;
  read: GameplayAccess;
  write: GameplayAccess;
  mask: number;
  source_refs: readonly string[];
};

/** Only original literal nodes and byte transports prove a fixed mask; sampled bits never do. */
function literalByte(
  start: GameplayValueByte,
  owner: GameplayStateUseOwner,
): Literal | null {
  const { query, allocation } = owner;
  allocation?.reserve(256, "state-bit-use-literal-path");
  const seen = new Set<GameplayValueNode>(),
    path: GameplayValueNode[] = [];
  let source = start;
  while (true) {
    const node = query.index.values.get(
      gameplayValueId(source.node_id, allocation),
    );
    if (
      node === undefined ||
      node.width_bits !== 8 ||
      source.byte_position !== 0 ||
      !query.scope.has(node.point_id) ||
      seen.has(node)
    )
      return null;
    allocation?.reserve(192, "state-bit-use-literal-node");
    seen.add(node);
    path.push(node);
    if (node.kind === "constant")
      return {
        value: node.value,
        source_refs: gameplayReferences(
          allocation,
          "state-bit-use-literal-proof",
          gameplayReferenceValues(path, (part) => part.source_refs),
        ),
      };
    if (node.kind !== "transport") return null;
    source = node.source;
  }
}
function literalTuple(
  sources: readonly GameplayValueByte[],
  owner: GameplayStateUseOwner,
): Literal | null {
  owner.allocation?.reserve(
    256 + sources.length * 128,
    "state-bit-use-literal",
  );
  const bytes: Literal[] = [];
  let value = 0;
  for (const [position, source] of sources.entries()) {
    const byte = literalByte(source, owner);
    if (byte === null) return null;
    bytes.push(byte);
    value += byte.value * 2 ** (position * 8);
  }
  return {
    value,
    source_refs: gameplayReferences(
      owner.allocation,
      "state-bit-use-literal-tuple-proof",
      gameplayReferenceValues(bytes, (part) => part.source_refs),
    ),
  };
}
function originalTestRecords(
  test: GameplayValueMemoryTest,
  record: GameplayMemoryRegisterOperand,
  owner: GameplayStateUseOwner,
) {
  const provenance = owner.query.clues.value_provenance;
  return (
    record.point_id === test.point_id &&
    record.width_bits === test.width_bits &&
    provenance?.memory_tests?.includes(test) === true &&
    provenance?.memory_register_operands?.includes(record) === true
  );
}
function memoryTestUses(
  condition: Extract<GameplayExplanationEntryCondition, { kind: "flow-card" }>,
  owner: GameplayStateUseOwner,
): Tested[] {
  const evidence = condition.evidence,
    { query, allocation } = owner;
  if (evidence.kind !== "memory-test-read") return [];
  const root = query.index.value_conditions
      ?.get(condition.rule.branch.id)
      ?.get(condition.rule.condition.flag),
    test = evidence.test,
    records = query.index.memory_register_operands?.get(test.point_id),
    record = records?.[0];
  if (
    root !== evidence.root ||
    query.index.memory_tests?.get(gameplayMemoryTestId(test.id, allocation)) !==
      test ||
    !("operand_reads" in test) ||
    !query.scope.has(test.point_id) ||
    records?.length !== 1 ||
    record === undefined ||
    !originalTestRecords(test, record, owner)
  )
    return [];
  const literal = literalTuple(record.sources, owner);
  if (literal === null) return [];
  allocation?.reserve(
    256 + evidence.uses.length * 192,
    "state-bit-use-memory-test",
  );
  const result: Tested[] = [];
  for (const use of evidence.uses) {
    const operand = test.operand_reads.find(
      (part) => part.read_ref === use.read.source_ref,
    );
    if (operand === undefined) continue;
    const mask = (literal.value >>> (operand.byte_position * 8)) & 255;
    if (mask !== 0)
      result.push({ ...use, mask, source_refs: literal.source_refs });
  }
  return result;
}
function fixedTestProof(
  condition: GameplayExplanationEntryCondition,
  owner: GameplayStateUseOwner,
): readonly string[] | null {
  const predicate = condition.rule.condition.predicate;
  if (predicate?.kind === "bit-test" && predicate.expression === "operand")
    return condition.source_refs;
  if (predicate?.kind !== "zero-test" || predicate.mask === null) return null;
  const { query } = owner,
    root = query.index.value_conditions
      ?.get(condition.rule.branch.id)
      ?.get(condition.rule.condition.flag);
  if (root === undefined || !("operation_id" in root)) return null;
  const operation = query.index.values.get(
    gameplayValueId(root.operation_id, owner.allocation),
  );
  if (
    operation?.kind !== "logical" ||
    operation.operator !== "AND" ||
    operation.width_bits !== predicate.operation_width_bits ||
    !query.scope.has(operation.point_id)
  )
    return null;
  const left = literalTuple(operation.left, owner),
    right = literalTuple(operation.right, owner),
    literal = right ?? left;
  return literal?.value === predicate.mask ? literal.source_refs : null;
}
function conditionUses(
  condition: GameplayExplanationEntryCondition,
  owner: GameplayStateUseOwner,
): Tested[] {
  if (
    condition.kind !== "flow-card" ||
    condition.direction !== "write-to-condition"
  )
    return [];
  if (condition.evidence.kind === "memory-test-read")
    return memoryTestUses(condition, owner);
  const evidence = condition.evidence;
  if (evidence.kind !== "actual-read-condition") return [];
  const proof = fixedTestProof(condition, owner);
  if (proof === null) return [];
  owner.allocation?.reserve(
    256 + evidence.uses.length * 192,
    "state-bit-use-operand-test",
  );
  const result: Tested[] = [];
  for (const use of evidence.uses)
    if (use.used_mask !== null && use.used_mask !== 0)
      result.push({
        ...use,
        mask: use.used_mask,
        source_refs: proof,
      });
  return result;
}
function originalUse(use: Tested, owner: GameplayStateUseOwner) {
  const { query, entry } = owner,
    indexed = query.index.memory_flows?.get(use.read.source_ref);
  return (
    indexed?.length === 1 &&
    indexed[0] === use.flow &&
    query.clues.memory_flows?.includes(use.flow) === true &&
    use.flow.write_point_id === entry.event.effect.point.id &&
    use.flow.write_ref === use.write.source_ref &&
    use.flow.read_point_id === use.read.point_id &&
    use.flow.read_ref === use.read.source_ref &&
    use.read.point_id !== entry.event.effect.point.id &&
    query.scope.has(use.read.point_id) &&
    query.index.accesses.get(use.read.source_ref) === use.read &&
    query.index.accesses.get(use.write.source_ref) === use.write
  );
}
const updates = [
  ["forced-zero", "forced_zero_mask"],
  ["forced-one", "forced_one_mask"],
  ["toggled", "toggled_mask"],
] as const;

function relationMatches(
  relation: GameplayStateUpdateRelation,
  output: GameplayStateUseOwner["outputs"][number],
  owner: GameplayStateUseOwner,
) {
  const { query } = owner;
  return (
    relation.effect === owner.entry.event.effect &&
    relation.context.index === query.index &&
    relation.context.scope === query.scope &&
    relation.context.labels === query.labels &&
    relation.outputs.some(
      (part) =>
        part.write.source_ref === output.write.source_ref &&
        part.slot === output.slot,
    )
  );
}
function useClues(
  condition: GameplayExplanationEntryCondition,
  use: Tested,
  owner: GameplayStateUseOwner,
): GameplayStateBitUseClue[] {
  const { entry, allocation } = owner;
  allocation?.reserve(256, "state-bit-use-relations");
  const result: GameplayStateBitUseClue[] = [];
  if (!originalUse(use, owner) || !condition.reads.includes(use.read))
    return result;
  const output = owner.outputs.find(
    (part) => part.write.source_ref === use.write.source_ref,
  );
  if (
    output === undefined ||
    output.slot === null ||
    !condition.writes.some(
      (part) =>
        part.write.source_ref === use.write.source_ref &&
        part.slot === output.slot,
    )
  )
    return result;
  for (const relation of entry.event.relations) {
    if (!relationMatches(relation, output, owner)) continue;
    for (const [update, field] of updates) {
      const update_mask =
          (relation.bits[field] >>>
            (relation.width_bits === 16 ? output.slot * 8 : 0)) &
          255,
        mask = update_mask & use.mask;
      if (mask === 0) continue;
      allocation?.reserve(1024, "state-bit-use-clue");
      result.push({
        context: owner.context,
        entry,
        outputs: [output],
        kind: "bit-update-and-test",
        basis: "static-derivation",
        status: "unverified-game-meaning",
        relation,
        condition,
        write: use.write,
        read: use.read,
        update,
        update_mask,
        tested_mask: use.mask,
        mask,
        source_refs: gameplayReferences(
          allocation,
          "state-bit-use-proof",
          relation.source_refs,
          condition.source_refs,
          use.flow.source_refs,
          use.source_refs,
        ),
        limits: [
          "只在原更新公式域内组合保存位关系与该写版本的后续固定掩码测试；不证明该位曾实际改变或能改变出口。",
          "测试路径、调用者候选结果与游戏用途各自保留原资格；不据此命名状态标志或声明必要、充分条件。",
        ],
      });
    }
  }
  return result;
}

/** Relate certified saved bit behavior to an independently certified later fixed-mask read test. */
export function gameplayStateBitUseClues(
  owner: GameplayStateUseOwner,
): readonly GameplayStateBitUseClue[] {
  const { query, entry, allocation } = owner,
    source = query.index.source,
    qualification = query.index.value_qualification;
  allocation?.reserve(512, "state-bit-use-clues");
  const result: GameplayStateBitUseClue[] = [];
  if (
    source === undefined ||
    source !== query.clues.source ||
    qualification === undefined ||
    qualification !== query.clues.value_provenance?.qualification ||
    !gameplayValueSourceQualificationMatches(source, qualification)
  )
    return result;
  for (const condition of entry.conditions) {
    if (
      query.index.rules.get(condition.rule.edge_ref) !== condition.rule ||
      !query.scope.has(condition.rule.branch.id)
    )
      continue;
    for (const use of conditionUses(condition, owner))
      for (const clue of useClues(condition, use, owner)) result.push(clue);
  }
  return result;
}
