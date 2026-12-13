import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import type { GameplayHardwareUse } from "./gameplayHardwareUses.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import type { SnesGameplayMemoryGraph } from "./snesGameplayMemoryGraph.js";
import { SnesGameplayMemoryWriters } from "./snesGameplayMemoryWriters.js";
import { SnesGameplayMemoryTerminals } from "./snesGameplayMemoryTerminals.js";

type Transfer = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "dma-transfer" }
>;
type Use = Extract<
  GameplayHardwareUse,
  { qualification: "local-discovery-hardware-use" }
>;
function destination(
  state: Transfer,
  allocation: GameplayAllocation | undefined,
): Use["destination"] {
  allocation?.reserve(
    256 + (state.io_writes.length + state.other_writes.length) * 128,
    "snes-hardware-destination",
  );
  let write_ref: string | null = null,
    count = 0;
  for (const field of ["io_writes", "other_writes"] as const)
    for (const [position, write] of state[field].entries())
      if (
        write.definite &&
        write.cpu_address === state.transfer.b_address &&
        write.byte_index === 0 &&
        write.source.kind === "data" &&
        write.source.read_index === 0
      ) {
        count++;
        write_ref = `/discovery/states/${state.index}/${field}/${position}`;
      }
  const written = state.transfer.b_valid && count === 1;
  return {
    kind: "snes-bbus",
    address: state.transfer.b_address,
    write_ref: written ? write_ref : null,
    status: written ? "written" : "unverified",
  };
}

function hardwareUse(
  state: Transfer,
  terminals: SnesGameplayMemoryTerminals,
  allocation: GameplayAllocation | undefined,
): Use | null {
  if (state.data_reads[0] === undefined) return null;
  allocation?.reserve(2048, "snes-hardware-use-byte");
  const read = state.data_reads[0],
    ref = `/discovery/states/${state.index}`,
    read_ref = `${ref}/data_reads/0`,
    target = destination(state, allocation),
    reasons: Use["unknown_reasons"] = [],
    originalRead =
      read.cpu_address === state.transfer.a_address && state.transfer.a_valid,
    ram =
      (read.source === "ram" || read.source === "wram-port") &&
      read.ram_offset !== null,
    writer =
      ram && originalRead ? terminals.before(state, read.ram_offset!) : null;
  let source_writer: Use["source_writer"] = null;
  if (!ram) reasons.push("source-not-ram");
  else if (writer === null || writer.write.state_index !== writer.state.index)
    reasons.push("source-writer-unproved");
  else
    source_writer = {
      point_id: `snes-state:${writer.state.index}`,
      write_ref: `/discovery/ram_writes/${writer.write.index}`,
      write_byte_position:
        writer.write.byte_index === 0 || writer.write.byte_index === 1
          ? writer.write.byte_index
          : null,
      qualification: writer.joined
        ? "local-join-last-writer"
        : "local-path-last-writer",
    };
  if (!originalRead && read.source !== "dma-blocked")
    reasons.push("transfer-unverified");
  if (target.status !== "written") reasons.push("destination-unverified");
  return {
    source_writer,
    context: { point_id: `snes-state:${state.index}`, phase: "transfer" },
    read_ref,
    read_point_id: `snes-state:${state.index}`,
    transfer_ref: `${ref}/transfer`,
    qualification: "local-discovery-hardware-use",
    destination: target,
    unknown_reasons: reasons,
    source_refs: gameplayReferences(
      allocation,
      "snes-hardware-use-proof",
      [
        ref,
        read_ref,
        `${ref}/transfer`,
        `${ref}/facts`,
        `${ref}/facts_after`,
        `${ref}/io_writes`,
        `${ref}/other_writes`,
      ],
      target.write_ref === null ? [] : [target.write_ref],
      writer === null ? [] : terminals.references(writer),
    ),
  };
}

/** Original MDMA bytes name their B-bus consumer; no CPU operand or gameplay role is invented. */
export function snesGameplayHardwareUses(
  graph: SnesCodeDiscovery,
  memory: SnesGameplayMemoryGraph,
  allocation?: GameplayAllocation,
): GameplayHardwareUse[] {
  if (
    !graph.states.some(
      (state) =>
        state.status === "dma-transfer" &&
        state.transfer.direction === "a-to-b",
    )
  )
    return [];
  allocation?.reserve(768, "snes-hardware-use-owner");
  const writers = new SnesGameplayMemoryWriters(graph, memory, allocation),
    terminals = new SnesGameplayMemoryTerminals(graph, writers, allocation),
    uses: GameplayHardwareUse[] = [];
  for (const state of graph.states) {
    if (
      state.status !== "dma-transfer" ||
      state.transfer.direction !== "a-to-b"
    )
      continue;
    const use = hardwareUse(state, terminals, allocation);
    if (use !== null) uses.push(use);
  }
  return uses;
}
