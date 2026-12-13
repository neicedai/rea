import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import type { SnesRamWrite } from "../snesRam.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import {
  SnesGameplayMemoryWriters,
  snesGameplayLatestMutation,
  type SnesGameplayMemoryMutation,
  type SnesGameplayMemoryWriter,
} from "./snesGameplayMemoryWriters.js";
import { snesGameplayWriteEvents } from "./snesGameplayWriteEvents.js";

type State = SnesCodeDiscovery["states"][number];
type Phase = Extract<State, { status: "dma-prefetch" | "dma-transfer" }>;
type Cpu = Extract<State, { status: "decoded" }>;
type Edge = SnesCodeDiscovery["edges"][number];
type Proof = Readonly<
  | { kind: "cpu"; writer: SnesGameplayMemoryWriter; at: number }
  | { kind: "write"; state: Phase; write: SnesRamWrite }
  | {
      kind: "phase";
      state: Phase;
      edges: readonly Edge[];
      parents: readonly Proof[];
    }
>;
export type SnesGameplayTerminalWriter = Readonly<{
  state: Cpu | Phase;
  write: SnesRamWrite;
  joined: boolean;
  proof: Proof;
}>;
type Result = SnesGameplayTerminalWriter | null;
type Task =
  | { kind: "resolve"; state: Phase }
  | { kind: "finish"; state: Phase; edges: readonly Edge[] };
const isPhase = (state: State | undefined): state is Phase =>
  state?.status === "dma-transfer" || state?.status === "dma-prefetch";

/** Hardware reads may end a physical history; they never reopen the CPU memory graph. */
export class SnesGameplayMemoryTerminals {
  private readonly incoming: Map<number, Edge[]>;
  private readonly outgoing: Map<number, Edge[]>;
  private readonly roots: Set<number>;
  private readonly frontiers: Set<number>;
  private readonly mutations: Map<
    number,
    readonly SnesGameplayMemoryMutation[]
  >;
  private readonly memo: Map<number, Map<number, Result>>;
  constructor(
    private readonly graph: SnesCodeDiscovery,
    private readonly writers: SnesGameplayMemoryWriters,
    private readonly allocation?: GameplayAllocation,
  ) {
    allocation?.reserve(
      1536 +
        graph.states.length * 128 +
        graph.edges.length * 512 +
        (graph.roots.length + graph.frontiers.length) * 128,
      "snes-hardware-terminal-index",
    );
    this.incoming = new Map();
    this.outgoing = new Map();
    this.memo = new Map();
    this.mutations = new Map();
    this.roots = new Set(graph.roots.map((root) => root.state_index));
    this.frontiers = new Set(
      graph.frontiers.map((frontier) => frontier.state_index),
    );
    for (const edge of graph.edges) {
      const outputs = this.outgoing.get(edge.from_state) ?? [];
      outputs.push(edge);
      this.outgoing.set(edge.from_state, outputs);
      if (edge.admission !== "followed" || edge.to_state === null) continue;
      const inputs = this.incoming.get(edge.to_state) ?? [];
      inputs.push(edge);
      this.incoming.set(edge.to_state, inputs);
    }
    for (const state of graph.states) {
      if (!isPhase(state)) continue;
      const count = state.ram_writes.length + state.ram_invalidations.length;
      if (count === 0) continue;
      allocation?.reserve(
        256 + count * 256,
        "snes-hardware-terminal-mutations",
      );
      this.mutations.set(state.index, [...snesGameplayWriteEvents(state)]);
    }
  }
  private steps(state: Phase): readonly Edge[] | null {
    if (this.graph.states[state.index] !== state || this.roots.has(state.index))
      return null;
    const inputs = this.incoming.get(state.index) ?? [];
    if (inputs.length === 0) return null;
    for (const edge of inputs) {
      const source = this.source(state, edge);
      if (source === null) return null;
      if (source.status === "decoded") {
        if (edge.kind !== "dma-start") return null;
      } else if (isPhase(source)) {
        if (
          edge.kind !== "dma-step" ||
          state.status !== "dma-transfer" ||
          source.address !== state.address ||
          source.facts_after.dma_cursor === null ||
          source.facts_after.dma_cursor !== state.facts.dma_cursor
        )
          return null;
      } else return null;
    }
    return inputs;
  }
  private source(state: Phase, edge: Edge): Cpu | Phase | null {
    const source = this.graph.states[edge.from_state],
      outputs = this.outgoing.get(edge.from_state) ?? [];
    return source === undefined ||
      this.graph.states[source.index] !== source ||
      this.frontiers.has(source.index) ||
      edge.to_state !== state.index ||
      edge.target_address !== state.address ||
      edge.frame_index !== null ||
      edge.pointer_index !== null ||
      edge.stack_reads.length !== 0 ||
      edge.reason !== null ||
      outputs.length !== 1 ||
      outputs[0] !== edge ||
      (source.status !== "decoded" && !isPhase(source)) ||
      source.facts_after.ram_version !== state.facts.ram_version
      ? null
      : source;
  }
  private remember(offset: number, index: number, result: Result): void {
    let row = this.memo.get(offset);
    if (row === undefined) {
      this.allocation?.reserve(256, "snes-hardware-terminal-memo-row");
      row = new Map();
      this.memo.set(offset, row);
    }
    this.allocation?.reserve(128, "snes-hardware-terminal-memo-entry");
    row.set(index, result);
  }
  private cpu(state: Cpu, offset: number): Result {
    const writer = this.writers.afterReadTerminal(state, offset);
    if (writer === null) return null;
    this.allocation?.reserve(384, "snes-hardware-terminal-cpu-proof");
    return {
      state: writer.state,
      write: writer.write,
      joined: writer.joined,
      proof: { kind: "cpu", writer, at: state.index },
    };
  }
  private meet(state: Phase, edges: readonly Edge[], offset: number): Result {
    this.allocation?.reserve(
      256 + edges.length * 64,
      "snes-hardware-terminal-meet",
    );
    const parents: Proof[] = [];
    let first: SnesGameplayTerminalWriter | undefined;
    for (const edge of edges) {
      const source = this.graph.states[edge.from_state]!;
      const next =
        source.status === "decoded"
          ? this.cpu(source, offset)
          : this.memo.get(offset)?.get(source.index);
      if (next === undefined)
        throw new TypeError("Incomplete hardware-read terminal dependency");
      if (
        next === null ||
        (first !== undefined &&
          (first.state !== next.state || first.write !== next.write))
      )
        return null;
      first ??= next;
      parents.push(next.proof);
    }
    if (first === undefined) return null;
    return {
      state: first.state,
      write: first.write,
      joined: first.joined || edges.length > 1,
      proof: { kind: "phase", state, edges, parents },
    };
  }
  private after(state: Phase, offset: number): Result {
    const cached = this.memo.get(offset)?.get(state.index);
    if (cached !== undefined) return cached;
    this.allocation?.reserve(512, "snes-hardware-terminal-work");
    const active = new Set<number>(),
      tasks: Task[] = [{ kind: "resolve", state }];
    while (tasks.length > 0) {
      const task = tasks.pop()!;
      if (this.memo.get(offset)?.has(task.state.index)) {
        active.delete(task.state.index);
        continue;
      }
      if (task.kind === "finish") {
        this.remember(
          offset,
          task.state.index,
          this.meet(task.state, task.edges, offset),
        );
        active.delete(task.state.index);
        continue;
      }
      if (active.has(task.state.index)) {
        this.remember(offset, task.state.index, null);
        continue;
      }
      const write = snesGameplayLatestMutation(
        this.graph,
        task.state,
        this.mutations.get(task.state.index) ?? [],
        offset,
      );
      if (write !== undefined) {
        if (write === null) this.remember(offset, task.state.index, null);
        else {
          this.allocation?.reserve(384, "snes-hardware-terminal-write-proof");
          this.remember(offset, task.state.index, {
            state: task.state,
            write,
            joined: false,
            proof: { kind: "write", state: task.state, write },
          });
        }
        continue;
      }
      const edges = this.steps(task.state);
      if (edges === null) {
        this.remember(offset, task.state.index, null);
        continue;
      }
      this.allocation?.reserve(
        384 + edges.length * 256,
        "snes-hardware-terminal-work",
      );
      active.add(task.state.index);
      tasks.push({ kind: "finish", state: task.state, edges });
      for (let position = edges.length - 1; position >= 0; position--) {
        const source = this.graph.states[edges[position]!.from_state];
        if (isPhase(source)) tasks.push({ kind: "resolve", state: source });
      }
    }
    return this.memo.get(offset)!.get(state.index)!;
  }
  /** The current transfer's own writes happen after this actual source read. */
  before(
    state: Extract<Phase, { status: "dma-transfer" }>,
    offset: number,
  ): Result {
    const edges = this.steps(state);
    if (edges === null) return null;
    for (const edge of edges) {
      const source = this.graph.states[edge.from_state];
      if (isPhase(source)) this.after(source, offset);
    }
    return this.meet(state, edges, offset);
  }
  *references(result: SnesGameplayTerminalWriter): Generator<string> {
    this.allocation?.reserve(512, "snes-hardware-terminal-proof-work");
    const seen = new Set<Proof>(),
      work: Proof[] = [result.proof];
    yield "/discovery/roots";
    yield "/discovery/frontiers";
    yield "/discovery/edges";
    while (work.length > 0) {
      const proof = work.pop()!;
      if (seen.has(proof)) continue;
      this.allocation?.reserve(1536, "snes-hardware-terminal-proof-entry");
      seen.add(proof);
      if (proof.kind === "cpu") {
        yield* this.writers.references(proof.writer, proof.at);
        continue;
      }
      const ref = `/discovery/states/${proof.state.index}`;
      yield `${ref}/facts`;
      yield `${ref}/facts_after`;
      yield `${ref}/ram_writes`;
      yield `${ref}/ram_invalidations`;
      if (proof.kind === "write") {
        yield `/discovery/ram_writes/${proof.write.index}`;
        continue;
      }
      this.allocation?.reserve(
        128 + proof.parents.length * 64 + proof.edges.length * 256,
        "snes-hardware-terminal-proof-work",
      );
      for (const edge of proof.edges) yield `/discovery/edges/${edge.index}`;
      for (const parent of proof.parents) work.push(parent);
    }
  }
}
