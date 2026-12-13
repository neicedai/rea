import { isDeepStrictEqual } from "node:util";
import type { SnesCodeDiscovery } from "./snesCodeDiscovery.js";
import type { SnesIndirectPointer } from "./snesControlFlow.js";
import type { SnesDiscoveryPrefetch } from "./snesInstructionPrefetch.js";
import type { SnesMemoryProofTransaction } from "./snesMemoryProofTransaction.js";
import {
  SnesDiscoveryStackExecution,
  snesStackBusHardwareStart,
} from "./snesStackExecution.js";
import { SNES_UNQUALIFIED_INTERRUPT_STACK_MESSAGE } from "./snesInterrupt.js";
import { planSnesStagedCall } from "./snesDiscoveryStack.js";
import { resumedSnesFrames } from "./snesReturnContinuation.js";

type Issue = (path: (string | number)[], message: string) => void;
type State = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "stack-step" }
>;
type Edge = Pick<
  SnesCodeDiscovery["edges"][number],
  | "kind"
  | "admission"
  | "target_address"
  | "reason"
  | "frame_index"
  | "pointer_index"
  | "stack_reads"
>;
const edge = (
  kind: Edge["kind"],
  target: number | null,
  message: string | null = null,
  pointer: number | null = null,
  frame: number | null = null,
): Edge => ({
  kind,
  target_address: target,
  admission: message === null ? "followed" : "unresolved",
  reason: message,
  pointer_index: pointer,
  frame_index: frame,
  stack_reads: [],
});

/** Reconstruct cursor identities and temporal bus witnesses from examined steps, never from optional retained cursors. */
export class SnesStackExecutionProof {
  private readonly resumed: ReadonlySet<number>;
  readonly execution: SnesDiscoveryStackExecution;
  private readonly edges = new Map<number, SnesCodeDiscovery["edges"]>();
  private readonly frontiers = new Map<
    number,
    SnesCodeDiscovery["frontiers"]
  >();
  constructor(
    readonly graph: SnesCodeDiscovery,
    readonly issue: Issue,
    prefetch: SnesDiscoveryPrefetch,
  ) {
    this.resumed = resumedSnesFrames(graph.call_frames, graph.edges);
    const frameStarts = Array<number>(graph.states.length + 1).fill(0);
    const byteStarts = Array<number>(graph.states.length + 1).fill(0);
    for (const frame of graph.call_frames)
      if (frame.call_state < graph.states.length)
        frameStarts[frame.call_state + 1]!++;
    for (const byte of graph.stack_bytes) {
      const allocation =
        graph.states[byte.origin_state]?.status === "stack-step" &&
        byte.frame_index !== null
          ? graph.call_frames[byte.frame_index]?.call_state
          : byte.origin_state;
      if (allocation !== undefined && allocation < graph.states.length)
        byteStarts[allocation + 1]!++;
    }
    for (let state = 1; state < frameStarts.length; state++) {
      frameStarts[state]! += frameStarts[state - 1]!;
      byteStarts[state]! += byteStarts[state - 1]!;
    }
    const completed = new Set<number>(),
      produced = new Set<number>();
    this.execution = new SnesDiscoveryStackExecution(
      graph.states,
      prefetch,
      (state, instruction, before, after, writes) => {
        const planned = planSnesStagedCall(
          state,
          instruction,
          before,
          after,
          writes,
          frameStarts[state]!,
          byteStarts[state]!,
        );
        if (planned === null) return null;
        if (
          !isDeepStrictEqual(
            graph.call_frames[planned.frame.index],
            planned.frame,
          ) ||
          !isDeepStrictEqual(
            graph.stack_bytes.slice(
              byteStarts[state],
              byteStarts[state]! + planned.bytes.length,
            ),
            planned.bytes,
          )
        )
          issue(
            ["states", state],
            "A complete staged call must retain its exact new frame and physical push producers; pending prefixes grant no byte or frame identity.",
          );
        completed.add(planned.frame.index);
        planned.bytes.forEach((byte) => produced.add(byte.index));
        return planned;
      },
    );
    this.completedFrames = completed;
    this.producedBytes = produced;
    for (const row of graph.edges) {
      const rows = this.edges.get(row.from_state) ?? [];
      rows.push(row);
      this.edges.set(row.from_state, rows);
    }
    for (const row of graph.frontiers) {
      const rows = this.frontiers.get(row.state_index) ?? [];
      rows.push(row);
      this.frontiers.set(row.state_index, rows);
    }
  }
  private readonly completedFrames: ReadonlySet<number>;
  private readonly producedBytes: ReadonlySet<number>;

  validate(
    state: State,
    proof: SnesMemoryProofTransaction,
    pointer: SnesIndirectPointer | undefined,
  ): void {
    const path = ["states", state.index];
    const expectedEdges: Edge[] = [];
    let expectedSource = state.source_bytes;
    let after;
    if (state.stack_action.startsWith("start-")) {
      const facts = state.facts;
      const event =
        facts.interrupt_schedule === null
          ? undefined
          : this.graph.interrupt_schedules[facts.interrupt_schedule]?.events[
              facts.interrupt_event_index
            ];
      const hdma =
        facts.hdma_schedule === null
          ? undefined
          : this.graph.hdma_schedules[facts.hdma_schedule]?.events[
              facts.hdma_event_index
            ];
      const hardware = snesStackBusHardwareStart(state.stack_action);
      if (
        facts.stack_bus_cursor !== null ||
        facts.dma_cursor !== null ||
        facts.hdma_cursor !== null ||
        hdma?.before_address === state.address ||
        (hardware
          ? event?.before_address !== state.address ||
            `start-${event.kind}` !== state.stack_action
          : event?.before_address === state.address)
      )
        this.issue(
          path,
          "A stack admission must own its exact CPU/input boundary after all earlier transfers.",
        );
      const started = this.execution.start(
        state.index,
        state.stack_action,
        state.address,
        state.context,
        facts,
        state.source_bytes,
      );
      if (!started.ok) {
        this.issue(path, started.error);
        return;
      }
      after = proof.finish(started.value);
      if (
        state.stack_instruction !== null ||
        state.stack_result !== null ||
        state.stack_fetch_failure !== null ||
        state.effects.length !== 0 ||
        state.data_reads.length !== 0 ||
        state.data_pointer !== null
      )
        this.issue(
          path,
          "Stack admission captures only its source and pending cursor, without CPU bus or register effects.",
        );
      expectedEdges.push(edge("stack-step", state.address));
      if (
        hardware ||
        state.source_bytes[0]?.value === 0 ||
        state.source_bytes[0]?.value === 2
      )
        expectedEdges.push(
          edge(
            "interrupt-continuation",
            hardware
              ? state.address
              : (state.address & 0xff0000) | ((state.address + 2) & 65535),
            SNES_UNQUALIFIED_INTERRUPT_STACK_MESSAGE,
          ),
        );
    } else {
      const cursor =
        state.facts.stack_bus_cursor === null
          ? undefined
          : this.execution.cursors[state.facts.stack_bus_cursor];
      const start =
        cursor === undefined
          ? undefined
          : this.graph.states[cursor.operation_state];
      if (
        cursor === undefined ||
        cursor.origin_state >= state.index ||
        start?.status !== "stack-step" ||
        start.address !== state.address ||
        !isDeepStrictEqual(start.context, state.context) ||
        state.facts.dma_cursor !== null
      ) {
        this.issue(
          path,
          "A stack phase requires its earlier operation/cursor at the suspended CPU address and context.",
        );
        return;
      }
      let controlPosition = 0;
      const ran = this.execution.step(
        state.index,
        state.facts,
        proof.memory,
        {
          data: (address) => proof.read(address),
          pointer: (address) => proof.readPointer(address),
          control: (address) =>
            proof.retainedRead(
              address,
              pointer?.source_bytes[controlPosition++],
            ),
          fetch: (address) =>
            proof.fetch(
              address,
              state.source_bytes[0],
              state.stack_fetch_failure !== null
                ? state.stack_fetch_failure.message
                : "Missing retained stack fetch",
            ),
        },
        pointer?.index ?? 0,
      );
      if (!ran.ok) {
        this.issue(path, ran.error);
        return;
      }
      const result = ran.value;
      after = proof.finish(result.facts);
      if (
        state.stack_action !== result.action ||
        !isDeepStrictEqual(state.source_bytes, result.source_bytes) ||
        !isDeepStrictEqual(state.stack_fetch_failure, result.fetch_failure) ||
        !isDeepStrictEqual(state.stack_instruction, result.instruction) ||
        !isDeepStrictEqual(state.stack_result, result.result) ||
        !isDeepStrictEqual(state.data_reads, result.reads) ||
        !isDeepStrictEqual(state.data_pointer, result.data_pointer) ||
        !isDeepStrictEqual(pointer ?? null, result.pointer) ||
        state.effects.length !== 0 ||
        proof.readPosition !== state.data_reads.length ||
        proof.pointerPosition !==
          (state.data_pointer?.source_bytes.length ?? 0) ||
        controlPosition !== (pointer?.source_bytes.length ?? 0)
      )
        this.issue(
          path,
          "A stack phase must retain exactly its own bus reads, writes, fetched bytes, completed instruction and control result.",
        );
      const outcome = result.result;
      if (outcome === null)
        expectedEdges.push(
          edge(
            after.dma_cursor === null ? "stack-step" : "dma-start",
            state.address,
          ),
        );
      else if (outcome.kind === "fallthrough")
        expectedEdges.push(edge("fallthrough", outcome.target_address));
      else if (outcome.kind === "blocked") {
        expectedEdges.push(
          edge("stack-unresolved", outcome.address, outcome.message),
        );
        expectedSource = cursor.source_bytes;
      } else if (outcome.kind === "interrupt")
        expectedEdges.push(
          edge("interrupt", outcome.handler_address, outcome.message),
        );
      else {
        expectedEdges.push(
          edge(
            "call",
            outcome.target_address,
            outcome.message,
            outcome.pointer_index,
            result.frame,
          ),
        );
        if (result.frame === null || !this.resumed.has(result.frame))
          expectedEdges.push(
            edge(
              "call-continuation",
              result.instruction!.next_address,
              result.frame === null
                ? "No qualified callee/frame proves a return and post-call decode context."
                : "No examined compatible return proves this call's continuation; blocked, nonreturning and pending paths remain unproven.",
              outcome.pointer_index,
              result.frame,
            ),
          );
        expectedSource = result.instruction!.source_bytes;
      }
      if (result.instruction !== null)
        expectedSource = result.instruction.source_bytes;
    }
    if (!isDeepStrictEqual(after, state.facts_after))
      this.issue(
        path,
        "Stack phases preserve CPU facts except their exact SP, accepted input, interrupt status, memory and cursor effects.",
      );
    const actual = (this.edges.get(state.index) ?? []).map(
      ({
        kind,
        admission,
        target_address,
        reason,
        frame_index,
        pointer_index,
        stack_reads,
      }) => ({
        kind,
        admission,
        target_address,
        reason,
        frame_index,
        pointer_index,
        stack_reads,
      }),
    );
    if (!isDeepStrictEqual(actual, expectedEdges))
      this.issue(
        path,
        "Stack phases own exactly their pending phase/DMA edge or completed target and nominal continuation.",
      );
    const unresolved = expectedEdges.filter(
      (row) => row.admission === "unresolved",
    );
    const boundaries = this.frontiers.get(state.index) ?? [];
    if (
      boundaries.length !== unresolved.length ||
      unresolved.some((row) => {
        const reason =
          row.kind === "stack-unresolved"
            ? "stack-source"
            : row.kind === "interrupt"
              ? "interrupt-target"
              : row.kind === "interrupt-continuation"
                ? "return-target"
                : row.kind === "call-continuation"
                  ? "call-return-context"
                  : row.target_address === null
                    ? "indirect-target"
                    : "stack-source";
        const owned = boundaries.filter(
          (boundary) => boundary.reason === reason,
        );
        const boundary = owned[0];
        return (
          owned.length !== 1 ||
          boundary === undefined ||
          boundary.address !== (row.target_address ?? state.address) ||
          boundary.message !== row.reason ||
          !isDeepStrictEqual(boundary.source_bytes, expectedSource)
        );
      })
    )
      this.issue(
        path,
        "Staged stack uncertainty retains only its own exact temporal source boundary.",
      );
  }

  finish(): void {
    for (const frame of this.graph.call_frames)
      if (
        this.graph.states[frame.call_state]?.status === "stack-step" &&
        !this.completedFrames.has(frame.index)
      )
        this.issue(
          ["call_frames", frame.index],
          "Only a complete staged physical call can create its frame.",
        );
    for (const byte of this.graph.stack_bytes)
      if (
        this.graph.states[byte.origin_state]?.status === "stack-step" &&
        !this.producedBytes.has(byte.index)
      )
        this.issue(
          ["stack_bytes", byte.index],
          "A staged saved byte must identify a real push in a complete new physical call.",
        );
    if (
      !isDeepStrictEqual(this.execution.cursors, this.graph.stack_bus_cursors)
    )
      this.issue(
        ["stack_bus_cursors"],
        "Every stack cursor must have its exact examined producer, previous cursor and temporal source values.",
      );
    for (const state of this.graph.states) {
      const cursor = state.facts.stack_bus_cursor;
      if (
        cursor !== null &&
        (this.execution.cursors[cursor] === undefined ||
          this.execution.cursors[cursor]!.origin_state >= state.index ||
          !["pending", "stack-step", "dma-transfer", "dma-unresolved"].includes(
            state.status,
          ))
      )
        this.issue(
          ["states", state.index, "facts", "stack_bus_cursor"],
          "Only admitted pending stack/DMA work may carry an earlier stack cursor.",
        );
    }
    for (const [index, frontier] of this.graph.frontiers.entries())
      if (
        frontier.reason === "stack-source" &&
        this.graph.states[frontier.state_index]?.status !== "stack-step"
      )
        this.issue(
          ["frontiers", index],
          "Only an examined late stack fetch may own stack source uncertainty.",
        );
  }
}
