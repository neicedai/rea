import { z } from "zod";
import type { SnesCpuDecodeContext } from "./snesCpu.js";
import type { SnesStackPushByte } from "./snesDiscoveryStack.js";
import type { SnesFlowFacts } from "./snesControlFlow.js";
import { snesSavedStatusByte, snesSavedStatusBreak } from "./snesStatus.js";

const index = z.number().int().nonnegative();
const address = z.number().int().min(0).max(0xffffff);
export const snesSoftwareInterruptSchema = z.strictObject({
  vector_address: address.nullable(),
  handler_address: address.nullable(),
  interrupt_frame: index.nullable(),
  message: z.string().min(1).nullable(),
});
export const snesInterruptEventSchema = z.strictObject({
  before_address: z.number().int().min(0).max(0xffffff),
  kind: z.enum(["nmi", "irq"]),
});
export const snesInterruptScheduleSchema = z.strictObject({
  index,
  root_input_index: index,
  events: z.array(snesInterruptEventSchema),
});
export type SnesInterruptEvent = z.infer<typeof snesInterruptEventSchema>;
export type SnesInterruptKind = SnesInterruptEvent["kind"] | "brk" | "cop";
export const SNES_WAIT_RESUME_MESSAGE =
  "WAI resume and interrupt delivery are unobserved; no successor is assumed.";
export const SNES_UNQUALIFIED_INTERRUPT_STACK_MESSAGE =
  "No qualified interrupt stack proves RTI resumption of the suspended CPU path.";
export const SNES_UNPROVEN_INTERRUPT_RETURN_MESSAGE =
  "No examined intact RTI frame proves resumption of the interrupted CPU path.";
export const SNES_UNKNOWN_INTERRUPT_VECTOR_MESSAGE =
  "The selected interrupt vector lacks both proven bytes; handler target remains unknown.";
export const snesInterruptOutcomeSchema = z
  .enum(["entered", "masked", "conditional", "unresolved"])
  .describe(
    "conditional splits an unknown IRQ I mask into two path assumptions without consuming the input or performing entry reads/writes; each child then enters, masks or retains its own unresolved boundary.",
  );
export type SnesInterruptOutcome = z.infer<typeof snesInterruptOutcomeSchema>;
export const SNES_INTERRUPT_I_EDGES = [
  "interrupt-i-clear",
  "interrupt-i-set",
] as const;
/** These edges qualify I without consuming the pending input or changing any other fact. */
export const snesInterruptIContinuation = (
  facts: SnesFlowFacts,
  kind: string,
): SnesFlowFacts | null =>
  facts.interrupt_disable !== null ||
  (kind !== "interrupt-i-clear" && kind !== "interrupt-i-set")
    ? null
    : { ...facts, interrupt_disable: kind === "interrupt-i-set" };

export type SnesInterruptEntryPlan =
  | { admission: "enter"; vector: number }
  | { admission: "masked"; vector: null }
  | { admission: "conditional"; vector: null }
  | { admission: "mode"; vector: null };
export type SnesQualifiedInterruptPlan = Exclude<
  SnesInterruptEntryPlan,
  { admission: "mode" }
>;

/** Select hardware/software vectors; only a caller-qualified IRQ assertion is I-masked.
 * WDC W65C816S sections 2.18/2.21; ares instruction.hpp, instructions-other.cpp,
 * instruction.cpp and SFC cpu/cpu.cpp. No cycle, timer or automatic delivery is inferred.
 */
export const planSnesInterruptEntry = (
  kind: SnesInterruptKind,
  context: SnesCpuDecodeContext,
  interruptDisable: boolean | null,
): SnesInterruptEntryPlan => {
  if (kind === "irq" && interruptDisable === true)
    return { admission: "masked", vector: null };
  if (kind === "irq" && interruptDisable === null)
    return {
      admission: "conditional",
      vector: null,
    };
  if (context.e === null)
    return {
      admission: "mode",
      vector: null,
    };
  return {
    admission: "enter",
    vector:
      kind === "nmi"
        ? context.e
          ? 0xfffa
          : 0xffea
        : kind === "cop"
          ? context.e
            ? 0xfff4
            : 0xffe4
          : kind === "brk"
            ? context.e
              ? 0xfffe
              : 0xffe6
            : context.e
              ? 0xfffe
              : 0xffee,
  };
};

export const snesInterruptStackBytes = (
  kind: SnesInterruptKind,
  address: number,
  context: SnesCpuDecodeContext,
  facts: SnesFlowFacts,
  frame: number,
): SnesStackPushByte[] => {
  const byte = (
    value: number,
    role: SnesStackPushByte["role"],
  ): SnesStackPushByte => ({
    value,
    role,
    frame_index: frame,
    status_context: null,
    byte_facts: null,
    status_interrupt_disable: null,
    status_decimal_mode: null,
    status_emulation_break: null,
    status_condition_flags: null,
  });
  return [
    ...(context.e === false ? [byte(address >>> 16, "return-bank")] : []),
    byte((address >>> 8) & 255, "return-high"),
    byte(address & 255, "return-low"),
    {
      value: snesSavedStatusByte(context, facts, kind),
      byte_facts: null,
      role: "interrupt-status",
      frame_index: frame,
      status_context: { ...context },
      status_interrupt_disable: facts.interrupt_disable,
      status_decimal_mode: facts.decimal_mode,
      status_emulation_break: snesSavedStatusBreak(context, kind),
      status_condition_flags: { ...facts.condition_flags },
    },
  ];
};
