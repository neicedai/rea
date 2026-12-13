import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { snesGameplayMemoryPurpose } from "./snesGameplayAccesses.js";
import { SnesGameplayCalls } from "./snesGameplayCalls.js";
import { snesStackOperation } from "../snesStackOperation.js";
import { snesGameplayWriteEvents } from "./snesGameplayWriteEvents.js";

export type SnesGameplayMemoryState = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
type Edge = SnesCodeDiscovery["edges"][number];
export type SnesGameplayMemoryStep = {
  source: SnesGameplayMemoryState;
  destination: SnesGameplayMemoryState;
  edge: Edge;
  sibling: Edge | null;
};
const emptySteps: readonly SnesGameplayMemoryStep[] = [];
type Index = {
  nodes: ReadonlyMap<number, SnesGameplayMemoryState>;
  outgoing: ReadonlyMap<number, readonly Edge[]>;
  roots: ReadonlySet<number>;
  frontiers: ReadonlySet<number>;
  calls: SnesGameplayCalls;
};

/** Original report semantic validation owns every condition-qualified admission. */
function branchSibling(
  source: SnesGameplayMemoryState,
  selected: Edge,
  edges: readonly Edge[],
  graph: SnesCodeDiscovery,
): Edge | null {
  if (
    source.instruction.flow.kind !== "branch" ||
    source.instruction.flow.targets.length !== 2 ||
    edges.length !== 2
  )
    return null;
  const taken = edges.find((edge) => edge.kind === "branch-taken"),
    notTaken = edges.find((edge) => edge.kind === "branch-not-taken");
  if (
    taken === undefined ||
    notTaken === undefined ||
    taken.target_address !== source.instruction.flow.targets[0] ||
    notTaken.target_address !== source.instruction.flow.targets[1]
  )
    return null;
  for (const edge of [taken, notTaken]) {
    if (edge.admission === "excluded") {
      if (edge.to_state !== null) return null;
    } else if (
      edge.admission !== "followed" ||
      edge.to_state === null ||
      graph.states[edge.to_state]?.address !== edge.target_address
    )
      return null;
  }
  return selected === taken ? notTaken : selected === notTaken ? taken : null;
}
/** Only these original direct encodings preserve RAM history without pointer or stack effects. */
function directTransferKind(
  instruction: SnesGameplayMemoryState["instruction"],
): "branch" | "jump" | null {
  const mode = instruction.addressing_mode;
  switch (instruction.mnemonic) {
    case "BRA":
      return mode === "relative-byte" ? "branch" : null;
    case "BRL":
      return mode === "relative-word" ? "branch" : null;
    case "JMP":
      return mode === "absolute" ? "jump" : null;
    case "JML":
      return mode === "absolute-long" ? "jump" : null;
    default:
      return null;
  }
}
function directTransfer(
  source: SnesGameplayMemoryState,
  selected: Edge,
  edges: readonly Edge[],
): boolean {
  const { flow } = source.instruction,
    kind = directTransferKind(source.instruction);
  return (
    flow.kind === kind &&
    !flow.indirect &&
    flow.targets.length === 1 &&
    edges.length === 1 &&
    edges[0] === selected &&
    selected.kind === (kind === "branch" ? "branch-taken" : "jump") &&
    selected.target_address === flow.targets[0] &&
    selected.frame_index === null &&
    selected.pointer_index === null &&
    selected.stack_reads.length === 0 &&
    selected.reason === null
  );
}
function stepFor(
  graph: SnesCodeDiscovery,
  target: number,
  edge: Edge,
  index: Index,
): SnesGameplayMemoryStep | null {
  const source = index.nodes.get(edge.from_state),
    destination = index.nodes.get(target);
  if (
    source === undefined ||
    destination === undefined ||
    index.frontiers.has(source.index) ||
    edge.to_state !== destination.index ||
    edge.target_address !== destination.address ||
    source.facts_after.ram_version !== destination.facts.ram_version
  )
    return null;
  const edges = index.outgoing.get(source.index)!;
  if (index.calls.admitsEdge(edge))
    return { source, destination, edge, sibling: null };
  if (edge.kind === "fallthrough")
    return source.instruction.flow.kind === "fallthrough" && edges.length === 1
      ? { source, destination, edge, sibling: null }
      : null;
  if (directTransfer(source, edge, edges))
    return { source, destination, edge, sibling: null };
  if (edge.kind !== "branch-taken" && edge.kind !== "branch-not-taken")
    return null;
  const sibling = branchSibling(source, edge, edges, graph);
  return sibling === null ? null : { source, destination, edge, sibling };
}

type Frame = { index: number; children: readonly number[]; next: number };
/** Iterative Tarjan SCC discovery cuts all incoming edges of every actual cycle member. */
function cutCycles(
  nodes: ReadonlyMap<number, SnesGameplayMemoryState>,
  inputs: Map<number, readonly SnesGameplayMemoryStep[]>,
  allocation?: GameplayAllocation,
): void {
  allocation?.reserve(2048 + nodes.size * 1024, "snes-memory-graph-components");
  const children = new Map<number, number[]>(),
    discovered = new Map<number, number>(),
    low = new Map<number, number>(),
    active = new Set<number>(),
    component: number[] = [],
    stack: Frame[] = [],
    cycles = new Set<number>();
  for (const [target, steps] of inputs)
    for (const step of steps) {
      const outgoing = children.get(step.source.index) ?? [];
      outgoing.push(target);
      children.set(step.source.index, outgoing);
    }
  let next = 0;
  const enter = (index: number) => {
    discovered.set(index, next);
    low.set(index, next++);
    active.add(index);
    component.push(index);
    stack.push({ index, children: children.get(index) ?? [], next: 0 });
  };
  for (const index of nodes.keys()) {
    if (discovered.has(index)) continue;
    enter(index);
    while (stack.length > 0) {
      const frame = stack[stack.length - 1]!,
        target = frame.children[frame.next];
      if (target !== undefined) {
        frame.next++;
        if (!discovered.has(target)) enter(target);
        else if (active.has(target))
          low.set(
            frame.index,
            Math.min(low.get(frame.index)!, discovered.get(target)!),
          );
        continue;
      }
      stack.pop();
      const parent = stack.at(-1);
      if (parent !== undefined)
        low.set(
          parent.index,
          Math.min(low.get(parent.index)!, low.get(frame.index)!),
        );
      if (low.get(frame.index) !== discovered.get(frame.index)) continue;
      allocation?.reserve(128, "snes-memory-graph-component");
      const members: number[] = [];
      let member: number;
      do {
        member = component.pop()!;
        active.delete(member);
        members.push(member);
      } while (member !== frame.index);
      if (members.length > 1 || frame.children.includes(frame.index))
        for (const selected of members) cycles.add(selected);
    }
  }
  for (const index of cycles) inputs.delete(index);
}

/** The raw semantic parser owns width, stack movement and complete bus effects. */
function ordinaryStack(
  state: SnesGameplayMemoryState,
  edges: readonly Edge[],
  frontiers: ReadonlySet<number>,
): boolean {
  const operation = snesStackOperation(state.instruction),
    edge = edges[0];
  return (
    state.instruction.flow.kind === "fallthrough" &&
    operation !== null &&
    operation.count !== null &&
    !frontiers.has(state.index) &&
    edges.length === 1 &&
    edge?.kind === "fallthrough" &&
    edge.admission === "followed" &&
    edge.to_state !== null &&
    edge.target_address === state.instruction.next_address &&
    edge.frame_index === null &&
    edge.pointer_index === null &&
    edge.stack_reads.length === 0 &&
    edge.reason === null
  );
}
function memoryNodes(
  graph: SnesCodeDiscovery,
  calls: SnesGameplayCalls,
  outgoing: ReadonlyMap<number, readonly Edge[]>,
  frontiers: ReadonlySet<number>,
) {
  const nodes = new Map<number, SnesGameplayMemoryState>(),
    dataStates: SnesGameplayMemoryState[] = [],
    ordinaryStates = new Set<number>();
  for (const state of graph.states) {
    if (state.status !== "decoded") continue;
    const data = snesGameplayMemoryPurpose(state) === "data";
    const ordinary = ordinaryStack(
      state,
      outgoing.get(state.index) ?? [],
      frontiers,
    );
    if (ordinary) ordinaryStates.add(state.index);
    if (data) dataStates.push(state);
    if (data || ordinary || calls.admitsState(state.index))
      nodes.set(state.index, state);
  }
  return { nodes, dataStates, ordinaryStates };
}

/** One graph owns complete original physical incoming history and offset-independent aliases. */
export class SnesGameplayMemoryGraph {
  private readonly nodes: ReadonlyMap<number, SnesGameplayMemoryState>;
  private readonly inputs: ReadonlyMap<
    number,
    readonly SnesGameplayMemoryStep[]
  >;
  private readonly resolutions: ReadonlyMap<number, number>;
  private readonly steps: ReadonlySet<SnesGameplayMemoryStep>;
  private readonly dataStates: readonly SnesGameplayMemoryState[];
  private readonly calls: SnesGameplayCalls;
  private readonly ordinaryStates: ReadonlySet<number>;
  constructor(
    graph: SnesCodeDiscovery,
    private readonly allocation?: GameplayAllocation,
  ) {
    allocation?.reserve(
      4096 +
        graph.states.length * 384 +
        graph.edges.length * 1024 +
        (graph.roots.length + graph.frontiers.length) * 128,
      "snes-memory-graph-index",
    );
    const incoming = new Map<number, Edge[]>(),
      outgoing = new Map<number, Edge[]>(),
      roots = new Set(graph.roots.map((root) => root.state_index)),
      frontiers = new Set(
        graph.frontiers.map((frontier) => frontier.state_index),
      );
    for (const edge of graph.edges) {
      if ((edge.index & 127) === 0)
        allocation?.reserve(0, "snes-memory-graph-scan");
      const sourceEdges = outgoing.get(edge.from_state) ?? [];
      sourceEdges.push(edge);
      outgoing.set(edge.from_state, sourceEdges);
      if (edge.admission !== "followed" || edge.to_state === null) continue;
      const targetEdges = incoming.get(edge.to_state) ?? [];
      targetEdges.push(edge);
      incoming.set(edge.to_state, targetEdges);
    }
    const calls = new SnesGameplayCalls(graph, outgoing, frontiers, allocation),
      { nodes, dataStates, ordinaryStates } = memoryNodes(
        graph,
        calls,
        outgoing,
        frontiers,
      );
    const inputs = new Map<number, readonly SnesGameplayMemoryStep[]>(),
      index = { nodes, outgoing, roots, frontiers, calls };
    for (const [target, edges] of incoming) {
      if (roots.has(target)) continue;
      allocation?.reserve(128 + edges.length * 128, "snes-memory-graph-inputs");
      const steps: SnesGameplayMemoryStep[] = [];
      for (const edge of edges) {
        const step = stepFor(graph, target, edge, index);
        if (step === null) break;
        steps.push(step);
      }
      // Every original followed contribution is required; a disallowed arm cuts the join.
      if (steps.length === edges.length) inputs.set(target, steps);
    }
    cutCycles(nodes, inputs, allocation);
    this.nodes = nodes;
    this.dataStates = dataStates;
    this.calls = calls;
    this.ordinaryStates = ordinaryStates;
    this.inputs = inputs;
    const admittedSteps = new Set<SnesGameplayMemoryStep>();
    for (const steps of inputs.values())
      for (const step of steps) admittedSteps.add(step);
    this.steps = admittedSteps;
    this.resolutions = this.normalizeResolutions();
  }
  states(): IterableIterator<SnesGameplayMemoryState> {
    return this.dataStates.values();
  }
  /** Raw source-qualified contexts remain independent of physical graph meet/SCC admission. */
  callContexts() {
    return this.calls.contexts();
  }
  /** Physical mutations include qualified calls and ordinary stack transit, whose reads remain stack reads. */
  mutationStates(): IterableIterator<SnesGameplayMemoryState> {
    return this.nodes.values();
  }
  predecessors(index: number): readonly SnesGameplayMemoryStep[] {
    return this.inputs.get(index) ?? emptySteps;
  }
  private normalizeResolutions(): ReadonlyMap<number, number> {
    this.allocation?.reserve(
      256 + this.nodes.size * 192,
      "snes-memory-graph-resolutions",
    );
    const resolutions = new Map<number, number>(),
      pending: number[] = [];
    for (const state of this.nodes.values()) {
      if (resolutions.has(state.index)) continue;
      let cursor = state.index;
      while (!resolutions.has(cursor)) {
        const source = this.nodes.get(cursor)!,
          inputs = this.predecessors(cursor);
        if (
          source.ram_writes.length !== 0 ||
          source.ram_invalidations.length !== 0 ||
          this.ordinaryStates.has(source.index) ||
          source.instruction.flow.kind !== "fallthrough" ||
          inputs.length !== 1 ||
          this.needsProof(inputs[0]!)
        ) {
          resolutions.set(cursor, cursor);
          break;
        }
        pending.push(cursor);
        cursor = inputs[0]!.source.index;
      }
      const resolution = resolutions.get(cursor)!;
      while (pending.length > 0) resolutions.set(pending.pop()!, resolution);
    }
    return resolutions;
  }
  resolutionIndex(index: number): number {
    return this.resolutions.get(index) ?? index;
  }
  needsProof(step: SnesGameplayMemoryStep): boolean {
    if (!this.steps.has(step))
      throw new TypeError(
        "Memory proof requires its original admitted graph step",
      );
    return (
      step.edge.kind !== "fallthrough" ||
      this.ordinaryStates.has(step.source.index)
    );
  }
  /** Stack effects and control transfers retain distinct original proof checkpoints. */
  *stepReferences(step: SnesGameplayMemoryStep): Generator<string> {
    const needsProof = this.needsProof(step);
    this.allocation?.reserve(1024, "snes-memory-graph-step-proof");
    yield `/discovery/edges/${step.edge.index}`;
    if (!needsProof) return;
    const source = `/discovery/states/${step.source.index}`,
      destination = `/discovery/states/${step.destination.index}`;
    if (step.sibling !== null) yield `/discovery/edges/${step.sibling.index}`;
    if (this.calls.admitsEdge(step.edge))
      yield* this.calls.references(step.edge);
    if (this.ordinaryStates.has(step.source.index))
      yield* this.stackReferences(step.source);
    yield `${source}/instruction`;
    yield `${source}/facts_after`;
    yield `${source}/facts_after/ram_version`;
    yield `${destination}/facts`;
    yield `${destination}/facts/ram_version`;
  }
  private *stackReferences(state: SnesGameplayMemoryState): Generator<string> {
    const size =
      state.ram_writes.length +
      state.ram_invalidations.length +
      state.data_reads.length +
      (state.data_pointer?.source_bytes.length ?? 0);
    this.allocation?.reserve(
      8192 + size * 1024,
      "snes-memory-graph-stack-proof",
    );
    const source = `/discovery/states/${state.index}`;
    yield `${source}/context`;
    yield `${source}/facts`;
    for (const owner of ["facts", "facts_after"])
      for (const field of ["sp_value", "sp_bits", "sp_domain", "ram_version"])
        yield `${source}/${owner}/${field}`;
    for (const field of [
      "ram_writes",
      "ram_invalidations",
      "data_reads",
      "data_pointer",
      "effects",
      "io_writes",
      "other_writes",
      "dma_register_writes",
      "dma_triggers",
      "dma_invalidation",
      "hdma_writes",
    ])
      yield `${source}/${field}`;
    for (const event of snesGameplayWriteEvents(state))
      yield event.kind === "write"
        ? `/discovery/ram_writes/${event.index}`
        : `${source}/ram_invalidations/${event.index}`;
    for (const [position] of state.data_reads.entries())
      yield `${source}/data_reads/${position}`;
    for (const [position] of (state.data_pointer?.source_bytes ?? []).entries())
      yield `${source}/data_pointer/source_bytes/${position}`;
  }
  *joinReferences(index: number): Generator<string> {
    const steps = this.predecessors(index);
    if (steps.length < 2) return;
    this.allocation?.reserve(
      512 + steps.length * 512,
      "snes-memory-graph-join-proof",
    );
    yield `/discovery/states/${index}/facts`;
    yield `/discovery/states/${index}/facts/ram_version`;
    for (const step of steps) {
      yield `/discovery/edges/${step.edge.index}`;
      yield `/discovery/states/${step.source.index}/facts_after/ram_version`;
    }
  }
}
