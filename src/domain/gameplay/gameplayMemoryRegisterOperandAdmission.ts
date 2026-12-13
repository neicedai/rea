import type { GameplayNode } from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type {
  GameplayMemoryRegisterOperand,
  GameplayValueNode,
  GameplayValueProvenance,
} from "./gameplayValueProvenance.js";

type Index = {
  points: ReadonlyMap<string, GameplayNode>;
  nodes: ReadonlyMap<string, GameplayValueNode>;
  nes: boolean;
};
function validateSources(operand: GameplayMemoryRegisterOperand, index: Index) {
  const owner = index.points.get(operand.point_id)!;
  for (const source of operand.sources) {
    const node = index.nodes.get(source.node_id);
    if (
      node === undefined ||
      node.point_id !== operand.point_id ||
      node.width_bits !== 8 ||
      source.byte_position !== 0 ||
      (node.kind !== "transport" && node.kind !== "unknown") ||
      !node.source_refs.includes(
        `${owner.point.analysis_ref}/${index.nes ? "cpu_after" : "facts"}`,
      )
    )
      throw new TypeError(
        `Inconsistent original memory register byte ${source.node_id}`,
      );
  }
}

function validateOperand(
  operand: GameplayMemoryRegisterOperand,
  index: Index,
  allocation: GameplayAllocation | undefined,
) {
  const owner = index.points.get(operand.point_id),
    point = owner?.point;
  allocation?.reserve(
    512 + (point?.analysis_ref.length ?? 0) * 8,
    "gameplay-memory-register-operand-owner",
  );
  if (
    owner === undefined ||
    point?.kind !== "instruction" ||
    !operandOwnerMatches(operand, owner, index.nes) ||
    owner.accesses.some((access) => access.purpose !== "data") ||
    point.instruction_ref === null ||
    !operand.source_refs.includes(point.instruction_ref) ||
    !operand.source_refs.includes(point.context_ref) ||
    !operand.source_refs.includes(
      `${point.analysis_ref}/${index.nes ? "cpu_after" : "facts"}`,
    )
  )
    throw new TypeError(
      `Inconsistent original memory register operand ${operand.point_id}`,
    );
  validateSources(operand, index);
}
function operandOwnerMatches(
  operand: GameplayMemoryRegisterOperand,
  owner: GameplayNode,
  nes: boolean,
) {
  if (nes && (owner.point.mnemonic !== "BIT" || operand.width_bits !== 8))
    return false;
  if (!nes && !["TSB", "TRB", "BIT"].includes(owner.point.mnemonic ?? ""))
    return false;
  return (
    owner.width_bits === operand.width_bits ||
    (owner.point.mnemonic === "BIT" &&
      !nes &&
      owner.width_bits === null &&
      owner.accesses.length === 0 &&
      owner.point.file_offsets.length === 1 + operand.width_bits / 8)
  );
}

/** Consumed register bytes have their own instruction owner, independent of memory writes. */
export function admitGameplayMemoryRegisterOperands(
  value: GameplayValueProvenance,
  index: Index,
  allocation?: GameplayAllocation,
): void {
  const operands = value.memory_register_operands;
  if (operands === undefined || operands.length === 0) return;
  allocation?.reserve(
    256 + operands.length * 192,
    "gameplay-memory-register-operand-index",
  );
  const points = new Set<string>();
  for (const operand of operands) {
    if (points.has(operand.point_id))
      throw new TypeError(
        `Duplicate original memory register operand ${operand.point_id}`,
      );
    points.add(operand.point_id);
    validateOperand(operand, index, allocation);
  }
}
