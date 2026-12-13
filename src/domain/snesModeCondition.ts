import { z } from "zod";
import type { SnesFlowFacts } from "./snesControlFlow.js";
import type { SnesCpuDecodeContext, SnesInstruction } from "./snesCpu.js";
import { snesRegisterBits, snesValueContinuation } from "./snesRegisterBits.js";
import {
  normalizeSnesStackPointer,
  snesStackPointerBits,
} from "./snesStackPointer.js";
import { snesDataOperandWidth, snesDataOperation } from "./snesOperandWidth.js";
import { snesWordBits } from "./snesByteBits.js";
import { planSnesStackMovement } from "./snesDiscoveryStack.js";
import { snesStackOperation } from "./snesStackOperation.js";

export const snesModeCauseSchema = z.enum([
  "nmi",
  "irq",
  "brk",
  "cop",
  "rti",
  "instruction-width",
  "stack-width",
  "operand-width",
  "accumulator-width",
  "register-width",
  "index-width",
  "direct-page",
  "decimal-mode",
  "carry-input",
  "xce",
  "stack-mode",
  "status-mask",
]);
export type SnesModeCause = z.infer<typeof snesModeCauseSchema>;
export const snesModeFlagSchema = z.enum(["e", "m", "x", "d", "c"]);
export type SnesModeFlag = z.infer<typeof snesModeFlagSchema>;
/** Cause/flag admission belongs to the same owner as the public enums. */
export const SNES_MODE_CAUSE_FLAGS: Readonly<
  Record<SnesModeCause, readonly SnesModeFlag[]>
> = {
  nmi: ["e"],
  irq: ["e"],
  brk: ["e"],
  cop: ["e"],
  rti: ["e"],
  "instruction-width": ["m", "x"],
  "stack-width": ["m", "x"],
  "operand-width": ["m", "x"],
  "accumulator-width": ["m"],
  "register-width": ["m", "x"],
  "index-width": ["x"],
  "direct-page": ["e"],
  "decimal-mode": ["d"],
  "carry-input": ["c"],
  xce: ["e", "c"],
  "stack-mode": ["e"],
  "status-mask": ["e"],
};
const eEdges = ["mode-native", "mode-emulation"] as const;
const widthEdges = ["width-byte", "width-word"] as const;
const decimalEdges = ["mode-binary", "mode-decimal"] as const;
const carryEdges = ["carry-clear", "carry-set"] as const;
export const SNES_MODE_EDGES = [
  ...eEdges,
  ...widthEdges,
  ...decimalEdges,
  ...carryEdges,
] as const;
const edgesByFlag = {
  e: eEdges,
  m: widthEdges,
  x: widthEdges,
  d: decimalEdges,
  c: carryEdges,
} as const;
export const snesModeEdges = (flag: SnesModeFlag) => edgesByFlag[flag];
export const snesModeFlagValue = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  flag: SnesModeFlag,
): boolean | null => (flag === "d" ? facts.decimal_mode : context[flag]);

/** ADC/SBC need one stable P.D choice after operand width and before data/ALU effects. */
export const needsSnesDecimalMode = (
  instruction: SnesInstruction,
  facts: SnesFlowFacts,
): boolean =>
  facts.decimal_mode === null &&
  snesDataOperation(instruction).arithmetic &&
  snesDataOperandWidth(instruction).width !== null;
/** Incoming C is distinct from the flag produced by ADC/SBC or a rotate. */
export const needsSnesCarryInput = (instruction: SnesInstruction): boolean =>
  instruction.context_before.c === null &&
  snesDataOperation(instruction).carry_input &&
  snesDataOperandWidth(instruction).width !== null;
/** Keep both exchanged inputs before XCE projects SP, widths and index high bytes. */
export const snesExchangeModeFlag = (
  instruction: SnesInstruction,
): "e" | "c" | null =>
  instruction.mnemonic !== "XCE"
    ? null
    : instruction.context_before.e === null
      ? "e"
      : instruction.context_before.c === null
        ? "c"
        : null;

/** REP's cleared M/X stay correlated with E instead of becoming independent widths. */
export const needsSnesStatusMaskMode = (
  instruction: SnesInstruction,
): boolean =>
  instruction.context_before.e === null &&
  instruction.mnemonic === "REP" &&
  (instruction.source_bytes[1]!.value & 0x30) !== 0;

/** Preserve E before status, SP replacement or a stack bus lacking common complete movement. */
export const needsSnesStackMode = (
  instruction: SnesInstruction,
  facts: SnesFlowFacts,
): boolean => {
  const context = instruction.context_before;
  if (context.e !== null) return false;
  if (instruction.mnemonic === "PHP" || instruction.mnemonic === "PLP")
    return true;
  if (instruction.mnemonic !== "TCS" && instruction.mnemonic !== "TXS") {
    const operation = snesStackOperation(instruction);
    return (
      operation !== null &&
      operation.count !== null &&
      planSnesStackMovement(
        facts,
        context,
        operation.count,
        operation.pull,
        operation.native,
      ).reason !== null
    );
  }
  const register = instruction.mnemonic === "TCS" ? "a" : "x";
  const copy = facts.stack_pointer_copies?.[register];
  if (copy?.width === 16 && copy.offset === 0) return false;
  const source = snesWordBits([
    snesRegisterBits(facts, `${register}_low`, context),
    snesRegisterBits(facts, `${register}_high`, context),
  ]);
  const pointer = snesStackPointerBits(facts, context);
  return (
    source.known_mask !== 65535 ||
    pointer.known_mask !== 65535 ||
    source.value !== pointer.value
  );
};
export const snesInstructionModeCause = (
  instruction: SnesInstruction,
): "brk" | "cop" | "rti" | null =>
  instruction.mnemonic === "BRK"
    ? "brk"
    : instruction.mnemonic === "COP"
      ? "cop"
      : instruction.mnemonic === "RTI"
        ? "rti"
        : null;

/** Mode hypotheses qualify existing facts; they execute no XCE, REP/SEP or bus effects. */
export const snesModeContinuation = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  flag: SnesModeFlag,
  kind: string,
): ReturnType<typeof snesValueContinuation> | null => {
  if (
    snesModeFlagValue(facts, context, flag) !== null ||
    !snesModeEdges(flag).some((edge) => edge === kind)
  )
    return null;
  if (flag === "d")
    return {
      possible: true,
      context,
      facts: { ...facts, decimal_mode: kind === "mode-decimal" },
    };
  const e = flag === "e" && kind === "mode-emulation";
  const byte = flag !== "e" && kind === "width-byte";
  const pointer = snesStackPointerBits(facts, context);
  if (
    (e &&
      (context.m === false ||
        context.x === false ||
        ((pointer.value ^ 256) & pointer.known_mask & 65280) !== 0)) ||
    ((e || (byte && flag === "x")) &&
      (snesRegisterBits(facts, "x_high", context).value !== 0 ||
        snesRegisterBits(facts, "y_high", context).value !== 0))
  )
    return { possible: false, facts, context };
  const continued = snesValueContinuation(
    facts,
    flag === "e"
      ? e
        ? { ...context, e, m: true, x: true }
        : { ...context, e }
      : flag === "c"
        ? { ...context, c: kind === "carry-set" }
        : { ...context, [flag]: byte },
  );
  if (continued.possible)
    normalizeSnesStackPointer(continued.facts, continued.context);
  return continued;
};
