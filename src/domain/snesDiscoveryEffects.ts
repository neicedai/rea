import {
  clearSnesStackFacts,
  type SnesFlowFacts,
  type SnesFlowInstruction,
} from "./snesControlFlow.js";
import type { SnesDiscoveryStack } from "./snesDiscoveryStack.js";
import type { SnesStackReturn } from "./snesDiscoveryStack.js";
import type { SnesRamTransaction } from "./snesDiscoveryRam.js";
import { applySnesDiscoveryData } from "./snesDiscoveryData.js";
import { applySnesStackPointerEffects } from "./snesStackPointerEffects.js";
import { snesStackWriteFootprints } from "./snesStackFootprint.js";
import {
  advanceSnesUnknownCountPointer,
  setSnesStackPointerPosition,
} from "./snesStackPointer.js";
import type { SnesDataByte, SnesDataPointer } from "./snesRam.js";
import {
  snesInstructionPush,
  snesInstructionPull,
} from "./snesStackInstruction.js";
import { snesStatusAfterInstruction } from "./snesStatus.js";
import { assignSnesConditionSupport } from "./snesConditionSupport.js";
import {
  normalizeSnesRegisterBits,
  applySnesIndexWidth,
} from "./snesRegisterBits.js";

/** Track only facts needed for control resolution, invalidating unmodeled writes conservatively. */
export const applySnesDiscoveryEffects = (
  state: number,
  instruction: SnesFlowInstruction,
  before: SnesFlowFacts,
  stack: SnesDiscoveryStack,
  memory: SnesRamTransaction,
): {
  instruction: SnesFlowInstruction;
  facts: SnesFlowFacts;
  effects: string[];
  data_reads: SnesDataByte[];
  data_pointer: SnesDataPointer | null;
  returned: SnesStackReturn | null;
} => {
  const data = applySnesDiscoveryData(instruction, before, memory, state);
  let facts = data.facts,
    context = { ...instruction.context_after, c: data.carry };
  const effects: string[] = data.effects;
  const clear = (reason: string) => {
    facts = clearSnesStackFacts(facts);
    effects.push(reason);
  };
  if (memory.clobbersStack) {
    facts = memory.stackAfter(facts);
    effects.push(
      "A RAM alias or unmodeled device write may overwrite protected stack bytes.",
    );
  }
  // Actual status pulls own flag and predicate restoration, using their live inputs.
  if (instruction.mnemonic !== "PLP" && instruction.mnemonic !== "RTI") {
    const status = snesStatusAfterInstruction(instruction, facts, state);
    assignSnesConditionSupport(facts, status.condition_support);
    Object.assign(facts, status);
  }
  const returned =
    instruction.flow.kind === "return"
      ? stack.return(instruction, facts, memory, state)
      : null;
  if (returned !== null) {
    context = returned.context;
    facts = returned.facts;
    data.reads.push(...returned.data_reads);
  }
  const pointer = applySnesStackPointerEffects(
    instruction,
    facts,
    context,
    state,
    stack.bytes,
    stack.frames,
  );
  facts = pointer.facts;
  effects.push(...pointer.effects);
  const push = snesInstructionPush(
    instruction,
    facts,
    data.pointer,
    memory,
    state,
  );
  if (push !== null) {
    if (push.reason !== null) {
      const footprints = snesStackWriteFootprints(facts, context, "width");
      setSnesStackPointerPosition(
        facts,
        advanceSnesUnknownCountPointer(facts, context, "push"),
        context,
        state,
      );
      clear(push.reason);
      memory.unlocatedStackWrite(
        footprints,
        "Unknown push width prevents a qualified RAM update.",
      );
    } else {
      const result = stack.push(state, facts, context, push.bytes, push.native);
      facts = result.facts;
      memory.stackPush(
        result.indices.map((index) => stack.bytes[index]!),
        result.plan,
        facts,
        push.value_reads,
      );
      if (result.plan.reason !== null) facts = memory.stackAfter(facts);
      if (result.plan.reason !== null) effects.push(result.plan.reason);
    }
  }
  const pull = snesInstructionPull(
    instruction,
    facts,
    stack.bytes,
    stack.frames,
    memory,
    state,
  );
  if (pull !== null) {
    facts = pull.facts;
    data.reads.push(...pull.data_reads);
    context = pull.context;
    if (pull.reason !== null) effects.push(pull.reason);
  }
  // PLP owns its restored-width effects; decoded mode changes and RTI apply here once.
  if (pull === null)
    applySnesIndexWidth(facts, instruction.context_before, context, state);
  context = { ...context, c: normalizeSnesRegisterBits(facts, context) };
  facts.prefetch_index = null;
  facts = memory.commit(facts);
  return {
    instruction: { ...instruction, context_after: context },
    facts,
    effects,
    data_reads: data.reads,
    data_pointer: data.pointer,
    returned: returned === null ? null : { ...returned, context },
  };
};
