import type {
  GameplayAccess,
  GameplayNode,
  GameplayTransfer,
} from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type {
  GameplayMemoryRegisterOperand,
  GameplayValueCondition,
  GameplayValueMemoryTest,
  GameplayValueProvenance,
  GameplayValueNode,
} from "./gameplayValueProvenance.js";

type Index = {
  points: ReadonlyMap<string, GameplayNode>;
  accesses: ReadonlyMap<string, GameplayAccess>;
  nodes: ReadonlyMap<string, GameplayValueNode>;
  nes: boolean;
};
function validateReads(test: GameplayValueMemoryTest, owner: GameplayNode) {
  if (!("operand_reads" in test)) return;
  let position = 0;
  for (const read of owner.accesses) {
    if (read.kind !== "read" || read.purpose !== "data") continue;
    const operand = test.operand_reads[position++];
    if (
      operand === undefined ||
      operand.read_ref !== read.source_ref ||
      operand.byte_position !== position - 1 ||
      read.point_id !== test.point_id ||
      !test.source_refs.includes(read.source_ref)
    )
      throw new TypeError(`Inconsistent original memory test read ${test.id}`);
  }
  if (position !== test.width_bits / 8)
    throw new TypeError(`Incomplete original memory test reads ${test.id}`);
}
function validateImmediate(
  test: GameplayValueMemoryTest,
  owner: GameplayNode,
  index: Index,
) {
  if (!("operand_sources" in test)) return;
  if (
    index.nes ||
    owner.accesses.length !== 0 ||
    owner.point.file_offsets.length !== 1 + test.width_bits / 8
  )
    throw new TypeError(`Inconsistent original immediate test ${test.id}`);
  for (const [position, source] of test.operand_sources.entries()) {
    const node = index.nodes.get(source.node_id),
      ref = `${owner.point.analysis_ref}/instruction/source_bytes/${position + 1}`;
    if (
      node?.kind !== "constant" ||
      node.width_bits !== 8 ||
      node.point_id !== test.point_id ||
      source.byte_position !== 0 ||
      !node.source_refs.includes(ref) ||
      node.source_refs.some((proof) => proof !== ref) ||
      !test.source_refs.includes(ref)
    )
      throw new TypeError(
        `Inconsistent original immediate test byte ${source.node_id}`,
      );
  }
}
function validateTest(
  test: GameplayValueMemoryTest,
  index: Index,
  operands: ReadonlyMap<string, GameplayMemoryRegisterOperand>,
  allocation: GameplayAllocation | undefined,
) {
  const owner = index.points.get(test.point_id),
    point = owner?.point,
    register = operands.get(test.point_id);
  if (owner === undefined || point?.kind !== "instruction")
    throw new TypeError(`Inconsistent original memory test ${test.id}`);
  allocation?.reserve(
    1024 + (point?.analysis_ref.length ?? 0) * 8,
    "gameplay-memory-test-owner",
  );
  if (
    !testOwnerMatches(test, owner, index.nes) ||
    owner.accesses.some((access) => access.purpose !== "data") ||
    point.instruction_ref === null ||
    !test.source_refs.includes(point.instruction_ref) ||
    !test.source_refs.includes(point.context_ref) ||
    register?.width_bits !== test.width_bits ||
    register.source_refs.some((ref) => !test.source_refs.includes(ref))
  )
    throw new TypeError(`Inconsistent original memory test ${test.id}`);
  validateReads(test, owner);
  validateImmediate(test, owner, index);
  validateFlag(test, owner, index.nes);
}
function testOwnerMatches(
  test: GameplayValueMemoryTest,
  owner: GameplayNode,
  nes: boolean,
) {
  if (!("operator" in test))
    return (
      !nes &&
      (owner.point.mnemonic === "TSB" || owner.point.mnemonic === "TRB") &&
      owner.width_bits === test.width_bits
    );
  return (
    owner.point.mnemonic === "BIT" &&
    (!nes || test.width_bits === 8) &&
    !owner.accesses.some((access) => access.kind === "write") &&
    ("operand_sources" in test || owner.width_bits === test.width_bits)
  );
}
function validateFlag(
  test: GameplayValueMemoryTest,
  owner: GameplayNode,
  nes = false,
) {
  if (
    test.flags_after.z.source_ref !==
      `${owner.point.analysis_ref}/${nes ? "cpu_after/z" : "facts_after/condition_flags/zero"}` ||
    !test.source_refs.includes(test.flags_after.z.source_ref)
  )
    throw new TypeError(`Inconsistent original memory test flag ${test.id}`);
}

/** Tests own original inputs and Z, even if no physical RAM write was retained. */
export function admitGameplayMemoryTests(
  value: GameplayValueProvenance,
  index: Index,
  allocation?: GameplayAllocation,
): ReadonlyMap<string, GameplayValueMemoryTest> {
  const tests = new Map<string, GameplayValueMemoryTest>(),
    records = value.memory_tests ?? [];
  allocation?.reserve(256 + records.length * 256, "gameplay-memory-test-index");
  if (records.length === 0) return tests;
  allocation?.reserve(
    128 + (value.memory_register_operands?.length ?? 0) * 128,
    "gameplay-memory-test-register-index",
  );
  const points = new Set<string>(),
    operands = new Map<string, GameplayMemoryRegisterOperand>();
  for (const operand of value.memory_register_operands ?? [])
    operands.set(operand.point_id, operand);
  for (const test of records) {
    if (tests.has(test.id) || points.has(test.point_id))
      throw new TypeError(`Duplicate original memory test ${test.id}`);
    validateTest(test, index, operands, allocation);
    tests.set(test.id, test);
    points.add(test.point_id);
  }
  return tests;
}
function legacyOwner(
  refs: readonly string[],
  test: GameplayValueMemoryTest,
  owner: GameplayNode,
): boolean {
  return (
    refs.length === 0 ||
    (refs.some(
      (ref) =>
        ref === owner.point.instruction_ref || ref === owner.point.analysis_ref,
    ) &&
      refs.every(
        (ref) =>
          ref === owner.point.analysis_ref || test.source_refs.includes(ref),
      ))
  );
}

export function validateGameplayMemoryTestCondition(
  root: Extract<GameplayValueCondition, { memory_test_id: string }>,
  query: {
    points: ReadonlyMap<string, GameplayNode>;
    memoryTests: ReadonlyMap<string, GameplayValueMemoryTest>;
    branches: ReadonlyMap<string, readonly GameplayTransfer[]>;
  },
  allocation?: GameplayAllocation,
) {
  allocation?.reserve(
    1024 + (root.point_id.length + root.memory_test_id.length) * 4,
    "gameplay-memory-test-condition",
  );
  const branch = query.points.get(root.point_id),
    test = query.memoryTests.get(root.memory_test_id),
    owner = test === undefined ? undefined : query.points.get(test.point_id),
    transfers = query.branches.get(`${root.point_id}:z`);
  if (
    branch?.point.kind !== "instruction" ||
    test === undefined ||
    owner === undefined ||
    transfers === undefined ||
    branch.point.instruction_ref === null ||
    !root.source_refs.includes(branch.point.instruction_ref) ||
    test.source_refs.some((ref) => !root.source_refs.includes(ref))
  )
    throw new TypeError(
      `Inconsistent original memory test condition ${root.point_id}`,
    );
  for (const transfer of transfers) {
    const condition = transfer.condition!,
      refs = condition.producer_refs;
    if (
      !legacyOwner(refs, test, owner) ||
      (transfer.admission === "followed" &&
        test.flags_after.z.value !== null &&
        test.flags_after.z.value !== condition.value)
    )
      throw new TypeError(
        `Conflicting original memory test outcome ${root.point_id}`,
      );
  }
}
