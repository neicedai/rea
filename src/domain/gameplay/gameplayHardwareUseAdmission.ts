import type {
  GameplayAccess,
  GameplayEffect,
  GameplayNode,
  GameplaySource,
} from "./cartridgeGameplay.js";
import {
  gameplayHardwareUseSchema,
  gameplayHardwareUseSourceMatches,
  type GameplayHardwareUse,
} from "./gameplayHardwareUses.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

type Index = {
  nodes: ReadonlyMap<string, GameplayNode>;
  accesses: ReadonlyMap<string, GameplayAccess>;
  effects: ReadonlyMap<string, GameplayEffect>;
};
function parse(use: GameplayHardwareUse, allocation?: GameplayAllocation) {
  allocation?.reserve(
    2048 + use.source_refs.length * 192 + use.unknown_reasons.length * 64,
    "hardware-use-parse",
  );
  for (const value of [
    use.read_ref,
    use.read_point_id,
    use.transfer_ref,
    use.context?.point_id,
    use.source_writer?.point_id,
    use.source_writer?.write_ref,
  ])
    if (typeof value === "string")
      allocation?.reserve(128 + value.length * 4, "hardware-use-identity");
  for (const ref of use.source_refs)
    allocation?.reserve(128 + ref.length * 4, "hardware-use-reference");
  if (use.destination.kind === "nes-oam") {
    for (const ref of [
      use.destination.operation_ref,
      use.destination.start_address_ref,
    ])
      if (typeof ref === "string")
        allocation?.reserve(
          128 + ref.length * 4,
          "hardware-use-destination-reference",
        );
  } else if (typeof use.destination.write_ref === "string")
    allocation?.reserve(
      128 + use.destination.write_ref.length * 4,
      "hardware-use-destination-reference",
    );
  return gameplayHardwareUseSchema.parse(use);
}
function writeFactMatches(
  fact: GameplayEffect["write_facts"][number] | undefined,
  access: GameplayAccess,
  slot: 0 | 1 | null,
) {
  if (fact?.phase === "rmw-dummy") return false;
  if (access.purpose === "data")
    return (
      fact?.certainty === "definite" &&
      (fact.phase === "store" || fact.phase === "rmw-result") &&
      fact.byte_position === slot
    );
  return (
    slot === null ||
    fact?.byte_position === undefined ||
    fact.byte_position === null ||
    fact.byte_position === slot
  );
}
function writer(
  use: GameplayHardwareUse,
  index: Index,
  source: GameplaySource,
) {
  const original = use.source_writer;
  if (original === null) {
    if (use.unknown_reasons.length === 0)
      throw new TypeError(
        "Unlinked hardware source must retain its uncertainty",
      );
    return;
  }
  const access = index.accesses.get(original.write_ref),
    node = index.nodes.get(original.point_id),
    fact = index.effects
      .get(original.point_id)
      ?.write_facts.find((item) => item.write_ref === original.write_ref);
  if (
    access?.kind !== "write" ||
    access.point_id !== original.point_id ||
    access.address === null ||
    access.space !== (source.platform === "nes" ? "nes-ram" : "snes-wram") ||
    node === undefined ||
    !node.accesses.includes(access) ||
    !writeFactMatches(fact, access, original.write_byte_position)
  )
    throw new TypeError("Inconsistent original hardware source writer");
}
function context(use: GameplayHardwareUse, index: Index) {
  if (use.qualification === "local-discovery-hardware-use") {
    const read = index.accesses.get(use.read_ref);
    if (
      (use.context !== null &&
        (use.context.phase !== "transfer" ||
          use.context.point_id !== use.read_point_id)) ||
      read?.kind !== "read" ||
      read.point_id !== use.read_point_id ||
      read.purpose !== "transfer" ||
      index.nodes.get(use.read_point_id)?.point.kind !== "transfer"
    )
      throw new TypeError("SFC hardware endpoint is not the original DMA read");
  }
  if (use.context === null) {
    if (!use.unknown_reasons.includes("scope-context-unproved"))
      throw new TypeError("Unknown hardware scope must retain its reason");
    return;
  }
  const point = index.nodes.get(use.context.point_id)?.point;
  if (
    point === undefined ||
    (use.context.phase === "transfer"
      ? point.kind !== "transfer"
      : point.kind !== "instruction")
  )
    throw new TypeError(
      "Hardware scope anchor is not an original matching phase owner",
    );
}

/** Normalize hardware packets once, preserving unlinked sources and independent DMA endpoints. */
export function admitGameplayHardwareUses(
  source: GameplaySource,
  index: Index,
  allocation?: GameplayAllocation,
): GameplayHardwareUse[] | undefined {
  if (source.hardware_uses === undefined) return undefined;
  allocation?.reserve(
    256 + source.hardware_uses.length * 192,
    "hardware-use-collection",
  );
  const result: GameplayHardwareUse[] = [];
  for (const original of source.hardware_uses) {
    const use = parse(original, allocation);
    if (
      source.status !== "derived" ||
      !gameplayHardwareUseSourceMatches(
        { platform: source.platform, operation: source.operation ?? "unknown" },
        use,
      )
    )
      throw new TypeError(
        "Hardware use belongs to a different original source",
      );
    writer(use, index, source);
    context(use, index);
    result.push(use);
  }
  return result;
}
