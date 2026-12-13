import { isDeepStrictEqual } from "node:util";
import type { SnesCodeDiscovery } from "./snesCodeDiscovery.js";
import {
  SNES_INDEX_VALUE_EDGES,
  snesIndexValueBit,
  snesIndexValueContinuation,
} from "./snesIndexCondition.js";

type Issue = (path: (string | number)[], message: string) => void;
export const validateSnesIndexConditions = (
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
    if (state.status !== "index-value-condition") {
      if (
        edges.some((edge) =>
          SNES_INDEX_VALUE_EDGES.some((kind) => kind === edge.kind),
        )
      )
        issue(
          ["states", state.index],
          "Only a numeric X checkpoint can own index-bit alternatives.",
        );
      continue;
    }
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
    if (
      state.register !== "x" ||
      snesIndexValueBit(state.facts, state.context) !== state.bit_index ||
      !isDeepStrictEqual(state.facts_after, state.facts) ||
      state.facts.dma_cursor !== null ||
      state.facts.dma_pending_trigger !== null ||
      state.facts.stack_bus_cursor !== null ||
      state.facts.hdma_cursor !== null ||
      event?.before_address === state.address ||
      hdma?.before_address === state.address
    )
      issue(
        ["states", state.index],
        "A numeric X checkpoint requires the first unknown effective X bit after pending transfers and events, preserving all incoming facts before instruction effects.",
      );
    if (edges.length !== 2)
      issue(
        ["states", state.index],
        "A numeric X checkpoint must retain both bit alternatives.",
      );
    for (const [position, kind] of SNES_INDEX_VALUE_EDGES.entries()) {
      const edge = edges[position];
      const continuation = snesIndexValueContinuation(
        state.facts,
        state.context,
        state.bit_index,
        kind,
        state.index,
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
            : `The retained X constraints exclude this ${kind} alternative.`)
      )
        issue(
          ["states", state.index],
          "Index-bit edges must retain their exact condition and unchanged CPU address without reads, writes or return identity.",
        );
    }
  }
};
