import type {
  GameplayAccess,
  GameplayEffect,
  GameplayNode,
  GameplaySource,
} from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { admitGameplayValueComparisons } from "./gameplayValueComparisonAdmission.js";
import { admitGameplayAddressSelections } from "./gameplayAddressSelectionAdmission.js";
import { admitGameplayValueConditions } from "./gameplayValueConditionAdmission.js";
import { validateGameplayValueFlags } from "./gameplayValueFlagAdmission.js";
import { admitGameplayRegisterResults } from "./gameplayRegisterResultAdmission.js";
import { admitGameplayMemoryRegisterOperands } from "./gameplayMemoryRegisterOperandAdmission.js";
import { admitGameplayMemoryTests } from "./gameplayMemoryTestAdmission.js";
import { gameplayAddressSelectionIndexSources } from "./gameplayAddressSelectionIndex.js";
import { admitGameplayPointerFields } from "./gameplayPointerSelectionAdmission.js";
import { validateGameplayValueDependencies } from "./gameplayValueDependencies.js";
import {
  gameplayValueNodeInputs,
  gameplayValueStoreMnemonic,
  gameplayValueProvenanceSchema,
  type GameplayValueNode,
  type GameplayValueProvenance,
  type GameplayValueStore,
  type GameplayValueComparison,
  type GameplayAddressSelection,
  type GameplayValueRegisterResult,
  type GameplayValueCondition,
  type GameplayMemoryRegisterOperand,
  type GameplayValueMemoryTest,
} from "./gameplayValueProvenance.js";

type Index = {
  points: ReadonlyMap<string, GameplayNode>;
  accesses: ReadonlyMap<string, GameplayAccess>;
  nodes: ReadonlyMap<string, GameplayValueNode>;
  changes: ReadonlyMap<string, GameplayEffect>;
  nes: boolean;
  allocation: GameplayAllocation | undefined;
};
function admit(
  source: GameplayValueProvenance,
  allocation?: GameplayAllocation,
) {
  allocation?.reserve(
    1024 +
      source.nodes.length * 4096 +
      source.stores.length * 1536 +
      (source.comparisons?.length ?? 0) * 4096 +
      (source.register_results?.length ?? 0) * 4096 +
      (source.memory_register_operands?.length ?? 0) * 2048 +
      (source.memory_tests?.length ?? 0) * 2048 +
      (source.address_selections?.length ?? 0) * 4096 +
      (source.conditions?.length ?? 0) * 1024,
    "gameplay-value-admission",
  );
  admitAddressFields(source.address_selections, allocation);
  admitRegisterFields(source.register_results, allocation);
  admitMemoryRegisterFields(source.memory_register_operands, allocation);
  admitMemoryTestFields(source.memory_tests, allocation);
  admitReferences(referencedRecords(source), allocation);
  admitFlags(
    [
      ...source.nodes,
      ...(source.comparisons ?? []),
      ...(source.register_results ?? []),
      ...(source.memory_tests ?? []),
    ],
    allocation,
  );
}
function* referencedRecords(source: GameplayValueProvenance) {
  yield* source.nodes;
  yield* source.stores;
  yield* source.comparisons ?? [];
  yield* source.register_results ?? [];
  yield* source.memory_register_operands ?? [];
  yield* source.memory_tests ?? [];
  yield* source.conditions ?? [];
  yield* source.address_selections ?? [];
}
function admitMemoryTestFields(
  tests: readonly GameplayValueMemoryTest[] | undefined,
  allocation?: GameplayAllocation,
) {
  for (const test of tests ?? [])
    for (const read of "operand_reads" in test ? test.operand_reads : [])
      allocation?.reserve(
        256 + read.read_ref.length * 4,
        "gameplay-memory-test-read",
      );
  for (const test of tests ?? [])
    if ("operand_sources" in test)
      for (const source of test.operand_sources)
        allocation?.reserve(
          256 + source.node_id.length * 4,
          "gameplay-memory-test-source",
        );
}
function admitMemoryRegisterFields(
  operands: readonly GameplayMemoryRegisterOperand[] | undefined,
  allocation?: GameplayAllocation,
) {
  for (const operand of operands ?? [])
    for (const input of operand.sources)
      allocation?.reserve(
        256 + input.node_id.length * 4,
        "gameplay-memory-register-operand-source",
      );
}
function admitRegisterFields(
  results: readonly GameplayValueRegisterResult[] | undefined,
  allocation?: GameplayAllocation,
) {
  for (const result of results ?? [])
    for (const input of result.sources)
      if (input !== null)
        allocation?.reserve(
          256 + input.node_id.length * 4,
          "gameplay-register-result-source",
        );
}
function admitReferences(
  items: Iterable<
    | GameplayValueNode
    | GameplayValueStore
    | GameplayValueComparison
    | GameplayValueCondition
    | GameplayAddressSelection
    | GameplayValueRegisterResult
    | GameplayMemoryRegisterOperand
    | GameplayValueMemoryTest
  >,
  allocation?: GameplayAllocation,
) {
  for (const item of items) {
    allocation?.reserve(
      512 +
        item.source_refs.length * 192 +
        item.point_id.length * 4 +
        ("id" in item ? item.id.length * 4 : 0) +
        ("operation_id" in item ? item.operation_id.length * 4 : 0) +
        ("comparison_id" in item ? item.comparison_id.length * 4 : 0) +
        ("register_result_id" in item
          ? item.register_result_id.length * 4
          : 0) +
        ("memory_test_id" in item ? item.memory_test_id.length * 4 : 0),
      "gameplay-value-admission-proof",
    );
    for (const ref of item.source_refs)
      allocation?.reserve(ref.length * 4, "gameplay-value-admission-reference");
  }
}
function admitAddressFields(
  selections: readonly GameplayAddressSelection[] | undefined,
  allocation?: GameplayAllocation,
) {
  for (const selection of selections ?? []) {
    if (selection.addressing_mode === "indirect")
      admitGameplayPointerFields(selection, allocation);
    for (const source of gameplayAddressSelectionIndexSources(selection))
      if (source !== null)
        allocation?.reserve(
          256 + source.node_id.length * 4,
          "gameplay-address-selection-source",
        );
    for (const read of selection.reads)
      allocation?.reserve(
        256 + read.read_ref.length * 4,
        "gameplay-address-selection-read",
      );
  }
}
function admitFlags(
  nodes: Iterable<
    | GameplayValueNode
    | GameplayValueComparison
    | GameplayValueRegisterResult
    | GameplayValueMemoryTest
  >,
  allocation?: GameplayAllocation,
) {
  for (const node of nodes) {
    if (!("flags_after" in node) || node.flags_after === undefined) continue;
    allocation?.reserve(1024, "gameplay-value-native-flags");
    for (const fact of Object.values(node.flags_after))
      allocation?.reserve(
        128 + fact.source_ref.length * 4,
        "gameplay-value-native-flag-reference",
      );
  }
}
function sourceIndices(
  source: GameplaySource,
  allocation?: GameplayAllocation,
) {
  allocation?.reserve(
    512 + source.nodes.length * 192,
    "gameplay-value-source-point-index",
  );
  const points = new Map<string, GameplayNode>(),
    accesses = new Map<string, GameplayAccess>();
  for (const node of source.nodes) {
    points.set(node.point.id, node);
    allocation?.reserve(
      node.accesses.length * 192,
      "gameplay-value-source-access-index",
    );
    for (const access of node.accesses) accesses.set(access.source_ref, access);
  }
  return { points, accesses };
}
function ownsPoint(
  refs: readonly string[],
  point: GameplayNode["point"],
): boolean {
  return refs.some(
    (ref) =>
      ref === point.analysis_ref ||
      ref.startsWith(`${point.analysis_ref}/`) ||
      ref === point.instruction_ref,
  );
}
function validateOperation(
  node: Extract<
    GameplayValueNode,
    { kind: "arithmetic" | "logical" | "unary" }
  >,
  owner: GameplayNode,
  nes: boolean,
) {
  // A point's memory width may be absent for an immediate register operation.
  if (
    owner.point.mnemonic !== node.operator ||
    (owner.width_bits !== null && owner.width_bits !== node.width_bits)
  )
    throw new TypeError(`Inconsistent original value operation ${node.id}`);
  if (
    (nes && node.width_bits !== 8) ||
    ((node.kind === "arithmetic" || node.kind === "unary") &&
      (node.model === "nes-2a03") !== nes)
  )
    throw new TypeError(`Inconsistent original value operation ${node.id}`);
  if (node.kind === "unary") validateUnary(node, owner, nes);
  validateGameplayValueFlags(node, owner, nes);
}
function validateUnary(
  node: Extract<GameplayValueNode, { kind: "unary" }>,
  owner: GameplayNode,
  nes: boolean,
) {
  const register =
    node.operator === "INX" || node.operator === "DEX"
      ? "x"
      : node.operator === "INY" || node.operator === "DEY"
        ? "y"
        : "a";
  if (
    node.register !== register ||
    owner.point.file_offsets.length !== 1 ||
    (nes && (node.operator === "INC" || node.operator === "DEC")) ||
    (node.operator !== "ROL" &&
      node.operator !== "ROR" &&
      node.carry_in !== null) ||
    owner.accesses.some((access) => access.purpose === "data")
  )
    throw new TypeError(
      `Inconsistent original register unary operation ${node.id}`,
    );
}
function validateNode(node: GameplayValueNode, index: Index) {
  const owner = index.points.get(node.point_id),
    point = owner?.point;
  if (
    owner === undefined ||
    point?.kind !== "instruction" ||
    !ownsPoint(node.source_refs, point)
  )
    throw new TypeError(`Inconsistent original value node ${node.id}`);
  if (node.kind === "read") {
    const read = index.accesses.get(node.read_ref);
    if (
      read?.kind !== "read" ||
      read.purpose !== "data" ||
      read.point_id !== node.point_id ||
      (read.value !== null && read.value > 255) ||
      !node.source_refs.includes(node.read_ref)
    )
      throw new TypeError(`Inconsistent original value read ${node.read_ref}`);
  } else if (
    node.kind === "arithmetic" ||
    node.kind === "logical" ||
    node.kind === "unary"
  )
    validateOperation(node, owner, index.nes);
}
function validateOperands(index: Index) {
  for (const node of index.nodes.values())
    for (const input of gameplayValueNodeInputs(node)) {
      const parent = index.nodes.get(input.node_id);
      if (parent === undefined || input.byte_position >= parent.width_bits / 8)
        throw new TypeError(`Missing original value operand ${input.node_id}`);
    }
}
function validateBinding(
  store: GameplayValueStore,
  write: GameplayValueStore["writes"][number],
  index: Index,
  prior: { bound: ReadonlySet<string>; position: number },
) {
  const access = index.accesses.get(write.write_ref),
    fact = index.changes
      .get(store.point_id)!
      .write_facts.find((item) => item.write_ref === write.write_ref),
    parent = index.nodes.get(write.source.node_id);
  if (
    prior.bound.has(write.write_ref) ||
    write.byte_position <= prior.position ||
    access?.kind !== "write" ||
    access.purpose !== "data" ||
    access.point_id !== store.point_id
  )
    throw new TypeError(
      `Inconsistent original value binding ${write.write_ref}`,
    );
  if (
    fact?.phase !== "store" ||
    fact.certainty !== "definite" ||
    fact.byte_position !== write.byte_position ||
    parent === undefined ||
    write.source.byte_position >= parent.width_bits / 8 ||
    !store.source_refs.includes(write.write_ref)
  )
    throw new TypeError(
      `Inconsistent original value binding ${write.write_ref}`,
    );
  if ("source_kind" in store) validateLiteralBinding(store, write, index);
}
function literalAccessConsistent(access: GameplayAccess | undefined): boolean {
  return (
    access !== undefined &&
    (access.value === null || access.value === 0) &&
    (access.bits === null || (access.bits.value & access.bits.known_mask) === 0)
  );
}
function validateLiteralBinding(
  store: GameplayValueStore,
  write: GameplayValueStore["writes"][number],
  index: Index,
) {
  index.allocation?.reserve(
    256 + write.write_ref.length * 2,
    "gameplay-literal-store-proof",
  );
  const parent = index.nodes.get(write.source.node_id),
    proof = `${write.write_ref}/source`,
    effect = index.changes.get(store.point_id),
    access = index.accesses.get(write.write_ref);
  if (
    index.nes ||
    parent?.kind !== "constant" ||
    parent.value !== 0 ||
    parent.point_id !== store.point_id ||
    !literalAccessConsistent(access) ||
    write.source.byte_position !== 0 ||
    store.writes.some(
      (other) =>
        other !== write && other.source.node_id === write.source.node_id,
    ) ||
    !parent.source_refs.includes(proof) ||
    !store.source_refs.includes(proof) ||
    (write.byte_position === 1 && effect?.width_bits !== 16)
  )
    throw new TypeError(
      `Inconsistent original literal store ${write.write_ref}`,
    );
}
function validateStores(value: GameplayValueProvenance, index: Index) {
  const bound = new Set<string>(),
    stores = new Set<string>();
  for (const store of value.stores) {
    const effect = index.changes.get(store.point_id),
      point = index.points.get(store.point_id)?.point;
    if (
      stores.has(store.point_id) ||
      effect?.operation !== "store" ||
      point?.mnemonic !== gameplayValueStoreMnemonic(store) ||
      !ownsPoint(store.source_refs, point)
    )
      throw new TypeError(
        `Inconsistent original value store ${store.point_id}`,
      );
    stores.add(store.point_id);
    let previous = -1;
    for (const write of store.writes) {
      validateBinding(store, write, index, { bound, position: previous });
      bound.add(write.write_ref);
      previous = write.byte_position;
    }
  }
}
/** Normalize once at the source boundary; RAM effects and value dependencies keep separate owners. */
export function admitGameplayValueProvenance(
  source: GameplaySource,
  changes: ReadonlyMap<string, GameplayEffect>,
  allocation?: GameplayAllocation,
): GameplayValueProvenance | undefined {
  const raw = source.value_provenance;
  if (raw === undefined) return undefined;
  admit(raw, allocation);
  const parsed = gameplayValueProvenanceSchema.safeParse(raw);
  if (!parsed.success)
    throw new TypeError("Invalid gameplay register-value provenance");
  const value = parsed.data,
    snes =
      source.operation === "discover_snes_code" && source.platform === "snes",
    nes = source.operation === "trace_nes_code" && source.platform === "nes";
  if (
    (value.qualification === "local-discovery-register-value" && !snes) ||
    (value.qualification === "conditional-trace-register-value" && !nes)
  )
    throw new TypeError(
      "Register-value provenance requires its qualified source operation",
    );
  allocation?.reserve(
    512 + value.nodes.length * 192,
    "gameplay-value-node-index",
  );
  const { points, accesses } = sourceIndices(source, allocation),
    nodes = new Map<string, GameplayValueNode>(),
    index = { points, accesses, nodes, changes, nes, allocation };
  for (const node of value.nodes) {
    if (nodes.has(node.id))
      throw new TypeError(`Inconsistent original value node ${node.id}`);
    validateNode(node, index);
    nodes.set(node.id, node);
  }
  validateOperands(index);
  const selections = admitGameplayAddressSelections(
    source,
    value,
    index,
    allocation,
  );
  const comparisons = admitGameplayValueComparisons(value, index, allocation);
  const registerResults = admitGameplayRegisterResults(
    value,
    index,
    allocation,
  );
  validateStores(value, index);
  admitGameplayMemoryRegisterOperands(value, index, allocation);
  const memoryTests = admitGameplayMemoryTests(value, index, allocation);
  admitGameplayValueConditions(
    source,
    value,
    { ...index, comparisons, registerResults, memoryTests },
    allocation,
  );
  validateGameplayValueDependencies(
    { source, value, nodes, accesses, changes, selections },
    allocation,
  );
  return value;
}
