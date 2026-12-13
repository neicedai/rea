import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import { snesGameplayMemoryPurpose } from "./snesGameplayAccesses.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

type State = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
type Previous = { state: State; ref: string };

/** One shared owner for unique local fallthrough continuity, never discovery array order. */
export class SnesGameplayLocalPath {
  private readonly predecessors = new Map<number, Previous>();
  private readonly successors = new Map<number, State>();
  private readonly positions = new Map<
    number,
    { chain: number; ordinal: number; value_frontiers: number }
  >();
  private readonly frontiers: ReadonlySet<number>;
  private localChains: readonly (readonly State[])[] | undefined;
  constructor(
    private readonly graph: SnesCodeDiscovery,
    private readonly allocation?: GameplayAllocation,
  ) {
    allocation?.reserve(
      1024 +
        graph.edges.length * 256 +
        graph.roots.length * 64 +
        graph.frontiers.length * 64,
      "snes-local-path-index",
    );
    this.frontiers = new Set(
      graph.frontiers.map((frontier) => frontier.state_index),
    );
    const incoming = new Map<number, SnesCodeDiscovery["edges"][number][]>(),
      outgoing = new Map<number, number>(),
      roots = new Set(graph.roots.map((root) => root.state_index));
    for (const edge of graph.edges) {
      if (edge.admission !== "followed") continue;
      outgoing.set(edge.from_state, (outgoing.get(edge.from_state) ?? 0) + 1);
      if (edge.to_state === null) continue;
      const list = incoming.get(edge.to_state) ?? [];
      list.push(edge);
      incoming.set(edge.to_state, list);
    }
    for (const [target, edges] of incoming) {
      const edge = edges[0]!,
        source = graph.states[edge.from_state],
        destination = graph.states[target];
      if (
        !roots.has(target) &&
        edges.length === 1 &&
        edge.kind === "fallthrough" &&
        outgoing.get(edge.from_state) === 1 &&
        source?.status === "decoded" &&
        destination?.status === "decoded" &&
        snesGameplayMemoryPurpose(source) === "data" &&
        snesGameplayMemoryPurpose(destination) === "data"
      ) {
        this.predecessors.set(target, {
          state: source,
          ref: `/discovery/edges/${edge.index}`,
        });
        this.successors.set(source.index, destination);
      }
    }
  }
  previous(index: number): Previous | undefined {
    this.ensureChains();
    return this.predecessors.get(index);
  }
  compare(aState: number, bState: number): number | null {
    this.ensureChains();
    const a = this.positions.get(aState),
      b = this.positions.get(bState);
    return a === undefined || b === undefined || a.chain !== b.chain
      ? null
      : a.ordinal - b.ordinal;
  }
  preservesValues(fromState: number, toState: number): boolean {
    this.ensureChains();
    const from = this.positions.get(fromState),
      to = this.positions.get(toState);
    return (
      from !== undefined &&
      to !== undefined &&
      from.chain === to.chain &&
      from.ordinal <= to.ordinal &&
      !this.frontiers.has(fromState) &&
      from.value_frontiers === to.value_frontiers
    );
  }
  chains(): IterableIterator<readonly State[]> {
    this.ensureChains();
    return this.localChains!.values();
  }
  private ensureChains(): void {
    if (this.localChains !== undefined) return;
    this.allocation?.reserve(
      256 + this.graph.states.length * 256,
      "snes-local-path-chains",
    );
    const chains: State[][] = [];
    const seen = new Set<number>();
    for (const state of this.graph.states) {
      if (
        state.status !== "decoded" ||
        this.predecessors.has(state.index) ||
        seen.has(state.index)
      )
        continue;
      const chain: State[] = [];
      let value_frontiers = 0;
      let cursor: State | undefined = state;
      while (cursor !== undefined && !seen.has(cursor.index)) {
        seen.add(cursor.index);
        if (this.frontiers.has(cursor.index)) value_frontiers++;
        this.positions.set(cursor.index, {
          chain: chains.length,
          ordinal: chain.length,
          value_frontiers,
        });
        chain.push(cursor);
        cursor = this.successors.get(cursor.index);
      }
      chains.push(chain);
    }
    // An unanchored cycle grants no cross-state continuity.
    for (const state of this.graph.states)
      if (state.status === "decoded" && !seen.has(state.index)) {
        seen.add(state.index);
        this.predecessors.delete(state.index);
        this.successors.delete(state.index);
        this.positions.set(state.index, {
          chain: chains.length,
          ordinal: 0,
          value_frontiers: Number(this.frontiers.has(state.index)),
        });
        chains.push([state]);
      }
    this.localChains = chains;
  }
}
