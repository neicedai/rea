import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayIndexedAddressSelection } from "./gameplayValueProvenance.js";
import type { NesTraceGameplayLocalValue } from "./nesTraceGameplayValueProvenance.js";
import {
  nesTraceGameplayOpcode,
  type NesTraceGameplayInstruction as Instruction,
} from "./nesTraceGameplayInstruction.js";
import { nesTraceGameplayReadPurpose } from "./nesTraceGameplayMemoryFlow.js";

const operations = new Set([
  "LDA",
  "LDX",
  "LDY",
  "ADC",
  "SBC",
  "AND",
  "ORA",
  "EOR",
  "CMP",
]);

function indexedRead(
  instruction: Instruction,
  readIndex: number,
):
  | { register: "x" | "y"; cpu_address: number; file_offset: number }
  | undefined {
  const opcode = nesTraceGameplayOpcode(instruction),
    read = instruction.data_reads[readIndex],
    register =
      opcode?.mode === "abx" ? "x" : opcode?.mode === "aby" ? "y" : null;
  if (
    opcode?.encoding !== "official" ||
    instruction.encoding !== "official" ||
    !operations.has(instruction.mnemonic) ||
    register === null ||
    instruction.writes.length !== 0 ||
    instruction.data_reads.length !== 1 ||
    readIndex !== 0 ||
    read?.address == null ||
    read.file_offset === null ||
    nesTraceGameplayReadPurpose(instruction, readIndex) !== "data"
  )
    return undefined;
  return {
    register,
    cpu_address: read.address,
    file_offset: read.file_offset,
  };
}

/** The original PRG read identifies the selected byte; no address or mapping is replayed. */
export function captureNesTraceGameplayAddressSelection(
  instruction: Instruction,
  readIndex: number,
  values:
    | Readonly<Partial<Record<"x" | "y", NesTraceGameplayLocalValue>>>
    | undefined,
  allocation?: GameplayAllocation,
): GameplayIndexedAddressSelection | undefined {
  const selected = indexedRead(instruction, readIndex);
  if (selected === undefined) return undefined;
  allocation?.reserve(2048, "nes-value-address-selection");
  const { register } = selected,
    reference = `/code_trace/instructions/${instruction.index}`,
    read_ref = `${reference}/data_reads/${readIndex}`,
    source = values?.[register],
    bits =
      "register_bits" in instruction.cpu_after
        ? instruction.cpu_after.register_bits[register]
        : undefined;
  return {
    id: `nes-address-selection:${instruction.index}`,
    point_id: `nes-trace:${instruction.index}`,
    model: "nes-2a03",
    qualification: "conditional-trace-rom-indexed-read",
    addressing_mode: "absolute-indexed",
    index_register: register,
    index_width_bits: 8,
    sources: [source?.local_continuity === true ? source.source : null],
    before: [
      {
        // These official encodings never write their addressing index register.
        value: instruction.cpu_after[register],
        bits:
          bits === undefined
            ? null
            : { known_mask: bits.mask, value: bits.value },
      },
    ],
    reads: [
      {
        read_ref,
        cpu_address: selected.cpu_address,
        file_offset: selected.file_offset,
      },
    ],
    source_refs: [
      reference,
      `${reference}/bytes_hex`,
      `${reference}/file_offsets`,
      `${reference}/prg_view`,
      read_ref,
      `${reference}/cpu_after/${register}`,
      ...(bits === undefined
        ? []
        : [`${reference}/cpu_after/register_bits/${register}`]),
    ],
  };
}
