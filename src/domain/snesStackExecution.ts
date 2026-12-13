import { z } from "zod";
import {
  snesDiscoverySourceByteSchema,
  type SnesFlowFacts,
  type SnesFlowInstruction,
  type SnesIndirectPointer,
} from "./snesControlFlow.js";
import {
  snesDataPointerSchema,
  snesDataByteSchema,
  type SnesDataByte,
} from "./snesRam.js";
import {
  decodeSnesInstruction,
  advanceSnesProgramCounter,
  type SnesCpuByte,
  type SnesCpuDecodeContext,
} from "./snesCpu.js";
import { decodeSnesDiscoveryInstruction } from "./snesDiscoveryFetch.js";
import { snesInstructionPush } from "./snesStackInstruction.js";
import {
  planSnesStackWrite,
  anchorSnesStackPosition,
  snesCallStackBytes,
  type SnesStackWritePlan,
} from "./snesDiscoveryStack.js";
import {
  snesInterruptStackBytes,
  planSnesInterruptEntry,
  SNES_UNKNOWN_INTERRUPT_VECTOR_MESSAGE,
} from "./snesInterrupt.js";
import {
  snesHardwareStackDmaStart,
  snesInstructionStackDmaStart,
} from "./snesStackBus.js";
import { snesStackValueBits } from "./snesStatus.js";
import {
  setSnesStackPointerBits,
  setSnesStackPointerPosition,
  advanceSnesStackPointer,
  snesStackPointerBits,
} from "./snesStackPointer.js";
import { resolveSnesIndirectPointer } from "./snesDiscoveryPointer.js";
import { snesDataAccess } from "./snesDataAddress.js";
import type { SnesRamTransaction } from "./snesDiscoveryRam.js";
import type { SnesCodeDiscovery } from "./snesCodeDiscovery.js";
import { err, ok, type Result } from "./result.js";
import type { SnesDiscoveryPrefetch } from "./snesInstructionPrefetch.js";
import type { SnesRamWrite } from "./snesRam.js";

const index = z.number().int().nonnegative();
const address = z.number().int().min(0).max(0xffffff);
export const snesStackBusActionSchema = z.enum([
  "start-nmi",
  "start-irq",
  "start-instruction",
  "dummy",
  "pointer",
  "push",
  "fetch-late",
  "fetch-next",
  "vector-low",
  "control",
]);
export type SnesStackBusAction = z.infer<typeof snesStackBusActionSchema>;
export const snesStackFetchFailureSchema = z.strictObject({
  address,
  message: z.string().min(1),
});
export const snesStackBusCursorSchema = z.strictObject({
  index,
  origin_state: index,
  parent_index: index.nullable(),
  operation_state: index,
  phase: z.enum([
    "dummy",
    "pointer",
    "push",
    "fetch-late",
    "fetch-next",
    "vector-low",
    "control",
  ]),
  push_index: z.number().int().min(0).max(4),
  source_bytes: z.array(snesDiscoverySourceByteSchema).max(4),
  data_pointer: snesDataPointerSchema.nullable(),
  queued_dma_trigger: index.nullable(),
  vector_low: snesDataByteSchema.nullable(),
  failed_fetch: snesStackFetchFailureSchema.nullable(),
});
export type SnesStackBusCursor = z.infer<typeof snesStackBusCursorSchema>;
export const snesStackBusResultSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("fallthrough"), target_address: address }),
  z.strictObject({
    kind: z.literal("call"),
    target_address: address.nullable(),
    pointer_index: index.nullable(),
    message: z.string().min(1).nullable(),
  }),
  z.strictObject({
    kind: z.literal("interrupt"),
    handler_address: address.nullable(),
    vector_address: address,
    message: z.string().min(1).nullable(),
  }),
  z.strictObject({
    kind: z.literal("blocked"),
    address,
    message: z.string().min(1),
  }),
]);
export type SnesStackBusResult = z.infer<typeof snesStackBusResultSchema>;
export const snesStackBusHardwareStart = (
  action: SnesStackBusAction,
): boolean => action === "start-nmi" || action === "start-irq";
type StackState = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "stack-step" }
>;
type Source = SnesFlowInstruction["source_bytes"];
type Fetch = (address: number) => Result<SnesCpuByte, string>;
interface Access {
  data(address: number): SnesDataByte;
  pointer(address: number): SnesDataByte;
  control(address: number): SnesDataByte;
  fetch: Fetch;
}
export interface SnesStackBusExecution {
  frame: number | null;
  action: SnesStackBusAction;
  facts: SnesFlowFacts;
  source_bytes: Source;
  fetch_failure: z.infer<typeof snesStackFetchFailureSchema> | null;
  instruction: SnesFlowInstruction | null;
  result: SnesStackBusResult | null;
  reads: SnesDataByte[];
  data_pointer: z.infer<typeof snesDataPointerSchema> | null;
  pointer: SnesIndirectPointer | null;
}

const retainedDecode = (
  address: number,
  context: SnesCpuDecodeContext,
  source: Source,
) =>
  decodeSnesInstruction(
    (at) => {
      const byte = source[(at - address) & 65535];
      return byte?.cpu_address === at
        ? ok(byte)
        : err("Missing retained stack instruction byte");
    },
    address,
    context,
  );
const fullInstruction = (
  address: number,
  context: SnesCpuDecodeContext,
  source: Source,
): Result<SnesFlowInstruction, string> => {
  const decoded = retainedDecode(address, context, source);
  return decoded.ok && decoded.value.length === source.length
    ? ok({
        ...decoded.value,
        source_bytes: [...source],
        flow: {
          ...decoded.value.flow,
          targets: [...decoded.value.flow.targets],
        },
      })
    : err(
        "A completed stack operation needs its complete authenticated instruction bytes.",
      );
};

/** Physical bus phases retain temporal reads; a complete WRAM call derives its new frame from actual pushes. */
export class SnesDiscoveryStackExecution {
  readonly cursors: SnesStackBusCursor[] = [];
  constructor(
    readonly states: SnesCodeDiscovery["states"],
    readonly prefetch: SnesDiscoveryPrefetch,
    readonly completeCall: (
      state: number,
      instruction: SnesFlowInstruction,
      before: SnesFlowFacts,
      after: SnesFlowFacts,
      writes: readonly SnesRamWrite[],
    ) => { facts: SnesFlowFacts; frame: { index: number } } | null,
  ) {}

  private append(
    state: number,
    value: Omit<SnesStackBusCursor, "index" | "origin_state">,
  ): number {
    const index = this.cursors.length;
    this.cursors.push({ ...value, index, origin_state: state });
    return index;
  }
  start(
    state: number,
    action: SnesStackBusAction,
    address: number,
    context: SnesCpuDecodeContext,
    facts: SnesFlowFacts,
    source: Source,
  ): Result<SnesFlowFacts, string> {
    const hardware = snesStackBusHardwareStart(action);
    if (hardware) {
      const kind = action === "start-nmi" ? "nmi" : "irq";
      if (
        source.length !== 0 ||
        planSnesInterruptEntry(kind, context, facts.interrupt_disable)
          .admission !== "enter" ||
        !snesHardwareStackDmaStart(kind, address, context, facts)
      )
        return err("Unqualified staged hardware stack admission.");
    } else {
      if (action !== "start-instruction")
        return err("Expected a stack operation admission.");
      const decoded = decodeSnesDiscoveryInstruction(
        (at) => {
          const byte = source[(at - address) & 65535];
          return byte?.cpu_address === at
            ? ok(byte)
            : err("Missing staged instruction byte");
        },
        address,
        context,
        facts,
      );
      if (
        decoded.ok
          ? decoded.value.length !== source.length ||
            !snesInstructionStackDmaStart(decoded.value, facts)
          : decoded.error.reason !== "stack-bus-start" ||
            decoded.error.source_bytes.length !== source.length
      )
        return err("Unqualified staged instruction stack admission.");
    }
    const cursor = this.append(state, {
      parent_index: null,
      operation_state: state,
      phase: hardware
        ? "dummy"
        : source[0]?.value === 0xd4
          ? "pointer"
          : "push",
      push_index: 0,
      source_bytes: [...source],
      data_pointer: null,
      queued_dma_trigger: null,
      vector_low: null,
      failed_fetch: null,
    });
    return ok({
      ...facts,
      stack_bus_cursor: cursor,
      prefetch_index: hardware ? facts.prefetch_index : null,
      interrupt_event_index: facts.interrupt_event_index + (hardware ? 1 : 0),
    });
  }

  private plan(
    start: StackState,
    cursor: SnesStackBusCursor,
    memory: SnesRamTransaction,
  ): Result<SnesStackWritePlan, string> {
    const { address, context, facts } = start;
    if (snesStackBusHardwareStart(start.stack_action))
      return ok(
        planSnesStackWrite(
          facts,
          context,
          snesInterruptStackBytes(
            start.stack_action === "start-nmi" ? "nmi" : "irq",
            address,
            context,
            facts,
            0,
          ),
        ),
      );
    const opcode = cursor.source_bytes[0]?.value;
    if (opcode === 0x20 || opcode === 0x22 || opcode === 0xfc) {
      const long = opcode === 0x22;
      return ok(
        planSnesStackWrite(
          facts,
          context,
          snesCallStackBytes(
            {
              address,
              next_address: advanceSnesProgramCounter(address, long ? 4 : 3),
              mnemonic: long ? "JSL" : "JSR",
            },
            0,
          ),
          long || opcode === 0xfc,
        ),
      );
    }
    const decoded = fullInstruction(address, context, cursor.source_bytes);
    if (!decoded.ok) return decoded;
    if (opcode === 0 || opcode === 2)
      return ok(
        planSnesStackWrite(
          facts,
          context,
          snesInterruptStackBytes(
            opcode === 0 ? "brk" : "cop",
            decoded.value.next_address,
            context,
            facts,
            0,
          ),
        ),
      );
    const push = snesInstructionPush(
      decoded.value,
      facts,
      cursor.data_pointer,
      memory,
      memory.state,
    );
    return push === null || push.reason !== null
      ? err("A staged push needs known width and instruction-owned values.")
      : ok(planSnesStackWrite(facts, context, push.bytes, push.native));
  }

  step(
    state: number,
    facts: SnesFlowFacts,
    memory: SnesRamTransaction,
    access: Access,
    pointerIndex: number,
  ): Result<SnesStackBusExecution, string> {
    const cursor =
      facts.stack_bus_cursor === null
        ? undefined
        : this.cursors[facts.stack_bus_cursor];
    const start =
      cursor === undefined ? undefined : this.states[cursor.operation_state];
    if (
      cursor === undefined ||
      start?.status !== "stack-step" ||
      !start.stack_action.startsWith("start-") ||
      start.facts.sp_value === null ||
      facts.sp_value !== ((start.facts.sp_value - cursor.push_index) & 65535)
    )
      return err("Stack work needs an earlier admitted operation and cursor.");
    const result: SnesStackBusExecution = {
      frame: null,
      action: cursor.phase,
      facts: { ...facts },
      source_bytes: [],
      fetch_failure: null,
      instruction: null,
      result: null,
      reads: [],
      data_pointer: null,
      pointer: null,
    };
    const next = (
      change: Partial<
        Pick<
          SnesStackBusCursor,
          | "phase"
          | "push_index"
          | "source_bytes"
          | "data_pointer"
          | "queued_dma_trigger"
          | "vector_low"
          | "failed_fetch"
        >
      >,
    ) => {
      result.facts.stack_bus_cursor = this.append(state, {
        ...cursor,
        ...change,
        parent_index: cursor.index,
        operation_state: cursor.operation_state,
      });
    };
    const resumeDma = (triggerIndex: number) => {
      const trigger = memory.dma.owner.triggers[triggerIndex];
      if (trigger === undefined) return false;
      result.facts.dma_cursor = memory.dma.owner.cursor(
        state,
        trigger.index,
        null,
        trigger.write.definite ? trigger.write.value : null,
      );
      return true;
    };
    if (cursor.phase === "control" && cursor.failed_fetch !== null) {
      result.facts.stack_bus_cursor = null;
      result.result = { kind: "blocked", ...cursor.failed_fetch };
      return ok(result);
    }
    if (cursor.phase === "dummy") {
      if (facts.prefetch_index === null)
        result.reads.push(access.data(start.address));
      else if (
        this.prefetch.records[facts.prefetch_index]?.byte.cpu_address !==
        start.address
      )
        return err(
          "A retained hardware dummy must belong to its suspended CPU address.",
        );
      result.facts.prefetch_index = null;
      next({ phase: "push" });
      return ok(result);
    }
    if (cursor.phase === "fetch-late") {
      const at = advanceSnesProgramCounter(
        start.address,
        cursor.source_bytes.length,
      );
      const byte = access.fetch(at);
      if (!byte.ok) {
        result.fetch_failure = { address: at, message: byte.error };
        if (cursor.queued_dma_trigger !== null) {
          if (!resumeDma(cursor.queued_dma_trigger))
            return err("Missing pending stack MDMA trigger.");
          next({
            phase: "control",
            queued_dma_trigger: null,
            failed_fetch: result.fetch_failure,
          });
        } else {
          result.facts.stack_bus_cursor = null;
          result.result = { kind: "blocked", ...result.fetch_failure };
        }
      } else {
        const source = { cpu_address: at, ...byte.value };
        result.source_bytes = [source];
        next({
          source_bytes: [...cursor.source_bytes, source],
          phase: cursor.source_bytes[0]!.value === 0xfc ? "control" : "push",
          queued_dma_trigger: null,
        });
        if (
          cursor.queued_dma_trigger !== null &&
          !resumeDma(cursor.queued_dma_trigger)
        )
          return err("Missing pending stack MDMA trigger.");
      }
      return ok(result);
    }
    if (cursor.phase === "vector-low") {
      const kind =
        start.stack_action === "start-nmi"
          ? "nmi"
          : start.stack_action === "start-irq"
            ? "irq"
            : cursor.source_bytes[0]?.value === 0
              ? "brk"
              : "cop";
      const entry = planSnesInterruptEntry(
        kind,
        start.context,
        start.facts.interrupt_disable,
      );
      if (entry.admission !== "enter" || cursor.queued_dma_trigger === null)
        return err(
          "A delayed vector read requires its pending interrupt MDMA trigger.",
        );
      const byte = access.data(entry.vector);
      result.reads.push(byte);
      result.facts.interrupt_disable = true;
      result.facts.decimal_mode = false;
      if (!resumeDma(cursor.queued_dma_trigger))
        return err("Missing pending stack MDMA trigger.");
      next({ phase: "control", vector_low: byte, queued_dma_trigger: null });
      return ok(result);
    }
    if (cursor.phase === "fetch-next") {
      const decoded = fullInstruction(
        start.address,
        start.context,
        cursor.source_bytes,
      );
      if (!decoded.ok) return decoded;
      const target =
        decoded.value.flow.kind === "call"
          ? decoded.value.flow.targets[0]
          : decoded.value.next_address;
      if (target === undefined || cursor.queued_dma_trigger === null)
        return err(
          "A delayed opcode read requires its concrete successor and pending MDMA trigger.",
        );
      const byte = access.data(target);
      result.reads.push(byte);
      if (!resumeDma(cursor.queued_dma_trigger))
        return err("Missing pending stack MDMA trigger.");
      result.facts.prefetch_index = this.prefetch.capture(
        state,
        byte,
        memory.knownByte(byte),
      );
      next({ phase: "control", queued_dma_trigger: null });
      return ok(result);
    }
    const plan = this.plan(start, cursor, memory);
    if (!plan.ok) return plan;
    if (cursor.phase === "push") {
      const position = cursor.push_index;
      const at = plan.value.addresses[position];
      const byte = plan.value.bytes[position];
      if (at == null || byte === undefined)
        return err(
          "A stack bus step requires its exact physical byte position.",
        );
      const writePosition = memory.write_indices.length;
      memory.write(
        at,
        byte.value,
        { kind: "unowned-stack" },
        true,
        position,
        snesStackValueBits(byte),
      );
      if (byte.register_source !== undefined)
        memory.bindStackRegisterPush(
          result.facts,
          byte.register_source,
          memory.write_indices[writePosition] ?? null,
        );
      result.facts = memory.stackAfter(
        anchorSnesStackPosition(
          result.facts,
          start.context,
          start.index,
          memory.owner.stack.bytes,
          memory.owner.stack.frames,
          start.facts,
          state,
        ),
      );
      setSnesStackPointerPosition(
        result.facts,
        advanceSnesStackPointer(facts, { ...start.context, e: false }, -1),
        { ...start.context, e: false },
        state,
        -1,
      );
      const opcode = cursor.source_bytes[0]?.value;
      const interrupt =
        snesStackBusHardwareStart(start.stack_action) ||
        opcode === 0 ||
        opcode === 2;
      const last = position + 1 === plan.value.bytes.length;
      if (interrupt && last) {
        result.facts.interrupt_disable = true;
        result.facts.decimal_mode = false;
      }
      const late =
        (opcode === 0x22 && position === 0) ||
        (opcode === 0xfc && position === 1);
      let phase: SnesStackBusCursor["phase"] = late
        ? "fetch-late"
        : last
          ? "control"
          : "push";
      const trigger = memory.dma.trigger_indices
        .map((index) => memory.dma.owner.triggers[index]!)
        .find((item) => item.write.value !== 0);
      let queued = cursor.queued_dma_trigger;
      if (queued !== null) {
        if (!resumeDma(queued))
          return err("Missing pending stack MDMA trigger.");
        queued = null;
      }
      if (trigger !== undefined) {
        // JSL's idle after PBR consumes the one-CPU-cycle MDMA grace period.
        if (opcode === 0x22 && position === 0) resumeDma(trigger.index);
        else {
          queued = trigger.index;
          if (last && !late) phase = interrupt ? "vector-low" : "fetch-next";
        }
      }
      next({ push_index: position + 1, phase, queued_dma_trigger: queued });
      return ok(result);
    }
    if (cursor.phase === "pointer") {
      const decoded = fullInstruction(
        start.address,
        start.context,
        cursor.source_bytes,
      );
      if (!decoded.ok) return decoded;
      const data = snesDataAccess(
        decoded.value,
        start.facts,
        access.pointer,
        (byte) => memory.knownByte(byte),
      );
      if (data.pointer_read_effect !== "none")
        memory.unlocatedRead(0x2180, data.pointer_read_effect);
      result.data_pointer = data.pointer;
      next({ phase: "push", data_pointer: data.pointer });
      return ok(result);
    }
    if (cursor.phase !== "control")
      return err("Unknown stack execution phase.");
    result.facts.stack_bus_cursor = null;
    let instruction: SnesFlowInstruction | null = null;
    if (!snesStackBusHardwareStart(start.stack_action)) {
      const decoded = fullInstruction(
        start.address,
        start.context,
        cursor.source_bytes,
      );
      if (!decoded.ok) return decoded;
      instruction = result.instruction = decoded.value;
    }
    if (
      snesStackBusHardwareStart(start.stack_action) ||
      instruction?.flow.kind === "interrupt"
    ) {
      const kind =
        start.stack_action === "start-nmi"
          ? "nmi"
          : start.stack_action === "start-irq"
            ? "irq"
            : instruction!.mnemonic === "BRK"
              ? "brk"
              : "cop";
      const entry = planSnesInterruptEntry(
        kind,
        start.context,
        start.facts.interrupt_disable,
      );
      if (entry.admission !== "enter")
        return err("A staged vector read requires admitted interrupt entry.");
      result.facts.interrupt_disable = true;
      result.facts.decimal_mode = false;
      const reads =
        cursor.vector_low === null
          ? [access.data(entry.vector), access.data(entry.vector + 1)]
          : [access.data(entry.vector + 1)];
      const bytes =
        cursor.vector_low === null ? reads : [cursor.vector_low, ...reads];
      result.reads.push(...reads);
      const target = bytes.every((byte) => byte.value !== null)
        ? bytes[0]!.value! + bytes[1]!.value! * 256
        : null;
      result.result = {
        kind: "interrupt",
        vector_address: entry.vector,
        handler_address: target,
        message: target === null ? SNES_UNKNOWN_INTERRUPT_VECTOR_MESSAGE : null,
      };
    } else if (instruction?.flow.kind === "call") {
      setSnesStackPointerBits(
        result.facts,
        plan.value.bits,
        start.context,
        state,
        0,
      );
      const writes: SnesRamWrite[] = [];
      let previous: SnesStackBusCursor | undefined = cursor;
      while (previous !== undefined && previous.push_index > 0) {
        const producer = this.states[previous.origin_state];
        if (
          producer?.status === "stack-step" &&
          producer.stack_action === "push"
        )
          for (const index of producer.ram_writes) {
            const write = memory.owner.writes[index];
            if (write !== undefined) writes.unshift(write);
          }
        previous =
          previous.parent_index === null
            ? undefined
            : this.cursors[previous.parent_index];
      }
      const completed = this.completeCall(
        state,
        instruction,
        start.facts,
        result.facts,
        writes,
      );
      if (completed !== null) {
        result.facts = completed.facts;
        result.frame = completed.frame.index;
      }
      if (instruction.flow.indirect) {
        result.pointer = resolveSnesIndirectPointer(
          access.control,
          instruction,
          facts,
          {
            index: pointerIndex,
            state_index: state,
            ram_version: facts.ram_version,
          },
          (address, effect) => memory.unlocatedRead(address, effect),
          (byte) => memory.knownByte(byte),
        );
        result.result = {
          kind: "call",
          target_address: result.pointer.target_address,
          pointer_index: result.pointer.index,
          message: result.pointer.reason,
        };
      } else
        result.result = {
          kind: "call",
          target_address: instruction.flow.targets[0] ?? null,
          pointer_index: null,
          message: null,
        };
    } else if (instruction !== null)
      result.result = {
        kind: "fallthrough",
        target_address: instruction.next_address,
      };
    else return err("A completed stack operation needs its control outcome.");
    return ok(result);
  }
}
