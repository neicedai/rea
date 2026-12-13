import type { GameplaySource } from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

function admitMemoryFlagClues(
  source: GameplaySource,
  allocation: GameplayAllocation,
) {
  for (const edge of source.transfers) {
    const result = edge.condition?.memory_result;
    if (result !== undefined) {
      allocation.reserve(
        1024 + result.source_refs.length * 192,
        "gameplay-clue-memory-result",
      );
      for (const ref of result.source_refs)
        allocation.reserve(
          128 + ref.length * 4,
          "gameplay-clue-memory-result-reference",
        );
    }
  }
  for (const fact of source.state_change_facts ?? []) {
    if (fact.flags_after !== undefined) {
      allocation.reserve(1024, "gameplay-clue-memory-flags");
      for (const flag of Object.values(fact.flags_after))
        allocation.reserve(
          128 + flag.source_ref.length * 4,
          "gameplay-clue-memory-flag-reference",
        );
    }
  }
}

/** Admit each new clue projection independently of source parsing and later JSON copies. */
export function admitGameplayClues(
  source: GameplaySource,
  allocation?: GameplayAllocation,
): void {
  if (allocation === undefined) return;
  admitMemoryFlagClues(source, allocation);
  allocation.reserve(
    2048 + source.transfers.length * 2048,
    "gameplay-clue-collections",
  );
  for (const node of source.nodes)
    allocation.reserve(
      2048 + node.accesses.length * 1024 + node.input_candidates.length * 256,
      "gameplay-clue-point",
    );
  for (const edge of source.transfers) {
    allocation.reserve(
      512 + (edge.condition?.subjects.length ?? 0) * 512,
      "gameplay-clue-rule",
    );
  }
  for (const fact of source.state_change_facts ?? []) {
    const resultCopies = fact.register_inputs?.length ?? 0;
    allocation.reserve(
      1024 +
        (fact.source_refs.length +
          fact.writes.length +
          (fact.operand_reads?.length ?? 0) +
          (fact.register_inputs ?? []).reduce(
            (count, input) => count + input.source_refs.length,
            0,
          )) *
          (256 + resultCopies * 192),
      "gameplay-clue-state-fact",
    );
  }
  // Bit/pair normalizers and conditional-region corridors admit their own
  // native indices, traversals and expanded packet proof copies.
  for (const group of [
    source.input_state_links,
    source.memory_flows,
    source.input_bindings,
    source.input_layout_hypotheses,
    source.call_contexts,
  ])
    allocation.reserve(
      128 + (group?.length ?? 0) * 512,
      "gameplay-clue-source-link",
    );
  for (const context of source.call_contexts ?? [])
    allocation.reserve(
      256 + context.source_refs.length * 192,
      "gameplay-clue-call-proof",
    );
}
