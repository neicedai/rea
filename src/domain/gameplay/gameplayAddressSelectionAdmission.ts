import type {
  GameplayAccess,
  GameplayEffect,
  GameplayNode,
  GameplaySource,
} from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import {
  gameplayAddressSelectionIndex,
  gameplayAddressSelectionIndexSources,
} from "./gameplayAddressSelectionIndex.js";
import { validateGameplayPointerSelection } from "./gameplayPointerSelectionAdmission.js";
import type {
  GameplayAddressSelection,
  GameplayValueNode,
  GameplayValueProvenance,
} from "./gameplayValueProvenance.js";

type Index = {
  points: ReadonlyMap<string, GameplayNode>;
  accesses: ReadonlyMap<string, GameplayAccess>;
  nodes: ReadonlyMap<string, GameplayValueNode>;
  changes?: ReadonlyMap<string, GameplayEffect>;
};
function sourceMatches(
  source: GameplaySource,
  selection: GameplayAddressSelection,
) {
  if (selection.addressing_mode === "indirect")
    return source.platform === "nes"
      ? source.operation === "trace_nes_code" &&
          selection.model === "nes-2a03" &&
          selection.qualification === "conditional-trace-rom-pointer-read"
      : source.platform === "snes" &&
          source.operation === "discover_snes_code" &&
          selection.model === "snes-65c816" &&
          selection.qualification === "local-discovery-rom-pointer-read";
  return source.platform === "nes"
    ? source.operation === "trace_nes_code" &&
        selection.model === "nes-2a03" &&
        selection.qualification === "conditional-trace-rom-indexed-read" &&
        selection.index_width_bits === 8 &&
        selection.addressing_mode === "absolute-indexed" &&
        selection.reads.length === 1
    : source.platform === "snes" &&
        source.operation === "discover_snes_code" &&
        selection.model === "snes-65c816" &&
        selection.qualification === "local-discovery-rom-indexed-read" &&
        (selection.addressing_mode !== "long-indexed" ||
          selection.index_register === "x");
}
function validateReads(
  selection: GameplayAddressSelection,
  owner: GameplayNode,
  index: Index,
) {
  const refs = new Set<string>();
  if (
    owner.width_bits === null ||
    selection.reads.length !== owner.width_bits / 8
  )
    throw new TypeError(`Incomplete original indexed reads ${selection.id}`);
  for (const [position, read] of selection.reads.entries()) {
    const access = index.accesses.get(read.read_ref);
    if (
      refs.has(read.read_ref) ||
      access?.kind !== "read" ||
      access.purpose !== "data" ||
      access.space !== "other" ||
      access.point_id !== selection.point_id ||
      access.cpu_address !== read.cpu_address ||
      read.read_ref !==
        `${owner.point.analysis_ref}/data_reads/${position + (selection.addressing_mode === "indirect" && selection.model === "nes-2a03" ? 2 : 0)}` ||
      !selection.source_refs.includes(read.read_ref) ||
      (selection.model === "nes-2a03" && read.cpu_address > 65535)
    )
      throw new TypeError(
        `Inconsistent original indexed read ${read.read_ref}`,
      );
    refs.add(read.read_ref);
  }
}
function validateSources(
  selection: GameplayAddressSelection,
  nodes: Index["nodes"],
) {
  for (const source of gameplayAddressSelectionIndexSources(selection)) {
    if (source === null) continue;
    const node = nodes.get(source.node_id);
    if (node === undefined || source.byte_position >= node.width_bits / 8)
      throw new TypeError(`Missing original index value ${source.node_id}`);
  }
}
function snapshotReference(
  source: GameplaySource,
  owner: GameplayNode | undefined,
  register: "x" | "y",
) {
  if (owner === undefined) return "";
  return source.platform === "nes"
    ? `${owner.point.analysis_ref}/cpu_after/${register}`
    : `${owner.point.analysis_ref}/facts/${register}_value`;
}
function selectionOwner(
  source: GameplaySource,
  selection: GameplayAddressSelection,
  index: Index,
  allocation?: GameplayAllocation,
) {
  const owner = index.points.get(selection.point_id),
    addressIndex = gameplayAddressSelectionIndex(selection, allocation),
    snapshot =
      addressIndex === null
        ? null
        : snapshotReference(source, owner, addressIndex.register);
  if (
    owner?.point.kind !== "instruction" ||
    !sourceMatches(source, selection) ||
    owner.point.instruction_ref === null ||
    !selection.source_refs.includes(owner.point.instruction_ref) ||
    (snapshot !== null && !selection.source_refs.includes(snapshot))
  )
    throw new TypeError(
      `Inconsistent original address selection ${selection.id}`,
    );
  if (
    source.platform === "snes" &&
    addressIndex !== null &&
    !selection.source_refs.includes(
      `${owner.point.analysis_ref}/instruction/context_before/x`,
    )
  )
    throw new TypeError(`Missing original index width ${selection.id}`);
  return owner;
}

/** Native producers own ROM classification and mapping. Shared admission binds
 * that qualified observation to the exact original access and value identities;
 * it neither guesses ROM from `other` nor replays an address calculation. */
export function admitGameplayAddressSelections(
  source: GameplaySource,
  value: GameplayValueProvenance,
  index: Index,
  allocation?: GameplayAllocation,
): ReadonlyMap<string, GameplayAddressSelection> {
  const selections = value.address_selections ?? [];
  allocation?.reserve(
    512 + selections.length * 1536 + index.nodes.size * 128,
    "gameplay-address-selection-index",
  );
  const reads = new Map<string, GameplayAddressSelection>(),
    ids = new Set<string>(),
    points = new Set<string>(),
    retained = new Set<string>();
  for (const node of index.nodes.values())
    if (node.kind === "read") retained.add(node.read_ref);
  for (const selection of selections) {
    if (
      ids.has(selection.id) ||
      points.has(selection.point_id) ||
      !selection.reads.some((read) => retained.has(read.read_ref))
    )
      throw new TypeError(
        `Inconsistent original address selection ${selection.id}`,
      );
    const owner = selectionOwner(source, selection, index, allocation);
    validateReads(selection, owner, index);
    if (selection.addressing_mode === "indirect")
      validateGameplayPointerSelection(selection, owner, index);
    validateSources(selection, index.nodes);
    for (const read of selection.reads) {
      if (reads.has(read.read_ref))
        throw new TypeError(
          `Conflicting original address selection ${read.read_ref}`,
        );
      reads.set(read.read_ref, selection);
    }
    ids.add(selection.id);
    points.add(selection.point_id);
  }
  return reads;
}
