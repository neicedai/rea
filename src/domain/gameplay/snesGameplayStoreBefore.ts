import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import type { GameplayStoreBeforeRead } from "./gameplayStoreBefore.js";
import { snesGameplayMemoryPurpose } from "./snesGameplayAccesses.js";
import type { SnesGameplayLocalMemory } from "./snesGameplayLocalMemory.js";

/** Preserve actual target reads through the same physical owner that admits write/read flows. */
export function snesGameplayStoreBefore(
  graph: SnesCodeDiscovery,
  memory: SnesGameplayLocalMemory,
  allocation?: GameplayAllocation,
) {
  allocation?.reserve(128, "snes-store-before-output");
  const result: GameplayStoreBeforeRead[] = [];
  for (const state of graph.states) {
    if (
      state.status !== "decoded" ||
      snesGameplayMemoryPurpose(state) !== "data" ||
      !["STA", "STX", "STY", "STZ"].includes(state.instruction.mnemonic)
    )
      continue;
    for (const writeIndex of state.ram_writes) {
      const write = graph.ram_writes[writeIndex]!;
      if (
        !write.definite ||
        (write.source.kind !== "register" && write.source.kind !== "zero") ||
        (write.byte_index !== 0 && write.byte_index !== 1)
      )
        continue;
      const preserved = memory.preservedReadBefore(
        state.index,
        write.ram_offset,
      );
      if (preserved === null) continue;
      const read_ref = `/discovery/states/${preserved.state.index}/data_reads/${preserved.position}`,
        write_ref = `/discovery/ram_writes/${write.index}`;
      allocation?.reserve(1024, "snes-store-before-record");
      result.push({
        effect_point_id: `snes-state:${state.index}`,
        write_ref,
        write_byte_position: write.byte_index,
        read_ref,
        read_point_id: `snes-state:${preserved.state.index}`,
        history: {
          point_ids: preserved.point_ids,
          transfer_refs: preserved.transfer_refs,
        },
        qualification: "local-discovery-store-before",
        source_refs: gameplayReferences(
          allocation,
          "snes-store-before-proof",
          [
            read_ref,
            write_ref,
            `/discovery/ram_writes/${write.index}/source`,
            "/discovery/roots",
            "/discovery/edges",
          ],
          preserved.source_refs,
        ),
      });
    }
  }
  return result.length === 0 ? {} : { store_before_reads: result };
}
