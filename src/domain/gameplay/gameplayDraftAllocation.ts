import type {
  CartridgeGameplayReport,
  GameplaySource,
} from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

type Clues = Pick<
  CartridgeGameplayReport,
  | "memory_accesses"
  | "memory_flows"
  | "input_candidates"
  | "input_state_links"
  | "input_result_links"
  | "input_bit_links"
  | "input_pair_links"
  | "state_changes"
  | "conditional_rules"
>;

/** Admit native draft indexes and scoped inventories before their owning builder allocates them. */
export function admitGameplayDrafts(
  source: GameplaySource,
  clues: Clues,
  gameCount: number,
  allocation?: GameplayAllocation,
): void {
  if (allocation === undefined) return;
  allocation.reserve(
    2048 +
      source.nodes.length * 512 +
      source.transfers.length * 256 +
      clues.memory_accesses.length * 512 +
      clues.memory_flows.length * 256 +
      (clues.input_candidates.length +
        clues.input_state_links.length +
        clues.input_result_links.length +
        clues.input_bit_links.length +
        clues.input_pair_links.length) *
        256,
    "draft-native-indices",
  );
  for (const change of clues.state_changes)
    allocation.reserve(
      256 + change.writes.length * 256,
      "draft-native-writer-index",
    );
  for (const rule of clues.conditional_rules)
    allocation.reserve(
      256 + rule.effects.length * 128,
      "draft-native-owner-index",
    );
  for (const rule of clues.conditional_rules)
    for (const context of rule.region.call_contexts ?? [])
      allocation.reserve(
        256 + context.source_refs.length * 192,
        "draft-native-call-proof",
      );
  for (let index = 0; index < gameCount; index++)
    allocation.reserve(
      1024 +
        (source.nodes.length +
          source.transfers.length +
          source.frontier_refs.length +
          source.pending_refs.length) *
          256,
      "draft-native-scope",
    );
}
