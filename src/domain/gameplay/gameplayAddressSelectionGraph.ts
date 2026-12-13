import type { GameplayAccess } from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayMechanicGraph } from "./gameplayExplanation.js";
import type { GameplayAddressSelection } from "./gameplayValueProvenance.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayPointerReadMatches } from "./gameplayPointerSelectionAdmission.js";
import { gameplayAddressSelectionIndex } from "./gameplayAddressSelectionIndex.js";
import {
  gameplayMemoryReadId,
  gameplayMemoryWriteId,
} from "./gameplayMechanicGraph.js";
import { gameplayValueId } from "./gameplayValueProvenanceGraph.js";

export function gameplayAddressSelectionId(
  id: string,
  allocation?: GameplayAllocation,
) {
  allocation?.reserve(96 + id.length * 2, "graph-address-selection-identity");
  return `address-selection:${id}`;
}
type Owner = {
  add: (node: GameplayMechanicGraph["nodes"][number]) => void;
  links: GameplayMechanicGraph["links"];
  allocation?: GameplayAllocation | undefined;
};

/** Selection consumes index values and points to real reads; it produces no value byte. */
export function appendGameplayAddressSelectionGraph(
  selections: readonly GameplayAddressSelection[],
  accesses: ReadonlyMap<string, GameplayAccess>,
  owner: Owner,
) {
  for (const selection of selections) {
    owner.allocation?.reserve(512, "graph-address-selection");
    const id = gameplayAddressSelectionId(selection.id, owner.allocation);
    owner.add({
      id,
      kind: "address-selection",
      point_id: selection.point_id,
      space: null,
      address: null,
      source_refs: selection.source_refs,
    });
    const index = gameplayAddressSelectionIndex(selection, owner.allocation);
    for (const [position, source] of (index?.sources ?? []).entries()) {
      if (source === null) continue;
      owner.allocation?.reserve(320, "graph-read-index");
      owner.links.push({
        from: gameplayValueId(source.node_id, owner.allocation),
        to: id,
        kind: "read-index",
        ...(selection.addressing_mode === "indirect"
          ? { index_stage: index!.stage }
          : {}),
        at_point_id: selection.point_id,
        relation: selection.qualification,
        role: null,
        byte_position: null,
        mask: null,
        index_mapping: {
          source_byte_position: source.byte_position,
          index_byte_position: position === 0 ? 0 : 1,
        },
        source_refs: selection.source_refs,
      });
    }
    appendPointerReads(selection, accesses, owner);
    for (const selected of selection.reads) {
      const read = accesses.get(selected.read_ref);
      if (
        read?.kind !== "read" ||
        read.purpose !== "data" ||
        read.point_id !== selection.point_id ||
        read.cpu_address !== selected.cpu_address
      )
        throw new TypeError(
          "Address selection has no original actual ROM read",
        );
      owner.allocation?.reserve(512, "graph-selected-read");
      const readId = gameplayMemoryReadId(read.source_ref);
      owner.add({
        id: readId,
        kind: "memory-read",
        point_id: read.point_id,
        space:
          read.space === "nes-ram" || read.space === "snes-wram"
            ? read.space
            : null,
        address: read.address,
        source_refs: [read.source_ref],
      });
      owner.links.push({
        from: id,
        to: readId,
        kind: "selected-read",
        at_point_id: selection.point_id,
        relation: selection.qualification,
        role: null,
        byte_position: null,
        mask: null,
        source_refs: selection.source_refs,
      });
    }
  }
}

function appendPointerReads(
  selection: GameplayAddressSelection,
  accesses: ReadonlyMap<string, GameplayAccess>,
  owner: Owner,
) {
  if (selection.addressing_mode !== "indirect") return;
  const id = gameplayAddressSelectionId(selection.id, owner.allocation);
  for (const [position, pointer] of selection.pointer.reads.entries()) {
    const read = accesses.get(pointer.read_ref);
    if (
      read === undefined ||
      !gameplayPointerReadMatches(selection, pointer, read)
    )
      throw new TypeError(
        "Pointer selection has no original actual pointer read",
      );
    owner.allocation?.reserve(
      768 + read.source_ref.length * 2,
      "graph-read-pointer",
    );
    const readId = gameplayMemoryReadId(read.source_ref);
    owner.add({
      id: readId,
      kind: "memory-read",
      point_id: read.point_id,
      space:
        read.space === "nes-ram" || read.space === "snes-wram"
          ? read.space
          : null,
      address: read.address,
      source_refs: [read.source_ref],
    });
    owner.links.push({
      from: readId,
      to: id,
      kind: "read-pointer",
      at_point_id: selection.point_id,
      relation: selection.qualification,
      role: null,
      byte_position: null,
      mask: null,
      pointer_mapping: {
        pointer_byte_position: position === 0 ? 0 : position === 1 ? 1 : 2,
      },
      source_refs: gameplayReferences(
        owner.allocation,
        "graph-pointer-proof",
        selection.source_refs,
        [read.source_ref],
      ),
    });
    const flow = pointer.flow;
    if (flow !== null) {
      owner.allocation?.reserve(
        512 + flow.write_ref.length * 2,
        "graph-pointer-reaching-write",
      );
      owner.links.push({
        from: gameplayMemoryWriteId(flow.write_ref),
        to: readId,
        kind: "reaching-write",
        at_point_id: read.point_id,
        relation: flow.qualification,
        role: null,
        byte_position: null,
        mask: null,
        source_refs: gameplayReferences(
          owner.allocation,
          "graph-pointer-flow-proof",
          [flow.read_ref, flow.write_ref],
          flow.source_refs,
        ),
      });
    }
  }
}
