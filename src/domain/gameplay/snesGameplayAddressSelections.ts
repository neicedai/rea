import { snesAddressIndex } from "../snesCpu.js";
import { snesDataOperandWidth } from "../snesOperandWidth.js";
import type { SnesRegisterByte } from "../snesRegisterByte.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type {
  GameplayIndexedAddressSelection,
  GameplayValueByte,
  GameplayValueByteFact,
} from "./gameplayValueProvenance.js";
import {
  snesGameplayStateRef as stateRef,
  type SnesGameplayInputState as State,
} from "./snesGameplayInputValue.js";

type Owner = {
  allocation: GameplayAllocation | undefined;
  source: (field: SnesRegisterByte) => GameplayValueByte | null;
  before: (field: SnesRegisterByte) => GameplayValueByteFact;
};

/** Native reads own addresses and ROM mapping; indices select them without
 * becoming arithmetic operands or Boolean input-influence claims. */
export function snesGameplayAddressSelection(
  state: State,
  owner: Owner,
): GameplayIndexedAddressSelection | null {
  const instruction = state.instruction,
    mode = instruction.addressing_mode,
    index = snesAddressIndex(mode),
    narrow = instruction.context_before.x,
    width = snesDataOperandWidth(instruction).width;
  if (
    !["absolute-x", "absolute-y", "absolute-long-x"].includes(mode) ||
    index === null ||
    narrow === null ||
    width === null ||
    state.data_pointer !== null ||
    state.data_reads.length !== (width ? 1 : 2) ||
    !state.data_reads.every((read) => read.source === "rom")
  )
    return null;
  owner.allocation?.reserve(8192, "snes-address-selection");
  const reference = stateRef(state.index),
    reads = state.data_reads.map((read, position) => {
      if (read.source !== "rom")
        throw new TypeError("Unowned SFC indexed ROM read");
      return {
        read_ref: `${reference}/data_reads/${position}`,
        cpu_address: read.cpu_address,
        file_offset: read.file_offset,
      };
    }),
    low = `${index}_low` as SnesRegisterByte,
    common = {
      id: `snes-address-selection:${state.index}`,
      point_id: `snes-state:${state.index}`,
      model: "snes-65c816" as const,
      qualification: "local-discovery-rom-indexed-read" as const,
      addressing_mode:
        mode === "absolute-long-x"
          ? ("long-indexed" as const)
          : ("absolute-indexed" as const),
      index_register: index,
      reads: (width ? [reads[0]!] : [reads[0]!, reads[1]!]) as
        | [(typeof reads)[number]]
        | [(typeof reads)[number], (typeof reads)[number]],
      source_refs: [
        `${reference}/instruction`,
        `${reference}/instruction/addressing_mode`,
        `${reference}/instruction/source_bytes`,
        `${reference}/instruction/context_before/x`,
        `${reference}/instruction/context_before/${snesDataOperandWidth(instruction).flag}`,
        `${reference}/facts/${index}_value`,
        `${reference}/facts/register_byte_facts`,
        ...(mode === "absolute-long-x" ? [] : [`${reference}/facts/dbr_value`]),
        ...reads.map((read) => read.read_ref),
        "/discovery/edges",
        "/discovery/roots",
        "/discovery/states",
      ],
    };
  if (narrow)
    return {
      ...common,
      index_width_bits: 8,
      sources: [owner.source(low)],
      before: [owner.before(low)],
    };
  const high = `${index}_high` as SnesRegisterByte;
  return {
    ...common,
    index_width_bits: 16,
    sources: [owner.source(low), owner.source(high)],
    before: [owner.before(low), owner.before(high)],
  };
}
