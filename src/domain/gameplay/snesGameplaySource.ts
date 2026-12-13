import type {
  SnesCodeDiscovery,
  SnesCodeDiscoveryReport,
} from "../snesCodeDiscovery.js";
import type {
  GameplayNode,
  GameplayPoint,
  GameplaySource,
  GameplayTransfer,
} from "./cartridgeGameplay.js";
import {
  snesGameplayAccesses,
  snesGameplayInputAddress,
  snesGameplayMemoryPurpose,
  snesGameplayMemoryWidth,
} from "./snesGameplayAccesses.js";
import { snesGameplayCondition } from "./snesGameplayCondition.js";
import { SnesGameplayInputTrace } from "./snesGameplayInput.js";
import { snesGameplayInputLinks } from "./snesGameplayInputState.js";
import { SnesGameplayLocalPath } from "./snesGameplayLocalPath.js";
import { SnesGameplayLocalMemory } from "./snesGameplayLocalMemory.js";
import { snesGameplayStoreBefore } from "./snesGameplayStoreBefore.js";
import { SnesGameplayMemoryGraph } from "./snesGameplayMemoryGraph.js";
import { SnesGameplayFlagOrigins } from "./snesGameplayFlagOrigins.js";
import { snesGameplayInputLayoutHypotheses } from "./snesGameplayInputLayout.js";
import { snesGameplayStateChangeFacts } from "./snesGameplayStateChanges.js";
import { snesGameplayHardwareUses } from "./snesGameplayHardwareUses.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
type State = SnesCodeDiscovery["states"][number];
type ControlPointer = SnesCodeDiscovery["indirect_pointers"][number];
const pointId = (index: number) => `snes-state:${index}`;
const stateRef = (index: number) => `/discovery/states/${index}`;
const point = (state: State): GameplayPoint => {
  const source =
    state.status === "decoded"
      ? state.instruction.source_bytes
      : "source_bytes" in state
        ? state.source_bytes
        : [];
  return {
    id: pointId(state.index),
    kind:
      state.status === "decoded"
        ? "instruction"
        : state.status === "dma-transfer" || state.status === "hdma-step"
          ? "transfer"
          : "boundary",
    address: state.address,
    mnemonic: state.status === "decoded" ? state.instruction.mnemonic : null,
    file_offsets: source.map((byte) =>
      "file_offset" in byte ? byte.file_offset : null,
    ),
    analysis_ref: stateRef(state.index),
    context_ref: `${stateRef(state.index)}/context`,
    instruction_ref:
      state.status === "decoded"
        ? `${stateRef(state.index)}/instruction`
        : null,
  };
};
function nodesFor(g: SnesCodeDiscovery): GameplayNode[] {
  const pointersByState = new Map<number, ControlPointer[]>();
  for (const pointer of g.indirect_pointers) {
    const pointers = pointersByState.get(pointer.state_index) ?? [];
    pointers.push(pointer);
    pointersByState.set(pointer.state_index, pointers);
  }
  return g.states.map((state) => {
    const memory = snesGameplayAccesses(
      g,
      state,
      pointersByState.get(state.index) ?? [],
    );
    return {
      point: point(state),
      accesses: memory,
      width_bits: snesGameplayMemoryWidth(state),
      input_candidates:
        state.status !== "decoded" ||
        snesGameplayMemoryPurpose(state) !== "data"
          ? []
          : memory
              .filter(
                (access) =>
                  access.kind === "read" &&
                  access.space === "io" &&
                  snesGameplayInputAddress(access.cpu_address),
              )
              .map((access) => access.id),
    };
  });
}
/** Native one-target branches are unconditional control transfers, including BRA/BRL. */
function transferKind(
  edge: SnesCodeDiscovery["edges"][number],
  from: State | undefined,
): GameplayTransfer["kind"] {
  if (
    edge.kind === "branch-taken" &&
    from?.status === "decoded" &&
    from.instruction.flow.kind === "branch" &&
    from.instruction.flow.targets.length === 1 &&
    !from.instruction.flow.indirect
  )
    return "jump";
  switch (edge.kind) {
    case "branch-taken":
    case "branch-not-taken":
    case "jump":
    case "call":
    case "return":
      return edge.kind;
    case "fallthrough":
      return "sequential";
    default:
      return "other";
  }
}
function transfersFor(
  g: SnesCodeDiscovery,
  inputs: SnesGameplayInputTrace,
  origins: SnesGameplayFlagOrigins,
): GameplayTransfer[] {
  return g.edges.map((edge): GameplayTransfer => {
    const from = g.states[edge.from_state],
      branch = edge.kind === "branch-taken" || edge.kind === "branch-not-taken";
    return {
      id: `snes-edge:${edge.index}`,
      from: pointId(edge.from_state),
      to: edge.to_state === null ? null : pointId(edge.to_state),
      target_address: edge.target_address,
      kind: transferKind(edge, from),
      indirect:
        (edge.kind === "call" || edge.kind === "jump") &&
        (from?.status === "decoded"
          ? from.instruction.flow.indirect
          : from?.status === "stack-step" &&
            from.stack_instruction?.flow.indirect === true),
      admission: edge.admission,
      condition:
        branch && from?.status === "decoded"
          ? snesGameplayCondition(g, from, edge.kind === "branch-taken", {
              inputs,
              origins,
            })
          : null,
      source_ref: `/discovery/edges/${edge.index}`,
      unresolved_reason: edge.reason,
    };
  });
}
function controlBoundaries(
  graph: SnesCodeDiscovery,
  allocation?: GameplayAllocation,
): string[] {
  allocation?.reserve(
    256 + graph.frontiers.length * 192,
    "snes-source-control-boundaries",
  );
  const ids = new Set<string>();
  for (const frontier of graph.frontiers)
    if (graph.states[frontier.state_index] !== undefined)
      ids.add(pointId(frontier.state_index));
  return [...ids];
}
function coverageFor(
  g: SnesCodeDiscovery,
): NonNullable<GameplaySource["coverage_ownership"]> {
  return [
    ...g.frontiers.map((frontier, index) => ({
      source_ref: `/discovery/frontiers/${index}`,
      point_ids:
        g.states[frontier.state_index] === undefined
          ? []
          : [pointId(frontier.state_index)],
    })),
    ...g.states.flatMap((state) =>
      state.status === "pending"
        ? [
            {
              source_ref: stateRef(state.index),
              point_ids: [pointId(state.index)],
            },
          ]
        : [],
    ),
  ];
}
function stateChangeContext(
  graph: SnesCodeDiscovery,
  inputs: SnesGameplayInputTrace,
  path: SnesGameplayLocalPath,
) {
  const state_change_facts = snesGameplayStateChangeFacts(graph, inputs);
  inputs.allocation?.reserve(
    128 + state_change_facts.length * 256,
    "snes-memory-result-fact-index",
  );
  const facts = new Map(
    state_change_facts.map((fact) => [fact.point_id, fact]),
  );
  return {
    state_change_facts,
    origins: new SnesGameplayFlagOrigins(graph, path, inputs.allocation, facts),
  };
}

function entriesFor(graph: SnesCodeDiscovery): GameplaySource["entries"] {
  return graph.roots.map((root, index) => ({
    address: graph.states[root.state_index]?.address ?? null,
    point_id:
      graph.states[root.state_index] === undefined
        ? null
        : pointId(root.state_index),
    source_ref: `/discovery/roots/${index}`,
  }));
}

/** Project authenticated SFC discovery evidence without reconstructing game semantics. */
export function adaptSnesGameplaySource(
  report: SnesCodeDiscoveryReport,
  allocation?: GameplayAllocation,
): GameplaySource {
  const artifact = {
      path: report.cartridge.artifact.path,
      sha256: report.cartridge.artifact.sha256,
    },
    limitations = [
      ...report.cartridge.limitations,
      "WRAM copy bridges name current value-equivalent bytes, not historical load addresses or gameplay meaning.",
      "Device and stack phases retain separate points; their writes are not assigned to a neighboring CPU branch.",
      "Controller-register reads remain input candidates. Automatic-read register layout hypotheses require standard-controller data, completed automatic reading and a valid serial protocol; device identity, sample timing, button mapping and complete game rules remain unknown.",
      "Local WRAM flows follow source-qualified conditional alternatives and original direct BRA/BRL/JMP/JML targets through decoded CPU data operations. Decoded direct JSR/JSL calls and their exact matched nominal RTS/RTL returns can preserve physical memory through original physical-WRAM frames, saved push identities and actual pulled bytes. Complete decoded ordinary sequential stack saves/restores can also preserve disjoint physical data writers using the original width, bus and complete-effect qualification. Ordered stack writes and invalidation footprints retire affected writers, including same-value pushes; unknown SP preserves only bytes proved disjoint by the original footprint. Stack accesses never become gameplay data flows. Their original instructions, facts, reads and ordered effects remain in the proof even through zero-write pulls and unchanged instruction corridors. An acyclic join retains a byte only when every original followed incoming edge is supported and every incoming history has the same exact physical writer; different same-value writes remain different. Independent roots, unproved calls/returns, indirect or unsupported incoming control, unresolved branches, cyclic incoming history, opaque frames, staged stack and device phases cut earlier physical-memory continuity. This memory proof does not extend conditional effect ownership or call contexts. Input expressions, register and flag history, and input bit/pair identities remain restricted to the original fallthrough paths.",
      "Separate local-discovery-call-return contexts can qualify input-guarded helper updates through those original physical call frames. One call owns every retained matched return packet; instruction and transfer references remain distinct. Only the conditional-region walk can select traversed_return_edge_ref after its own active frame crosses that exact return. Closure witnesses alone do not claim traversal, future calls do not support earlier effects, and a helper-local condition cannot borrow its caller frame. Branches, independent roots, joins, cycles, original frontiers and execution phases stop this attribution. Ordinary fully decoded sequential stack saves/restores retain their stack purpose. These conditional source relations do not establish observed play, counterfactual input effects, variable meanings or victory.",
      "Input bit functions relate symbolic values of actual IO reads on one unique local discovery path; they do not establish observed controller samples, frame boundaries or gameplay actions.",
      "Local comparison and ADC/SBC history retains original per-flag producers after current value constraints retire. Admitted arithmetic flag uses retain native flag facts and register-value dependencies; these dependencies do not establish Boolean input influence. Unsupported flag producers remain unknown.",
    ];
  if (report.discovery.status !== "derived")
    return {
      platform: "snes",
      operation: "discover_snes_code",
      artifact,
      status: "unavailable",
      termination: null,
      entries: [],
      nodes: [],
      transfers: [],
      input_state_links: [],
      input_layout_hypotheses: [],
      state_change_facts: [],
      memory_flows: [],
      frontier_refs: ["/discovery"],
      pending_refs: [],
      coverage_ownership: [{ source_ref: "/discovery", point_ids: [] }],
      limitations: [...limitations, report.discovery.reason],
    };
  const g = report.discovery;
  allocation?.reserve(
    1024 + g.states.length * 1536 + g.edges.length * 256,
    "snes-source-graph",
  );
  const path = new SnesGameplayLocalPath(g, allocation),
    physical = new SnesGameplayMemoryGraph(g, allocation),
    memory = new SnesGameplayLocalMemory(g, path, physical, allocation),
    inputs = new SnesGameplayInputTrace(g, path, allocation, memory),
    inputLinks = snesGameplayInputLinks(g, inputs),
    { state_change_facts, origins } = stateChangeContext(g, inputs, path),
    call_contexts = physical.callContexts(),
    control_boundary_point_ids = controlBoundaries(g, allocation);
  allocation?.reserve(128 + g.states.length * 128, "snes-source-local-paths");
  const nodes = nodesFor(g),
    transfers = transfersFor(g, inputs, origins),
    memory_flows = memory.flows(),
    value_provenance = inputs.valueProvenance();
  return {
    platform: "snes",
    operation: "discover_snes_code",
    artifact,
    status: "derived",
    termination: g.termination,
    entries: entriesFor(g),
    nodes,
    transfers,
    input_state_links: inputLinks.copies,
    input_bit_links: inputLinks.bits,
    input_pair_links: inputLinks.pairs,
    input_layout_hypotheses: snesGameplayInputLayoutHypotheses(g),
    state_change_facts,
    memory_flows,
    hardware_uses: snesGameplayHardwareUses(g, physical, allocation),
    ...snesGameplayStoreBefore(g, memory, allocation),
    ...(value_provenance.stores.length === 0 &&
    (value_provenance.conditions?.length ?? 0) === 0 &&
    (value_provenance.memory_register_operands?.length ?? 0) === 0
      ? {}
      : { value_provenance }),
    ...(call_contexts.length === 0 ? {} : { call_contexts }),
    ...(control_boundary_point_ids.length === 0
      ? {}
      : { control_boundary_point_ids }),
    local_paths: [...path.chains()].map((chain) =>
      chain.map((state) => pointId(state.index)),
    ),
    frontier_refs: g.frontiers.map(
      (_, index) => `/discovery/frontiers/${index}`,
    ),
    pending_refs: g.states.flatMap((state) =>
      state.status === "pending" ? [stateRef(state.index)] : [],
    ),
    coverage_ownership: coverageFor(g),
    limitations,
  };
}
