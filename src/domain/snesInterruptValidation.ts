import { isDeepStrictEqual } from "node:util";
import {
  pushSnesRegisterContinuity,
  snesSavedRegisterFields,
} from "./snesRegisterContinuity.js";
import { setSnesStackGap } from "./snesStackPosition.js";
import { resumedSnesFrames } from "./snesReturnContinuation.js";
import type {
  SnesCodeDiscovery,
  SnesExaminedState,
} from "./snesCodeDiscovery.js";
import type { SnesStackByte, SnesFlowFacts } from "./snesControlFlow.js";
import {
  planSnesStackWrite,
  snesStackPushCaller,
  anchorSnesStackPosition,
} from "./snesDiscoveryStack.js";
import { setSnesStackPointerPosition } from "./snesStackPointer.js";
import {
  planSnesInterruptEntry,
  snesInterruptStackBytes,
  SNES_INTERRUPT_I_EDGES,
  SNES_WAIT_RESUME_MESSAGE,
  SNES_UNQUALIFIED_INTERRUPT_STACK_MESSAGE,
  SNES_UNPROVEN_INTERRUPT_RETURN_MESSAGE,
  SNES_UNKNOWN_INTERRUPT_VECTOR_MESSAGE,
  type SnesInterruptOutcome,
} from "./snesInterrupt.js";
import type { SnesMemoryProofTransaction } from "./snesMemoryProofTransaction.js";

type Issue = (path: (string | number)[], message: string) => void;
type InterruptEdgeOutcome = Pick<
  SnesCodeDiscovery["edges"][number],
  "kind" | "admission" | "target_address" | "reason"
>;

/** Reuse the bus owner while independently checking retained frame allocation and entry facts. */
export const validateSnesInterruptState = (
  state: Extract<SnesExaminedState, { status: "interrupt-entry" | "decoded" }>,
  proof: SnesMemoryProofTransaction,
  pushed: readonly SnesStackByte[],
  input: SnesFlowFacts = state.facts,
): void => {
  const graph = proof.owner.graph;
  const hardware = state.status === "interrupt-entry";
  const metadata = hardware ? state : state.software_interrupt;
  if (metadata === null) {
    proof.owner.issue(
      ["states", state.index],
      "Software interrupt metadata must belong to its decoded BRK/COP.",
    );
    return;
  }
  let kind: "nmi" | "irq" | "brk" | "cop";
  if (hardware) {
    const event =
      input.interrupt_schedule === null
        ? undefined
        : graph.interrupt_schedules[input.interrupt_schedule]?.events[
            input.interrupt_event_index
          ];
    if (
      event?.before_address !== state.address ||
      event.kind !== state.interrupt_kind
    ) {
      proof.owner.issue(
        ["states", state.index],
        "Interrupt entry must identify its next caller-qualified event.",
      );
      return;
    }
    kind = event.kind;
  } else {
    if (state.instruction.flow.kind !== "interrupt") {
      proof.owner.issue(
        ["states", state.index],
        "Only BRK/COP can own software interrupt entry effects.",
      );
      return;
    }
    kind = state.instruction.mnemonic === "BRK" ? "brk" : "cop";
  }
  const returnAddress = hardware
    ? state.address
    : state.instruction.next_address;
  const plan = planSnesInterruptEntry(
    kind,
    state.context,
    input.interrupt_disable,
  );
  if (plan.admission === "mode") {
    proof.owner.issue(
      ["states", state.index],
      "Unknown E requires a mode checkpoint before any entry effect.",
    );
    return;
  }
  let facts = {
    ...input,
    interrupt_event_index:
      input.interrupt_event_index +
      (hardware && plan.admission !== "conditional" ? 1 : 0),
  };
  let outcome: SnesInterruptOutcome =
    plan.admission === "masked"
      ? "masked"
      : plan.admission === "conditional"
        ? "conditional"
        : "unresolved";
  let handler: number | null = null;
  let message: string | null = null;
  const effects: string[] = [];
  const reads = [];
  if (plan.admission === "enter") {
    if (hardware && input.prefetch_index === null)
      reads.push(proof.read(state.address));
    facts.prefetch_index = null;
    const specs = snesInterruptStackBytes(
      kind,
      returnAddress,
      state.context,
      input,
      metadata.interrupt_frame ?? 0,
    );
    const movement = planSnesStackWrite(input, state.context, specs);
    facts = snesStackPushCaller(
      facts,
      state.context,
      graph.stack_bytes,
      graph.call_frames,
      movement,
    );
    setSnesStackPointerPosition(
      facts,
      movement,
      state.context,
      state.index,
      -specs.length,
    );
    proof.memory.stackPush(pushed, movement);
    if (movement.reason !== null) {
      facts = proof.memory.stackAfter(
        anchorSnesStackPosition(
          facts,
          state.context,
          state.index,
          graph.stack_bytes,
          graph.call_frames,
          input,
        ),
      );
      effects.push(movement.reason);
      if (pushed.length !== 0 || metadata.interrupt_frame !== null)
        proof.owner.issue(
          ["states", state.index],
          "Unqualified interrupt pushes cannot allocate a proven frame.",
        );
    } else {
      if (
        metadata.interrupt_frame === null ||
        pushed.length !== specs.length ||
        !isDeepStrictEqual(
          pushed.map(
            ({
              value,
              role,
              frame_index,
              status_context,
              byte_facts,
              status_interrupt_disable,
              status_decimal_mode,
              status_emulation_break,
              status_condition_flags,
            }) => ({
              value,
              role,
              frame_index,
              status_context,
              byte_facts,
              status_interrupt_disable,
              status_decimal_mode,
              status_emulation_break,
              status_condition_flags,
            }),
          ),
          specs,
        )
      )
        proof.owner.issue(
          ["states", state.index],
          "Interrupt entry requires every saved byte and partial status from its own frame.",
        );
      facts = {
        ...facts,
        frame_index: metadata.interrupt_frame,
        stack_index: pushed.at(-1)?.index ?? null,
        stack_height: facts.stack_height + specs.length,
      };
      setSnesStackGap(facts, 0);
      for (const byte of pushed)
        if (byte.status_context !== null)
          facts.register_continuity = pushSnesRegisterContinuity(
            facts.register_continuity,
            byte.index,
            snesSavedRegisterFields(byte),
            facts.register_aliases,
          );
    }
    facts.interrupt_disable = true;
    facts.decimal_mode = false;
    const vectors = [proof.read(plan.vector!), proof.read(plan.vector! + 1)];
    reads.push(...vectors);
    if (vectors.every((byte) => byte.value !== null)) {
      handler = vectors[0]!.value! + vectors[1]!.value! * 256;
      outcome = "entered";
    } else message = SNES_UNKNOWN_INTERRUPT_VECTOR_MESSAGE;
  } else if (pushed.length !== 0 || metadata.interrupt_frame !== null)
    proof.owner.issue(
      ["states", state.index],
      "Masked or unqualified input cannot allocate an interrupt frame.",
    );
  const after = proof.finish(facts);
  if (
    !isDeepStrictEqual(after, state.facts_after) ||
    state.data_pointer !== null ||
    (hardware && state.interrupt_outcome !== outcome) ||
    metadata.vector_address !== plan.vector ||
    metadata.handler_address !== handler ||
    metadata.message !== message ||
    !isDeepStrictEqual(state.effects, effects) ||
    !isDeepStrictEqual(state.data_reads, reads)
  )
    proof.owner.issue(
      ["states", state.index],
      "Interrupt entry must retain I masking, exact vectors, saved stack, bus effects and resulting path facts.",
    );
};

const validateInterruptEdges = (
  frontiers: readonly SnesCodeDiscovery["frontiers"][number][],
  state: Extract<SnesExaminedState, { status: "interrupt-entry" | "decoded" }>,
  metadata: {
    handler_address: number | null;
    interrupt_frame: number | null;
    message: string | null;
  },
  outcome: SnesInterruptOutcome,
  returnAddress: number,
  edges: SnesCodeDiscovery["edges"],
  returned: ReadonlySet<number>,
  issue: Issue,
): void => {
  const expected: InterruptEdgeOutcome =
    outcome === "entered"
      ? {
          kind: "interrupt",
          admission: "followed",
          target_address: metadata.handler_address,
          reason: null,
        }
      : outcome === "masked"
        ? {
            kind: "interrupt-resume",
            admission: "followed",
            target_address: returnAddress,
            reason: null,
          }
        : {
            kind: "interrupt",
            admission: "unresolved",
            target_address: null,
            reason: metadata.message,
          };
  const expectedEdges: InterruptEdgeOutcome[] =
    outcome === "conditional"
      ? SNES_INTERRUPT_I_EDGES.map((kind) => ({
          kind,
          admission: "followed",
          target_address: returnAddress,
          reason: null,
        }))
      : [expected];
  if (
    (metadata.interrupt_frame !== null &&
      !returned.has(metadata.interrupt_frame)) ||
    (metadata.interrupt_frame === null && outcome === "entered")
  )
    expectedEdges.push({
      kind: "interrupt-continuation",
      admission: "unresolved",
      target_address: returnAddress,
      reason:
        metadata.interrupt_frame === null
          ? SNES_UNQUALIFIED_INTERRUPT_STACK_MESSAGE
          : SNES_UNPROVEN_INTERRUPT_RETURN_MESSAGE,
    });
  if (
    !isDeepStrictEqual(
      edges.map(({ kind, admission, target_address, reason }) => ({
        kind,
        admission,
        target_address,
        reason,
      })),
      expectedEdges,
    ) ||
    edges.some(
      (edge) =>
        edge.frame_index !==
          (edge.kind === "interrupt-resume"
            ? null
            : metadata.interrupt_frame) ||
        edge.pointer_index !== null ||
        edge.stack_reads.length !== 0,
    )
  )
    issue(
      ["states", state.index],
      "Interrupt edges must retain qualified entry, masking, handler and unresolved continuation exactly once.",
    );
  const unresolved = expectedEdges.filter(
    (edge) => edge.admission === "unresolved",
  );
  if (
    frontiers.length !== unresolved.length ||
    unresolved.some((edge) => {
      const owned = frontiers.filter(
        (frontier) =>
          frontier.reason ===
          (edge.kind === "interrupt-continuation"
            ? "return-target"
            : "interrupt-target"),
      );
      const frontier = owned[0];
      return (
        owned.length !== 1 ||
        frontier === undefined ||
        frontier.message !== edge.reason ||
        frontier.address !== (edge.target_address ?? state.address) ||
        !isDeepStrictEqual(
          frontier.source_bytes,
          state.status === "decoded" ? state.instruction.source_bytes : [],
        )
      );
    })
  )
    issue(
      ["states", state.index],
      "Interrupt boundaries must match exactly the unresolved entry/continuation, its diagnostic and its own source bytes; proven or masked paths retain none.",
    );
};

export const validateSnesInterruptFlow = (
  graph: SnesCodeDiscovery,
  issue: Issue,
): void => {
  const roots = new Map<number, number>();
  for (const [position, schedule] of graph.interrupt_schedules.entries()) {
    if (
      schedule.index !== position ||
      graph.roots[schedule.root_input_index] === undefined ||
      roots.has(schedule.root_input_index)
    )
      issue(
        ["interrupt_schedules", position],
        "Each interrupt schedule must retain its unique root and position.",
      );
    roots.set(schedule.root_input_index, position);
  }
  for (const root of graph.roots) {
    const facts = graph.states[root.state_index]?.facts;
    if (
      facts?.interrupt_schedule !== (roots.get(root.input_index) ?? null) ||
      facts.interrupt_event_index !== 0
    )
      issue(
        ["roots", root.input_index],
        "Interrupt roots preserve schedule omission, explicit assumptions and initial event position.",
      );
  }
  const boundaries = new Map<number, SnesCodeDiscovery["frontiers"]>();
  for (const [index, frontier] of graph.frontiers.entries()) {
    if (
      !["wait-resume", "interrupt-target", "return-target"].includes(
        frontier.reason,
      )
    )
      continue;
    const source = graph.states[frontier.state_index];
    if (source?.status === "stack-step") continue;
    // Decoded returns own their pulled-byte boundary in the return validator.
    if (
      frontier.reason === "return-target" &&
      source?.status === "decoded" &&
      source.instruction.flow.kind === "return"
    )
      continue;
    const waiting =
      source?.status === "decoded" && source.instruction.mnemonic === "WAI";
    const interrupt =
      source?.status === "interrupt-entry" ||
      (source?.status === "decoded" &&
        source.instruction.flow.kind === "interrupt");
    if (frontier.reason === "wait-resume" ? !waiting : !interrupt)
      issue(
        ["frontiers", index],
        "Wait, interrupt-target and interrupt-return boundaries require their own examined WAI or interrupt source.",
      );
    const owned = boundaries.get(frontier.state_index) ?? [];
    owned.push(frontier);
    boundaries.set(frontier.state_index, owned);
  }
  const byState = new Map<number, SnesCodeDiscovery["edges"]>();
  const returned = resumedSnesFrames(graph.call_frames, graph.edges);
  for (const edge of graph.edges) {
    const edges = byState.get(edge.from_state) ?? [];
    edges.push(edge);
    byState.set(edge.from_state, edges);
  }
  for (const state of graph.states) {
    const facts = state.facts;
    const schedule =
      facts.interrupt_schedule === null
        ? undefined
        : graph.interrupt_schedules[facts.interrupt_schedule];
    const event = schedule?.events[facts.interrupt_event_index];
    if (
      facts.interrupt_schedule === null
        ? facts.interrupt_event_index !== 0
        : schedule === undefined ||
          facts.interrupt_event_index > schedule.events.length
    )
      issue(
        ["states", state.index, "facts"],
        "Interrupt progress must identify a retained schedule and valid position.",
      );
    const hdma =
      facts.hdma_schedule === null
        ? undefined
        : graph.hdma_schedules[facts.hdma_schedule]?.events[
            facts.hdma_event_index
          ];
    const due =
      facts.dma_cursor === null &&
      facts.stack_bus_cursor === null &&
      facts.hdma_cursor === null &&
      hdma?.before_address !== state.address &&
      event?.before_address === state.address;
    if ((state.status === "decoded" || state.status === "frontier") && due)
      issue(
        ["states", state.index],
        "CPU fetch cannot precede its qualified interrupt input.",
      );
    if (state.status === "pending" || state.status === "frontier") continue;
    // Staged entry consumes its input once; its phase proof owns subsequent edges.
    if (state.status === "stack-step") continue;
    const edges = byState.get(state.index) ?? [];
    if (state.status !== "interrupt-entry") {
      const software =
        state.status === "decoded" &&
        state.instruction.flow.kind === "interrupt";
      if (software && state.software_interrupt !== null)
        validateInterruptEdges(
          boundaries.get(state.index) ?? [],
          state,
          state.software_interrupt,
          state.software_interrupt.handler_address === null
            ? "unresolved"
            : "entered",
          state.instruction.next_address,
          edges,
          returned,
          issue,
        );
      if (
        state.facts_after.interrupt_schedule !== facts.interrupt_schedule ||
        state.facts_after.interrupt_event_index !==
          facts.interrupt_event_index ||
        edges.some(
          (edge) =>
            edge.kind === "interrupt-resume" ||
            edge.kind === "interrupt-i-clear" ||
            edge.kind === "interrupt-i-set" ||
            (!software && edge.kind === "interrupt-continuation"),
        )
      )
        issue(
          ["states", state.index],
          "Only interrupt entry may advance event assumptions or produce interrupt resumption edges.",
        );
      const waiting =
        state.status === "decoded" && state.instruction.mnemonic === "WAI";
      if (!waiting && edges.some((edge) => edge.kind === "wait"))
        issue(["states", state.index], "Only WAI can own a wait successor.");
      if (waiting) {
        const expected =
          event?.before_address === state.instruction.next_address;
        const edge = edges[0];
        if (
          edges.length !== 1 ||
          edge === undefined ||
          edge.kind !== "wait" ||
          edge.admission !== (expected ? "followed" : "unresolved") ||
          edge.target_address !==
            (expected ? state.instruction.next_address : null) ||
          edge.reason !== (expected ? null : SNES_WAIT_RESUME_MESSAGE) ||
          edge.frame_index !== null ||
          edge.pointer_index !== null ||
          edge.stack_reads.length !== 0
        )
          issue(
            ["states", state.index],
            "WAI resumes only under a qualified next-PC interrupt input, including a masked IRQ wake.",
          );
        const owned = boundaries.get(state.index) ?? [];
        const frontier = owned[0];
        if (
          owned.length !== (expected ? 0 : 1) ||
          (!expected &&
            (frontier === undefined ||
              frontier.address !== state.address ||
              frontier.message !== SNES_WAIT_RESUME_MESSAGE ||
              !isDeepStrictEqual(
                frontier.source_bytes,
                state.instruction.source_bytes,
              )))
        )
          issue(
            ["states", state.index],
            "Unqualified WAI must retain its exact wait boundary; qualified wake inputs cannot retain that boundary.",
          );
      }
      continue;
    }
    if (!due)
      issue(
        ["states", state.index],
        "Interrupt entry must wait until MDMA and all qualified HDMA at its CPU boundary complete.",
      );
    validateInterruptEdges(
      boundaries.get(state.index) ?? [],
      state,
      state,
      state.interrupt_outcome,
      state.address,
      edges,
      returned,
      issue,
    );
  }
};
