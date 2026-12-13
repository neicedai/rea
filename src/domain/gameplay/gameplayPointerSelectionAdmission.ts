import type {
  GameplayAccess,
  GameplayEffect,
  GameplayNode,
} from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayIndirectAddressSelection } from "./gameplayValueProvenance.js";

type PointerRead = GameplayIndirectAddressSelection["pointer"]["reads"][number];
const readOperators = new Set([
  "LDA",
  "ADC",
  "SBC",
  "AND",
  "ORA",
  "EOR",
  "CMP",
]);

/** Pointer access authority is local to an explicitly qualified indirect packet. */
export function gameplayPointerReadMatches(
  selection: GameplayIndirectAddressSelection,
  slot: PointerRead,
  read: GameplayAccess | undefined,
) {
  return (
    read?.kind === "read" &&
    read.source_ref === slot.read_ref &&
    read.point_id === selection.point_id &&
    read.cpu_address === slot.cpu_address &&
    read.purpose === (selection.model === "nes-2a03" ? "transfer" : "data") &&
    (read.value === null || read.value <= 255) &&
    (read.bits === null ||
      (read.bits.known_mask <= 255 && read.bits.value <= 255))
  );
}
/** The pointer slot owns this physical event pair; ordinary data reads remain separate. */
export function gameplayPointerFlowMatches(
  selection: GameplayIndirectAddressSelection,
  slot: PointerRead,
  accesses: ReadonlyMap<string, GameplayAccess>,
) {
  const flow = slot.flow;
  if (flow === null || slot.cpu_address === null) return false;
  const read = accesses.get(slot.read_ref),
    write = accesses.get(flow.write_ref),
    qualified =
      selection.model === "nes-2a03"
        ? flow.space === "nes-ram" &&
          flow.qualification === "conditional-trace-last-writer"
        : flow.qualification === "local-path-last-writer" ||
          flow.qualification === "local-join-last-writer";
  return (
    qualified &&
    gameplayPointerReadMatches(selection, slot, read) &&
    read?.space === flow.space &&
    read.address === flow.address &&
    flow.read_ref === slot.read_ref &&
    flow.read_point_id === selection.point_id &&
    write?.kind === "write" &&
    write.purpose === "data" &&
    write.point_id === flow.write_point_id &&
    write.space === flow.space &&
    write.address === flow.address &&
    flow.source_refs.includes(flow.read_ref) &&
    flow.source_refs.includes(flow.write_ref)
  );
}

function validateIndex(selection: GameplayIndirectAddressSelection) {
  const index = selection.index;
  if (index === null) return;
  const valid =
    index.stage === "pointer-address"
      ? index.register === "x" && selection.pointer.width_bits === 16
      : index.register === "y";
  if (!valid)
    throw new TypeError(`Inconsistent original indirect index ${selection.id}`);
}

function validateWriter(
  slot: PointerRead,
  changes: ReadonlyMap<string, GameplayEffect> | undefined,
) {
  if (slot.flow === null) return;
  const reference = slot.flow.write_ref,
    fact = changes
      ?.get(slot.flow.write_point_id)
      ?.write_facts.find((write) => write.write_ref === reference);
  if (fact?.certainty !== "definite" || fact.phase === "rmw-dummy")
    throw new TypeError(`Unqualified original pointer writer ${slot.read_ref}`);
}

/** Original pointer positions come from complete native tuples, never values or aliases. */
export function validateGameplayPointerSelection(
  selection: GameplayIndirectAddressSelection,
  owner: GameplayNode,
  index: {
    accesses: ReadonlyMap<string, GameplayAccess>;
    changes?: ReadonlyMap<string, GameplayEffect>;
  },
) {
  validateIndex(selection);
  const base = owner.point.analysis_ref,
    nes = selection.model === "nes-2a03";
  if (!nes && !selection.source_refs.includes(`${base}/data_pointer`))
    throw new TypeError(`Missing original data pointer proof ${selection.id}`);
  if (
    !readOperators.has(owner.point.mnemonic ?? "") ||
    owner.accesses.some((a) => a.kind === "write" && a.purpose === "data")
  )
    throw new TypeError(
      `Inconsistent original pointer operand ${selection.id}`,
    );
  const refs = new Set<string>();
  for (const [position, slot] of selection.pointer.reads.entries()) {
    const reference = nes
      ? `${base}/data_reads/${position}`
      : `${base}/data_pointer/source_bytes/${position}`;
    if (
      refs.has(slot.read_ref) ||
      slot.read_ref !== reference ||
      !selection.source_refs.includes(reference) ||
      !gameplayPointerReadMatches(
        selection,
        slot,
        index.accesses.get(slot.read_ref),
      ) ||
      (nes && (slot.cpu_address === null || slot.cpu_address > 255))
    )
      throw new TypeError(
        `Inconsistent original pointer read ${slot.read_ref}`,
      );
    if (
      slot.flow !== null &&
      !gameplayPointerFlowMatches(selection, slot, index.accesses)
    )
      throw new TypeError(
        `Inconsistent original pointer flow ${slot.read_ref}`,
      );
    validateWriter(slot, index.changes);
    refs.add(slot.read_ref);
  }
}

/** Charge nested physical proofs before schema conversion or copying their strings. */
export function admitGameplayPointerFields(
  selection: GameplayIndirectAddressSelection,
  allocation?: GameplayAllocation,
) {
  allocation?.reserve(
    2048 + selection.pointer.reads.length * 2048,
    "gameplay-pointer-fields",
  );
  for (const read of selection.pointer.reads) {
    allocation?.reserve(
      256 + read.read_ref.length * 4,
      "gameplay-pointer-read-reference",
    );
    const flow = read.flow;
    if (flow === null) continue;
    allocation?.reserve(
      1024 +
        flow.source_refs.length * 192 +
        (flow.read_ref.length +
          flow.write_ref.length +
          flow.read_point_id.length +
          flow.write_point_id.length) *
          4,
      "gameplay-pointer-flow",
    );
    for (const ref of flow.source_refs)
      allocation?.reserve(
        128 + ref.length * 4,
        "gameplay-pointer-flow-reference",
      );
  }
}
