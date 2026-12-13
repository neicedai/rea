import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import type { GameplayMemoryFlow } from "./cartridgeGameplay.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import type { SnesGameplayLocalPath } from "./snesGameplayLocalPath.js";
import type { SnesGameplayMemoryGraph } from "./snesGameplayMemoryGraph.js";
import {
  SnesGameplayMemoryWriters,
  type SnesGameplayMemoryWriter,
} from "./snesGameplayMemoryWriters.js";

type State = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
export type SnesGameplayReadWriter = Pick<
  SnesGameplayMemoryWriter,
  "state" | "write"
> & { flow: GameplayMemoryFlow };
const stateRef = (state: State) => `/discovery/states/${state.index}`;

/** Sparse physical writer queries emit flows; only legacy-local reads expose byte expressions.
 * A numeric read witness never selects or revives a historical physical write. */
export class SnesGameplayLocalMemory {
  private readonly reads = new Map<string, SnesGameplayReadWriter>();
  private readonly memoryFlows: GameplayMemoryFlow[] = [];
  private readonly writers: SnesGameplayMemoryWriters;
  constructor(
    graph: SnesCodeDiscovery,
    path: SnesGameplayLocalPath,
    memory: SnesGameplayMemoryGraph,
    private readonly allocation?: GameplayAllocation,
  ) {
    allocation?.reserve(256, "snes-local-memory-containers");
    this.writers = new SnesGameplayMemoryWriters(graph, memory, allocation);
    for (const state of memory.states()) this.rememberReads(state, path);
  }
  private rememberReads(state: State, path: SnesGameplayLocalPath): void {
    for (const [index, read] of state.data_reads.entries()) {
      if (
        (read.source !== "ram" && read.source !== "wram-port") ||
        read.ram_offset === null
      )
        continue;
      const writer = this.writers.before(state.index, read.ram_offset);
      if (writer === null) continue;
      this.allocation?.reserve(3072, "snes-local-memory-read");
      const read_ref = `${stateRef(state)}/data_reads/${index}`,
        flow = this.flow(state, read.ram_offset, read_ref, writer);
      const compared = path.compare(writer.state.index, state.index);
      if (compared !== null && compared < 0)
        this.reads.set(`${state.index}:${index}`, {
          state: writer.state,
          write: writer.write,
          flow,
        });
      this.memoryFlows.push(flow);
    }
  }
  private flow(
    state: State,
    address: number,
    read_ref: string,
    writer: SnesGameplayMemoryWriter,
  ): GameplayMemoryFlow {
    const reference = `/discovery/ram_writes/${writer.write.index}`;
    return {
      space: "snes-wram",
      address,
      write_ref: reference,
      write_point_id: `snes-state:${writer.state.index}`,
      read_ref,
      read_point_id: `snes-state:${state.index}`,
      qualification: writer.joined
        ? "local-join-last-writer"
        : "local-path-last-writer",
      source_refs: gameplayReferences(
        this.allocation,
        "snes-local-memory-flow-proof",
        [
          reference,
          read_ref,
          `${stateRef(writer.state)}/ram_writes`,
          `${stateRef(writer.state)}/facts_after/ram_version`,
          `${stateRef(state)}/facts/ram_version`,
          "/discovery/edges",
          "/discovery/roots",
          "/discovery/states",
        ],
        this.writers.references(writer, state.index),
      ),
    };
  }
  /** Pointer slots retain their own flows without changing data-read or Boolean output. */
  pointerFlow(state: State, index: number): GameplayMemoryFlow | null {
    const read = state.data_pointer?.source_bytes[index];
    if (
      read === undefined ||
      (read.source !== "ram" && read.source !== "wram-port") ||
      read.ram_offset === null
    )
      return null;
    const writer = this.writers.before(state.index, read.ram_offset);
    if (writer === null) return null;
    this.allocation?.reserve(3072, "snes-pointer-memory-read");
    return this.flow(
      state,
      read.ram_offset,
      `${stateRef(state)}/data_pointer/source_bytes/${index}`,
      writer,
    );
  }
  read(state: State, index: number): SnesGameplayReadWriter | undefined {
    return this.reads.get(`${state.index}:${index}`);
  }
  preservedReadBefore(index: number, offset: number) {
    return this.writers.preservedReadBefore(index, offset);
  }
  flows(): GameplayMemoryFlow[] {
    this.allocation?.reserve(
      128 + this.memoryFlows.length * 64,
      "snes-local-memory-flow-output",
    );
    return [...this.memoryFlows];
  }
}
