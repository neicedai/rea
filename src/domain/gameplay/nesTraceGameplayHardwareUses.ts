import type { NesCodePath } from "../nesCodeTrace.js";
import { nesByteCandidates } from "../nesByteValue.js";
import {
  nesOamByteLayout,
  nesOamDestinationMask,
  nesOamField,
} from "../nesOamByteLayout.js";
import type { GameplayStateChangeFact } from "./cartridgeGameplay.js";
import type { GameplayHardwareUse } from "./gameplayHardwareUses.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import type { NesTraceGameplayDmaPacket } from "./nesTraceGameplayDmaReads.js";
import type { nesTraceGameplayMemoryFlowIndex } from "./nesTraceGameplayMemoryFlow.js";

type Memory = ReturnType<typeof nesTraceGameplayMemoryFlowIndex>;
type Use = Extract<
  GameplayHardwareUse,
  { qualification: "conditional-trace-hardware-use" }
>;
type Destination = Use["destination"];
type Mapped = Extract<
  NesCodePath["mapper_trace"],
  { status: "derived"; ppu_trace: unknown }
>;
type Operation = Mapped["ppu_trace"]["operations"][number];
type Located = { operation: Operation; reference: string };
type Bound = Located & { event_ref: string };
type Writer = NonNullable<Use["source_writer"]>;

function packetPageMatches(
  packet: NesTraceGameplayDmaPacket,
  event: Mapped["steps"][number]["event"],
): boolean {
  if (event.kind !== "oam-dma" || typeof event.page !== "number") return false;
  const page = event.page;
  return packet.reads.every(
    (entry) => entry.read.address === page * 256 + entry.offset,
  );
}

function unknownReasons(
  entry: NesTraceGameplayDmaPacket["reads"][number],
  writer: Writer | null,
  destination: Destination,
  located: readonly Bound[] | null,
): Use["unknown_reasons"] {
  const result: Use["unknown_reasons"] = [];
  if (writer === null)
    result.push(
      entry.read.address !== null && entry.read.address < 0x2000
        ? "source-writer-unproved"
        : "source-not-ram",
    );
  if (located === null) result.push("transfer-unverified");
  if (destination.status !== "written") result.push("destination-unverified");
  if (destination.address === null) result.push("destination-address-unknown");
  if (destination.field === null) result.push("destination-field-unknown");
  return result;
}

function emptyDestination(): Destination {
  return {
    kind: "nes-oam",
    operation_ref: null,
    start_address_ref: null,
    address: null,
    sprite_index: null,
    field: null,
    destination_mask: null,
    status: "unverified",
  };
}

/** Preserve common format facts without expanding possible rotations into destination lists. */
function commonLayout(addresses: readonly number[]) {
  const first = addresses[0];
  if (first === undefined)
    return {
      address: null,
      sprite_index: null,
      field: null,
      destination_mask: null,
    };
  const layout = nesOamByteLayout(first);
  let address: number | null = first,
    sprite_index: number | null = layout.sprite_index,
    field: Destination["field"] = layout.field,
    destination_mask: Destination["destination_mask"] = layout.destination_mask;
  for (const candidate of addresses) {
    if (address !== candidate) address = null;
    if (sprite_index !== Math.floor(candidate / 4)) sprite_index = null;
    if (field !== nesOamField(candidate)) field = null;
    if (destination_mask !== nesOamDestinationMask(candidate))
      destination_mask = null;
  }
  return { address, sprite_index, field, destination_mask };
}

class HardwareUses {
  private readonly mapped: Mapped | null;
  private readonly operations: Map<number, Located | null>;
  private readonly writes: Map<string, Writer | null>;
  constructor(
    private readonly trace: NesCodePath,
    private readonly memory: Memory,
    facts: readonly GameplayStateChangeFact[],
    private readonly allocation?: GameplayAllocation,
  ) {
    const mapped = trace.mapper_trace;
    this.mapped =
      mapped.status === "derived" && "ppu_trace" in mapped ? mapped : null;
    allocation?.reserve(
      1024 + (this.mapped?.ppu_trace.operations.length ?? 0) * 256,
      "nes-hardware-consumer-index",
    );
    this.operations = new Map();
    this.writes = new Map();
    for (const [position, operation] of (
      this.mapped?.ppu_trace.operations ?? []
    ).entries()) {
      const previous = this.operations.has(operation.event_index);
      this.operations.set(
        operation.event_index,
        previous
          ? null
          : {
              operation,
              reference: `/code_trace/mapper_trace/ppu_trace/operations/${position}`,
            },
      );
    }
    for (const fact of facts)
      for (const write of fact.writes) {
        if (
          write.certainty !== "definite" ||
          (write.phase !== "store" && write.phase !== "rmw-result")
        )
          continue;
        allocation?.reserve(
          256 + write.write_ref.length * 2,
          "nes-hardware-final-write-index",
        );
        this.writes.set(
          write.write_ref,
          this.writes.has(write.write_ref)
            ? null
            : {
                point_id: fact.point_id,
                write_ref: write.write_ref,
                write_byte_position: write.byte_position,
                qualification: "conditional-trace-last-writer",
              },
        );
      }
  }
  private located(packet: NesTraceGameplayDmaPacket): Bound[] | null {
    if (this.mapped === null) return null;
    const { start, count } = packet.mapper_event_range,
      steps = this.mapped.steps;
    if (!Number.isSafeInteger(start + count) || start + count > steps.length)
      return null;
    this.allocation?.reserve(256 + count * 128, "nes-hardware-event-range");
    const result: Bound[] = [],
      base = this.mapped.ppu_trace.initial.next_event_index;
    for (let index = start; index < start + count; index++) {
      const step = steps[index];
      if (step === undefined || step.index !== index) return null;
      const event = step.event,
        selected =
          packet.kind === "packet"
            ? event.kind === "oam-dma"
            : event.kind === "cpu-write" && event.address === 0x2004;
      if (!selected) continue;
      const located = this.operations.get(base + step.index);
      if (located == null) return null;
      if (packet.kind === "packet") {
        if (
          located.operation.kind !== "oam-dma" ||
          !packetPageMatches(packet, event)
        )
          return null;
      } else if (located.operation.kind !== "cpu-port") return null;
      result.push({
        ...located,
        event_ref: `/code_trace/mapper_trace/steps/${index}`,
      });
    }
    return result.length === (packet.kind === "packet" ? 1 : 256)
      ? result
      : null;
  }
  private destination(
    packet: NesTraceGameplayDmaPacket,
    offset: number,
    located: readonly Bound[] | null,
  ): Destination {
    const selected = located?.[packet.kind === "packet" ? 0 : offset];
    if (selected === undefined) return emptyDestination();
    const { operation, reference } = selected;
    this.allocation?.reserve(8192, "nes-hardware-destination-layout");
    if (operation.kind === "oam-dma") {
      const addresses = nesByteCandidates(operation.start_address).map(
        (start) => (start + offset) & 255,
      );
      return {
        kind: "nes-oam",
        operation_ref: reference,
        start_address_ref: `${reference}/start_address`,
        ...commonLayout(addresses),
        status: operation.write.status,
      };
    }
    const addresses: number[] = [];
    this.allocation?.reserve(
      128 + (operation.write?.destinations.length ?? 0) * 64,
      "nes-hardware-put-destinations",
    );
    for (const destination of operation.write?.destinations ?? [])
      if (destination.space === "oam" && destination.address < 256)
        addresses.push(destination.address);
    return {
      kind: "nes-oam",
      operation_ref: reference,
      start_address_ref:
        "before" in operation && "oam" in operation.before
          ? `${reference}/before/oam/address`
          : null,
      ...commonLayout(addresses),
      status: operation.write?.status === "written" ? "written" : "unverified",
    };
  }
  private context(packet: NesTraceGameplayDmaPacket): Use["context"] {
    const following = this.trace.instructions[packet.before_instruction_index];
    if (following !== undefined)
      return { point_id: `nes-trace:${following.index}`, phase: "before" };
    const previous =
      this.trace.instructions[packet.before_instruction_index - 1];
    return packet.before_instruction_index === this.trace.instructions.length &&
      previous !== undefined
      ? { point_id: `nes-trace:${previous.index}`, phase: "after" }
      : null;
  }
  project(): Use[] {
    const result: Use[] = [];
    for (const packet of this.memory.dma_packets) {
      const located = this.located(packet),
        context = this.context(packet);
      for (const entry of packet.reads) {
        this.allocation?.reserve(
          2048 + entry.read_ref.length * 4 + packet.transfer_ref.length * 4,
          "nes-hardware-use",
        );
        const physical = this.memory.dma_read_writers.get(entry.read_ref),
          candidate =
            physical === undefined ? null : this.writes.get(physical.reference),
          source_writer =
            candidate != null && candidate.point_id === physical?.point
              ? candidate
              : null,
          destination = this.destination(packet, entry.offset, located),
          unknown_reasons = unknownReasons(
            entry,
            source_writer,
            destination,
            located,
          );
        if (context === null) unknown_reasons.push("scope-context-unproved");
        result.push({
          source_writer,
          read_ref: entry.read_ref,
          read_point_id: `nes-oam-dma:${packet.ordinal}:${entry.offset}`,
          transfer_ref: packet.transfer_ref,
          context,
          qualification: "conditional-trace-hardware-use",
          destination,
          unknown_reasons,
          source_refs: gameplayReferences(
            this.allocation,
            "nes-hardware-use-proof",
            [
              entry.read_ref,
              `${entry.read_ref}/ram_origins`,
              packet.transfer_ref,
              packet.mapper_event_range_ref,
            ],
            source_writer === null ? [] : [source_writer.write_ref],
            source_writer === null ? [] : (physical?.source_refs ?? []),
            destination.operation_ref === null
              ? []
              : [destination.operation_ref],
            destination.start_address_ref === null
              ? []
              : [destination.start_address_ref],
            located?.[packet.kind === "packet" ? 0 : entry.offset]
              ?.event_ref === undefined
              ? []
              : [
                  located[packet.kind === "packet" ? 0 : entry.offset]!
                    .event_ref,
                ],
          ),
        });
      }
    }
    return result;
  }
}

/** Hardware consumers do not become operands, input candidates, gameplay effects or CPU continuations. */
export function nesTraceGameplayHardwareUses(
  trace: NesCodePath,
  memory: Memory,
  graph: { state_change_facts: readonly GameplayStateChangeFact[] },
  allocation?: GameplayAllocation,
): { hardware_uses?: GameplayHardwareUse[] } {
  if (memory.dma_packets.length === 0) return {};
  const hardware_uses = new HardwareUses(
    trace,
    memory,
    graph.state_change_facts,
    allocation,
  ).project();
  return hardware_uses.length === 0 ? {} : { hardware_uses };
}
