import type { GameplayStateBehaviorEvent } from "./gameplayStateBehaviors.js";
import type { GameplayExplanationEntryQuery } from "./gameplayExplanationEntries.js";
import {
  gameplayHardwareUseSourceMatches,
  type GameplayHardwareUse,
} from "./gameplayHardwareUses.js";

/** Keep the exact write version and the later consumer in the same selected scope. */
export function gameplayHardwareUsesForEvent(
  event: GameplayStateBehaviorEvent,
  query: GameplayExplanationEntryQuery,
): readonly GameplayHardwareUse[] {
  const uses = query.clues.hardware_uses;
  if (
    uses === undefined ||
    uses !== query.index.hardware_uses ||
    query.clues.source !== query.index.source ||
    query.index.source === undefined ||
    !query.scope.has(event.effect.point.id)
  )
    return [];
  const candidates =
    query.index.hardware_use_writers?.get(event.effect.point.id) ?? [];
  query.allocation?.reserve(
    256 + candidates.length * 128,
    "hardware-use-event-view",
  );
  const result: GameplayHardwareUse[] = [];
  for (const use of candidates) {
    const writer = use.source_writer;
    if (
      writer === null ||
      use.context === null ||
      !gameplayHardwareUseSourceMatches(query.index.source, use) ||
      !query.scope.has(use.context.point_id) ||
      writer.point_id !== event.effect.point.id ||
      !event.writes.some(
        (item) =>
          item.write.source_ref === writer.write_ref &&
          query.index.accesses.get(writer.write_ref) === item.write &&
          (writer.write_byte_position === null ||
            writer.write_byte_position === item.slot),
      )
    )
      continue;
    result.push(use);
  }
  return result;
}
