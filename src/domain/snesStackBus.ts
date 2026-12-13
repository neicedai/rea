import type { SnesCpuDecodeContext, SnesInstruction } from "./snesCpu.js";
import { advanceSnesProgramCounter } from "./snesCpu.js";
import type { SnesFlowFacts } from "./snesControlFlow.js";
import {
  planSnesStackWrite,
  planSnesStackPush,
  planSnesStackMovement,
  snesCallStackBytes,
  snesCallStackValues,
  type SnesStackWritePlan,
} from "./snesDiscoveryStack.js";
import { snesInstructionPush } from "./snesStackInstruction.js";
import {
  snesInterruptStackBytes,
  type SnesInterruptKind,
} from "./snesInterrupt.js";
import { snesStackValueBits } from "./snesStatus.js";
import { snesValueBits } from "./snesByteBits.js";
import { snesStackOperation } from "./snesStackOperation.js";

export const SNES_STACK_DMA_START_MESSAGE =
  "The pending stack write can enable MDMA; resume its CPU bus phases around the transfer.";
export const SNES_STACK_CALL_START_MESSAGE =
  "A physical WRAM stack write precedes this call operand; resume its ordered pushes and late fetch.";
export const SNES_STACK_MODE_MESSAGE =
  "Native and emulation stack movements need separate E hypotheses before pushes or the late call operand.";

export const snesLateCallNeedsStackMode = (
  context: SnesCpuDecodeContext,
  facts: SnesFlowFacts,
  long: boolean,
): boolean =>
  context.e === null &&
  planSnesStackMovement(facts, context, long ? 3 : 2, false, true).reason !==
    null;

export const snesLateCallHasPhysicalStack = (
  context: SnesCpuDecodeContext,
  facts: SnesFlowFacts,
  long: boolean,
): boolean => {
  const plan = planSnesStackPush(facts, context, long ? 3 : 2, true);
  return (
    facts.sp_value !== null &&
    plan.addresses.length === (long ? 3 : 2) &&
    plan.addresses.every((at) => at !== null && at < 0x2000)
  );
};

/** A known zero enable cannot start MDMA; only exact physical addresses qualify a staged write. */
export const snesStackWriteCanStartDma = (plan: SnesStackWritePlan): boolean =>
  plan.addresses.some((address, index) => {
    if (address !== 0x420b) return false;
    const bits = snesStackValueBits(plan.bytes[index]);
    return bits.known_mask !== 255 || bits.value !== 0;
  });

export const snesHardwareStackDmaStart = (
  kind: SnesInterruptKind,
  address: number,
  context: SnesCpuDecodeContext,
  facts: SnesFlowFacts,
): boolean =>
  snesStackWriteCanStartDma(
    planSnesStackWrite(
      facts,
      context,
      snesInterruptStackBytes(kind, address, context, facts, 0),
    ),
  );

/** Requires an authenticated complete decode; partial call prefixes have their own fetch boundary. */
export const snesInstructionStackDmaStart = (
  instruction: SnesInstruction,
  facts: SnesFlowFacts,
): boolean => {
  if (instruction.flow.kind === "interrupt")
    return snesHardwareStackDmaStart(
      instruction.mnemonic === "BRK" ? "brk" : "cop",
      instruction.next_address,
      instruction.context_before,
      facts,
    );
  if (instruction.flow.kind === "call")
    return snesStackWriteCanStartDma(
      planSnesStackWrite(
        facts,
        instruction.context_before,
        snesCallStackBytes(instruction, 0),
        snesStackOperation(instruction)!.native,
      ),
    );
  const push = snesInstructionPush(instruction, facts, null, {
    knownByte: () => snesValueBits(null),
  });
  return (
    push !== null &&
    push.reason === null &&
    snesStackWriteCanStartDma(
      planSnesStackWrite(
        facts,
        instruction.context_before,
        push.bytes,
        push.native,
      ),
    )
  );
};

/** JSL and indexed JSR have not fetched their last operand when these prefix writes occur. */
export const snesLateCallStackDmaStart = (
  address: number,
  context: SnesCpuDecodeContext,
  facts: SnesFlowFacts,
  long: boolean,
): boolean => {
  const plan = planSnesStackPush(facts, context, long ? 3 : 2, true);
  const values = snesCallStackValues(
    address,
    advanceSnesProgramCounter(address, long ? 4 : 3),
    long,
  );
  return values.some(
    (value, index) => plan.addresses[index] === 0x420b && value !== 0,
  );
};
