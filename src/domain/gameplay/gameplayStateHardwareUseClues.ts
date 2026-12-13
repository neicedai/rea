import type { GameplayHardwareUse } from "./gameplayHardwareUses.js";
import type {
  GameplayStateUseBase,
  GameplayStateUseOwner,
} from "./gameplayStateUseClues.js";
import { gameplayHardwareUsesForEvent } from "./gameplayHardwareUseViews.js";
import { gameplayReferences } from "./gameplayAllocation.js";

export type GameplayStateHardwareUseClue = GameplayStateUseBase & {
  kind: "hardware-field-source";
  basis: "static-derivation";
  use: GameplayHardwareUse;
};

/** An original written hardware field identifies a byte consumer, not a player or a state-variable name. */
export function gameplayStateHardwareUseClues(
  owner: GameplayStateUseOwner,
): readonly GameplayStateHardwareUseClue[] {
  const { query, entry, allocation } = owner;
  if (!entry.hardware_uses?.length) return [];
  allocation?.reserve(256, "state-hardware-use-context");
  const selected =
      query.allocation === allocation ? query : { ...query, allocation },
    uses = gameplayHardwareUsesForEvent(entry.event, selected);
  allocation?.reserve(256 + uses.length * 256, "state-hardware-use-clues");
  const result: GameplayStateHardwareUseClue[] = [];
  for (const use of uses) {
    const writer = use.source_writer,
      destination = use.destination;
    if (
      writer === null ||
      !entry.hardware_uses?.includes(use) ||
      destination.status !== "written" ||
      (destination.kind === "nes-oam" && destination.field === null)
    )
      continue;
    const output = owner.outputs.find(
      (part) =>
        part.write.source_ref === writer.write_ref &&
        (writer.write_byte_position === null ||
          part.slot === writer.write_byte_position),
    );
    if (output === undefined) continue;
    allocation?.reserve(768, "state-hardware-use-clue");
    result.push({
      context: owner.context,
      entry,
      outputs: [output],
      kind: "hardware-field-source",
      basis: "static-derivation",
      status: "unverified-game-meaning",
      use,
      source_refs: gameplayReferences(
        allocation,
        "state-hardware-use-clue-proof",
        entry.event.effect.source_refs,
        [output.write.source_ref],
        use.source_refs,
      ),
      limits: [
        "只关联原传输消费的该次写入版本；不据同地址或同值延伸到其他写入。",
        "设备有效位保留原资格，不改变原 RAM 字节；玩家身份、可见反馈、最终设备状态和游戏用途仍待验证。",
      ],
    });
  }
  return result;
}
