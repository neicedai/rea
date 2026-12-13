import { z } from "zod";
import type { SnesFlowFacts } from "./snesControlFlow.js";
import type { SnesInstruction } from "./snesCpu.js";
import { snesBitsNz } from "./snesByteBits.js";
import {
  snesRegisterValueBytes,
  snesValueContinuation,
} from "./snesRegisterBits.js";
import type { SnesValueRegister } from "./snesRegisterByte.js";
import { snesDataOperation } from "./snesOperandWidth.js";

export const SNES_CONDITION_FIELDS = ["negative", "zero", "overflow"] as const;
export const snesConditionFlagsSchema = z.strictObject({
  negative: z.boolean().nullable(),
  zero: z.boolean().nullable(),
  overflow: z.boolean().nullable(),
});
export type SnesConditionFlags = z.infer<typeof snesConditionFlagsSchema>;
export const snesInitialConditionFlagsSchema =
  snesConditionFlagsSchema.partial();
export type SnesInitialConditionFlags = z.infer<
  typeof snesInitialConditionFlagsSchema
>;
const branchPredicates = new Map<
  string,
  readonly [keyof SnesConditionFlags | "carry", boolean]
>([
  ["BCC", ["carry", false]],
  ["BCS", ["carry", true]],
  ["BEQ", ["zero", true]],
  ["BNE", ["zero", false]],
  ["BMI", ["negative", true]],
  ["BPL", ["negative", false]],
  ["BVS", ["overflow", true]],
  ["BVC", ["overflow", false]],
]);
export const initialSnesConditions = (
  input?: SnesInitialConditionFlags,
): SnesConditionFlags => ({
  negative: input?.negative ?? null,
  zero: input?.zero ?? null,
  overflow: input?.overflow ?? null,
});
const common = (values: readonly (boolean | null)[]) =>
  values.every((value) => value === values[0]) ? values[0]! : null;
export const commonSnesConditions = (
  rows: readonly SnesConditionFlags[],
): SnesConditionFlags => ({
  negative: common(rows.map((row) => row.negative)),
  zero: common(rows.map((row) => row.zero)),
  overflow: common(rows.map((row) => row.overflow)),
});
export const snesRegisterConditionTarget = (
  instruction: SnesInstruction,
): {
  register: SnesValueRegister;
  width: boolean;
} | null => {
  const { mnemonic, context_before: context } = instruction;
  if (mnemonic === "PLB" || mnemonic === "PLD")
    return {
      register: mnemonic === "PLB" ? "dbr" : "d",
      width: mnemonic === "PLB",
    };
  const accumulator = snesDataOperation(instruction).accumulator_modify;
  const a =
    accumulator ||
    [
      "LDA",
      "TXA",
      "TYA",
      "TDC",
      "TSC",
      "XBA",
      "TCD",
      "PLA",
      "ADC",
      "SBC",
      "AND",
      "ORA",
      "EOR",
    ].includes(mnemonic);
  const x = ["LDX", "TAX", "TYX", "TSX", "INX", "DEX", "PLX"].includes(
    mnemonic,
  );
  const y = ["LDY", "TAY", "TXY", "INY", "DEY", "PLY"].includes(mnemonic);
  if (!a && !x && !y) return null;
  const register = a ? "a" : x ? "x" : "y";
  const width = ["TCD", "TDC", "TSC"].includes(mnemonic)
    ? false
    : mnemonic === "XBA"
      ? true
      : register === "a"
        ? context.m
        : context.x;
  return width === null ? null : { register, width };
};

/** N/Z follow the active destination bits; hidden A bytes do not affect byte operations. */
export const snesRegisterConditions = (
  instruction: SnesInstruction,
  before: SnesFlowFacts,
  after: SnesFlowFacts,
): SnesConditionFlags => {
  const { mnemonic, context_before: context } = instruction;
  const target = snesRegisterConditionTarget(instruction);
  if (target === null || ["PLA", "PLX", "PLY", "PLB", "PLD"].includes(mnemonic))
    return after.condition_flags;
  const { register, width } = target;
  const facts = mnemonic === "TCD" ? before : after;
  return {
    ...before.condition_flags,
    ...snesBitsNz(snesRegisterValueBytes(facts, register, context), width),
  };
};

/** A followed unknown predicate refines only that edge's condition, never its sibling or source state. */
export const snesBranchCondition = (
  instruction: SnesInstruction,
  facts: SnesFlowFacts,
  taken: boolean,
) => {
  const predicate = branchPredicates.get(instruction.mnemonic);
  if (predicate === undefined)
    return {
      admitted: true,
      context: instruction.context_after,
      facts,
      flag: null,
    };
  const [flag, whenTaken] = predicate,
    required = taken === whenTaken;
  const known =
    flag === "carry"
      ? instruction.context_after.c
      : facts.condition_flags[flag];
  const selected =
    flag === "carry"
      ? facts
      : {
          ...facts,
          condition_flags: { ...facts.condition_flags, [flag]: required },
        };
  const continued = snesValueContinuation(
    selected,
    flag === "carry"
      ? { ...instruction.context_after, c: required }
      : instruction.context_after,
  );
  return {
    admitted: (known === null || known === required) && continued.possible,
    flag,
    context: continued.context,
    facts: continued.facts,
  };
};
