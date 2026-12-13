import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import type {
  SnesGameplayMemoryGraph,
  SnesGameplayMemoryState as State,
  SnesGameplayMemoryStep as Step,
} from "./snesGameplayMemoryGraph.js";
import { snesGameplayMemoryPurpose } from "./snesGameplayAccesses.js";

type Read = {
  state: State;
  position: number;
  parent: Read | null;
  depth: number;
};
type Result = Read | null;
type Task =
  | { kind: "resolve"; index: number }
  | { kind: "finish"; index: number; steps: readonly Step[] };

/** Persistent actual-read chains retain common anchors when one arm reads again. */
export class SnesGameplayMemoryReads {
  private readonly memo: Map<number, Map<number, Result>>;
  private readonly offsets: Set<number>;
  constructor(
    private readonly graph: SnesCodeDiscovery,
    private readonly memory: SnesGameplayMemoryGraph,
    private readonly mutated: (index: number, offset: number) => boolean,
    private readonly allocation?: GameplayAllocation,
  ) {
    let states = 0,
      reads = 0;
    for (const state of memory.states()) {
      states++;
      reads += state.data_reads.length;
    }
    allocation?.reserve(
      512 + states * 64 + reads * 128,
      "snes-preserved-read-index",
    );
    this.memo = new Map();
    this.offsets = new Set();
    for (const state of memory.states()) {
      if (snesGameplayMemoryPurpose(state) !== "data") continue;
      for (const read of state.data_reads)
        if (
          (read.source === "ram" || read.source === "wram-port") &&
          read.ram_offset !== null
        )
          this.offsets.add(read.ram_offset);
    }
  }
  private remember(index: number, offset: number, result: Result): void {
    let row = this.memo.get(index);
    if (row === undefined) {
      this.allocation?.reserve(256, "snes-preserved-read-memo-row");
      row = new Map();
      this.memo.set(index, row);
    }
    this.allocation?.reserve(128, "snes-preserved-read-memo-entry");
    row.set(offset, result);
  }
  private reads(index: number, offset: number, parent: Result): Result {
    const state = this.graph.states[index];
    if (
      state?.status !== "decoded" ||
      snesGameplayMemoryPurpose(state) !== "data"
    )
      return parent;
    let result = parent;
    for (const [position, read] of state.data_reads.entries()) {
      if (
        (read.source !== "ram" && read.source !== "wram-port") ||
        read.ram_offset !== offset
      )
        continue;
      this.allocation?.reserve(256, "snes-preserved-read-anchor");
      result = {
        state,
        position,
        parent: result,
        depth: (result?.depth ?? 0) + 1,
      };
    }
    return result;
  }
  private common(left: Result, right: Result): Result {
    while (left !== right) {
      if (left === null || right === null) return null;
      if (left.depth >= right.depth) left = left.parent;
      else right = right.parent;
    }
    return left;
  }
  private meet(offset: number, steps: readonly Step[]): Result {
    let selected: Result | undefined;
    for (const step of steps) {
      const result = this.memo.get(step.source.index)?.get(offset);
      if (result === undefined)
        throw new TypeError("Incomplete SFC preserved-read dependency.");
      selected =
        selected === undefined ? result : this.common(selected, result);
      if (selected === null) return null;
    }
    return selected ?? null;
  }
  private after(index: number, offset: number): Result {
    const cached = this.memo.get(index)?.get(offset);
    if (cached !== undefined) return cached;
    this.allocation?.reserve(256, "snes-preserved-read-work");
    const tasks: Task[] = [{ kind: "resolve", index }];
    while (tasks.length > 0) {
      const task = tasks.pop()!;
      if (this.memo.get(task.index)?.get(offset) !== undefined) continue;
      if (task.kind === "finish") {
        this.remember(
          task.index,
          offset,
          this.reads(task.index, offset, this.meet(offset, task.steps)),
        );
        continue;
      }
      // Actual reads precede writes; a read in an RMW cannot survive its own mutation.
      if (this.mutated(task.index, offset)) {
        this.remember(task.index, offset, null);
        continue;
      }
      const steps = this.memory.predecessors(task.index);
      this.allocation?.reserve(
        128 + steps.length * 128,
        "snes-preserved-read-work",
      );
      tasks.push({ kind: "finish", index: task.index, steps });
      for (let position = steps.length - 1; position >= 0; position--)
        tasks.push({ kind: "resolve", index: steps[position]!.source.index });
    }
    return this.memo.get(index)!.get(offset)!;
  }
  /** Roots/cuts do not equate absent epochs; only a shared nonnull actual-read anchor is proof. */
  before(index: number, offset: number) {
    if (!this.offsets.has(offset)) return null;
    const steps = this.memory.predecessors(index);
    for (const step of steps) this.after(step.source.index, offset);
    const result = this.meet(offset, steps);
    return result === null ? null : this.expand(index, result);
  }
  private expand(index: number, result: Read) {
    this.allocation?.reserve(512, "snes-preserved-read-proof-work");
    const seen = new Set<number>(),
      tasks = [index],
      points: string[] = [],
      transfers: string[] = [],
      refs: string[] = [],
      add = (ref: string) => {
        this.allocation?.reserve(64, "snes-preserved-read-reference-slot");
        refs.push(ref);
      };
    while (tasks.length > 0) {
      const current = tasks.pop()!;
      if (seen.has(current)) continue;
      this.allocation?.reserve(1024, "snes-preserved-read-proof-member");
      seen.add(current);
      const ref = `/discovery/states/${current}`;
      points.push(`snes-state:${current}`);
      for (const field of [
        "instruction",
        "ram_writes",
        "ram_invalidations",
        "facts",
        "facts_after",
      ])
        add(`${ref}/${field}`);
      if (current === result.state.index) {
        add(`${ref}/data_reads/${result.position}`);
        continue;
      }
      const steps = this.memory.predecessors(current);
      if (steps.length === 0)
        throw new TypeError("Unanchored SFC preserved-read proof.");
      for (const reference of this.memory.joinReferences(current))
        add(reference);
      this.allocation?.reserve(
        steps.length * 128,
        "snes-preserved-read-proof-work",
      );
      for (const step of steps) {
        transfers.push(`/discovery/edges/${step.edge.index}`);
        for (const reference of this.memory.stepReferences(step))
          add(reference);
        tasks.push(step.source.index);
      }
    }
    return {
      state: result.state,
      position: result.position,
      point_ids: gameplayReferences(
        this.allocation,
        "snes-preserved-read-points",
        points,
      ),
      transfer_refs: gameplayReferences(
        this.allocation,
        "snes-preserved-read-transfers",
        transfers,
      ),
      source_refs: gameplayReferences(
        this.allocation,
        "snes-preserved-read-refs",
        refs,
      ),
    };
  }
}
