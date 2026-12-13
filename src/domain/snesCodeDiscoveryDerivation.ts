import { scheduler } from "node:timers/promises";
import { resumedSnesFrames } from "./snesReturnContinuation.js";
import {
  normalizeSnesDecodeContext,
  type SnesCpuByteReader,
  type SnesCpuDecodeContext,
} from "./snesCpu.js";
import {
  SNES_CODE_DISCOVERY_LIMITATIONS,
  type SnesCodeDiscovery,
} from "./snesCodeDiscovery.js";
import {
  initialSnesFlowFacts,
  type SnesFlowFacts,
  type SnesFlowInstruction,
  snesFlowFactsKey,
  clearSnesStackFacts,
} from "./snesControlFlow.js";
import { planSnesDmaTransfer, runSnesDmaTransfer } from "./snesDma.js";
import { snesDataWidthCondition } from "./snesOperandWidth.js";
import { needsSnesDirectPageMode } from "./snesDirectPage.js";
import type { SnesHdmaEvent } from "./snesHdma.js";
import {
  SNES_INTERRUPT_I_EDGES,
  SNES_WAIT_RESUME_MESSAGE,
  SNES_UNQUALIFIED_INTERRUPT_STACK_MESSAGE,
  SNES_UNPROVEN_INTERRUPT_RETURN_MESSAGE,
  snesInterruptIContinuation,
  type SnesInterruptEvent,
  type SnesQualifiedInterruptPlan,
  planSnesInterruptEntry,
} from "./snesInterrupt.js";
import {
  snesModeEdges,
  snesInstructionModeCause,
  snesModeContinuation,
  needsSnesDecimalMode,
  needsSnesCarryInput,
  needsSnesStatusMaskMode,
  snesExchangeModeFlag,
  needsSnesStackMode,
  type SnesModeCause,
  type SnesModeFlag,
} from "./snesModeCondition.js";
import { runSnesHdmaStep } from "./snesHdmaExecution.js";
import { runSnesInterruptEntry } from "./snesInterruptExecution.js";
import { applySnesDiscoveryEffects } from "./snesDiscoveryEffects.js";
import { snesValueContinuation } from "./snesRegisterBits.js";
import {
  snesBranchCondition,
  initialSnesConditions,
  type SnesInitialConditionFlags,
} from "./snesConditionFlags.js";
import { resolveSnesIndirectPointer } from "./snesDiscoveryPointer.js";
import {
  snesBlockMoveContinuation,
  snesBlockMoveStep,
} from "./snesBlockMove.js";
import { decodeSnesDiscoveryInstruction } from "./snesDiscoveryFetch.js";
import {
  snesHardwareStackDmaStart,
  snesInstructionStackDmaStart,
} from "./snesStackBus.js";
import type { SnesStackReturn } from "./snesDiscoveryStack.js";
import { snesStackWidthFlag } from "./snesStackInstruction.js";
import { SnesDiscoveryStack } from "./snesDiscoveryStack.js";
import {
  SnesDiscoveryStackExecution,
  snesStackBusHardwareStart,
  type SnesStackBusAction,
} from "./snesStackExecution.js";
import {
  SnesDiscoveryRam,
  type SnesRamTransaction,
} from "./snesDiscoveryRam.js";
import { SnesDiscoveryPrefetch } from "./snesInstructionPrefetch.js";
import {
  SNES_INDEX_VALUE_EDGES,
  snesIndexValueContinuation,
} from "./snesIndexCondition.js";

export interface SnesDiscoveryRoot {
  readonly address: number;
  readonly entry_source: "reset-vector" | "caller";
  readonly context: SnesCpuDecodeContext;
  readonly stack_pointer?: number | undefined;
  readonly direct_page?: number | null | undefined;
  readonly data_bank?: number | null | undefined;
  readonly hdma_enable?: number | null | undefined;
  readonly hdma_events?: readonly SnesHdmaEvent[] | undefined;
  readonly interrupt_events?: readonly SnesInterruptEvent[] | undefined;
  readonly interrupt_disable?: boolean | null | undefined;
  readonly decimal_mode?: boolean | null | undefined;
  readonly condition_flags?: SnesInitialConditionFlags | undefined;
}
type Edge = SnesCodeDiscovery["edges"][number];
type Frontier = SnesCodeDiscovery["frontiers"][number];
type DecodedState = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
type ExaminedState = Exclude<
  SnesCodeDiscovery["states"][number],
  { status: "pending" | "frontier" }
>;
type EdgeProof = Pick<Edge, "frame_index" | "pointer_index" | "stack_reads">;
const noProof = (): EdgeProof => ({
  frame_index: null,
  pointer_index: null,
  stack_reads: [],
});

/** One owner for the work queue and persistent provenance pools; identities include all control facts. */
class SnesDiscovery {
  readonly states: SnesCodeDiscovery["states"] = [];
  readonly edges: Edge[] = [];
  readonly frontiers: Frontier[] = [];
  readonly pointers: SnesCodeDiscovery["indirect_pointers"] = [];
  readonly interruptSchedules: SnesCodeDiscovery["interrupt_schedules"] = [];
  readonly stack = new SnesDiscoveryStack();
  readonly prefetch = new SnesDiscoveryPrefetch();
  readonly stackBus = new SnesDiscoveryStackExecution(
    this.states,
    this.prefetch,
    (...args) => this.stack.completeStagedCall(...args),
  );
  readonly memory: SnesDiscoveryRam;
  readonly identities = new Map<string, number>();
  readonly callPointers = new Map<number, number | null>();
  constructor(readonly read: SnesCpuByteReader) {
    this.memory = new SnesDiscoveryRam(read, this.stack, {
      states: this.states,
      cursors: this.stackBus.cursors,
    });
  }

  enqueue(
    address: number,
    context: SnesCpuDecodeContext,
    facts: SnesFlowFacts,
  ): number {
    const key = `${address}:${context.e}:${context.m}:${context.x}:${context.c}:${snesFlowFactsKey(facts)}`;
    const present = this.identities.get(key);
    if (present !== undefined) return present;
    const index = this.states.length;
    this.states.push({
      index,
      address,
      context: { ...context },
      facts: { ...facts },
      status: "pending",
    });
    this.identities.set(key, index);
    return index;
  }

  follow(
    state: ExaminedState,
    kind: Edge["kind"],
    address: number,
    context = state.status === "decoded"
      ? state.instruction.context_after
      : state.context,
    proof = noProof(),
    facts = state.facts_after,
  ): void {
    const block =
      state.status === "decoded"
        ? snesBlockMoveContinuation(
            state.instruction,
            state.facts,
            facts,
            state.index,
            address,
            context,
          )
        : { possible: true, facts, context };
    const continued = snesValueContinuation(block.facts, block.context);
    if (!block.possible || !continued.possible)
      throw new Error("Inconsistent SFC register/width continuation.");
    this.edges.push({
      index: this.edges.length,
      from_state: state.index,
      to_state: this.enqueue(address, continued.context, continued.facts),
      target_address: address,
      kind,
      admission: "followed",
      reason: null,
      ...proof,
    });
  }

  unresolved(
    state: ExaminedState,
    kind: Edge["kind"],
    reason: Frontier["reason"],
    message: string,
    target: number | null = null,
    proof = noProof(),
    source = state.status === "decoded"
      ? state.instruction.source_bytes
      : state.status === "stack-step"
        ? (state.stack_instruction?.source_bytes ?? state.source_bytes)
        : [],
  ): void {
    this.edges.push({
      index: this.edges.length,
      from_state: state.index,
      to_state: null,
      target_address: target,
      kind,
      admission: "unresolved",
      reason: message,
      ...proof,
    });
    this.frontiers.push({
      state_index: state.index,
      address: target ?? state.address,
      reason,
      message,
      source_bytes: [...source],
    });
  }

  branches(state: DecodedState): void {
    const { instruction } = state;
    for (const [position, target] of instruction.flow.targets.entries()) {
      const taken = position === 0,
        kind = taken ? "branch-taken" : "branch-not-taken";
      const branch = snesBranchCondition(instruction, state.facts_after, taken);
      if (!branch.admitted)
        this.edges.push({
          index: this.edges.length,
          from_state: state.index,
          to_state: null,
          target_address: target,
          kind,
          admission: "excluded",
          reason: `The retained ${branch.flag} constraint excludes this ${instruction.mnemonic} alternative.`,
          ...noProof(),
        });
      else
        this.follow(
          state,
          kind,
          target,
          branch.context,
          noProof(),
          branch.facts,
        );
    }
  }

  controlTransfer(state: DecodedState, memory: SnesRamTransaction): void {
    const { instruction } = state;
    const kind = instruction.flow.kind === "call" ? "call" : "jump";
    const proof = noProof();
    let target = instruction.flow.targets[0] ?? null;
    let pointerFailure: string | null = null;
    // Indexed JSR pushes its return bytes before reading the table; RAM aliases can change that target.
    if (kind === "call") {
      const call = this.stack.call(state.index, instruction, state.facts_after);
      state.facts_after = call.facts;
      proof.frame_index = call.frame;
      memory.stackPush(
        call.frame === null
          ? []
          : this.stack.frames[call.frame]!.stack_indices.map(
              (index) => this.stack.bytes[index]!,
            ),
        call.plan,
      );
      if (call.plan.reason !== null)
        state.facts_after = memory.stackAfter(state.facts_after);
      state.facts_after = memory.commit(state.facts_after);
      if (call.plan.reason !== null) state.effects.push(call.plan.reason);
    }
    if (instruction.flow.indirect) {
      const pointer = resolveSnesIndirectPointer(
        (address) => memory.read(address),
        instruction,
        state.facts_after,
        {
          index: this.pointers.length,
          state_index: state.index,
          ram_version: state.facts_after.ram_version,
        },
        (address, effect) => memory.unlocatedRead(address, effect),
        (byte) => memory.knownByte(byte),
      );
      state.facts_after = memory.commit(state.facts_after);
      this.pointers.push(pointer);
      proof.pointer_index = pointer.index;
      target = pointer.target_address;
      pointerFailure = pointer.reason;
    }
    if (proof.frame_index !== null)
      this.callPointers.set(proof.frame_index, proof.pointer_index);
    if (target !== null)
      this.follow(state, kind, target, instruction.context_after, proof);
    else
      this.unresolved(
        state,
        kind,
        "indirect-target",
        pointerFailure!,
        null,
        proof,
      );
    if (kind === "call" && proof.frame_index === null)
      this.unresolved(
        state,
        "call-continuation",
        "call-return-context",
        "No qualified callee/frame proves a return and post-call decode context.",
        instruction.next_address,
        { ...proof, stack_reads: [] },
      );
  }

  returnFromStack(state: DecodedState, result: SnesStackReturn): void {
    const proof: EdgeProof = {
      frame_index: result.frame,
      pointer_index: null,
      stack_reads: result.reads,
    };
    if (result.target === null)
      this.unresolved(
        state,
        "return",
        "return-target",
        result.reason!,
        null,
        proof,
      );
    else {
      this.follow(state, "return", result.target, result.context, proof);
    }
  }

  dmaEffects(memory: SnesRamTransaction) {
    return {
      ram_writes: memory.write_indices,
      io_writes: memory.io_writes,
      other_writes: memory.other_writes,
      ram_invalidations: memory.invalidations,
      dma_register_writes: memory.dma.write_indices,
      dma_invalidation: memory.dma.invalidation,
      dma_triggers: memory.dma.trigger_indices,
      hdma_writes: memory.dma.hdma_writes,
    };
  }

  modeCondition(
    index: number,
    flag: SnesModeFlag,
    cause: SnesModeCause,
    source: SnesFlowInstruction["source_bytes"] = [],
  ): void {
    const pending = this.states[index]!;
    const memory = this.memory.begin(index, pending.facts, pending.context);
    const state: Extract<ExaminedState, { status: "mode-condition" }> = {
      ...pending,
      status: "mode-condition",
      flag,
      cause,
      source_bytes: [...source],
      facts_after: memory.commit(pending.facts),
      effects: [],
      data_reads: [],
      data_pointer: null,
      ...this.dmaEffects(memory),
    };
    this.states[index] = state;
    for (const kind of snesModeEdges(flag)) {
      const continuation = snesModeContinuation(
        state.facts_after,
        state.context,
        flag,
        kind,
      )!;
      if (continuation.possible)
        this.follow(
          state,
          kind,
          state.address,
          continuation.context,
          noProof(),
          continuation.facts,
        );
      else
        this.edges.push({
          index: this.edges.length,
          from_state: state.index,
          to_state: null,
          target_address: state.address,
          kind,
          admission: "excluded",
          reason: `The retained ${flag.toUpperCase()} constraints exclude this ${kind} alternative.`,
          ...noProof(),
        });
    }
  }

  indexCondition(
    index: number,
    bit: number,
    source: SnesFlowInstruction["source_bytes"],
  ): void {
    const pending = this.states[index]!;
    const memory = this.memory.begin(index, pending.facts, pending.context);
    const state: Extract<ExaminedState, { status: "index-value-condition" }> = {
      ...pending,
      status: "index-value-condition",
      register: "x",
      bit_index: bit,
      source_bytes: [...source],
      facts_after: memory.commit(pending.facts),
      effects: [],
      data_reads: [],
      data_pointer: null,
      ...this.dmaEffects(memory),
      dma_invalidation: null,
    };
    this.states[index] = state;
    for (const kind of SNES_INDEX_VALUE_EDGES) {
      const continuation = snesIndexValueContinuation(
        state.facts,
        state.context,
        bit,
        kind,
        index,
      )!;
      if (continuation.possible)
        this.follow(
          state,
          kind,
          state.address,
          continuation.context,
          noProof(),
          continuation.facts,
        );
      else
        this.edges.push({
          index: this.edges.length,
          from_state: index,
          to_state: null,
          target_address: state.address,
          kind,
          admission: "excluded",
          reason: `The retained X constraints exclude this ${kind} alternative.`,
          ...noProof(),
        });
    }
  }

  examineInterrupt(
    index: number,
    event: SnesInterruptEvent,
    plan: SnesQualifiedInterruptPlan,
  ): void {
    const pending = this.states[index]!;
    const memory = this.memory.begin(index, pending.facts, pending.context);
    const result = runSnesInterruptEntry(
      index,
      event.kind,
      pending.address,
      pending.context,
      pending.facts,
      this.stack,
      memory,
      plan,
    );
    const {
      outcome,
      interrupt_frame: frame,
      handler_address: handler,
      message,
    } = result;
    const state: Extract<ExaminedState, { status: "interrupt-entry" }> = {
      ...pending,
      status: "interrupt-entry",
      interrupt_kind: event.kind,
      interrupt_outcome: outcome,
      vector_address: result.vector_address,
      handler_address: handler,
      interrupt_frame: frame,
      message,
      facts_after: memory.commit(result.facts),
      effects: result.effects,
      data_reads: result.reads,
      data_pointer: null,
      ...this.dmaEffects(memory),
    };
    this.states[index] = state;
    const proof = { ...noProof(), frame_index: frame };
    if (outcome === "conditional") {
      for (const kind of SNES_INTERRUPT_I_EDGES)
        this.follow(
          state,
          kind,
          pending.address,
          pending.context,
          noProof(),
          snesInterruptIContinuation(state.facts_after, kind)!,
        );
    } else if (outcome === "entered") {
      this.follow(state, "interrupt", handler!, pending.context, proof);
      if (frame === null)
        this.unresolved(
          state,
          "interrupt-continuation",
          "return-target",
          SNES_UNQUALIFIED_INTERRUPT_STACK_MESSAGE,
          pending.address,
        );
    } else if (outcome === "masked")
      this.follow(state, "interrupt-resume", pending.address);
    else
      this.unresolved(
        state,
        "interrupt",
        "interrupt-target",
        message!,
        null,
        proof,
      );
  }

  startStackExecution(
    index: number,
    action: SnesStackBusAction,
    source: SnesFlowInstruction["source_bytes"] = [],
  ): void {
    const pending = this.states[index]!;
    const started = this.stackBus.start(
      index,
      action,
      pending.address,
      pending.context,
      pending.facts,
      source,
    );
    if (!started.ok) throw new Error(started.error);
    const memory = this.memory.begin(index, pending.facts, pending.context);
    const state: Extract<ExaminedState, { status: "stack-step" }> = {
      ...pending,
      status: "stack-step",
      stack_action: action,
      source_bytes: [...source],
      stack_instruction: null,
      stack_result: null,
      stack_fetch_failure: null,
      facts_after: memory.commit(started.value),
      effects: [],
      data_reads: [],
      data_pointer: null,
      ...this.dmaEffects(memory),
    };
    this.states[index] = state;
    this.follow(state, "stack-step", pending.address);
    if (
      snesStackBusHardwareStart(action) ||
      source[0]?.value === 0 ||
      source[0]?.value === 2
    )
      this.unresolved(
        state,
        "interrupt-continuation",
        "return-target",
        SNES_UNQUALIFIED_INTERRUPT_STACK_MESSAGE,
        snesStackBusHardwareStart(action)
          ? pending.address
          : (pending.address & 0xff0000) | ((pending.address + 2) & 65535),
      );
  }

  examineStackExecution(index: number): void {
    const pending = this.states[index]!;
    const cursor = this.stackBus.cursors[pending.facts.stack_bus_cursor!]!;
    const memory = this.memory.begin(index, pending.facts, pending.context);
    const ran = this.stackBus.step(
      index,
      pending.facts,
      memory,
      {
        data: (address) => memory.read(address),
        pointer: (address) => memory.read(address),
        control: (address) => memory.read(address),
        fetch: (address) => memory.fetch(address),
      },
      this.pointers.length,
    );
    if (!ran.ok) throw new Error(ran.error);
    const result = ran.value;
    if (result.pointer !== null) this.pointers.push(result.pointer);
    const state: Extract<ExaminedState, { status: "stack-step" }> = {
      ...pending,
      status: "stack-step",
      stack_action: result.action,
      source_bytes: result.source_bytes,
      stack_instruction: result.instruction,
      stack_result: result.result,
      stack_fetch_failure: result.fetch_failure,
      facts_after: memory.commit(result.facts),
      effects: [],
      data_reads: result.reads,
      data_pointer: result.data_pointer,
      ...this.dmaEffects(memory),
    };
    this.states[index] = state;
    const outcome = result.result;
    if (outcome === null)
      this.follow(
        state,
        state.facts_after.dma_cursor === null ? "stack-step" : "dma-start",
        pending.address,
      );
    else if (outcome.kind === "fallthrough")
      this.follow(state, "fallthrough", outcome.target_address);
    else if (outcome.kind === "blocked")
      this.unresolved(
        state,
        "stack-unresolved",
        "stack-source",
        outcome.message,
        outcome.address,
        noProof(),
        cursor.source_bytes,
      );
    else if (outcome.kind === "interrupt") {
      if (outcome.handler_address === null)
        this.unresolved(
          state,
          "interrupt",
          "interrupt-target",
          outcome.message!,
        );
      else this.follow(state, "interrupt", outcome.handler_address);
    } else {
      const proof = {
        ...noProof(),
        pointer_index: outcome.pointer_index,
        frame_index: result.frame,
      };
      if (result.frame !== null)
        this.callPointers.set(result.frame, outcome.pointer_index);
      if (outcome.message !== null || outcome.target_address === null)
        this.unresolved(
          state,
          "call",
          outcome.target_address === null ? "indirect-target" : "stack-source",
          outcome.message ?? "No known callee address is available.",
          outcome.target_address,
          proof,
        );
      else
        this.follow(
          state,
          "call",
          outcome.target_address,
          pending.context,
          proof,
        );
      if (result.frame === null)
        this.unresolved(
          state,
          "call-continuation",
          "call-return-context",
          "No qualified callee/frame proves a return and post-call decode context.",
          state.stack_instruction!.next_address,
          proof,
        );
    }
  }

  examineDma(index: number): void {
    const pending = this.states[index]!;
    const cursor = this.memory.dma.cursors[pending.facts.dma_cursor!]!;
    const memory = this.memory.begin(index, pending.facts, pending.context);
    const plan = planSnesDmaTransfer(
      cursor,
      pending.facts.hdma_enable,
      (offset) => memory.dma.value(offset),
      pending.facts.hdma_schedule !== null,
    );
    if (!plan.ok) {
      memory.unknownWrite(plan.error.reason, { dmaConfiguration: "preserved" });
      memory.dma.unresolved(cursor);
      const state: Extract<ExaminedState, { status: "dma-unresolved" }> = {
        ...pending,
        status: "dma-unresolved",
        message: plan.error.reason,
        missing_registers: plan.error.missing_registers,
        facts_after: {
          ...memory.commit(clearSnesStackFacts(pending.facts)),
          dma_cursor: null,
        },
        effects: [plan.error.reason],
        data_reads: [],
        data_pointer: null,
        ...this.dmaEffects(memory),
      };
      this.states[index] = state;
      this.unresolved(
        state,
        "dma-unresolved",
        "dma-context",
        plan.error.reason,
        pending.address,
      );
      this.follow(state, "dma-resume", pending.address);
      return;
    }
    const reads = runSnesDmaTransfer(
      plan.value,
      cursor.channel!,
      {
        read: (address) => memory.read(address),
        copy: (address, byte, read_index) =>
          memory.copy(address, byte, read_index),
      },
      (offset, value, source) => memory.dma.record(offset, value, source),
    );
    const after = memory.commit(memory.stackAfter(pending.facts));
    after.dma_cursor = this.memory.dma.advance(
      index,
      cursor,
      plan.value.count_after,
    );
    const state: Extract<ExaminedState, { status: "dma-transfer" }> = {
      ...pending,
      status: "dma-transfer",
      transfer: plan.value,
      facts_after: after,
      effects: memory.clobbersStack
        ? ["DMA writes may overwrite protected stack bytes."]
        : [],
      data_reads: reads,
      data_pointer: null,
      ...this.dmaEffects(memory),
    };
    this.states[index] = state;
    this.follow(
      state,
      after.dma_cursor === null ? "dma-resume" : "dma-step",
      pending.address,
    );
  }

  examineDmaPrefetch(index: number): void {
    const pending = this.states[index]!;
    const trigger =
      this.memory.dma.triggers[pending.facts.dma_pending_trigger!]!;
    const memory = this.memory.begin(index, pending.facts, pending.context);
    const byte = memory.read(pending.address);
    const facts = memory.commit({
      ...pending.facts,
      prefetch_index: this.prefetch.capture(
        index,
        byte,
        memory.knownByte(byte),
      ),
      dma_pending_trigger: null,
      dma_cursor: this.memory.dma.cursor(
        index,
        trigger.index,
        null,
        trigger.write.definite ? trigger.write.value : null,
      ),
    });
    const state: Extract<ExaminedState, { status: "dma-prefetch" }> = {
      ...pending,
      status: "dma-prefetch",
      trigger_index: trigger.index,
      facts_after: facts,
      effects: [],
      data_reads: [byte],
      data_pointer: null,
      ...this.dmaEffects(memory),
    };
    this.states[index] = state;
    this.follow(state, "dma-step", pending.address);
  }

  startDma(state: DecodedState, memory: SnesRamTransaction): boolean {
    const trigger = memory.dma.trigger_indices
      .map((index) => this.memory.dma.triggers[index]!)
      .find((item) => item.write.value !== 0);
    if (trigger === undefined) return false;
    const block = snesBlockMoveStep(state.instruction, state.facts);
    if (block === null && trigger.grace_write === null)
      state.facts_after.dma_pending_trigger = trigger.index;
    else
      state.facts_after.dma_cursor = this.memory.dma.cursor(
        state.index,
        trigger.index,
        null,
        trigger.write.definite ? trigger.write.value : null,
      );
    for (const continuation of snesBlockMoveStep(state.instruction, state.facts)
      ?.continuations ?? [{ target_address: state.instruction.next_address }])
      this.follow(state, "dma-start", continuation.target_address);
    return true;
  }

  examine(index: number): void {
    const pending = this.states[index]!;
    if (pending.facts.dma_cursor !== null) {
      this.examineDma(index);
      return;
    }
    if (pending.facts.dma_pending_trigger !== null) {
      this.examineDmaPrefetch(index);
      return;
    }
    if (pending.facts.stack_bus_cursor !== null) {
      this.examineStackExecution(index);
      return;
    }
    const event =
      pending.facts.hdma_schedule === null
        ? undefined
        : this.memory.hdma.schedules[pending.facts.hdma_schedule]?.events[
            pending.facts.hdma_event_index
          ];
    if (
      pending.facts.hdma_cursor !== null ||
      event?.before_address === pending.address
    ) {
      const memory = this.memory.begin(index, pending.facts, pending.context);
      const result = runSnesHdmaStep(index, pending.facts, event!, memory);
      const state: Extract<ExaminedState, { status: "hdma-step" }> = {
        ...pending,
        status: "hdma-step",
        hdma_step: result.step,
        hdma_outcome: result.outcome,
        message: result.message,
        missing_registers: result.missing_registers,
        facts_after: memory.commit(result.facts),
        effects: result.effects,
        data_reads: result.reads,
        data_pointer: null,
        ...this.dmaEffects(memory),
      };
      this.states[index] = state;
      if (result.outcome === "unresolved")
        this.unresolved(
          state,
          "hdma-unresolved",
          "hdma-context",
          result.message!,
          pending.address,
        );
      this.follow(
        state,
        result.outcome === "continue" ? "hdma-step" : "hdma-resume",
        pending.address,
      );
      return;
    }
    const interrupt =
      pending.facts.interrupt_schedule === null
        ? undefined
        : this.interruptSchedules[pending.facts.interrupt_schedule]?.events[
            pending.facts.interrupt_event_index
          ];
    if (interrupt?.before_address === pending.address) {
      const plan = planSnesInterruptEntry(
        interrupt.kind,
        pending.context,
        pending.facts.interrupt_disable,
      );
      if (plan.admission === "mode")
        this.modeCondition(index, "e", interrupt.kind);
      else if (
        plan.admission === "enter" &&
        snesHardwareStackDmaStart(
          interrupt.kind,
          pending.address,
          pending.context,
          pending.facts,
        )
      )
        this.startStackExecution(
          index,
          interrupt.kind === "nmi" ? "start-nmi" : "start-irq",
        );
      else this.examineInterrupt(index, interrupt, plan);
      return;
    }
    const decoded = decodeSnesDiscoveryInstruction(
      this.prefetch.reader(
        pending.facts.prefetch_index,
        pending.address,
        this.memory.reader(pending.facts, pending.context),
      ),
      pending.address,
      pending.context,
      pending.facts,
      (address) => this.memory.otherWriteAdmission(address) === "rom-ignored",
    );
    if (!decoded.ok) {
      if (decoded.error.reason === "unknown-stack-mode") {
        this.modeCondition(index, "e", "stack-mode", [
          ...decoded.error.source_bytes,
        ]);
        return;
      }
      if (decoded.error.reason === "unknown-index-width") {
        this.modeCondition(index, "x", "index-width", [
          ...decoded.error.source_bytes,
        ]);
        return;
      }
      if (decoded.error.reason === "unknown-index-value") {
        this.indexCondition(index, decoded.error.bit_index, [
          ...decoded.error.source_bytes,
        ]);
        return;
      }
      if (decoded.error.reason === "stack-bus-start") {
        this.startStackExecution(index, "start-instruction", [
          ...decoded.error.source_bytes,
        ]);
        return;
      }
      if (decoded.error.reason === "unknown-width") {
        this.modeCondition(
          index,
          decoded.error.required_flag,
          "instruction-width",
          [...decoded.error.source_bytes],
        );
        return;
      }
      const frontier = {
        address: decoded.error.address,
        reason:
          pending.facts.prefetch_index !== null &&
          decoded.error.source_bytes.length === 0
            ? ("prefetch-source" as const)
            : decoded.error.reason,
        message: decoded.error.message,
        source_bytes: [...decoded.error.source_bytes],
      };
      this.states[index] = { ...pending, status: "frontier", ...frontier };
      this.frontiers.push({ state_index: index, ...frontier });
      return;
    }
    const cause = snesInstructionModeCause(decoded.value);
    const entryPlan =
      cause !== null && cause !== "rti"
        ? planSnesInterruptEntry(
            cause,
            pending.context,
            pending.facts.interrupt_disable,
          )
        : null;
    if (entryPlan?.admission === "mode") {
      this.modeCondition(index, "e", cause!, [...decoded.value.source_bytes]);
      return;
    }
    if (cause === "rti" && pending.context.e === null) {
      this.modeCondition(index, "e", cause, [...decoded.value.source_bytes]);
      return;
    }
    const exchangeFlag = snesExchangeModeFlag(decoded.value);
    if (exchangeFlag !== null) {
      this.modeCondition(index, exchangeFlag, "xce", [
        ...decoded.value.source_bytes,
      ]);
      return;
    }
    if (needsSnesStatusMaskMode(decoded.value)) {
      this.modeCondition(index, "e", "status-mask", [
        ...decoded.value.source_bytes,
      ]);
      return;
    }
    if (needsSnesStackMode(decoded.value, pending.facts)) {
      this.modeCondition(index, "e", "stack-mode", [
        ...decoded.value.source_bytes,
      ]);
      return;
    }
    const dataWidth = snesDataWidthCondition(decoded.value);
    if (dataWidth !== null) {
      this.modeCondition(index, dataWidth.flag, dataWidth.cause, [
        ...decoded.value.source_bytes,
      ]);
      return;
    }
    if (needsSnesDirectPageMode(decoded.value, pending.facts)) {
      this.modeCondition(index, "e", "direct-page", [
        ...decoded.value.source_bytes,
      ]);
      return;
    }
    if (needsSnesDecimalMode(decoded.value, pending.facts)) {
      this.modeCondition(index, "d", "decimal-mode", [
        ...decoded.value.source_bytes,
      ]);
      return;
    }
    if (needsSnesCarryInput(decoded.value)) {
      this.modeCondition(index, "c", "carry-input", [
        ...decoded.value.source_bytes,
      ]);
      return;
    }
    const stackWidth = snesStackWidthFlag(decoded.value);
    if (stackWidth !== null) {
      this.modeCondition(index, stackWidth, "stack-width", [
        ...decoded.value.source_bytes,
      ]);
      return;
    }
    if (snesInstructionStackDmaStart(decoded.value, pending.facts)) {
      this.startStackExecution(index, "start-instruction", [
        ...decoded.value.source_bytes,
      ]);
      return;
    }
    const memory = this.memory.begin(index, pending.facts, pending.context);
    const instruction: SnesFlowInstruction = {
      ...decoded.value,
      source_bytes: [...decoded.value.source_bytes],
      flow: { ...decoded.value.flow, targets: [...decoded.value.flow.targets] },
    };
    const applied = applySnesDiscoveryEffects(
      index,
      instruction,
      pending.facts,
      this.stack,
      memory,
    );
    const state: DecodedState = {
      ...pending,
      status: "decoded",
      instruction: applied.instruction,
      software_interrupt: null,
      facts_after: applied.facts,
      effects: applied.effects,
      data_reads: applied.data_reads,
      data_pointer: applied.data_pointer,
      ...this.dmaEffects(memory),
    };
    this.states[index] = state;
    if (this.startDma(state, memory)) return;
    switch (instruction.flow.kind) {
      case "fallthrough":
        for (const { target_address: target } of snesBlockMoveStep(
          instruction,
          pending.facts,
        )?.continuations ?? [{ target_address: instruction.next_address }])
          this.follow(
            state,
            target === instruction.address ? "block-repeat" : "fallthrough",
            target,
          );
        break;
      case "branch":
        this.branches(state);
        break;
      case "jump":
      case "call":
        this.controlTransfer(state, memory);
        break;
      case "return":
        this.returnFromStack(state, applied.returned!);
        break;
      case "interrupt": {
        const result = runSnesInterruptEntry(
          index,
          instruction.mnemonic === "BRK" ? "brk" : "cop",
          instruction.next_address,
          instruction.context_before,
          state.facts_after,
          this.stack,
          memory,
          entryPlan!,
        );
        state.software_interrupt = {
          vector_address: result.vector_address,
          handler_address: result.handler_address,
          interrupt_frame: result.interrupt_frame,
          message: result.message,
        };
        state.facts_after = memory.commit(result.facts);
        state.effects.push(...result.effects);
        state.data_reads = result.reads;
        const proof = { ...noProof(), frame_index: result.interrupt_frame };
        if (result.handler_address === null)
          this.unresolved(
            state,
            "interrupt",
            "interrupt-target",
            result.message!,
            null,
            proof,
          );
        else {
          this.follow(
            state,
            "interrupt",
            result.handler_address,
            instruction.context_after,
            proof,
          );
          if (result.interrupt_frame === null)
            this.unresolved(
              state,
              "interrupt-continuation",
              "return-target",
              SNES_UNQUALIFIED_INTERRUPT_STACK_MESSAGE,
              instruction.next_address,
            );
        }
        break;
      }
      case "wait":
        if (interrupt?.before_address === instruction.next_address)
          this.follow(state, "wait", instruction.next_address);
        else
          this.unresolved(
            state,
            "wait",
            "wait-resume",
            SNES_WAIT_RESUME_MESSAGE,
          );
        break;
      case "stop":
        break;
    }
    state.dma_invalidation = memory.dma.invalidation;
  }

  finish(roots: SnesCodeDiscovery["roots"], head: number): SnesCodeDiscovery {
    const returned = resumedSnesFrames(this.stack.frames, this.edges);
    for (const frame of this.stack.frames) {
      if (returned.has(frame.index)) continue;
      const state = this.states[frame.call_state];
      if (
        frame.kind === "rti" &&
        (state?.status === "interrupt-entry" || state?.status === "decoded")
      )
        this.unresolved(
          state,
          "interrupt-continuation",
          "return-target",
          SNES_UNPROVEN_INTERRUPT_RETURN_MESSAGE,
          frame.return_address,
          { ...noProof(), frame_index: frame.index },
        );
      else if (
        state?.status === "decoded" ||
        (state?.status === "stack-step" && state.stack_result?.kind === "call")
      )
        this.unresolved(
          state,
          "call-continuation",
          "call-return-context",
          "No examined compatible return proves this call's continuation; blocked, nonreturning and pending paths remain unproven.",
          frame.return_address,
          {
            frame_index: frame.index,
            pointer_index: this.callPointers.get(frame.index) ?? null,
            stack_reads: [],
          },
        );
    }
    const decoded = this.states.filter(
      (state) => state.status === "decoded",
    ).length;
    const dma = this.states.filter(
      (state) =>
        state.status === "dma-transfer" || state.status === "dma-unresolved",
    ).length;
    const hdma = this.states.filter(
      (state) => state.status === "hdma-step",
    ).length;
    const interrupts = this.states.filter(
      (state) =>
        state.status === "interrupt-entry" ||
        (state.status === "stack-step" &&
          snesStackBusHardwareStart(state.stack_action)),
    ).length;
    const stacks = this.states.filter(
      (state) =>
        state.status === "stack-step" &&
        !snesStackBusHardwareStart(state.stack_action),
    ).length;
    const modes = this.states.filter(
      (state) => state.status === "mode-condition",
    ).length;
    const indexes = this.states.filter(
      (state) => state.status === "index-value-condition",
    ).length;
    return {
      termination:
        head === this.states.length ? "queue-exhausted" : "work-limit",
      roots,
      states: this.states,
      edges: this.edges,
      frontiers: this.frontiers,
      stack_bytes: this.stack.bytes,
      call_frames: this.stack.frames,
      indirect_pointers: this.pointers,
      ram_writes: this.memory.writes,
      ram_versions: this.memory.versions,
      dma_register_writes: this.memory.dma.writes,
      dma_versions: this.memory.dma.versions,
      dma_triggers: this.memory.dma.triggers,
      dma_cursors: this.memory.dma.cursors,
      prefetches: this.prefetch.records,
      stack_bus_cursors: this.stackBus.cursors,
      hdma_schedules: this.memory.hdma.schedules,
      hdma_versions: this.memory.hdma.versions,
      hdma_cursors: this.memory.hdma.cursors,
      interrupt_schedules: this.interruptSchedules,
      coverage: {
        examined_states: head,
        decoded_states: decoded,
        dma_states: dma,
        prefetch_states: this.states.filter(
          (state) => state.status === "dma-prefetch",
        ).length,
        stack_states: stacks,
        hdma_states: hdma,
        interrupt_states: interrupts,
        mode_states: modes,
        ...(indexes === 0 ? {} : { index_states: indexes }),
        pending_states: this.states.length - head,
        frontier_states: this.states.filter(
          (state) => state.status === "frontier",
        ).length,
        unresolved_edges: this.edges.filter(
          (edge) => edge.admission === "unresolved",
        ).length,
        excluded_edges: this.edges.filter(
          (edge) => edge.admission === "excluded",
        ).length,
      },
      limitations: [...SNES_CODE_DISCOVERY_LIMITATIONS],
    };
  }
}

export const discoverSnesCode = async (
  read: SnesCpuByteReader,
  roots: readonly SnesDiscoveryRoot[],
  options: {
    readonly maxWorkItems: number;
    readonly signal?: AbortSignal | undefined;
  },
): Promise<SnesCodeDiscovery> => {
  const discovery = new SnesDiscovery(read);
  const admitted = roots.map((root, input_index) => {
    const context = normalizeSnesDecodeContext(
      root.context.e === null &&
        root.stack_pointer !== undefined &&
        (root.stack_pointer < 256 || root.stack_pointer > 511)
        ? { ...root.context, e: false }
        : root.context,
    );
    let interruptSchedule: number | null = null;
    if (root.interrupt_events !== undefined) {
      interruptSchedule = discovery.interruptSchedules.length;
      discovery.interruptSchedules.push({
        index: interruptSchedule,
        root_input_index: input_index,
        events: root.interrupt_events.map((event) => ({ ...event })),
      });
    }
    return {
      input_index,
      entry_source: root.entry_source,
      state_index: discovery.enqueue(root.address, context, {
        ...initialSnesFlowFacts(root.stack_pointer ?? null, {
          direct_page: root.direct_page,
          data_bank: root.data_bank,
        }),
        hdma_schedule: discovery.memory.hdma.schedule(
          input_index,
          root.hdma_events,
        ),
        interrupt_schedule: interruptSchedule,
        hdma_enable: root.hdma_enable ?? null,
        interrupt_disable: root.interrupt_disable ?? null,
        decimal_mode: root.decimal_mode ?? null,
        condition_flags: initialSnesConditions(root.condition_flags),
      }),
    };
  });
  let head = 0;
  while (head < discovery.states.length && head < options.maxWorkItems) {
    if (head % 128 === 0) await scheduler.yield();
    options.signal?.throwIfAborted();
    discovery.examine(head++);
  }
  options.signal?.throwIfAborted();
  return discovery.finish(admitted, head);
};
