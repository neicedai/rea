import type { NesCodePath, NesDataRead } from "../nesCodeTrace.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

export type NesTraceGameplayDmaRead = {
  read: NesDataRead;
  read_ref: string;
  offset: number;
};
export type NesTraceGameplayDmaPacket = {
  ordinal: number;
  kind: "packet" | "ordered";
  before_instruction_index: number;
  transfer_ref: string;
  mapper_event_range: { start: number; count: number };
  mapper_event_range_ref: string;
  reads: readonly NesTraceGameplayDmaRead[];
};
type Ordered = Extract<
  NesCodePath,
  { cpu_dma: unknown }
>["cpu_dma"]["transfers"][number];

function orderedReads(
  transfer: Ordered,
  reference: string,
  allocation?: GameplayAllocation,
): NesTraceGameplayDmaRead[] | null {
  allocation?.reserve(
    512 + transfer.cpu_bus_cycles.length * 128,
    "nes-hardware-ordered-reads",
  );
  const result: NesTraceGameplayDmaRead[] = [];
  let held: { read: NesDataRead; read_ref: string } | null = null;
  for (const [position, cycle] of transfer.cpu_bus_cycles.entries()) {
    if (cycle.kind === "read") {
      if (cycle.role === "data") {
        if (held !== null) return null;
        allocation?.reserve(
          192 + reference.length * 2,
          "nes-hardware-ordered-read",
        );
        held = {
          read: cycle.read,
          read_ref: `${reference}/cpu_bus_cycles/${position}/read`,
        };
      } else if (cycle.role !== "dummy" && !cycle.role.startsWith("dmc-"))
        return null;
      continue;
    }
    const offset = result.length;
    if (
      cycle.role !== "data" ||
      cycle.write_index !== offset ||
      transfer.writes[cycle.write_index]?.address !== 0x2004 ||
      held === null ||
      held.read.address !== transfer.page * 256 + offset
    )
      return null;
    result.push({ ...held, offset });
    held = null;
  }
  return result.length === 256 && held === null ? result : null;
}

/** Only committed DMA records supply endpoints; stop/frontier prefixes never enter this list. */
export function nesTraceGameplayDmaPackets(
  trace: NesCodePath,
  allocation?: GameplayAllocation,
): readonly NesTraceGameplayDmaPacket[] {
  allocation?.reserve(512, "nes-hardware-dma-packets");
  const packets: NesTraceGameplayDmaPacket[] = [];
  for (const instruction of trace.instructions) {
    if (!("oam_dma_reads" in instruction)) continue;
    allocation?.reserve(
      1024 + instruction.oam_dma_reads.length * 256,
      "nes-hardware-packet-reads",
    );
    const reference = `/code_trace/instructions/${instruction.index}/oam_dma_reads`;
    packets.push({
      ordinal: packets.length,
      kind: "packet",
      before_instruction_index: instruction.index,
      transfer_ref: reference,
      mapper_event_range: instruction.mapper_event_range,
      mapper_event_range_ref: `/code_trace/instructions/${instruction.index}/mapper_event_range`,
      reads: instruction.oam_dma_reads.map((read, offset) => ({
        read,
        offset,
        read_ref: `${reference}/${offset}`,
      })),
    });
  }
  if ("cpu_dma" in trace)
    for (const [position, transfer] of trace.cpu_dma.transfers.entries()) {
      const reference = `/code_trace/cpu_dma/transfers/${position}`;
      const reads = orderedReads(transfer, reference, allocation);
      if (reads === null) continue;
      allocation?.reserve(384, "nes-hardware-ordered-packet");
      packets.push({
        ordinal: packets.length,
        kind: "ordered",
        before_instruction_index: transfer.before_instruction_index,
        transfer_ref: reference,
        mapper_event_range: transfer.mapper_event_range,
        mapper_event_range_ref: `${reference}/mapper_event_range`,
        reads,
      });
    }
  return packets;
}
