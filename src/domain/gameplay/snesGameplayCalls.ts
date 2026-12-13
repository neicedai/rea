import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import type {
  SnesGameplayCallContext,
  SnesGameplayCallExit,
} from "./gameplayCallContext.js";

type State = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
type Edge = SnesCodeDiscovery["edges"][number];
type Frame = SnesCodeDiscovery["call_frames"][number];
type Write = SnesCodeDiscovery["ram_writes"][number];
type Entry = { state: State; edge: Edge; frame: Frame };
type Call = Entry & { writes: readonly Write[] };
type Returned = { state: State; edge: Edge };
type Proof = { context: SnesGameplayCallContext; exit?: SnesGameplayCallExit };
type Inventory = {
  outgoing: ReadonlyMap<number, readonly Edge[]>;
  frontiers: ReadonlySet<number>;
};
function directCall(state: State, long: boolean): boolean {
  const instruction = state.instruction;
  return (
    instruction.mnemonic === (long ? "JSL" : "JSR") &&
    instruction.addressing_mode === (long ? "absolute-long" : "absolute") &&
    instruction.flow.kind === "call" &&
    !instruction.flow.indirect &&
    instruction.flow.targets.length === 1
  );
}
function physicalFrame(state: State, frame: Frame, long: boolean): boolean {
  const count = long ? 3 : 2;
  return (
    frame.model === "physical-wram" &&
    frame.kind === (long ? "rtl" : "rts") &&
    frame.return_address === state.instruction.next_address &&
    frame.stack_indices.length === count &&
    frame.sp_before !== null &&
    frame.sp_after !== null &&
    state.facts.sp_value === frame.sp_before &&
    state.facts_after.sp_value === frame.sp_after &&
    state.facts_after.frame_index === frame.index &&
    state.ram_writes.length === count &&
    state.ram_invalidations.length === 0
  );
}
function callOutcome(
  graph: SnesCodeDiscovery,
  state: State,
  frame: Frame,
  inventory: Inventory,
): Edge | null {
  const edges = inventory.outgoing.get(state.index) ?? [],
    edge = edges[0];
  if (
    edges.length !== 1 ||
    edge?.kind !== "call" ||
    edge.admission !== "followed" ||
    edge.to_state === null ||
    graph.states[edge.to_state]?.status !== "decoded" ||
    edge.target_address !== state.instruction.flow.targets[0] ||
    graph.states[edge.to_state]?.address !== edge.target_address ||
    edge.frame_index !== frame.index ||
    edge.pointer_index !== null ||
    edge.stack_reads.length !== 0 ||
    edge.reason !== null
  )
    return null;
  return edge;
}
function pushWrite(
  graph: SnesCodeDiscovery,
  entry: Entry,
  position: number,
): Write | null {
  const { state, frame } = entry,
    byte = graph.stack_bytes[frame.stack_indices[position]!],
    write = graph.ram_writes[state.ram_writes[position]!];
  if (
    byte === undefined ||
    write === undefined ||
    byte.origin_state !== state.index ||
    byte.frame_index !== frame.index ||
    byte.physical_address === null ||
    byte.physical_address >= 0x2000 ||
    byte.value === null ||
    write.state_index !== state.index ||
    write.source.kind !== "stack" ||
    write.source.stack_index !== byte.index ||
    write.byte_index !== position ||
    !write.definite ||
    write.cpu_address !== byte.physical_address ||
    write.ram_offset !== byte.physical_address ||
    write.value !== byte.value
  )
    return null;
  return write;
}
function callProof(
  graph: SnesCodeDiscovery,
  frame: Frame,
  inventory: Inventory,
): Call | null {
  const state = graph.states[frame.call_state];
  if (state?.status !== "decoded" || inventory.frontiers.has(state.index))
    return null;
  const long = state.instruction.mnemonic === "JSL";
  if (!directCall(state, long) || !physicalFrame(state, frame, long))
    return null;
  const edge = callOutcome(graph, state, frame, inventory);
  if (edge === null) return null;
  const entry = { state, frame, edge },
    writes: Write[] = [];
  for (const [position] of frame.stack_indices.entries()) {
    const write = pushWrite(graph, entry, position);
    if (write === null) return null;
    writes.push(write);
  }
  return { ...entry, writes };
}
function returnOutcome(
  state: State,
  edge: Edge,
  call: Call,
  inventory: Inventory,
): boolean {
  const edges = inventory.outgoing.get(state.index) ?? [],
    frame = call.frame;
  return (
    state.instruction.mnemonic === (frame.kind === "rts" ? "RTS" : "RTL") &&
    state.instruction.flow.kind === "return" &&
    state.facts.frame_index === frame.index &&
    edges.length === 1 &&
    edges[0] === edge &&
    edge.kind === "return" &&
    edge.admission === "followed" &&
    edge.frame_index === frame.index &&
    edge.target_address === frame.return_address &&
    edge.pointer_index === null &&
    edge.reason === null
  );
}
/** Raw stack/RAM replay owns saved-byte identity; old read.write_index values do not select it. */
function matchingPulls(
  graph: SnesCodeDiscovery,
  state: State,
  edge: Edge,
  frame: Frame,
): boolean {
  if (
    edge.stack_reads.length !== frame.stack_indices.length ||
    state.data_reads.length !== frame.stack_indices.length
  )
    return false;
  for (const [position, index] of edge.stack_reads.entries()) {
    const byte = graph.stack_bytes[index],
      read = state.data_reads[position];
    if (
      index !== frame.stack_indices.at(-1 - position) ||
      byte === undefined ||
      read?.source !== "ram" ||
      read.cpu_address !== byte.physical_address ||
      read.ram_offset !== byte.physical_address ||
      read.value !== byte.value
    )
      return false;
  }
  return true;
}
function returnProof(
  graph: SnesCodeDiscovery,
  edge: Edge,
  call: Call,
  inventory: Inventory,
): Returned | null {
  const state = graph.states[edge.from_state],
    target = edge.to_state === null ? undefined : graph.states[edge.to_state];
  if (
    state?.status !== "decoded" ||
    target?.status !== "decoded" ||
    inventory.frontiers.has(state.index) ||
    target.address !== call.frame.return_address ||
    !returnOutcome(state, edge, call, inventory) ||
    !matchingPulls(graph, state, edge, call.frame)
  )
    return null;
  return { state, edge };
}

function* entryReferences(call: Call): Generator<string> {
  const ref = `/discovery/states/${call.state.index}`;
  yield `/discovery/edges/${call.edge.index}`;
  yield `/discovery/call_frames/${call.frame.index}`;
  yield `${ref}/instruction`;
  yield `${ref}/facts`;
  yield `${ref}/facts_after`;
  yield `${ref}/ram_writes`;
  for (const [position, write] of call.writes.entries()) {
    yield `/discovery/stack_bytes/${call.frame.stack_indices[position]}`;
    yield `/discovery/ram_writes/${write.index}`;
  }
}
function* exitReferences(call: Call, returned: Returned): Generator<string> {
  yield* entryReferences(call);
  const source = `/discovery/states/${returned.state.index}`;
  yield `/discovery/edges/${returned.edge.index}`;
  yield `${source}/instruction`;
  yield `${source}/facts`;
  yield `${source}/facts_after`;
  for (const [position] of returned.state.data_reads.entries())
    yield `${source}/data_reads/${position}`;
}
function stackPair<Position extends 0 | 1 | 2>(
  call: Call,
  returned: Returned,
  position: Position,
) {
  const push = call.writes.length - 1 - position,
    write = call.writes[push]!;
  return {
    byte_position: position,
    address: write.ram_offset!,
    write_ref: `/discovery/ram_writes/${write.index}`,
    read_ref: `/discovery/states/${returned.state.index}/data_reads/${position}`,
    origin_ref: `/discovery/stack_bytes/${call.frame.stack_indices[push]}`,
  };
}
function exitFields(
  call: Call,
  returned: Returned,
  allocation?: GameplayAllocation,
): Omit<SnesGameplayCallExit, "stack_pairs"> {
  allocation?.reserve(
    2048 + call.writes.length * 1536,
    "snes-gameplay-call-exit",
  );
  return {
    return_point_id: `snes-state:${returned.state.index}`,
    continuation_point_id: `snes-state:${returned.edge.to_state}`,
    return_ref: `/discovery/states/${returned.state.index}/instruction`,
    return_edge_ref: `/discovery/edges/${returned.edge.index}`,
    continuation_address: call.frame.return_address,
    source_refs: gameplayReferences(
      allocation,
      "snes-gameplay-call-exit-proof",
      exitReferences(call, returned),
    ),
  };
}
function contextReferences(
  exits: readonly SnesGameplayCallExit[],
  allocation?: GameplayAllocation,
): string[] {
  function* refs() {
    for (const exit of exits) yield* exit.source_refs;
  }
  return gameplayReferences(
    allocation,
    "snes-gameplay-call-context-proof",
    refs(),
  );
}
function projectCall(
  call: Call,
  returns: readonly Returned[],
  allocation?: GameplayAllocation,
): SnesGameplayCallContext {
  allocation?.reserve(
    1024 + returns.length * 128,
    "snes-gameplay-call-context",
  );
  const base: Omit<
    SnesGameplayCallContext,
    "call_kind" | "returns" | "source_refs"
  > = {
    qualification: "local-discovery-call-return",
    call_point_id: `snes-state:${call.state.index}`,
    entry_point_id: `snes-state:${call.edge.to_state}`,
    call_ref: `/discovery/states/${call.state.index}/instruction`,
    call_edge_ref: `/discovery/edges/${call.edge.index}`,
    frame_ref: `/discovery/call_frames/${call.frame.index}`,
  };
  if (call.state.instruction.mnemonic === "JSR") {
    const exits = returns.map(
      (
        returned,
      ): Extract<
        SnesGameplayCallContext,
        { call_kind: "JSR" }
      >["returns"][number] => ({
        ...exitFields(call, returned, allocation),
        stack_pairs: [
          stackPair(call, returned, 0),
          stackPair(call, returned, 1),
        ],
      }),
    );
    return {
      ...base,
      call_kind: "JSR",
      returns: exits,
      source_refs: contextReferences(exits, allocation),
    };
  }
  const exits = returns.map(
    (
      returned,
    ): Extract<
      SnesGameplayCallContext,
      { call_kind: "JSL" }
    >["returns"][number] => ({
      ...exitFields(call, returned, allocation),
      stack_pairs: [
        stackPair(call, returned, 0),
        stackPair(call, returned, 1),
        stackPair(call, returned, 2),
      ],
    }),
  );
  return {
    ...base,
    call_kind: "JSL",
    returns: exits,
    source_refs: contextReferences(exits, allocation),
  };
}

/** A narrow physical call owner; each return keeps its own original stack proof. */
export class SnesGameplayCalls {
  private readonly proofs: ReadonlyMap<Edge, Proof>;
  private readonly states: ReadonlySet<number>;
  private readonly callContexts: readonly SnesGameplayCallContext[];
  constructor(
    graph: SnesCodeDiscovery,
    outgoing: ReadonlyMap<number, readonly Edge[]>,
    frontiers: ReadonlySet<number>,
    private readonly allocation?: GameplayAllocation,
  ) {
    allocation?.reserve(
      1024 + graph.call_frames.length * 1536 + graph.edges.length * 256,
      "snes-gameplay-call-index",
    );
    const calls = new Map<number, Call>(),
      proofs = new Map<Edge, Proof>(),
      states = new Set<number>(),
      closures = new Map<Call, Returned[]>(),
      inventory = { outgoing, frontiers };
    for (const frame of graph.call_frames) {
      if ((frame.index & 127) === 0)
        allocation?.reserve(0, "snes-gameplay-call-scan");
      const call = callProof(graph, frame, inventory);
      if (call !== null) calls.set(frame.index, call);
    }
    for (const edge of graph.edges) {
      if ((edge.index & 127) === 0)
        allocation?.reserve(0, "snes-gameplay-call-scan");
      if (edge.kind !== "return" || edge.frame_index === null) continue;
      const call = calls.get(edge.frame_index);
      if (call === undefined) continue;
      const returned = returnProof(graph, edge, call, inventory);
      if (returned === null) continue;
      allocation?.reserve(384, "snes-gameplay-call-return-index");
      const closure = closures.get(call) ?? [];
      closure.push(returned);
      closures.set(call, closure);
      states.add(call.state.index);
      states.add(returned.state.index);
    }
    // These witnesses qualify admission; entry flows neither traverse every
    // return nor inherit effects from a sibling return's path.
    allocation?.reserve(
      128 + closures.size * 64,
      "snes-gameplay-call-context-list",
    );
    const contexts: SnesGameplayCallContext[] = [];
    for (const [call, returns] of closures) {
      const context = projectCall(call, returns, allocation);
      contexts.push(context);
      proofs.set(call.edge, { context });
      for (const [position, returned] of returns.entries())
        proofs.set(returned.edge, {
          context,
          exit: context.returns[position]!,
        });
    }
    this.callContexts = contexts;
    this.proofs = proofs;
    this.states = states;
  }
  admitsState(index: number): boolean {
    return this.states.has(index);
  }
  admitsEdge(edge: Edge): boolean {
    return this.proofs.has(edge);
  }
  contexts(): readonly SnesGameplayCallContext[] {
    return this.callContexts;
  }
  *references(edge: Edge): Generator<string> {
    const proof = this.proofs.get(edge);
    if (proof === undefined)
      throw new TypeError("Call proof requires its original admitted transfer");
    const refs = proof.exit?.source_refs ?? proof.context.source_refs;
    this.allocation?.reserve(
      128 + refs.length * 64,
      "snes-gameplay-call-proof",
    );
    yield* refs;
  }
}
