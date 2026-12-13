import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import type { SnesRamWrite, SnesRamInvalidation } from "../snesRam.js";
import { snesRamFootprintContains } from "../snesRamFootprint.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import {
  SnesGameplayMemoryGraph,
  type SnesGameplayMemoryState as State,
  type SnesGameplayMemoryStep as Step,
} from "./snesGameplayMemoryGraph.js";
import { snesGameplayWriteEvents } from "./snesGameplayWriteEvents.js";
import { SnesGameplayMemoryReads } from "./snesGameplayMemoryReads.js";

export type SnesGameplayMemoryMutation = {
  kind: "write" | "invalidation";
  index: number;
};
type Event = SnesGameplayMemoryMutation;
/** Ordered physical mutations, independent of numeric value witnesses or CPU/transfer purpose. */
export function snesGameplayLatestMutation(
  graph: SnesCodeDiscovery,
  state: { ram_invalidations: readonly SnesRamInvalidation[] },
  events: readonly Event[],
  offset: number,
): SnesRamWrite | null | undefined {
  for (let position = events.length - 1; position >= 0; position--) {
    const event = events[position]!;
    if (event.kind === "invalidation") {
      if (
        snesRamFootprintContains(state.ram_invalidations[event.index]!, offset)
      )
        return null;
      continue;
    }
    const write = graph.ram_writes[event.index];
    if (write === undefined) return null;
    if (write.ram_offset !== offset) continue;
    return !write.definite ||
      write.source.kind === "stack" ||
      write.source.kind === "unowned-stack"
      ? null
      : write;
  }
  return undefined;
}
type Proof = Readonly<
  | { kind: "write"; state: State; write: SnesRamWrite }
  | { kind: "control"; step: Step; parent: Proof }
  | { kind: "join"; state_index: number; parents: readonly Proof[] }
>;
export type SnesGameplayMemoryWriter = Readonly<{
  state: State;
  write: SnesRamWrite;
  joined: boolean;
  proof: Proof;
}>;
type Result = SnesGameplayMemoryWriter | null;
type Memo = Map<number, Map<number, Result>>;
type Task =
  | { kind: "resolve"; index: number }
  | { kind: "finish"; index: number; steps: readonly Step[] };

/** Demand-driven byte queries share both unknown results and immutable control proofs. */
export class SnesGameplayMemoryWriters {
  private readonly beforeMemo: Memo;
  private readonly afterMemo: Memo;
  private readonly events: Map<number, readonly Event[]>;
  private readonly preservedReads: SnesGameplayMemoryReads;
  private terminalStates: ReadonlySet<State> | undefined;
  constructor(
    private readonly graph: SnesCodeDiscovery,
    private readonly memory: SnesGameplayMemoryGraph,
    private readonly allocation?: GameplayAllocation,
  ) {
    allocation?.reserve(384, "snes-memory-writer-containers");
    this.beforeMemo = new Map();
    this.afterMemo = new Map();
    this.events = new Map();
    // Qualified call/return transit still owns physical mutations, including same-value pushes.
    // Only data states are exposed by memory.states() for gameplay read output.
    for (const state of memory.mutationStates()) {
      const count = state.ram_writes.length + state.ram_invalidations.length;
      if (count === 0) continue;
      allocation?.reserve(256 + count * 256, "snes-memory-writer-events");
      this.events.set(state.index, [...snesGameplayWriteEvents(state)]);
    }
    allocation?.reserve(256, "snes-memory-preserved-read-owner");
    this.preservedReads = new SnesGameplayMemoryReads(
      graph,
      memory,
      (index, offset) => this.local(index, offset) !== undefined,
      allocation,
    );
  }
  private remember(
    memo: Memo,
    index: number,
    offset: number,
    result: Result,
  ): void {
    let row = memo.get(index);
    if (row === undefined) {
      this.allocation?.reserve(256, "snes-memory-writer-memo-row");
      row = new Map();
      memo.set(index, row);
    }
    this.allocation?.reserve(128, "snes-memory-writer-memo-entry");
    row.set(offset, result);
  }
  /** Undefined means no local mutation; null is an actual local uncertainty barrier. */
  private local(index: number, offset: number): Result | undefined {
    const state = this.graph.states[index];
    if (state?.status !== "decoded") return null;
    const events = this.events.get(index) ?? [];
    const write = snesGameplayLatestMutation(this.graph, state, events, offset);
    if (write === null || write === undefined) return write;
    this.allocation?.reserve(512, "snes-memory-writer-write-proof");
    return {
      state,
      write,
      joined: false,
      proof: { kind: "write", state, write },
    };
  }
  private stepResult(step: Step, offset: number): Result {
    const index = this.memory.resolutionIndex(step.source.index),
      result = this.afterMemo.get(index)?.get(offset);
    if (result === undefined)
      throw new TypeError("Incomplete SFC physical writer dependency.");
    if (result === null || !this.memory.needsProof(step)) return result;
    this.allocation?.reserve(384, "snes-memory-writer-control-proof");
    return {
      ...result,
      proof: { kind: "control", step, parent: result.proof },
    };
  }
  private meet(index: number, offset: number, steps: readonly Step[]): Result {
    if (steps.length === 0) return null;
    const first = this.stepResult(steps[0]!, offset);
    if (first === null || steps.length === 1) return first;
    this.allocation?.reserve(
      512 + steps.length * 64,
      "snes-memory-writer-join-proof",
    );
    const parents: Proof[] = [first.proof];
    for (let position = 1; position < steps.length; position++) {
      const next = this.stepResult(steps[position]!, offset);
      if (
        next === null ||
        next.state.index !== first.state.index ||
        next.write.index !== first.write.index
      )
        return null;
      parents.push(next.proof);
    }
    return {
      state: first.state,
      write: first.write,
      joined: true,
      proof: { kind: "join", state_index: index, parents },
    };
  }
  private after(originalIndex: number, offset: number): Result {
    const index = this.memory.resolutionIndex(originalIndex),
      cached = this.afterMemo.get(index)?.get(offset);
    if (cached !== undefined) return cached;
    this.allocation?.reserve(256, "snes-memory-writer-work");
    const tasks: Task[] = [{ kind: "resolve", index }];
    while (tasks.length > 0) {
      const task = tasks.pop()!;
      if (this.afterMemo.get(task.index)?.get(offset) !== undefined) continue;
      if (task.kind === "finish") {
        let result = this.beforeMemo.get(task.index)?.get(offset);
        if (result === undefined) {
          result = this.meet(task.index, offset, task.steps);
          this.remember(this.beforeMemo, task.index, offset, result);
        }
        this.remember(this.afterMemo, task.index, offset, result);
        continue;
      }
      const local = this.local(task.index, offset);
      if (local !== undefined) {
        this.remember(this.afterMemo, task.index, offset, local);
        continue;
      }
      const steps = this.memory.predecessors(task.index);
      this.allocation?.reserve(
        128 + steps.length * 128,
        "snes-memory-writer-work",
      );
      tasks.push({ kind: "finish", index: task.index, steps });
      for (let position = steps.length - 1; position >= 0; position--)
        tasks.push({
          kind: "resolve",
          index: this.memory.resolutionIndex(steps[position]!.source.index),
        });
    }
    return this.afterMemo.get(index)!.get(offset)!;
  }
  /** Reads resolve incoming histories, before this instruction's own RMW result writes. */
  before(index: number, offset: number): Result {
    const cached = this.beforeMemo.get(index)?.get(offset);
    if (cached !== undefined) return cached;
    const steps = this.memory.predecessors(index);
    for (const step of steps) this.after(step.source.index, offset);
    const result = this.meet(index, offset, steps);
    this.remember(this.beforeMemo, index, offset, result);
    return result;
  }
  /** A separate hardware-read terminal may consume a CPU history without reopening CPU continuity. */
  afterReadTerminal(state: State, offset: number): Result {
    if (this.graph.states[state.index] !== state) return null;
    if (this.terminalStates === undefined) {
      this.allocation?.reserve(
        256 + this.graph.states.length * 64,
        "snes-memory-terminal-cpu-membership",
      );
      this.terminalStates = new Set(this.memory.mutationStates());
    }
    return this.terminalStates.has(state)
      ? this.after(state.index, offset)
      : null;
  }
  /** Target-before identity is independent of the saved register value or prior writer. */
  preservedReadBefore(index: number, offset: number) {
    return this.preservedReads.before(index, offset);
  }
  /** Shared subproofs are expanded once per output, without enumerating control paths. */
  *references(
    result: SnesGameplayMemoryWriter,
    readIndex: number,
  ): Generator<string> {
    this.allocation?.reserve(384, "snes-memory-writer-proof-work");
    const seen = new Set<Proof>(),
      tasks: Proof[] = [result.proof];
    while (tasks.length > 0) {
      const proof = tasks.pop()!;
      if (seen.has(proof)) continue;
      this.allocation?.reserve(128, "snes-memory-writer-proof-visited");
      seen.add(proof);
      if (proof.kind === "write") {
        this.allocation?.reserve(512, "snes-memory-writer-proof-reference");
        yield `/discovery/ram_writes/${proof.write.index}`;
        yield `/discovery/states/${proof.state.index}/ram_writes`;
      } else if (proof.kind === "control") {
        yield* this.memory.stepReferences(proof.step);
        this.allocation?.reserve(64, "snes-memory-writer-proof-work");
        tasks.push(proof.parent);
      } else {
        yield* this.memory.joinReferences(proof.state_index);
        this.allocation?.reserve(
          proof.parents.length * 64,
          "snes-memory-writer-proof-work",
        );
        for (let position = proof.parents.length - 1; position >= 0; position--)
          tasks.push(proof.parents[position]!);
      }
    }
    for (const step of this.memory.predecessors(readIndex)) {
      this.allocation?.reserve(128, "snes-memory-writer-proof-reference");
      yield `/discovery/edges/${step.edge.index}`;
    }
  }
}
