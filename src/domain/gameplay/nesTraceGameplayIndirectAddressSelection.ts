import type { GameplayMemoryFlow } from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayIndirectAddressSelection } from "./gameplayValueProvenance.js";
import type { NesTraceGameplayLocalValue } from "./nesTraceGameplayValueProvenance.js";
import {
  nesTraceGameplayOpcode,
  type NesTraceGameplayInstruction as Instruction,
} from "./nesTraceGameplayInstruction.js";

const operations = new Set(["LDA", "ADC", "SBC", "AND", "ORA", "EOR", "CMP"]);
const modes = {
  izx: { register: "x", stage: "pointer-address" },
  izy: { register: "y", stage: "data-address" },
} as const;
function romPointerReads(instruction: Instruction): boolean {
  if (instruction.data_reads.length !== 3) return false;
  const [low, high, data] = instruction.data_reads;
  return (
    low!.address !== null &&
    low!.address < 256 &&
    low!.file_offset === null &&
    high!.address === ((low!.address + 1) & 255) &&
    high!.file_offset === null &&
    data!.address !== null &&
    data!.file_offset !== null
  );
}

/** Shared format boundary: two zero-page pointer reads precede the actual ROM operand. */
export function nesTraceGameplayIndirectRead(instruction: Instruction) {
  const opcode = nesTraceGameplayOpcode(instruction),
    shape =
      opcode?.mode === "izx" || opcode?.mode === "izy"
        ? modes[opcode.mode]
        : undefined;
  return opcode?.encoding === "official" &&
    instruction.encoding === "official" &&
    operations.has(instruction.mnemonic) &&
    shape !== undefined &&
    instruction.writes.length === 0 &&
    romPointerReads(instruction)
    ? shape
    : undefined;
}

/** Pointer identities and physical writers remain access facts, not numeric value operands. */
export function captureNesTraceGameplayIndirectAddressSelection(
  instruction: Instruction,
  readIndex: number,
  values:
    | Readonly<Partial<Record<"x" | "y", NesTraceGameplayLocalValue>>>
    | undefined,
  owner: {
    pointerFlows: ReadonlyMap<string, GameplayMemoryFlow> | undefined;
    allocation: GameplayAllocation | undefined;
  },
): GameplayIndirectAddressSelection | undefined {
  if (readIndex !== 2) return undefined;
  const shape = nesTraceGameplayIndirectRead(instruction);
  if (shape === undefined) return undefined;
  const { pointerFlows, allocation } = owner;
  allocation?.reserve(4096, "nes-value-pointer-selection");
  const reference = `/code_trace/instructions/${instruction.index}`,
    { register, stage } = shape,
    source = values?.[register],
    bits =
      "register_bits" in instruction.cpu_after
        ? instruction.cpu_after.register_bits[register]
        : undefined,
    pointer = (position: 0 | 1) => {
      const read_ref = `${reference}/data_reads/${position}`;
      return {
        read_ref,
        cpu_address: instruction.data_reads[position]!.address,
        flow: pointerFlows?.get(read_ref) ?? null,
      };
    },
    data = instruction.data_reads[2]!;
  return {
    id: `nes-address-selection:${instruction.index}`,
    point_id: `nes-trace:${instruction.index}`,
    model: "nes-2a03",
    qualification: "conditional-trace-rom-pointer-read",
    addressing_mode: "indirect",
    pointer: { width_bits: 16, reads: [pointer(0), pointer(1)] },
    index: {
      stage,
      register,
      width_bits: 8,
      sources: [source?.local_continuity === true ? source.source : null],
      // These official operations never write their addressing index register.
      before: [
        {
          value: instruction.cpu_after[register],
          bits:
            bits === undefined
              ? null
              : { known_mask: bits.mask, value: bits.value },
        },
      ],
    },
    reads: [
      {
        read_ref: `${reference}/data_reads/2`,
        cpu_address: data.address!,
        file_offset: data.file_offset!,
      },
    ],
    source_refs: [
      reference,
      `${reference}/bytes_hex`,
      `${reference}/file_offsets`,
      `${reference}/prg_view`,
      `${reference}/data_reads/0`,
      `${reference}/data_reads/1`,
      `${reference}/data_reads/2`,
      `${reference}/cpu_after/${register}`,
      ...(bits === undefined
        ? []
        : [`${reference}/cpu_after/register_bits/${register}`]),
    ],
  };
}
