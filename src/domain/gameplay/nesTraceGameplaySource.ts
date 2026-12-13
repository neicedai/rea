import type { z } from "zod";
import type { NesGameplayCallContext } from "./gameplayCallContext.js";
import type { NesCodePath, nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import type {
  GameplayAccess,
  GameplayCondition,
  GameplayNode,
  GameplaySource,
  GameplayTransfer,
  GameplayMemoryFlow,
} from "./cartridgeGameplay.js";
import { nesGameplayControllerBinding } from "./nesGameplayControllerBinding.js";
import {
  nesTraceGameplayMemoryFlowIndex,
  nesTraceGameplayReadPurpose,
  nesTraceGameplayWritePurpose,
} from "./nesTraceGameplayMemoryFlow.js";
import { NesTraceGameplaySubjects } from "./nesTraceGameplaySubjects.js";
import { nesTraceGameplayValuePhaseIndices } from "./nesTraceGameplayValueProvenance.js";
import { NesTraceGameplayInputBits } from "./nesTraceGameplayInputBits.js";
import {
  nesTraceGameplayBranches,
  nesTraceGameplayOpcode,
} from "./nesTraceGameplayInstruction.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { validateNesTraceGameplaySource } from "./nesTraceGameplayValidation.js";
export { validateNesTraceGameplaySource } from "./nesTraceGameplayValidation.js";
import { nesTraceGameplayStateChangeFacts } from "./nesGameplayStateChanges.js";
import { nesTraceGameplayStoreBefore } from "./nesTraceGameplayStoreBefore.js";
import { nesTraceGameplayHardwareUses } from "./nesTraceGameplayHardwareUses.js";

type Report = z.infer<typeof nesCodeTraceReportSchema>;
type Instruction = NesCodePath["instructions"][number];
const ref = (index: number) => `/code_trace/instructions/${index}`;
const pointId = (index: number) => `nes-trace:${index}`;
function location(address: number | null) {
  return {
    space:
      address !== null && address < 0x2000
        ? ("nes-ram" as const)
        : address !== null && address >= 0x2000 && address < 0x4020
          ? ("io" as const)
          : ("other" as const),
    address: address !== null && address < 0x2000 ? address & 0x7ff : address,
    cpu_address: address,
  };
}
function accesses(instruction: Instruction): GameplayAccess[] {
  const prefix = ref(instruction.index);
  const reads = instruction.data_reads.map((read, index): GameplayAccess => ({
    id: `nes-trace-read:${instruction.index}:${index}`,
    point_id: pointId(instruction.index),
    kind: "read",
    ...location(read.address),
    value: read.value,
    bits:
      "known_bits" in read
        ? { known_mask: read.known_bits.mask, value: read.known_bits.value }
        : null,
    purpose: nesTraceGameplayReadPurpose(instruction, index),
    source_ref: `${prefix}/data_reads/${index}`,
  }));
  return [
    ...reads,
    ...instruction.writes.map((write, index): GameplayAccess => ({
      id: `nes-trace-write:${instruction.index}:${index}`,
      point_id: pointId(instruction.index),
      kind: "write",
      ...location(write.address),
      value: write.value,
      bits:
        "known_bits" in write
          ? { known_mask: write.known_bits.mask, value: write.known_bits.value }
          : null,
      purpose: nesTraceGameplayWritePurpose(instruction, index),
      source_ref: `${prefix}/writes/${index}`,
    })),
  ];
}
function instructionNode(instruction: Instruction): GameplayNode {
  const memory = accesses(instruction);
  return {
    point: {
      id: pointId(instruction.index),
      kind: "instruction",
      address: instruction.address,
      mnemonic: instruction.mnemonic,
      file_offsets: [...instruction.file_offsets],
      analysis_ref: ref(instruction.index),
      context_ref: `${ref(instruction.index)}/prg_view`,
      instruction_ref: ref(instruction.index),
    },
    accesses: memory,
    width_bits: 8,
    input_candidates: memory
      .filter(
        (read) =>
          read.kind === "read" &&
          read.purpose !== "stack" &&
          (read.cpu_address === 0x4016 || read.cpu_address === 0x4017),
      )
      .map((read) => read.id),
  };
}
function transferKind(instruction: Instruction): GameplayTransfer["kind"] {
  const branch = nesTraceGameplayBranches[instruction.mnemonic];
  if (branch !== undefined) {
    const known = instruction.cpu_after[branch[0]];
    const taken =
      instruction.branch_assumption?.taken ??
      (known === null ? null : known === branch[1]);
    return taken === null
      ? "other"
      : taken
        ? "branch-taken"
        : "branch-not-taken";
  }
  return instruction.mnemonic === "JSR"
    ? "call"
    : instruction.mnemonic === "JMP"
      ? "jump"
      : instruction.mnemonic === "RTS" || instruction.mnemonic === "RTI"
        ? "return"
        : instruction.mnemonic === "BRK"
          ? "other"
          : "sequential";
}
function boundary(query: {
  id: string;
  address: number;
  source: string;
  context: string;
  file_offsets?: (number | null)[];
  writes?: Instruction["writes"];
}): GameplayNode {
  return {
    point: {
      id: query.id,
      kind: "boundary",
      address: query.address,
      mnemonic: null,
      file_offsets: query.file_offsets ?? [],
      analysis_ref: query.source,
      context_ref: query.context,
      instruction_ref: null,
    },
    accesses: (query.writes ?? []).map((write, index): GameplayAccess => ({
      id: `${query.id}:write:${index}`,
      point_id: query.id,
      kind: "write",
      ...location(write.address),
      value: write.value,
      bits:
        "known_bits" in write
          ? { known_mask: write.known_bits.mask, value: write.known_bits.value }
          : null,
      purpose: "stack",
      source_ref: `${query.source}/writes/${index}`,
    })),
    width_bits: null,
    input_candidates: [],
  };
}
function edge(query: {
  from: string;
  to: GameplayNode | null;
  target: number | null;
  kind: GameplayTransfer["kind"];
  source: string;
  condition?: GameplayCondition | null;
  indirect?: boolean;
  reason?: string;
}): GameplayTransfer {
  const followed = query.to !== null && query.to.point.address === query.target;
  return {
    id: `nes-trace-edge:${query.from}`,
    from: query.from,
    to: followed ? query.to!.point.id : null,
    target_address: query.target,
    kind: query.kind,
    indirect: query.indirect ?? false,
    admission: followed ? "followed" : "unresolved",
    condition: query.condition ?? null,
    source_ref: query.source,
    unresolved_reason: followed
      ? null
      : (query.reason ??
        "The committed next address has no matching subsequent point in this trace."),
  };
}
function interruptNodes(trace: NesCodePath): Map<number, GameplayNode[]> {
  const result = new Map<number, GameplayNode[]>();
  if (trace.entry_interrupt !== null && trace.resolved_entry !== null)
    result.set(0, [
      boundary({
        id: "nes-trace:entry-interrupt",
        address: trace.resolved_entry,
        source: "/code_trace/entry_interrupt",
        context: "/code_trace/entry_interrupt/cpu_after",
        writes: trace.entry_interrupt.writes,
      }),
    ]);
  if ("interrupts" in trace)
    for (const entry of trace.interrupts.entries) {
      const list = result.get(entry.before_instruction_index) ?? [];
      list.push(
        boundary({
          id: `nes-trace:interrupt:${entry.index}`,
          address: entry.target_address,
          source: `/code_trace/interrupts/entries/${entry.index}`,
          context: `/code_trace/interrupts/entries/${entry.index}/cpu_after`,
          writes: entry.writes,
        }),
      );
      result.set(entry.before_instruction_index, list);
    }
  return result;
}
function appendEntries(
  entries: readonly GameplayNode[],
  next: GameplayNode | null,
  nodes: GameplayNode[],
  transfers: GameplayTransfer[],
): void {
  for (const [position, entry] of entries.entries()) {
    nodes.push(entry);
    const target = entries[position + 1] ?? next;
    transfers.push(
      edge({
        from: entry.point.id,
        to: target,
        target: target?.point.address ?? null,
        kind: "other",
        source: entry.point.analysis_ref,
      }),
    );
  }
}
function branchCondition(
  instruction: Instruction,
  kind: GameplayTransfer["kind"],
  subjects: NesTraceGameplaySubjects,
): GameplayCondition | null {
  const selected =
    nesTraceGameplayOpcode(instruction) === undefined
      ? undefined
      : nesTraceGameplayBranches[instruction.mnemonic];
  return selected !== undefined &&
    (kind === "branch-taken" || kind === "branch-not-taken")
    ? subjects.condition(
        instruction,
        selected[0],
        (kind === "branch-taken") === selected[1],
      )
    : null;
}
function instructionTransfer(
  instruction: Instruction,
  next: GameplayNode | null,
  interrupted: boolean,
  condition: GameplayCondition | null,
): GameplayTransfer {
  const kind = transferKind(instruction);
  return edge({
    from: pointId(instruction.index),
    to: next,
    target: interrupted ? next!.point.address : instruction.next_address,
    kind: interrupted ? "other" : kind,
    condition: interrupted ? null : condition,
    source: ref(instruction.index),
    indirect:
      instruction.mnemonic === "JMP" && instruction.addressing_mode === "ind",
    ...(nesTraceGameplayBranches[instruction.mnemonic] !== undefined &&
    kind === "other"
      ? {
          reason:
            "No original flag value or explicit branch assumption identifies this recorded branch outcome.",
        }
      : {}),
  });
}
function advancePathOwners(query: {
  subjects: NesTraceGameplaySubjects;
  inputs: NesTraceGameplayInputBits;
  instruction: Instruction;
  kind: GameplayTransfer["kind"];
  interrupted: boolean;
  transfer: GameplayTransfer;
}): void {
  const { subjects, inputs, instruction, kind, interrupted, transfer } = query;
  if (kind !== "sequential" || interrupted) subjects.reset();
  const branch = kind === "branch-taken" || kind === "branch-not-taken";
  if (
    interrupted ||
    transfer.admission !== "followed" ||
    (kind !== "sequential" && !branch)
  )
    inputs.reset();
  else if (branch) inputs.followBranch(instruction);
}
function pathGraph(
  trace: NesCodePath,
  allocation: GameplayAllocation | undefined,
  pointerflows: ReadonlyMap<string, GameplayMemoryFlow>,
) {
  allocation?.reserve(
    1024 +
      trace.instructions.length * 1536 +
      ("interrupts" in trace ? trace.interrupts.entries.length * 1024 : 0),
    "nes-source-graph",
  );
  const interrupts = interruptNodes(trace);
  const nodes: GameplayNode[] = [];
  const transfers: GameplayTransfer[] = [];
  const instructions = trace.instructions.map(instructionNode);
  const facts = nesTraceGameplayStateChangeFacts(
    trace,
    instructions,
    allocation,
  );
  const inputs = new NesTraceGameplayInputBits(facts, allocation, pointerflows);
  const subjects = new NesTraceGameplaySubjects(trace, inputs, allocation);
  const valuePhases = nesTraceGameplayValuePhaseIndices(trace, allocation);
  const stop =
    trace.stop.address === null
      ? null
      : boundary({
          id: "nes-trace:stop",
          address: trace.stop.address,
          source: "/code_trace/stop",
          context: "/code_trace/final_cpu",
          file_offsets: [...trace.stop.file_offsets],
        });
  for (const [index, instruction] of trace.instructions.entries()) {
    if (valuePhases.has(index)) inputs.cutValueProvenance();
    const entries = interrupts.get(index) ?? [];
    appendEntries(entries, instructions[index]!, nodes, transfers);
    if (entries.length > 0) {
      subjects.reset();
      inputs.reset();
    }
    const node = instructions[index]!;
    nodes.push(node);
    const kind = transferKind(instruction);
    const condition = branchCondition(instruction, kind, subjects);
    subjects.advance(instruction);
    const nextEntries = interrupts.get(index + 1) ?? [];
    const interrupted = nextEntries.length > 0;
    const next = nextEntries[0] ?? instructions[index + 1] ?? stop;
    const transfer = instructionTransfer(
      instruction,
      next,
      interrupted,
      condition,
    );
    transfers.push(transfer);
    if (interrupted && condition !== null)
      transfers.push({
        ...edge({
          from: node.point.id,
          to: null,
          target: instruction.next_address,
          kind,
          condition,
          source: ref(index),
          reason:
            "The branch outcome is retained, but a committed interrupt entry intervened before its continuation was examined.",
        }),
        id: `nes-trace-edge:${node.point.id}:interrupted-branch`,
      });
    advancePathOwners({
      subjects,
      inputs,
      instruction,
      kind,
      interrupted,
      transfer,
    });
  }
  appendEntries(
    interrupts.get(trace.instructions.length) ?? [],
    stop,
    nodes,
    transfers,
  );
  if (stop !== null) nodes.push(stop);
  const value_provenance = inputs.valueProvenance();
  return {
    nodes,
    transfers,
    state_change_facts: facts,
    input_state_links: inputs.inputStateLinks(),
    input_bit_links: inputs.inputBitLinks(),
    input_pair_links: inputs.inputPairLinks(),
    ...(value_provenance.stores.length === 0 &&
    (value_provenance.conditions?.length ?? 0) === 0
      ? {}
      : { value_provenance }),
  };
}

/** One conditional source trace is the primary evidence, never an observed play sequence. */
export function adaptNesTraceGameplaySource(
  report: Report,
  allocation?: GameplayAllocation,
): GameplaySource & {
  readonly call_contexts?: readonly NesGameplayCallContext[];
} {
  const issues = validateNesTraceGameplaySource(report);
  if (issues.length > 0) throw new TypeError(issues[0]!.message);
  const trace = report.code_trace;
  const base = {
    platform: "nes" as const,
    operation: "trace_nes_code" as const,
    artifact: { path: report.artifact.path, sha256: report.artifact.sha256 },
  };
  if (trace.status !== "derived")
    return {
      ...base,
      status: "unavailable",
      termination: null,
      entries: [],
      nodes: [],
      transfers: [],
      input_bindings: [],
      memory_flows: [],
      input_state_links: [],
      input_bit_links: [],
      input_pair_links: [],
      state_change_facts: [],
      frontier_refs: ["/code_trace"],
      pending_refs: [],
      coverage_ownership: [{ source_ref: "/code_trace", point_ids: [] }],
      limitations: [...report.limitations, trace.reason],
    };
  const memory = nesTraceGameplayMemoryFlowIndex(trace, allocation),
    graph = pathGraph(trace, allocation, memory.pointerflows);
  const first = graph.nodes[0];
  const inputRefs = new Set(
    graph.nodes.flatMap((node) =>
      node.accesses
        .filter((access) => node.input_candidates.includes(access.id))
        .map((access) => access.source_ref),
    ),
  );
  const bindings = trace.instructions.flatMap((instruction) =>
    instruction.data_reads.flatMap((read, index) => {
      const accessRef = `${ref(instruction.index)}/data_reads/${index}`;
      if (!inputRefs.has(accessRef)) return [];
      const binding = nesGameplayControllerBinding(read, accessRef);
      return binding === null ? [] : [binding];
    }),
  );
  allocation?.reserve(
    128 + graph.input_state_links.length * 64,
    "nes-source-input-filter",
  );
  return {
    ...base,
    status: "derived",
    termination: trace.stop.reason,
    entries: [
      {
        address: trace.resolved_entry,
        point_id:
          first?.point.address === trace.resolved_entry ? first.point.id : null,
        source_ref: "/code_trace/resolved_entry",
      },
    ],
    ...graph,
    ...nesTraceGameplayStoreBefore(trace, graph, memory, allocation),
    ...nesTraceGameplayHardwareUses(trace, memory, graph, allocation),
    input_state_links: graph.input_state_links.filter((link) =>
      inputRefs.has(link.input_ref),
    ),
    input_bindings: bindings,
    memory_flows: memory.dataflows,
    frontier_refs: ["/code_trace/stop"],
    pending_refs:
      trace.stop.reason === "instruction-budget" ? ["/code_trace/stop"] : [],
    coverage_ownership: [
      {
        source_ref: "/code_trace/stop",
        point_ids: graph.nodes.flatMap((node) =>
          node.point.kind === "boundary" &&
          node.point.analysis_ref === "/code_trace/stop"
            ? [node.point.id]
            : [],
        ),
      },
    ],
    limitations: [
      ...report.limitations,
      "Only committed instructions from this one conditional source path supply gameplay effects. Stop/frontier, bus dummy and DMA reads are not input candidates.",
      "Controller button bindings describe only their exact committed read under the retained standard-controller and caller path assumptions; they do not establish observed input or a global code-location mapping.",
      "Local byte subjects end at branches. Input bit identities may continue only along this trace's actual followed ordinary branches; calls, returns, jumps and interrupt entries end that bit proof. Stack frames do not confer gameplay state meaning.",
      "Memory flows retain the independently tracked latest physical internal-RAM write in the committed prefix. A present native read origin must uniquely match that writer; empty origins qualify only when both the actual write and read values are unknown, with the complete committed history retained as evidence. External RAM, stack accesses and uncommitted/frontier reads do not establish gameplay memory flows.",
      "Separate conditional-trace-register-value records retain original data reads, immediate values, supported register arithmetic/logical operations and exact store bytes. Raw result values, partial bits, carry-in and the NES 2A03 decimal flag are retained without reevaluating the CPU. Actual followed ordinary branch references can qualify this value history; unsupported control, interrupts and execution phases cut it. Register-value dependencies do not establish Boolean input influence or gameplay meaning.",
    ],
  };
}
