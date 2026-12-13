import type { SnesCodeDiscovery } from "./snesCodeDiscovery.js";
import { isDeepStrictEqual } from "node:util";
import { planSnesInterruptEntry } from "./snesInterrupt.js";
import {
  SNES_MODE_EDGES,
  snesModeEdges,
  snesModeContinuation,
  snesModeFlagValue,
  SNES_MODE_CAUSE_FLAGS,
} from "./snesModeCondition.js";

type Issue = (path: (string | number)[], message: string) => void;
export const validateSnesModeConditions = (
  graph: SnesCodeDiscovery,
  issue: Issue,
): void => {
  const byState = new Map<number, SnesCodeDiscovery["edges"]>();
  for (const edge of graph.edges) {
    const edges = byState.get(edge.from_state) ?? [];
    edges.push(edge);
    byState.set(edge.from_state, edges);
  }
  for (const state of graph.states) {
    const edges = byState.get(state.index) ?? [];
    if (state.status !== "mode-condition") {
      if (
        edges.some((edge) => SNES_MODE_EDGES.some((kind) => kind === edge.kind))
      )
        issue(
          ["states", state.index],
          "Only a mode checkpoint can own mode alternatives.",
        );
      continue;
    }
    const path = ["states", state.index];
    const event =
      state.facts.interrupt_schedule === null
        ? undefined
        : graph.interrupt_schedules[state.facts.interrupt_schedule]?.events[
            state.facts.interrupt_event_index
          ];
    const hdma =
      state.facts.hdma_schedule === null
        ? undefined
        : graph.hdma_schedules[state.facts.hdma_schedule]?.events[
            state.facts.hdma_event_index
          ];
    const hardware = state.cause === "nmi" || state.cause === "irq";
    if (
      snesModeFlagValue(state.facts, state.context, state.flag) !== null ||
      !SNES_MODE_CAUSE_FLAGS[state.cause].includes(state.flag) ||
      !isDeepStrictEqual(state.facts_after, state.facts) ||
      state.effects.length !== 0 ||
      state.facts.dma_cursor !== null ||
      state.facts.stack_bus_cursor !== null ||
      state.facts.hdma_cursor !== null ||
      hdma?.before_address === state.address ||
      (hardware
        ? event?.before_address !== state.address ||
          event.kind !== state.cause ||
          planSnesInterruptEntry(
            state.cause === "nmi" ? "nmi" : "irq",
            state.context,
            state.facts.interrupt_disable,
          ).admission !== "mode"
        : event?.before_address === state.address)
    )
      issue(
        path,
        "A mode checkpoint requires its exact unknown flag and pending trigger after all transfers, preserving facts without entry or CPU effects.",
      );
    if (edges.length !== 2)
      issue(
        path,
        "A mode checkpoint must retain both alternatives for its flag.",
      );
    for (const [position, kind] of snesModeEdges(state.flag).entries()) {
      const edge = edges[position];
      const continuation = snesModeContinuation(
        state.facts,
        state.context,
        state.flag,
        kind,
      );
      const possible = continuation?.possible === true;
      if (
        edge === undefined ||
        edge.kind !== kind ||
        edge.target_address !== state.address ||
        edge.frame_index !== null ||
        edge.pointer_index !== null ||
        edge.stack_reads.length !== 0 ||
        edge.admission !== (possible ? "followed" : "excluded") ||
        edge.reason !==
          (possible
            ? null
            : `The retained ${state.flag.toUpperCase()} constraints exclude this ${kind} alternative.`)
      )
        issue(
          path,
          "Mode edges must retain their exact flag condition, admission and unchanged CPU address without return identity.",
        );
    }
  }
};
