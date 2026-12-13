import type { NesCodePath, NesDataRead } from "../nesCodeTrace.js";
import type {
  GameplayAccess,
  GameplayMemoryFlow,
} from "./cartridgeGameplay.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import { nesTraceGameplayIndirectRead } from "./nesTraceGameplayIndirectAddressSelection.js";
import { nesTraceGameplayPhases } from "./nesTraceGameplayPhases.js";
import {
  nesTraceGameplayDmaPackets,
  type NesTraceGameplayDmaPacket,
} from "./nesTraceGameplayDmaReads.js";

type Instruction = NesCodePath["instructions"][number];
type Writer = {
  instruction: number;
  write: number;
  reference: string;
  point: string;
  unknown_value: boolean;
};
export type NesTraceGameplayDmaWriter = Readonly<Writer> & {
  source_refs?: readonly string[];
};
export type NesTracePreservedRead = {
  instruction: number;
  position: number;
  write_instruction: number;
  write_position: number;
};
const stack = new Set(["PHA", "PHP", "PLA", "PLP", "JSR", "RTS", "RTI", "BRK"]);
const instructionRef = (index: number) => `/code_trace/instructions/${index}`;

export function nesTraceGameplayReadPurpose(
  instruction: Instruction,
  index: number,
): GameplayAccess["purpose"] {
  return stack.has(instruction.mnemonic)
    ? "stack"
    : ((instruction.addressing_mode === "izx" ||
          instruction.addressing_mode === "izy") &&
          index < 2) ||
        (instruction.mnemonic === "JMP" &&
          instruction.addressing_mode === "ind")
      ? "transfer"
      : "data";
}

export function nesTraceGameplayWritePurpose(
  instruction: Instruction,
  index: number,
): GameplayAccess["purpose"] {
  const address = instruction.writes[index]!.address;
  return stack.has(instruction.mnemonic) && address >= 0x100 && address < 0x200
    ? "stack"
    : "data";
}

function actualWriter(
  read: NesDataRead,
  writers: ReadonlyMap<number, Writer>,
): Writer | null {
  if (read.address === null || read.address >= 0x2000) return null;
  const address = read.address & 0x7ff;
  const writer = writers.get(address);
  if (writer === undefined) return null;
  // A null scalar erases the native value-origin proof, not the committed physical bus write.
  if (read.ram_origins.length === 0)
    return read.value === null &&
      writer.unknown_value &&
      read.file_offset === null &&
      read.mapper_origins.length === 0
      ? writer
      : null;
  if (read.ram_origins.length !== 1) return null;
  const origin = read.ram_origins[0]!;
  if (
    origin.region !== "internal-ram" ||
    origin.byte_index !== 0 ||
    origin.ram_address !== address ||
    !("instruction_index" in origin) ||
    origin.instruction_index !== writer.instruction ||
    origin.write_index !== writer.write
  )
    return null;
  return writer;
}

/** Endpoint indices delimit the committed prefix in these original inventories, without quadratic repeated history lists. */
function* physicalHistory(
  trace: NesCodePath,
  allocation: GameplayAllocation | undefined,
): Generator<string> {
  allocation?.reserve(128, "nes-physical-history-inventory");
  yield "/code_trace/instructions";
  if ("interrupts" in trace) {
    allocation?.reserve(128, "nes-physical-history-interrupts");
    yield "/code_trace/interrupts/entries";
  }
}

function readFlow(
  instruction: Instruction,
  index: number,
  readIndex: number,
  owner: {
    writers: ReadonlyMap<number, Writer>;
    trace: NesCodePath;
    allocation: GameplayAllocation | undefined;
  },
): GameplayMemoryFlow | null {
  const { writers, allocation } = owner,
    read = instruction.data_reads[readIndex]!,
    writer = actualWriter(read, writers);
  if (writer === null || read.address === null) return null;
  const address = read.address & 0x7ff;
  allocation?.reserve(
    1024 + writer.reference.length * 2,
    "nes-physical-read-flow",
  );
  const reference = `${instructionRef(index)}/data_reads/${readIndex}`;
  return {
    space: "nes-ram",
    address,
    write_ref: writer.reference,
    write_point_id: writer.point,
    read_ref: reference,
    read_point_id: `nes-trace:${index}`,
    qualification: "conditional-trace-last-writer",
    source_refs:
      read.ram_origins.length === 0
        ? gameplayReferences(
            allocation,
            "nes-physical-unknown-read-proof",
            [writer.reference, reference, instructionRef(index)],
            physicalHistory(owner.trace, allocation),
          )
        : [writer.reference, reference, `${reference}/ram_origins/0`],
  };
}

function rememberWrites(
  instruction: Instruction,
  index: number,
  writers: Map<number, Writer>,
  allocation: GameplayAllocation | undefined,
): void {
  // Reads precede writes; an NMOS RMW's final write replaces its dummy write.
  // Stack writes also invalidate an earlier gameplay data writer.
  for (const [writeIndex, write] of instruction.writes.entries()) {
    if (write.address >= 0x2000) continue;
    const address = write.address & 0x7ff;
    if (nesTraceGameplayWritePurpose(instruction, writeIndex) === "stack")
      writers.delete(address);
    else {
      allocation?.reserve(192, "nes-physical-write-owner");
      writers.set(address, {
        instruction: index,
        write: writeIndex,
        reference: `${instructionRef(index)}/writes/${writeIndex}`,
        point: `nes-trace:${index}`,
        unknown_value: write.value === null,
      });
    }
  }
}
function preserveReads(
  instruction: Instruction,
  index: number,
  owner: {
    readAnchors: Map<number, { instruction: number; position: number }>;
    preservedReads: NesTracePreservedRead[];
    allocation: GameplayAllocation | undefined;
  },
): void {
  const { readAnchors, preservedReads, allocation } = owner;
  for (const [position, read] of instruction.data_reads.entries()) {
    if (
      nesTraceGameplayReadPurpose(instruction, position) !== "data" ||
      read.address === null ||
      read.address >= 0x2000
    )
      continue;
    allocation?.reserve(128, "nes-physical-read-anchor");
    readAnchors.set(read.address & 0x7ff, { instruction: index, position });
  }
  for (const [write_position, write] of instruction.writes.entries()) {
    if (write.address >= 0x2000) continue;
    const address = write.address & 0x7ff,
      anchor = readAnchors.get(address);
    if (anchor !== undefined && anchor.instruction !== index) {
      allocation?.reserve(256, "nes-physical-preserved-read");
      preservedReads.push({
        ...anchor,
        write_instruction: index,
        write_position,
      });
    }
    readAnchors.delete(address);
  }
}

class DmaWriters {
  readonly packets;
  readonly read_writers: Map<string, NesTraceGameplayDmaWriter>;
  private readonly byInstruction: Map<number, NesTraceGameplayDmaPacket[]>;
  constructor(
    private readonly trace: NesCodePath,
    private readonly allocation?: GameplayAllocation,
  ) {
    allocation?.reserve(512, "nes-hardware-writer-containers");
    this.read_writers = new Map();
    this.byInstruction = new Map();
    this.packets = nesTraceGameplayDmaPackets(trace, allocation);
    for (const packet of this.packets) {
      allocation?.reserve(192, "nes-hardware-packet-index");
      const list =
        this.byInstruction.get(packet.before_instruction_index) ?? [];
      list.push(packet);
      this.byInstruction.set(packet.before_instruction_index, list);
    }
  }
  remember(index: number, writers: ReadonlyMap<number, Writer>): void {
    for (const packet of this.byInstruction.get(index) ?? [])
      for (const entry of packet.reads) {
        const writer = actualWriter(entry.read, writers);
        if (writer === null) continue;
        this.allocation?.reserve(
          192 + entry.read_ref.length * 2,
          "nes-hardware-physical-read-writer",
        );
        this.read_writers.set(
          entry.read_ref,
          entry.read.ram_origins.length === 0
            ? {
                ...writer,
                source_refs: gameplayReferences(
                  this.allocation,
                  "nes-hardware-unknown-read-proof",
                  [writer.reference, entry.read_ref, packet.transfer_ref],
                  physicalHistory(this.trace, this.allocation),
                ),
              }
            : writer,
        );
      }
  }
}

/** Physical last writes in the committed prefix, independently checked against raw origins. */
export function nesTraceGameplayMemoryFlowIndex(
  trace: NesCodePath,
  allocation?: GameplayAllocation,
) {
  allocation?.reserve(1024, "nes-physical-flow-index");
  const writers = new Map<number, Writer>();
  const dataflows: GameplayMemoryFlow[] = [];
  const pointerflows = new Map<string, GameplayMemoryFlow>();
  const readAnchors = new Map<
      number,
      { instruction: number; position: number }
    >(),
    preservedReads: NesTracePreservedRead[] = [],
    phases = nesTraceGameplayPhases(trace, { allocation });
  const owner = { writers, readAnchors, preservedReads, trace, allocation },
    dma = new DmaWriters(trace, allocation);
  const killWrites = (writes: Instruction["writes"]) => {
    for (const write of writes)
      if (write.address < 0x2000) writers.delete(write.address & 0x7ff);
  };
  if (trace.entry_interrupt !== null) killWrites(trace.entry_interrupt.writes);
  const entries = "interrupts" in trace ? trace.interrupts.entries : [];
  let entry = 0;
  for (const [index, instruction] of trace.instructions.entries()) {
    if (phases.has(index)) readAnchors.clear();
    while (entries[entry]?.before_instruction_index === index) {
      killWrites(entries[entry]!.writes);
      entry++;
    }
    dma.remember(index, writers);
    const pointer = nesTraceGameplayIndirectRead(instruction);
    for (const readIndex of instruction.data_reads.keys()) {
      const data =
        nesTraceGameplayReadPurpose(instruction, readIndex) === "data";
      if (!data && !(pointer !== undefined && readIndex < 2)) continue;
      const flow = readFlow(instruction, index, readIndex, owner);
      if (flow === null) continue;
      if (data) {
        allocation?.reserve(64, "nes-data-flow-entry");
        dataflows.push(flow);
      } else {
        allocation?.reserve(
          128 + flow.read_ref.length * 2,
          "nes-pointer-flow-entry",
        );
        pointerflows.set(flow.read_ref, flow);
      }
    }
    preserveReads(instruction, index, owner);
    rememberWrites(instruction, index, writers, allocation);
  }
  while (
    entries[entry]?.before_instruction_index === trace.instructions.length
  ) {
    killWrites(entries[entry]!.writes);
    entry++;
  }
  dma.remember(trace.instructions.length, writers);
  return {
    dataflows,
    pointerflows,
    preservedReads,
    dma_packets: dma.packets,
    dma_read_writers: dma.read_writers,
  };
}
