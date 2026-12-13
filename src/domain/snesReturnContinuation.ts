import type { SnesCodeDiscovery } from "./snesCodeDiscovery.js";
import type { SnesCallFrame } from "./snesControlFlow.js";

/** Consuming an intact frame proves its nominal continuation only at the exact raw CPU address. */
export const resumedSnesFrames = (
  frames: readonly SnesCallFrame[],
  edges: readonly Pick<
    SnesCodeDiscovery["edges"][number],
    "kind" | "admission" | "frame_index" | "target_address"
  >[],
): ReadonlySet<number> => {
  const resumed = new Set<number>();
  for (const edge of edges) {
    if (
      edge.kind !== "return" ||
      edge.admission !== "followed" ||
      edge.frame_index === null
    )
      continue;
    const frame = frames[edge.frame_index];
    if (frame !== undefined && edge.target_address === frame.return_address)
      resumed.add(edge.frame_index);
  }
  return resumed;
};
