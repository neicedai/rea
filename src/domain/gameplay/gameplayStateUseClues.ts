import type { GameplayAccess } from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type {
  GameplayExplanationEntry,
  GameplayExplanationEntryQuery,
} from "./gameplayExplanationEntries.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import { gameplayPhysicalWrite } from "./gameplayComparisonMemoryBindings.js";
import {
  gameplayStateStepUseClues,
  type GameplayStateStepUseClue,
} from "./gameplayStateStepUseClues.js";
import {
  gameplayStateHardwareUseClues,
  type GameplayStateHardwareUseClue,
} from "./gameplayStateHardwareUseClues.js";
import {
  gameplayStateBitUseClues,
  type GameplayStateBitUseClue,
} from "./gameplayStateBitUseClues.js";

export type GameplayStateUseOutput = {
  write: GameplayAccess;
  slot: 0 | 1 | null;
};
export type GameplayStateUseBase = {
  context: Pick<GameplayExplanationEntryQuery, "index" | "scope" | "labels">;
  entry: GameplayExplanationEntry;
  outputs: readonly GameplayStateUseOutput[];
  basis: "static-derivation" | "analyst-inference";
  status: "unverified-game-meaning";
  source_refs: readonly string[];
  limits: readonly string[];
};
export type GameplayStateUseOwner = {
  query: GameplayExplanationEntryQuery;
  context: GameplayStateUseBase["context"];
  entry: GameplayExplanationEntry;
  outputs: readonly GameplayStateUseOutput[];
  allocation: GameplayAllocation | undefined;
};
export type GameplayStateUseClue =
  | GameplayStateStepUseClue
  | GameplayStateHardwareUseClue
  | GameplayStateBitUseClue;

function originalEntry(
  entry: GameplayExplanationEntry,
  query: GameplayExplanationEntryQuery,
  allocation: GameplayAllocation | undefined,
): boolean {
  const effect = entry.event.effect;
  allocation?.reserve(128 + effect.point.id.length * 2, "state-use-effect-key");
  return (
    entry.context.index === query.index &&
    entry.context.scope === query.scope &&
    entry.context.labels === query.labels &&
    entry.change.relations === entry.event.relations &&
    entry.change.before === entry.event.before &&
    entry.change.update === entry.event.update &&
    query.behaviors.context.index === query.index &&
    query.behaviors.context.scope === query.scope &&
    query.behaviors.context.labels === query.labels &&
    query.behaviors.context.control_target_frontiers ===
      query.clues.control_target_frontiers &&
    query.clues.source !== undefined &&
    query.clues.source === query.index.source &&
    query.behaviors.events.includes(entry.event) &&
    query.index.effects.get(gameplayEffectId(effect.point.id)) === effect &&
    query.clues.state_changes.includes(effect) &&
    query.scope.has(effect.point.id)
  );
}

function sameAccess(
  left: GameplayAccess | undefined,
  right: GameplayAccess,
): boolean {
  return (
    left !== undefined &&
    left.id === right.id &&
    left.point_id === right.point_id &&
    left.source_ref === right.source_ref &&
    left.kind === right.kind &&
    left.purpose === right.purpose &&
    left.space === right.space &&
    left.address === right.address
  );
}

function outputs(
  entry: GameplayExplanationEntry,
  query: GameplayExplanationEntryQuery,
  allocation: GameplayAllocation | undefined,
): readonly GameplayStateUseOutput[] {
  const effect = entry.event.effect;
  allocation?.reserve(
    512 + entry.event.writes.length * 256,
    "state-use-output-versions",
  );
  const result: GameplayStateUseOutput[] = [],
    seen = new Set<string>();
  for (const output of entry.event.writes) {
    const write = output.write,
      canonical = query.index.accesses.get(write.source_ref);
    if (
      seen.has(write.source_ref) ||
      !effect.writes.includes(write) ||
      !sameAccess(canonical, write) ||
      write.address === null ||
      (write.space !== "nes-ram" && write.space !== "snes-wram") ||
      !query.scope.has(write.point_id) ||
      !gameplayPhysicalWrite(effect, write, output.slot)
    )
      continue;
    let facts = 0;
    for (const fact of effect.write_facts)
      if (fact.write_ref === write.source_ref) facts++;
    if (facts !== 1) continue;
    allocation?.reserve(
      128 + write.source_ref.length * 2,
      "state-use-output-identity",
    );
    seen.add(write.source_ref);
    result.push(output);
  }
  return result;
}

/** Private uses retain one original event/version; they never assign a gameplay role to a physical cell. */
export function projectGameplayStateUseClues(
  query: GameplayExplanationEntryQuery,
  entries: readonly GameplayExplanationEntry[],
): readonly GameplayStateUseClue[] {
  const allocation = query.allocation ?? query.labels.allocation;
  allocation?.reserve(512 + entries.length * 128, "state-use-clues");
  const result: GameplayStateUseClue[] = [],
    seen = new Set<GameplayExplanationEntry>();
  for (const entry of entries) {
    if (seen.has(entry) || !originalEntry(entry, query, allocation)) continue;
    allocation?.reserve(384, "state-use-entry-owner");
    seen.add(entry);
    const selected = outputs(entry, query, allocation);
    if (selected.length === 0) continue;
    const owner: GameplayStateUseOwner = {
      query,
      entry,
      outputs: selected,
      allocation,
      context: { index: query.index, scope: query.scope, labels: query.labels },
    };
    for (const clue of gameplayStateStepUseClues(owner)) result.push(clue);
    for (const clue of gameplayStateHardwareUseClues(owner)) result.push(clue);
    for (const clue of gameplayStateBitUseClues(owner)) result.push(clue);
  }
  return result;
}
