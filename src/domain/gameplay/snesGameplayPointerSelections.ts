import { snesDataOperandWidth } from "../snesOperandWidth.js";
import type { SnesRegisterByte } from "../snesRegisterByte.js";
import type { GameplayMemoryFlow } from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type {
  GameplayAddressSelectionIndex,
  GameplayIndirectAddressSelection,
  GameplayValueByte,
  GameplayValueByteFact,
} from "./gameplayValueProvenance.js";
import {
  snesGameplayStateRef as stateRef,
  type SnesGameplayInputState as State,
} from "./snesGameplayInputValue.js";

type Selection = Extract<
  GameplayIndirectAddressSelection,
  { model: "snes-65c816" }
>;
type Owner = {
  allocation: GameplayAllocation | undefined;
  source: (field: SnesRegisterByte) => GameplayValueByte | null;
  before: (field: SnesRegisterByte) => GameplayValueByteFact;
  pointerFlow: (position: number) => GameplayMemoryFlow | null;
};
const modes = new Set([
  "direct-indirect",
  "direct-indexed-indirect",
  "direct-indirect-y",
  "direct-indirect-long",
  "direct-indirect-long-y",
  "stack-relative-indirect-y",
]);
const postIndexed = new Set([
  "direct-indirect-y",
  "direct-indirect-long-y",
  "stack-relative-indirect-y",
]);
const completeRomOperand = (state: State, width: boolean | null) =>
  width !== null &&
  state.data_reads.length === (width ? 1 : 2) &&
  state.data_reads.every((read) => read.source === "rom");

function index(
  register: "x" | "y" | null,
  state: State,
  owner: Owner,
): GameplayAddressSelectionIndex | null {
  if (register === null) return null;
  const low = `${register}_low` as SnesRegisterByte,
    common = {
      register,
      stage:
        register === "x"
          ? ("pointer-address" as const)
          : ("data-address" as const),
    };
  if (state.instruction.context_before.x)
    return {
      ...common,
      width_bits: 8,
      sources: [owner.source(low)],
      before: [owner.before(low)],
    };
  const high = `${register}_high` as SnesRegisterByte;
  return {
    ...common,
    width_bits: 16,
    sources: [owner.source(low), owner.source(high)],
    before: [owner.before(low), owner.before(high)],
  };
}

/** Native pointer and operand reads own addresses; no effective address or ROM mapping is replayed. */
export function snesGameplayPointerSelection(
  state: State,
  owner: Owner,
): Selection | null {
  const instruction = state.instruction,
    mode = instruction.addressing_mode,
    pointer = state.data_pointer,
    long = mode === "direct-indirect-long" || mode === "direct-indirect-long-y",
    register =
      mode === "direct-indexed-indirect"
        ? "x"
        : postIndexed.has(mode)
          ? "y"
          : null,
    operand = snesDataOperandWidth(instruction);
  if (
    !modes.has(mode) ||
    pointer === null ||
    pointer.data_address === null ||
    pointer.source_bytes.length !== (long ? 3 : 2) ||
    (register !== null && instruction.context_before.x === null) ||
    !completeRomOperand(state, operand.width)
  )
    return null;
  owner.allocation?.reserve(8192, "snes-pointer-selection");
  const reference = stateRef(state.index),
    pointerReads = pointer.source_bytes.map((read, position) => ({
      read_ref: `${reference}/data_pointer/source_bytes/${position}`,
      cpu_address: read.cpu_address,
      flow: owner.pointerFlow(position),
    })),
    reads = state.data_reads.map((read, position) => {
      if (read.source !== "rom")
        throw new TypeError("Unowned SFC pointer-selected ROM read");
      return {
        read_ref: `${reference}/data_reads/${position}`,
        cpu_address: read.cpu_address,
        file_offset: read.file_offset,
      };
    });
  return {
    id: `snes-address-selection:${state.index}`,
    point_id: `snes-state:${state.index}`,
    model: "snes-65c816",
    qualification: "local-discovery-rom-pointer-read",
    addressing_mode: "indirect",
    pointer: long
      ? {
          width_bits: 24,
          reads: [pointerReads[0]!, pointerReads[1]!, pointerReads[2]!],
        }
      : { width_bits: 16, reads: [pointerReads[0]!, pointerReads[1]!] },
    index: index(register, state, owner),
    reads: operand.width ? [reads[0]!] : [reads[0]!, reads[1]!],
    source_refs: [
      `${reference}/instruction`,
      `${reference}/instruction/addressing_mode`,
      `${reference}/instruction/source_bytes`,
      `${reference}/instruction/context_before/e`,
      `${reference}/instruction/context_before/${operand.flag}`,
      `${reference}/data_pointer`,
      ...(mode === "stack-relative-indirect-y"
        ? [`${reference}/facts/sp_value`]
        : [`${reference}/facts/d_value`]),
      ...(long ? [] : [`${reference}/facts/dbr_value`]),
      ...(register === null
        ? []
        : [
            `${reference}/instruction/context_before/x`,
            `${reference}/facts/${register}_value`,
            `${reference}/facts/register_byte_facts`,
          ]),
      ...pointerReads.map((read) => read.read_ref),
      ...reads.map((read) => read.read_ref),
      "/discovery/edges",
      "/discovery/roots",
      "/discovery/states",
    ],
  };
}
