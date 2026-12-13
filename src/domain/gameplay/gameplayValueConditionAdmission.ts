import type {
  GameplayNode,
  GameplaySource,
  GameplayTransfer,
} from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { validateGameplayRegisterResultCondition } from "./gameplayRegisterResultAdmission.js";
import { validateGameplayMemoryTestCondition } from "./gameplayMemoryTestAdmission.js";
import {
  gameplayValueOperationFlag,
  type GameplayValueFlagOperation,
  type GameplayValueCondition,
  type GameplayValueNode,
  type GameplayValueProvenance,
  type GameplayValueComparison,
  type GameplayValueRegisterResult,
  type GameplayValueMemoryTest,
} from "./gameplayValueProvenance.js";

const key = (point: string, flag: string) => `${point}:${flag}`;
const owns = (refs: readonly string[], point: GameplayNode["point"]) =>
  refs.some(
    (ref) =>
      ref === point.analysis_ref ||
      ref === point.instruction_ref ||
      ref.startsWith(`${point.analysis_ref}/`),
  );

function arithmeticPredicate(
  transfer: GameplayTransfer,
  node: Extract<GameplayValueNode, { kind: "arithmetic" }>,
  flag: GameplayValueCondition["flag"],
) {
  const condition = transfer.condition!,
    value = condition.predicate;
  // Existing arithmetic NZ predicates retain their original qualifications.
  if (flag !== "c" && flag !== "v")
    return value?.kind !== "arithmetic-flag" && value?.kind !== "shift-carry";
  return (
    value?.kind === "arithmetic-flag" &&
    value.operator === node.operator &&
    value.width_bits === node.width_bits &&
    value.flag === flag &&
    value.is_set === condition.value
  );
}
function operationPredicate(
  transfer: GameplayTransfer,
  node: GameplayValueFlagOperation,
  flag: GameplayValueCondition["flag"],
) {
  const condition = transfer.condition!,
    value = condition.predicate;
  if (node.kind === "arithmetic")
    return arithmeticPredicate(transfer, node, flag);
  if (flag === "c")
    return (
      node.kind === "unary" &&
      value?.kind === "shift-carry" &&
      value.operator === node.operator &&
      value.width_bits === node.width_bits &&
      value.is_set === condition.value
    );
  if (flag === "z")
    return (
      value?.kind === "zero-test" &&
      value.operation_width_bits === node.width_bits &&
      value.width_bits === node.width_bits &&
      value.equals_zero === condition.value
    );
  return (
    flag === "n" &&
    value?.kind === "bit-test" &&
    value.expression === "result" &&
    value.width_bits === node.width_bits &&
    value.bit_index === node.width_bits - 1 &&
    value.is_set === condition.value
  );
}
function predicate(
  transfer: GameplayTransfer,
  node: GameplayValueFlagOperation,
  flag: GameplayValueCondition["flag"],
) {
  const value = transfer.condition!.predicate;
  if (
    (value?.kind === "zero-test" && value.expression === "masked-operand") ||
    !operationPredicate(transfer, node, flag)
  )
    throw new TypeError(
      `Inconsistent original ${node.kind === "arithmetic" ? "arithmetic flag" : "operation flag"} predicate ${transfer.from}`,
    );
}
function sameComparisonOperand(
  comparison: GameplayValueComparison,
  operand: Extract<
    NonNullable<GameplayTransfer["condition"]>["predicate"],
    { kind: "comparison" }
  >["operand"],
) {
  let mask = 0,
    value = 0;
  for (const [position, fact] of comparison.operand.entries()) {
    const known = fact.value === null ? (fact.bits?.known_mask ?? 0) : 255,
      byte = fact.value ?? fact.bits?.value ?? 0;
    mask |= known << (position * 8);
    value |= (byte & known) << (position * 8);
  }
  return operand === null
    ? mask === 0
    : operand.known_mask === mask && (operand.value & mask) === value;
}
function comparisonPredicate(
  transfer: GameplayTransfer,
  comparison: GameplayValueComparison,
) {
  const condition = transfer.condition!,
    value = condition.predicate,
    flag = condition.flag,
    expected =
      flag === "c"
        ? condition.value
          ? "unsigned-ge"
          : "unsigned-lt"
        : condition.value
          ? "eq"
          : "ne";
  const valid =
    value?.width_bits === comparison.width_bits &&
    "operand" in value &&
    sameComparisonOperand(comparison, value.operand) &&
    (flag === "n"
      ? value.kind === "wrapped-subtraction-sign" &&
        value.is_set === condition.value
      : (flag === "c" || flag === "z") &&
        value.kind === "comparison" &&
        value.operator === expected);
  if (!valid)
    throw new TypeError(
      `Inconsistent original comparison predicate ${transfer.from}`,
    );
}
function nativeOutcome(
  transfer: GameplayTransfer,
  actual: boolean | null,
  label: string,
) {
  const condition = transfer.condition!;
  if (
    transfer.admission === "followed" &&
    actual !== null &&
    actual !== condition.value
  )
    throw new TypeError(
      `Conflicting original ${label} outcome ${transfer.from}`,
    );
}
function branchIndex(source: GameplaySource, allocation?: GameplayAllocation) {
  allocation?.reserve(
    512 + source.transfers.length * 192,
    "gameplay-value-branch-index",
  );
  const result = new Map<string, GameplayTransfer[]>();
  for (const transfer of source.transfers) {
    if (
      transfer.condition === null ||
      (transfer.kind !== "branch-taken" && transfer.kind !== "branch-not-taken")
    )
      continue;
    const id = key(transfer.from, transfer.condition.flag);
    let entries = result.get(id);
    if (entries === undefined) {
      allocation?.reserve(128 + id.length * 2, "gameplay-value-branch-group");
      entries = [];
      result.set(id, entries);
    }
    allocation?.reserve(64, "gameplay-value-branch-entry");
    entries.push(transfer);
  }
  return result;
}
function flagOperation(node: GameplayValueNode | undefined) {
  return node?.kind === "arithmetic" ||
    node?.kind === "logical" ||
    node?.kind === "unary"
    ? node
    : undefined;
}
function validateRoot(
  root: Exclude<
    GameplayValueCondition,
    { register_result_id: string } | { memory_test_id: string }
  >,
  query: {
    points: ReadonlyMap<string, GameplayNode>;
    nodes: ReadonlyMap<string, GameplayValueNode>;
    comparisons: ReadonlyMap<string, GameplayValueComparison>;
    branches: ReadonlyMap<string, readonly GameplayTransfer[]>;
  },
) {
  const branch = query.points.get(root.point_id),
    node =
      "operation_id" in root
        ? flagOperation(query.nodes.get(root.operation_id))
        : query.comparisons.get(root.comparison_id),
    owner = node === undefined ? undefined : query.points.get(node.point_id),
    transfers = query.branches.get(key(root.point_id, root.flag));
  if (
    branch?.point.kind !== "instruction" ||
    node === undefined ||
    owner === undefined ||
    node.flags_after === undefined ||
    transfers === undefined ||
    !owns(root.source_refs, branch.point) ||
    !root.source_refs.includes(flagFact(node, root.flag)?.source_ref ?? "")
  )
    throw new TypeError(
      `Inconsistent original flag condition ${root.point_id}`,
    );
  for (const transfer of transfers) {
    const operation = "kind" in node,
      label = operation
        ? node.kind === "arithmetic"
          ? "arithmetic flag"
          : "operation flag"
        : "comparison";
    if (
      !transfer.condition!.producer_refs.some(
        (ref) =>
          ref === owner.point.instruction_ref ||
          ref === owner.point.analysis_ref,
      )
    )
      throw new TypeError(
        `Inconsistent original ${label} owner ${root.point_id}`,
      );
    if (operation) predicate(transfer, node, root.flag);
    else comparisonPredicate(transfer, node);
    nativeOutcome(transfer, flagFact(node, root.flag)!.value, label);
  }
}
function flagFact(
  node: GameplayValueFlagOperation | GameplayValueComparison,
  flag: GameplayValueCondition["flag"],
) {
  return "kind" in node
    ? gameplayValueOperationFlag(node, flag)
    : flag === "v"
      ? undefined
      : node.flags_after[flag];
}

/** Validate explicit use roots; evidence references never discover a different producer. */
export function admitGameplayValueConditions(
  source: GameplaySource,
  value: GameplayValueProvenance,
  indices: {
    points: ReadonlyMap<string, GameplayNode>;
    nodes: ReadonlyMap<string, GameplayValueNode>;
    comparisons: ReadonlyMap<string, GameplayValueComparison>;
    registerResults: ReadonlyMap<string, GameplayValueRegisterResult>;
    memoryTests: ReadonlyMap<string, GameplayValueMemoryTest>;
  },
  allocation?: GameplayAllocation,
) {
  if (value.conditions === undefined) return;
  allocation?.reserve(
    512 + value.conditions.length * 192,
    "gameplay-value-condition-index",
  );
  const branches = branchIndex(source, allocation),
    seen = new Set<string>();
  for (const root of value.conditions) {
    const id = key(root.point_id, root.flag);
    if (seen.has(id))
      throw new TypeError(`Duplicate original flag condition ${root.point_id}`);
    if ("memory_test_id" in root)
      validateGameplayMemoryTestCondition(
        root,
        { ...indices, branches },
        allocation,
      );
    else if ("register_result_id" in root)
      validateGameplayRegisterResultCondition(root, { ...indices, branches });
    else validateRoot(root, { ...indices, branches });
    seen.add(id);
  }
}
