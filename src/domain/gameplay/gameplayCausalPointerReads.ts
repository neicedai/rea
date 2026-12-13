import type {
  GameplayCausalIndex,
  GameplayCausalSlice,
  GameplayCausalStop,
  GameplayCausalWriter,
} from "./gameplayCausalSlice.js";
import type { GameplayMemoryFlow } from "./cartridgeGameplay.js";
import {
  gameplayPointerReadMatches,
  gameplayPointerFlowMatches,
} from "./gameplayPointerSelectionAdmission.js";
import type {
  GameplayAddressSelection,
  GameplayValueByte,
} from "./gameplayValueProvenance.js";
import { gameplayAddressSelectionIndexSources } from "./gameplayAddressSelectionIndex.js";

type Boundary = {
  scope: ReadonlySet<string>;
  stop(ref: string, reason: GameplayCausalStop["reason"]): void;
};

export function visitGameplayCausalAddress(
  ref: string,
  index: GameplayCausalIndex,
  slice: GameplayCausalSlice,
  owner: Boundary & {
    enqueue(source: GameplayValueByte): void;
    pointer(ref: string): void;
  },
) {
  const selection = index.values.addressSelections.get(ref);
  if (selection === undefined) return owner.stop(ref, "missing-value");
  if (!owner.scope.has(selection.point_id))
    return owner.stop(ref, "out-of-scope");
  const qualification =
    selection.model === "nes-2a03"
      ? "conditional-trace-register-value"
      : "local-discovery-register-value";
  if (index.values.qualification !== qualification)
    return owner.stop(ref, "qualification");
  if (selection.qualification !== originalQualification(selection))
    return owner.stop(ref, "qualification");
  for (const selected of selection.reads) {
    const read = index.accesses.get(selected.read_ref);
    if (
      read?.kind !== "read" ||
      read.purpose !== "data" ||
      read.point_id !== selection.point_id ||
      read.cpu_address !== selected.cpu_address
    )
      return owner.stop(selected.read_ref, "missing-value");
    if (!owner.scope.has(read.point_id))
      return owner.stop(selected.read_ref, "out-of-scope");
  }
  index.allocation?.reserve(128, "causal-address-selection");
  slice.address_selections.push(selection);
  for (const source of gameplayAddressSelectionIndexSources(selection))
    if (source === null) owner.stop(ref, "unknown-value");
    else owner.enqueue(source);
  if (selection.addressing_mode === "indirect")
    for (const pointer of selection.pointer.reads)
      owner.pointer(pointer.read_ref);
}

/** Only an explicit pointer packet can authorize a transfer-purpose read flow. */
export function visitGameplayCausalPointerRead(
  ref: string,
  index: GameplayCausalIndex,
  slice: GameplayCausalSlice,
  owner: Boundary & { write(writeRef: string, readRef: string): void },
) {
  const linked = index.values.pointerReads.get(ref),
    read = index.accesses.get(ref);
  if (linked === undefined) return owner.stop(ref, "missing-value");
  const { selection, pointer } = linked;
  if (
    read === undefined ||
    !gameplayPointerReadMatches(selection, pointer, read)
  )
    return owner.stop(ref, "missing-value");
  if (!owner.scope.has(read.point_id)) return owner.stop(ref, "out-of-scope");
  index.allocation?.reserve(128, "causal-pointer-read");
  slice.address_reads.push(read);
  if (index.values.inputs.has(ref)) {
    index.allocation?.reserve(64, "causal-pointer-input");
    slice.address_inputs.push(read);
  }
  const flow = pointer.flow;
  if (flow === null) {
    if (read.space === "nes-ram" || read.space === "snes-wram")
      owner.stop(ref, "missing-flow");
    return;
  }
  const writer = index.writers.get(flow.write_ref);
  if (writer === undefined) return owner.stop(ref, "missing-writer");
  if (!owner.scope.has(flow.write_point_id))
    return owner.stop(ref, "out-of-scope");
  if (
    (flow.qualification === "conditional-trace-last-writer") !==
    (selection.model === "nes-2a03")
  )
    return owner.stop(ref, "qualification");
  if (
    !gameplayPointerFlowMatches(selection, pointer, index.accesses) ||
    !pointerWriterMatches(flow, writer)
  )
    return owner.stop(ref, "missing-writer");
  if (writer.fact.certainty !== "definite")
    return owner.stop(ref, "uncertain-write");
  if (writer.fact.phase === "rmw-dummy") return owner.stop(ref, "dummy");
  index.allocation?.reserve(128, "causal-pointer-flow");
  slice.flows.push(flow);
  owner.write(flow.write_ref, ref);
}

function originalQualification(selection: GameplayAddressSelection) {
  return selection.model === "nes-2a03"
    ? selection.addressing_mode === "indirect"
      ? "conditional-trace-rom-pointer-read"
      : "conditional-trace-rom-indexed-read"
    : selection.addressing_mode === "indirect"
      ? "local-discovery-rom-pointer-read"
      : "local-discovery-rom-indexed-read";
}
function pointerWriterMatches(
  flow: GameplayMemoryFlow,
  writer: GameplayCausalWriter,
) {
  return (
    writer.write.point_id === flow.write_point_id &&
    writer.change.point.id === flow.write_point_id &&
    writer.write.space === flow.space &&
    writer.write.address === flow.address
  );
}
