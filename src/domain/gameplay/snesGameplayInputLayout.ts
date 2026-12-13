import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import type {
  GameplayInputLayoutDescriptor,
  GameplayInputLayoutHypothesis,
} from "./cartridgeGameplay.js";
import { snesGameplayMemoryPurpose } from "./snesGameplayAccesses.js";

/** Nintendo SNES Development Manual, Book I, CPU Registers 2-28-9.
 * JOY3/4 are the second data lines on connectors 1/2, not player identities.
 * This standard-controller format establishes neither a device nor a fresh sample.
 */
export function snesGameplayAutoInputLayout(
  address: number | null,
): GameplayInputLayoutDescriptor | null {
  if (
    address === null ||
    !Number.isInteger(address) ||
    address < 0 ||
    address > 0xffffff ||
    ((address >>> 16) & 0x7f) >= 0x40
  )
    return null;
  const offset = (address & 65535) - 0x4218;
  if (offset < 0 || offset > 7) return null;
  const channel = offset < 2 ? 1 : offset < 4 ? 2 : offset < 6 ? 3 : 4,
    high = (offset & 1) !== 0;
  return {
    layout: "snes-standard-controller-auto",
    qualification: "standard-layout-hypothesis",
    channel,
    byte: high ? "high" : "low",
    connector: channel === 1 || channel === 3 ? 1 : 2,
    data_line: channel <= 2 ? 0 : 1,
    buttons: high
      ? [
          { mask: 128, button: "B" },
          { mask: 64, button: "Y" },
          { mask: 32, button: "Select" },
          { mask: 16, button: "Start" },
          { mask: 8, button: "Up" },
          { mask: 4, button: "Down" },
          { mask: 2, button: "Left" },
          { mask: 1, button: "Right" },
        ]
      : [
          { mask: 128, button: "A" },
          { mask: 64, button: "X" },
          { mask: 32, button: "L" },
          { mask: 16, button: "R" },
        ],
    prerequisites: [
      "standard-controller-data-format",
      "completed-automatic-read",
      "valid-serial-protocol",
    ],
  };
}

export function snesGameplayInputLayoutHypotheses(
  graph: SnesCodeDiscovery,
): GameplayInputLayoutHypothesis[] {
  const hypotheses: GameplayInputLayoutHypothesis[] = [];
  for (const state of graph.states) {
    if (
      state.status !== "decoded" ||
      snesGameplayMemoryPurpose(state) !== "data"
    )
      continue;
    for (const [index, read] of state.data_reads.entries()) {
      if (read.source !== "unavailable") continue;
      const descriptor = snesGameplayAutoInputLayout(read.cpu_address);
      if (descriptor === null) continue;
      const stateRef = `/discovery/states/${state.index}`,
        accessRef = `${stateRef}/data_reads/${index}`;
      hypotheses.push({
        ...descriptor,
        access_ref: accessRef,
        source_refs: [
          accessRef,
          `${accessRef}/cpu_address`,
          `${stateRef}/instruction`,
        ],
      });
    }
  }
  return hypotheses;
}
