import type { GameplayAllocation } from "./gameplayAllocation.js";
import type {
  GameplayAddressSelection,
  GameplayAddressSelectionIndex,
} from "./gameplayValueProvenance.js";

/** A shared read-only index view preserves the original direct wire shape. */
export function gameplayAddressSelectionIndex(
  selection: GameplayAddressSelection,
  allocation?: GameplayAllocation,
): GameplayAddressSelectionIndex | null {
  if (selection.addressing_mode === "indirect") return selection.index;
  allocation?.reserve(256, "gameplay-address-index-view");
  const shared = {
    stage: "data-address" as const,
    register: selection.index_register,
  };
  return selection.index_width_bits === 8
    ? {
        ...shared,
        width_bits: 8,
        sources: selection.sources,
        before: selection.before,
      }
    : {
        ...shared,
        width_bits: 16,
        sources: selection.sources,
        before: selection.before,
      };
}

/** Address inputs stay separate from the fetched value's numeric operands. */
export function gameplayAddressSelectionIndexSources(
  selection: GameplayAddressSelection,
) {
  return selection.addressing_mode === "indirect"
    ? (selection.index?.sources ?? [])
    : selection.sources;
}
