import type { GameplayNode } from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type {
  GameplayValueComparison,
  GameplayValueNode,
  GameplayValueProvenance,
} from "./gameplayValueProvenance.js";
import { validateGameplayValueFlags } from "./gameplayValueFlagAdmission.js";

function validateComparison(
  comparison: GameplayValueComparison,
  points: ReadonlyMap<string, GameplayNode>,
  nes: boolean,
) {
  const owner = points.get(comparison.point_id),
    register =
      comparison.operator === "CMP"
        ? "a"
        : comparison.operator === "CPX"
          ? "x"
          : "y";
  if (
    owner?.point.kind !== "instruction" ||
    owner.point.mnemonic !== comparison.operator ||
    comparison.register !== register ||
    (comparison.model === "nes-2a03") !== nes ||
    (nes && comparison.width_bits !== 8) ||
    (owner.width_bits !== null && owner.width_bits !== comparison.width_bits) ||
    owner.accesses.some(
      (access) => access.kind === "write" && access.purpose === "data",
    ) ||
    !comparison.source_refs.some(
      (ref) =>
        ref === owner.point.analysis_ref ||
        ref === owner.point.instruction_ref ||
        ref.startsWith(`${owner.point.analysis_ref}/`),
    )
  )
    throw new TypeError(
      `Inconsistent original value comparison ${comparison.id}`,
    );
  validateGameplayValueFlags(comparison, owner);
}

/** Comparisons consume original bytes; they cannot be referenced as result bytes. */
export function admitGameplayValueComparisons(
  value: GameplayValueProvenance,
  index: {
    points: ReadonlyMap<string, GameplayNode>;
    nodes: ReadonlyMap<string, GameplayValueNode>;
    nes: boolean;
  },
  allocation?: GameplayAllocation,
) {
  allocation?.reserve(
    512 + (value.comparisons?.length ?? 0) * 384,
    "gameplay-value-comparison-index",
  );
  const comparisons = new Map<string, GameplayValueComparison>(),
    points = new Set<string>();
  for (const comparison of value.comparisons ?? []) {
    if (comparisons.has(comparison.id) || points.has(comparison.point_id))
      throw new TypeError(
        `Duplicate original value comparison ${comparison.id}`,
      );
    validateComparison(comparison, index.points, index.nes);
    for (const source of [...comparison.left, ...comparison.right]) {
      const node = index.nodes.get(source.node_id);
      if (node === undefined || source.byte_position >= node.width_bits / 8)
        throw new TypeError(
          `Missing original comparison operand ${source.node_id}`,
        );
    }
    comparisons.set(comparison.id, comparison);
    points.add(comparison.point_id);
  }
  return comparisons;
}
