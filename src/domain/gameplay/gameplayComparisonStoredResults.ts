import { gameplayReferences } from "./gameplayAllocation.js";
import type { GameplayComparisonStoredResult } from "./gameplayComparisonStoredResult.js";
import type {
  GameplayStoredResultIndex,
  StoredResultBinding,
  StoredValuePath,
} from "./gameplayStoredResultIndex.js";
import type { GameplayValueComparison } from "./gameplayValueProvenance.js";

type Seed = {
  comparison: GameplayValueComparison;
  role: "lhs" | "rhs";
  position: 0 | 1;
  path: StoredValuePath;
};

function record(
  stored: StoredResultBinding,
  seed: Seed,
  history: NonNullable<
    ReturnType<GameplayStoredResultIndex["order"]["between"]>
  >,
  index: GameplayStoredResultIndex,
): GameplayComparisonStoredResult {
  const { allocation, paths, nes } = index,
    { comparison } = seed;
  allocation?.reserve(2048, "stored-result-certificate");
  return {
    comparison_id: comparison.id,
    comparison_point_id: comparison.point_id,
    role: seed.role,
    operand_byte_position: seed.position,
    operand_source: seed.path.source,
    effect_point_id: stored.effect.point.id,
    write_ref: stored.write.write_ref,
    write_byte_position: stored.write.byte_position,
    stored_source: stored.path.source,
    shared_source: seed.path.shared,
    operand_path: paths.materialize(seed.path),
    store_path: paths.materialize(stored.path),
    history: {
      point_ids: history.point_ids,
      transfer_refs: history.transfer_refs,
    },
    qualification: nes
      ? "conditional-trace-register-value"
      : "local-discovery-register-value",
    order_qualification: nes
      ? "conditional-trace-path-order"
      : "local-discovery-path-order",
    source_refs: gameplayReferences(
      allocation,
      "stored-result-proof",
      comparison.source_refs,
      stored.store.source_refs,
      stored.effect.source_refs,
      [stored.write.write_ref],
      paths.references(seed.path),
      paths.references(stored.path),
      history.source_refs,
    ),
  };
}

function collectComparison(
  comparison: GameplayValueComparison,
  index: GameplayStoredResultIndex,
): GameplayComparisonStoredResult[] {
  const { paths, stores, order, allocation } = index,
    result: GameplayComparisonStoredResult[] = [];
  if ((comparison.model === "nes-2a03") !== index.nes) return result;
  for (const role of ["lhs", "rhs"] as const)
    for (const [position, operand] of (role === "lhs"
      ? comparison.left
      : comparison.right
    ).entries()) {
      const path = paths.identity(operand);
      if (path === null || position >= comparison.width_bits / 8) continue;
      for (const stored of stores.get(paths.key(path.shared)) ?? []) {
        const history = order.between(
          stored.store.point_id,
          comparison.point_id,
        );
        if (history === null) continue;
        allocation?.reserve(128, "stored-result-operand-binding");
        result.push(
          record(
            stored,
            { comparison, role, position: position === 0 ? 0 : 1, path },
            history,
            index,
          ),
        );
      }
    }
  return result;
}

/** Emit identity-only packets from the unique shared stored-result normalization. */
export function gameplayComparisonStoredResults(
  index: GameplayStoredResultIndex,
): GameplayComparisonStoredResult[] {
  const { allocation } = index;
  allocation?.reserve(128, "stored-result-output-entry");
  const result: GameplayComparisonStoredResult[] = [];
  for (const comparison of index.comparisons) {
    allocation?.reserve(128, "stored-result-comparison-context");
    for (const packet of collectComparison(comparison, index)) {
      allocation?.reserve(64, "stored-result-output-entry");
      result.push(packet);
    }
  }
  return result;
}
