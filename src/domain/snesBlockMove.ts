import {
  normalizeSnesDecodeContext,
  type SnesCpuDecodeContext,
  type SnesInstruction,
} from "./snesCpu.js";
import type { SnesFlowFacts } from "./snesControlFlow.js";
import {
  normalizeSnesRegisterBits,
  setSnesRegisterBits,
  snesRegisterBits,
} from "./snesRegisterBits.js";
import {
  snesAddBits,
  snesCommonBits,
  snesSplitBits,
  snesWordBits,
  type SnesBits,
} from "./snesByteBits.js";
import {
  commonSnesConditions,
  type SnesConditionFlags,
} from "./snesConditionFlags.js";
import { constrainSnesRegisterValue } from "./snesRegisterConstraints.js";
import { snesWramPortReadIsPossible } from "./snesWramPort.js";

type CounterBranch = {
  counter: SnesBits;
  context: SnesCpuDecodeContext;
  condition_flags: SnesConditionFlags;
};
/** Partition nonzero inputs by their first set bit: at most sixteen symbolic cases. */
export const snesBlockMoveCounterBranches = (
  counter: SnesBits,
  before: Pick<
    SnesFlowFacts,
    | "condition_value"
    | "condition_compare"
    | "condition_flags"
    | "condition_support"
  >,
  context: SnesCpuDecodeContext,
): { repeat: CounterBranch | null; finish: CounterBranch | null } => {
  const qualify = (input: SnesBits): CounterBranch | null => {
    const selected = constrainSnesRegisterValue("a", input, before, context);
    if (!selected.possible) return null;
    return {
      counter: snesAddBits(
        selected.bits,
        { known_mask: 65535, value: 1 },
        true,
        true,
        16,
      ).bits,
      context: { ...context, c: selected.carry },
      condition_flags: selected.flags,
    };
  };
  let repeat: CounterBranch | null = null;
  for (let bit = 0; bit < 16; bit++) {
    const one = 1 << bit;
    if ((counter.known_mask & one) !== 0 && (counter.value & one) === 0)
      continue;
    const lower = (one << 1) - 1;
    const candidate = qualify({
      known_mask: counter.known_mask | lower,
      value: (counter.value & ~lower) | one,
    });
    if (candidate !== null) {
      if (repeat === null) repeat = candidate;
      else {
        const joined: SnesCpuDecodeContext = {
          e: repeat.context.e === candidate.context.e ? repeat.context.e : null,
          m: repeat.context.m === candidate.context.m ? repeat.context.m : null,
          x: repeat.context.x === candidate.context.x ? repeat.context.x : null,
          c: repeat.context.c === candidate.context.c ? repeat.context.c : null,
        };
        repeat = {
          counter: snesCommonBits(repeat.counter, candidate.counter),
          context: normalizeSnesDecodeContext(joined),
          condition_flags: commonSnesConditions([
            repeat.condition_flags,
            candidate.condition_flags,
          ]),
        };
      }
    }
    if ((counter.value & one) !== 0) break;
  }
  return {
    repeat,
    finish:
      counter.value === 0 ? qualify({ known_mask: 65535, value: 0 }) : null,
  };
};

/** MVN/MVP refetch their three bytes between transfers; A is always a 16-bit counter. */
export const snesBlockMoveStep = (
  instruction: SnesInstruction,
  before: SnesFlowFacts,
): {
  destination_bank: number;
  direction: 1 | -1;
  source_address: number | null;
  source_may_read_port: boolean;
  destination_address: number | null;
  continuations: (CounterBranch & { target_address: number })[];
} | null => {
  if (instruction.mnemonic !== "MVN" && instruction.mnemonic !== "MVP")
    return null;
  if (
    instruction.source_bytes[1] === undefined ||
    instruction.source_bytes[2] === undefined
  )
    return null;
  const direction = instruction.mnemonic === "MVN" ? 1 : -1;
  const destinationBank = instruction.source_bytes[1]!.value,
    sourceBank = instruction.source_bytes[2]!.value;
  const counter = snesWordBits([
    snesRegisterBits(before, "a_low", instruction.context_before),
    snesRegisterBits(before, "a_high", instruction.context_before),
  ]);
  const branches = snesBlockMoveCounterBranches(
    counter,
    before,
    instruction.context_before,
  );
  const x = snesWordBits([
    snesRegisterBits(before, "x_low", instruction.context_before),
    snesRegisterBits(before, "x_high", instruction.context_before),
  ]);
  return {
    source_address:
      before.x_value === null ? null : (sourceBank << 16) | before.x_value,
    source_may_read_port:
      before.x_value === null &&
      snesWramPortReadIsPossible(
        sourceBank,
        0,
        1,
        (index) =>
          (index & x.known_mask) === x.value &&
          constrainSnesRegisterValue(
            "x",
            { known_mask: 65535, value: index },
            before,
            instruction.context_before,
          ).possible,
      ),
    destination_address:
      before.y_value === null ? null : (destinationBank << 16) | before.y_value,
    destination_bank: destinationBank,
    direction,
    continuations: [
      ...(branches.repeat === null
        ? []
        : [{ ...branches.repeat, target_address: instruction.address }]),
      ...(branches.finish === null
        ? []
        : [{ ...branches.finish, target_address: instruction.next_address }]),
    ],
  };
};

/** Counter-qualified facts belong to the selected edge, after this byte's memory effects. */
export const snesBlockMoveContinuation = (
  instruction: SnesInstruction,
  before: SnesFlowFacts,
  after: SnesFlowFacts,
  state: number,
  target: number,
  context = instruction.context_after,
): {
  possible: boolean;
  facts: SnesFlowFacts;
  context: SnesCpuDecodeContext;
} => {
  const move = snesBlockMoveStep(instruction, before);
  if (move === null) return { possible: true, facts: after, context };
  const branch = move.continuations.find(
    (item) => item.target_address === target,
  );
  if (branch === undefined) return { possible: false, facts: after, context };
  const facts = { ...after, condition_flags: { ...branch.condition_flags } };
  const bytes = snesSplitBits(branch.counter);
  setSnesRegisterBits(facts, "a_low", bytes[0], context, state, 0);
  setSnesRegisterBits(facts, "a_high", bytes[1], context, state, 1);
  const carry = normalizeSnesRegisterBits(facts, branch.context);
  return { possible: true, facts, context: { ...branch.context, c: carry } };
};
