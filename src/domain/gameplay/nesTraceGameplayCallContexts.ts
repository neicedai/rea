import type { NesCodePath } from "../nesCodeTrace.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import type { NesGameplayCallContext } from "./gameplayCallContext.js";
import { nesTraceGameplayPhases } from "./nesTraceGameplayPhases.js";
import type { NesTraceGameplayPhase } from "./nesTraceGameplayPhases.js";

type Instruction = NesCodePath["instructions"][number];
type Writer = { instruction: number; write: number };
type Frame = {
  call: Instruction;
  entry: Instruction;
  before_sp: number;
  after_sp: number;
};
type StackOwner = {
  writers: ReadonlyMap<number, Writer>;
  allocation?: GameplayAllocation | undefined;
};
const ref = (index: number) => `/code_trace/instructions/${index}`;
const point = (index: number) => `nes-trace:${index}`;

function callFrame(
  call: Instruction,
  entry: Instruction | undefined,
  previous: Instruction | undefined,
): Frame | null {
  if (
    call.encoding !== "official" ||
    call.addressing_mode !== "abs" ||
    !/^20[0-9a-f]{4}$/u.test(call.bytes_hex) ||
    call.writes.length !== 2 ||
    call.data_reads.length !== 0 ||
    call.cpu_after.sp === null ||
    entry === undefined
  )
    return null;
  const [high, low] = call.writes,
    returnWord = (call.address + 2) & 65535,
    target =
      Number.parseInt(call.bytes_hex.slice(2, 4), 16) |
      (Number.parseInt(call.bytes_hex.slice(4, 6), 16) << 8);
  if (
    high!.address < 0x100 ||
    high!.address > 0x1ff ||
    low!.address !== 0x100 + ((high!.address - 0x101) & 255) ||
    high!.value !== returnWord >> 8 ||
    low!.value !== (returnWord & 255) ||
    call.cpu_after.sp !== ((high!.address - 0x102) & 255) ||
    (previous !== undefined &&
      previous.cpu_after.sp !== high!.address - 0x100) ||
    call.next_address !== target ||
    entry.address !== target
  )
    return null;
  return {
    call,
    entry,
    before_sp: high!.address - 0x100,
    after_sp: call.cpu_after.sp,
  };
}

function stackPair<Byte extends 0 | 1>(
  frame: Frame,
  instruction: Instruction,
  byte: Byte,
  { writers, allocation }: StackOwner,
):
  | (Omit<NesGameplayCallContext["stack_pairs"][number], "byte_position"> & {
      byte_position: Byte;
    })
  | null {
  const writeIndex = byte === 0 ? 1 : 0,
    write = frame.call.writes[writeIndex]!,
    read = instruction.data_reads[byte]!,
    writer = writers.get(write.address),
    origin = read.ram_origins[0];
  if (
    read.address !== write.address ||
    read.value !== write.value ||
    read.file_offset !== null ||
    read.mapper_origins.length !== 0 ||
    read.ram_origins.length !== 1 ||
    origin === undefined ||
    origin.region !== "internal-ram" ||
    origin.byte_index !== 0 ||
    origin.ram_address !== write.address ||
    !("instruction_index" in origin) ||
    origin.instruction_index !== frame.call.index ||
    origin.write_index !== writeIndex ||
    writer?.instruction !== frame.call.index ||
    writer.write !== writeIndex
  )
    return null;
  allocation?.reserve(1024, "nes-source-call-stack-pair");
  const read_ref = `${ref(instruction.index)}/data_reads/${byte}`;
  return {
    byte_position: byte,
    address: write.address,
    write_ref: `${ref(frame.call.index)}/writes/${writeIndex}`,
    read_ref,
    origin_ref: `${read_ref}/ram_origins/0`,
  };
}

function returned(
  frame: Frame,
  instruction: Instruction,
  owner: StackOwner & {
    previous: Instruction | undefined;
    continuation: Instruction | undefined;
  },
): NesGameplayCallContext | null {
  const { previous, continuation, allocation } = owner;
  const continuation_address = (frame.call.address + 3) & 65535;
  if (
    instruction.encoding !== "official" ||
    instruction.addressing_mode !== "imp" ||
    instruction.bytes_hex !== "60" ||
    instruction.writes.length !== 0 ||
    instruction.data_reads.length !== 2 ||
    previous?.cpu_after.sp !== frame.after_sp ||
    instruction.cpu_after.sp !== frame.before_sp ||
    instruction.next_address !== continuation_address ||
    continuation?.address !== continuation_address
  )
    return null;
  const low = stackPair(frame, instruction, 0, owner),
    high = stackPair(frame, instruction, 1, owner);
  if (low === null || high === null) return null;
  allocation?.reserve(2048, "nes-source-call-context");
  const call_ref = ref(frame.call.index),
    return_ref = ref(instruction.index),
    entry_ref = ref(frame.entry.index),
    continuation_ref = ref(continuation.index);
  return {
    qualification: "conditional-trace-call-return",
    call_point_id: point(frame.call.index),
    entry_point_id: point(frame.entry.index),
    return_point_id: point(instruction.index),
    continuation_point_id: point(continuation.index),
    call_ref,
    return_ref,
    continuation_address,
    stack_pairs: [low, high],
    source_refs: gameplayReferences(allocation, "nes-source-call-proof", [
      call_ref,
      `${call_ref}/bytes_hex`,
      `${call_ref}/next_address`,
      `${call_ref}/cpu_after/sp`,
      entry_ref,
      return_ref,
      `${return_ref}/next_address`,
      `${return_ref}/cpu_after/sp`,
      continuation_ref,
      low.write_ref,
      low.read_ref,
      low.origin_ref,
      high.write_ref,
      high.read_ref,
      high.origin_ref,
    ]),
  };
}

function controlBoundaryPoints(
  trace: NesCodePath,
  phases: ReadonlyMap<number, NesTraceGameplayPhase>,
  allocation?: GameplayAllocation,
): string[] {
  allocation?.reserve(128, "nes-source-control-boundaries");
  const result: string[] = [];
  for (const index of phases.keys()) {
    if (
      trace.instructions[index]?.index !== index &&
      !(index === trace.instructions.length && trace.stop.address !== null)
    )
      continue;
    allocation?.reserve(128, "nes-source-control-boundary");
    result.push(
      index === trace.instructions.length ? "nes-trace:stop" : point(index),
    );
  }
  return result;
}

function remember(
  instruction: Instruction,
  writers: Map<number, Writer>,
  allocation?: GameplayAllocation,
) {
  for (const [write, value] of instruction.writes.entries()) {
    if (value.address >= 0x2000) continue;
    const address = value.address & 0x7ff;
    if (address < 0x100 || address > 0x1ff) continue;
    allocation?.reserve(128, "nes-source-call-writer");
    writers.set(address, { instruction: instruction.index, write });
  }
}

/** Balanced source calls require their actual stack writers, reads and committed continuations. */
export function nesTraceGameplayCallContexts(
  trace: NesCodePath,
  allocation?: GameplayAllocation,
): {
  call_contexts: NesGameplayCallContext[];
  control_boundary_point_ids: string[];
} {
  allocation?.reserve(1024, "nes-source-call-indices");
  const phases = nesTraceGameplayPhases(trace, { allocation }),
    writers = new Map<number, Writer>(),
    frames: Frame[] = [],
    call_contexts: NesGameplayCallContext[] = [],
    control_boundary_point_ids = controlBoundaryPoints(
      trace,
      phases,
      allocation,
    );
  for (const [index, instruction] of trace.instructions.entries()) {
    const previous = trace.instructions[index - 1],
      discontinuity =
        phases.has(index) ||
        (previous !== undefined &&
          previous.next_address !== instruction.address);
    if (discontinuity || instruction.index !== index) {
      frames.length = 0;
      writers.clear();
    }
    if (instruction.index !== index) continue;
    if (instruction.mnemonic === "BRK" || instruction.mnemonic === "RTI") {
      frames.length = 0;
      writers.clear();
    }
    if (instruction.mnemonic === "RTS") {
      const frame = frames.pop();
      const proof =
        frame === undefined || phases.has(index + 1)
          ? null
          : returned(frame, instruction, {
              previous,
              continuation: trace.instructions[index + 1],
              writers,
              allocation,
            });
      if (proof === null) frames.length = 0;
      else call_contexts.push(proof);
    }
    remember(instruction, writers, allocation);
    if (instruction.mnemonic !== "JSR") continue;
    allocation?.reserve(128, "nes-source-call-frame");
    const frame = phases.has(index + 1)
      ? null
      : callFrame(
          instruction,
          trace.instructions[index + 1],
          discontinuity ? undefined : previous,
        );
    if (frame === null) frames.length = 0;
    else frames.push(frame);
  }
  return { call_contexts, control_boundary_point_ids };
}
