import type { SnesCpuDecodeContext, SnesInstruction } from "./snesCpu.js";
import type {
  SnesFlowFacts,
  SnesStackByte,
  SnesCallFrame,
  SnesStackValue,
} from "./snesControlFlow.js";
import {
  pullSnesStack,
  planSnesStackMovement,
  type SnesStackPushByte,
} from "./snesDiscoveryStack.js";
import type { SnesStackAccess } from "./snesDiscoveryStack.js";
import { snesWordOperand } from "./snesDataAddress.js";
import { snesRegisterConditionTarget } from "./snesConditionFlags.js";
import {
  bindSnesValuePredicate,
  invalidateSnesRegisterPredicates,
} from "./snesValuePredicate.js";
import type { SnesRamValueRead } from "./snesRamValueAliases.js";
import type { SnesDataPointer, SnesDataByte } from "./snesRam.js";
import {
  restoreSnesStatus,
  restoreSnesStatusPredicates,
  snesOwnedStatusProducer,
  snesSavedStatusByte,
  snesSavedStatusBreak,
  snesStackValueBits,
} from "./snesStatus.js";
import {
  snesBitsNz,
  snesByteFacts,
  snesValueBits,
  snesBitsValue,
  copySnesByteFacts,
  type SnesBits,
} from "./snesByteBits.js";
import {
  normalizeSnesRegisterBits,
  applySnesIndexWidth,
  setSnesRegisterBits,
  setSnesWordRegisterBits,
  snesRegisterBits,
  snesRegisterValueBytes,
} from "./snesRegisterBits.js";
import { setSnesStackPointerCopy } from "./snesStackPointerCopy.js";
import { restoredSnesStackPointerCopies } from "./snesStackCopyRestore.js";
import { snesStackOperation } from "./snesStackOperation.js";
import { restoreSnesRegisterContinuity } from "./snesStackRegisterSource.js";
import {
  assignSnesConditionSupport,
  snesCurrentFlagSupportMask,
} from "./snesConditionSupport.js";

const dataByte = (
  value: number | null = null,
  bits?: SnesBits,
  state?: number,
  position = 0,
): SnesStackPushByte => ({
  value: bits === undefined ? value : snesBitsValue(bits),
  byte_facts:
    bits === undefined || snesBitsValue(bits) !== null
      ? null
      : (copySnesByteFacts(bits) ??
        (state === undefined ? null : snesByteFacts(bits, state, position))),
  role: "data",
  frame_index: null,
  status_context: null,
  status_interrupt_disable: null,
  status_decimal_mode: null,
  status_emulation_break: null,
  status_condition_flags: null,
});
const low = (value: number | null) => (value === null ? null : value & 255);
const high = (value: number | null) => (value === null ? null : value >>> 8);

/** A stack byte count must be qualified before it changes protected byte identity. */
export const snesStackWidthFlag = (
  instruction: SnesInstruction,
): "m" | "x" | null => {
  const operation = snesStackOperation(instruction);
  return operation?.count === null ? operation.width_flag : null;
};

/** Instruction-owned values in push order, before stack positions receive identities. */
export const snesInstructionPush = (
  instruction: SnesInstruction,
  facts: SnesFlowFacts,
  pointer: SnesDataPointer | null,
  memory: Pick<SnesStackAccess, "knownByte" | "valueOfRead">,
  state?: number,
): {
  bytes: SnesStackPushByte[];
  value_reads?: readonly (SnesRamValueRead | null)[];
  native: boolean;
  reason: string | null;
} | null => {
  const { mnemonic, context_before: context } = instruction;
  const operation = snesStackOperation(instruction);
  if (mnemonic === "PHP")
    return {
      bytes: [
        {
          ...dataByte(snesSavedStatusByte(context, facts, "php")),
          role: "status",
          status_context: { ...context },
          status_interrupt_disable: facts.interrupt_disable,
          status_decimal_mode: facts.decimal_mode,
          status_emulation_break: snesSavedStatusBreak(context, "php"),
          status_condition_flags: { ...facts.condition_flags },
        },
      ],
      native: operation!.native,
      reason: null,
    };
  if (["PHA", "PHX", "PHY"].includes(mnemonic)) {
    const count = operation!.count;
    if (count === null)
      return {
        bytes: [],
        native: operation!.native,
        reason: "Push/pull width is unknown.",
      };
    const register = mnemonic === "PHA" ? "a" : mnemonic === "PHX" ? "x" : "y";
    const byte = (part: "low" | "high") => ({
      ...dataByte(
        null,
        snesRegisterBits(facts, `${register}_${part}`, context),
      ),
      register_source: `${register}_${part}` as const,
    });
    return {
      bytes: count === 1 ? [byte("low")] : [byte("high"), byte("low")],
      native: operation!.native,
      reason: null,
    };
  }
  if (mnemonic === "PHK" || mnemonic === "PHB")
    return {
      bytes: [
        mnemonic === "PHK"
          ? dataByte(instruction.address >>> 16)
          : {
              ...dataByte(null, snesRegisterBits(facts, "dbr", context)),
              register_source: "dbr",
            },
      ],
      native: operation!.native,
      reason: null,
    };
  if (mnemonic === "PEI")
    return {
      value_reads: [1, 0].map((position) => {
        const byte = pointer?.source_bytes[position];
        return byte === undefined ? null : (memory.valueOfRead?.(byte) ?? null);
      }),
      bytes: [
        ...[1, 0].map((position) => {
          const byte = pointer?.source_bytes[position];
          return dataByte(
            byte?.value ?? null,
            byte === undefined ? undefined : memory.knownByte(byte),
            state,
            position,
          );
        }),
      ],
      native: operation!.native,
      reason: null,
    };
  if (mnemonic === "PHD") {
    const bytes = snesRegisterValueBytes(facts, "d", context);
    return {
      bytes: [
        { ...dataByte(null, bytes[1]), register_source: "d_high" },
        { ...dataByte(null, bytes[0]), register_source: "d_low" },
      ],
      native: operation!.native,
      reason: null,
    };
  }
  if (mnemonic === "PEA" || mnemonic === "PER") {
    const value =
      mnemonic === "PEA"
        ? snesWordOperand(instruction)
        : (instruction.next_address + snesWordOperand(instruction)) & 65535;
    return {
      bytes: [dataByte(high(value)), dataByte(low(value))],
      native: operation!.native,
      reason: null,
    };
  }
  return null;
};

/** Restore register/status facts only from the actual bytes pulled at the current stack position. */
export const snesInstructionPull = (
  instruction: SnesInstruction,
  before: SnesFlowFacts,
  pool: readonly SnesStackByte[],
  frames: readonly SnesCallFrame[],
  memory: SnesStackAccess,
  state: number,
): {
  facts: SnesFlowFacts;
  context: SnesCpuDecodeContext;
  bytes: SnesStackValue[];
  stack_slots: (number | null)[];
  data_reads: SnesDataByte[];
  reason: string | null;
} | null => {
  const { mnemonic } = instruction;
  if (!["PLA", "PLX", "PLY", "PLB", "PLD", "PLP"].includes(mnemonic))
    return null;
  let context = { ...instruction.context_before };
  const operation = snesStackOperation(instruction)!;
  const width = operation.count === null ? null : operation.count === 1;
  const result = pullSnesStack(
    before,
    context,
    pool,
    frames,
    memory,
    state,
    operation.count ?? "pull",
    operation.native,
  );
  const facts = result.facts;
  const byte = result.bytes[0];
  const bits = (position: number) => snesStackValueBits(result.bytes[position]);
  if (mnemonic === "PLA") {
    setSnesRegisterBits(facts, "a_low", bits(0), context, state, 0);
    if (width !== true) {
      setSnesRegisterBits(
        facts,
        "a_high",
        width === false ? bits(1) : snesValueBits(null),
        context,
        state,
        1,
      );
    }
  } else if (mnemonic === "PLX" || mnemonic === "PLY") {
    const register = mnemonic === "PLX" ? "x" : "y";
    setSnesWordRegisterBits(
      facts,
      register,
      [bits(0), bits(1)],
      context,
      state,
    );
  } else if (mnemonic === "PLB")
    setSnesRegisterBits(facts, "dbr", bits(0), context, state, 0);
  else if (mnemonic === "PLD")
    setSnesWordRegisterBits(facts, "d", [bits(0), bits(1)], context, state);
  else {
    const restored = restoreSnesStatus(context, byte);
    const slot = result.stack_slots[0];
    const saved = slot == null ? undefined : pool[slot];
    const source =
      result.reason !== null
        ? undefined
        : snesOwnedStatusProducer(saved, frames);
    const predicates = restoreSnesStatusPredicates(
      source === undefined ? undefined : memory.statusSource?.(source),
      before,
      slot,
    );
    context = restored.context;
    facts.interrupt_disable = restored.interrupt_disable;
    facts.decimal_mode = restored.decimal_mode;
    facts.condition_flags = restored.condition_flags;
    assignSnesConditionSupport(facts, predicates.condition_support);
    Object.assign(facts, predicates);
  }
  const restoredRegister =
    mnemonic === "PLA"
      ? "a"
      : mnemonic === "PLX"
        ? "x"
        : mnemonic === "PLY"
          ? "y"
          : mnemonic === "PLD"
            ? "d"
            : null;
  const physicalDestination = mnemonic === "PLB" ? "dbr" : restoredRegister;
  if (
    physicalDestination !== null &&
    memory.valueOfRead !== undefined &&
    memory.bindRegisterReads !== undefined
  ) {
    const plan = planSnesStackMovement(
      before,
      instruction.context_before,
      operation.count ?? "pull",
      true,
      operation.native,
    );
    let readIndex = 0;
    const positioned = plan.addresses.map((address) =>
      address === null ? null : (result.data_reads[readIndex++] ?? null),
    );
    const pairs: [
      import("./snesRegisterByte.js").SnesRegisterByte,
      import("./snesRamValueAliases.js").SnesRamValueRead,
    ][] = [];
    for (let position = 0; position < (width === false ? 2 : 1); position++) {
      const byte = positioned[position];
      const read = byte == null ? null : memory.valueOfRead(byte);
      if (read !== null)
        pairs.push([
          physicalDestination === "dbr"
            ? "dbr"
            : `${physicalDestination}_${position === 0 ? "low" : "high"}`,
          read,
        ]);
    }
    memory.bindRegisterReads(facts, pairs);
  }
  if (restoredRegister !== null) {
    restoreSnesRegisterContinuity(
      facts,
      before,
      pool,
      result.stack_slots,
      memory,
      restoredRegister,
      width === null ? null : width ? 1 : 2,
      state,
    );
    const restored = restoredSnesStackPointerCopies(
      before,
      context,
      pool,
      result.stack_slots,
      memory,
      width === null ? null : width ? 1 : 2,
      mnemonic === "PLD",
      state,
    );
    setSnesStackPointerCopy(
      facts,
      restoredRegister,
      restored?.copy ?? null,
      restoredRegister === "a" && width === true
        ? undefined
        : (restored?.high ?? null),
    );
  }
  if (mnemonic === "PLB")
    restoreSnesRegisterContinuity(
      facts,
      before,
      pool,
      result.stack_slots,
      memory,
      "dbr",
      1,
      state,
    );
  if (mnemonic !== "PLP")
    facts.condition_flags = {
      ...before.condition_flags,
      ...snesBitsNz(result.bytes.map(snesStackValueBits), width),
    };
  if (mnemonic !== "PLP") {
    const target = snesRegisterConditionTarget(instruction);
    if (target === null) invalidateSnesRegisterPredicates(facts);
    else
      bindSnesValuePredicate(
        facts,
        target.register,
        target.width,
        state,
        snesCurrentFlagSupportMask(before, instruction.context_before.c),
      );
  }
  applySnesIndexWidth(facts, instruction.context_before, context, state);
  context = { ...context, c: normalizeSnesRegisterBits(facts, context) };
  return { ...result, context };
};
