import {
  normalizeSnesDecodeContext,
  type SnesCpuDecodeContext,
  type SnesInstruction,
} from "./snesCpu.js";
import type {
  SnesCallFrame,
  SnesFlowFacts,
  SnesStackByte,
  SnesStackValue,
} from "./snesControlFlow.js";
import type { SnesInterruptKind } from "./snesInterrupt.js";
import { initialSnesConditions } from "./snesConditionFlags.js";
import {
  invalidateSnesRegisterPredicates,
  forgetSnesValueFlagGuards,
  rebindSnesValuePredicate,
} from "./snesValuePredicate.js";
import { snesValueBits, snesBitsFlag, type SnesBits } from "./snesByteBits.js";
import {
  rebindSnesComparePredicate,
  invalidateSnesComparePredicate,
} from "./snesComparePredicate.js";
import { snesStatusValueIdentity } from "./snesRegisterContinuity.js";
import {
  snesValueCarrier,
  type SnesValueSource,
  type SnesValueCarrier,
} from "./snesValueSource.js";
import {
  snesFlagSupportForFlags,
  writeSnesConditionSupport,
  snesCurrentFlagSupportMask,
  snesIndependentFlagTransition,
} from "./snesConditionSupport.js";
import { retainSnesCurrentValueDomains } from "./snesCurrentValueDomains.js";
import { projectCurrentValueDomains } from "./snesCurrentValueProjection.js";

type StatusFacts = Pick<
  SnesFlowFacts,
  "interrupt_disable" | "decimal_mode" | "condition_flags"
>;
export type SnesStatusPredicates = Pick<
  SnesFlowFacts,
  "condition_value" | "condition_compare" | "condition_support"
>;

export type SnesSavedStatusSource = SnesStatusPredicates &
  Pick<SnesFlowFacts, "register_continuity" | "register_aliases">;

/** The caller supplies only the P byte matched at its actual bus pull position. */
export const snesOwnedStatusProducer = (
  byte: SnesStackByte | undefined,
  frames: readonly SnesCallFrame[],
): number | undefined => {
  if (byte?.status_context == null) return undefined;
  if (byte.role === "status") return byte.origin_state;
  if (byte.role !== "interrupt-status" || byte.frame_index === null)
    return undefined;
  const frame = frames[byte.frame_index];
  return frame?.kind === "rti" ? frame.call_state : undefined;
};

/** Only an actual owned P can bind its captured register identities to current values. */
export const restoreSnesStatusPredicates = (
  saved: SnesSavedStatusSource | undefined,
  current: Pick<SnesFlowFacts, "register_continuity" | "register_aliases">,
  status: number | null | undefined,
): SnesStatusPredicates => {
  const carrier = (
    view: SnesValueSource,
    positions?: readonly number[],
    partialWord = false,
  ): SnesValueCarrier | undefined => {
    if (saved === undefined || status == null) return undefined;
    return snesValueCarrier(
      view,
      (source, target) => {
        const expected = snesStatusValueIdentity(saved, status, source),
          value = current.register_continuity?.[target];
        return (
          value !== undefined &&
          value.save_index === expected.save_index &&
          value.register_byte === expected.register_byte
        );
      },
      positions,
      partialWord,
    );
  };
  const compare = saved?.condition_compare;
  const compared =
    compare == null ? undefined : carrier(compare, undefined, true);
  return {
    ...(saved?.condition_support === undefined || status == null
      ? {}
      : { condition_support: saved.condition_support }),
    condition_compare:
      compare == null || compared === undefined
        ? null
        : rebindSnesComparePredicate(compare, compared),
    condition_value: rebindSnesValuePredicate(
      saved?.condition_value ?? null,
      carrier,
    ),
  };
};

export const snesSavedStatusBreak = (
  context: SnesCpuDecodeContext,
  source: "php" | SnesInterruptKind,
): boolean | null =>
  context.e === false ? null : source !== "nmi" && source !== "irq";

const modeFlag = (
  e: boolean | null,
  native: boolean | null,
  emulation: boolean | null,
): boolean | null =>
  e === null ? (native === emulation ? native : null) : e ? emulation : native;
const encodedStatus = (
  context: SnesCpuDecodeContext,
  facts: StatusFacts,
  emulationBreak: boolean | null,
) => [
  context.c,
  facts.condition_flags.zero,
  facts.interrupt_disable,
  facts.decimal_mode,
  modeFlag(context.e, context.x, emulationBreak),
  modeFlag(context.e, context.m, true),
  facts.condition_flags.overflow,
  facts.condition_flags.negative,
];

/** Saved P is N V M X D I Z C in native mode; emulation replaces M/X with 1/B.
 * PHP and BRK/COP set B; hardware NMI/IRQ clear it without changing the CPU's X flag.
 * All eight bits must be proven before the byte can feed ordinary data or code reads.
 */
export const snesSavedStatusByte = (
  context: SnesCpuDecodeContext,
  facts: StatusFacts,
  source: "php" | SnesInterruptKind,
): number | null => {
  const bits = encodedStatus(
    context,
    facts,
    snesSavedStatusBreak(context, source),
  );
  return bits.some((bit) => bit === null)
    ? null
    : bits.reduce(
        (value, bit, position) => value | (bit ? 1 << position : 0),
        0,
      );
};

export const snesStackValueBits = (
  byte: (SnesStackValue & { origin_state?: number }) | undefined,
): SnesBits => {
  if (byte === undefined) return snesValueBits(null);
  if (byte.value !== null || byte.byte_facts !== null)
    return snesValueBits(byte.value, byte.byte_facts);
  const context = byte.status_context;
  if (context === null) return snesValueBits(null);
  const bits = encodedStatus(
    context,
    {
      condition_flags: byte.status_condition_flags ?? initialSnesConditions(),
      interrupt_disable: byte.status_interrupt_disable,
      decimal_mode: byte.status_decimal_mode,
    },
    byte.status_emulation_break,
  );
  let known_mask = 0,
    value = 0;
  bits.forEach((bit, position) => {
    if (bit !== null) {
      known_mask |= 1 << position;
      if (bit) value |= 1 << position;
    }
  });
  return byte.origin_state === undefined
    ? { known_mask, value }
    : { known_mask, value, origin_state: byte.origin_state, origin_byte: 0 };
};

/** E is not saved in P. Restored flags follow the actual encoded known bits. */
export const restoreSnesStatus = (
  context: SnesCpuDecodeContext,
  byte: SnesStackValue | undefined,
): { context: SnesCpuDecodeContext } & StatusFacts => {
  const bits = snesStackValueBits(byte);
  const flag = (mask: number) => snesBitsFlag(bits, mask);
  const mode = normalizeSnesDecodeContext(context);
  return {
    context: {
      e: mode.e,
      m: modeFlag(mode.e, flag(32), true),
      x: modeFlag(mode.e, flag(16), true),
      c: flag(1),
    },
    interrupt_disable: flag(4),
    decimal_mode: flag(8),
    condition_flags: {
      negative: flag(128),
      zero: flag(2),
      overflow: flag(64),
    },
  };
};

export const snesStatusAfterInstruction = (
  instruction: SnesInstruction,
  before: SnesFlowFacts,
  state: number,
): StatusFacts &
  SnesStatusPredicates &
  Pick<SnesFlowFacts, "current_value_domains"> => {
  const { mnemonic } = instruction;
  const values = { ...before };
  // Other producers have already executed their data/ALU effects here. Only
  // these independent P writers still own the incoming P/context pair.
  if (["CLC", "SEC", "CLV", "REP", "SEP", "XCE"].includes(mnemonic))
    retainSnesCurrentValueDomains(
      values,
      projectCurrentValueDomains(before, instruction.context_before),
    );
  const after: StatusFacts &
    SnesStatusPredicates &
    Pick<SnesFlowFacts, "current_value_domains"> = {
    interrupt_disable: before.interrupt_disable,
    decimal_mode: before.decimal_mode,
    condition_flags: { ...before.condition_flags },
    condition_value: before.condition_value,
    condition_compare: before.condition_compare,
    ...(values.current_value_domains === undefined
      ? {}
      : { current_value_domains: values.current_value_domains }),
    ...(before.condition_support === undefined
      ? {}
      : { condition_support: before.condition_support }),
  };
  if (mnemonic === "SEI" || mnemonic === "CLI")
    after.interrupt_disable = mnemonic === "SEI";
  if (mnemonic === "SED" || mnemonic === "CLD")
    after.decimal_mode = mnemonic === "SED";
  if (mnemonic === "PLP" || mnemonic === "RTI")
    return {
      interrupt_disable: null,
      decimal_mode: null,
      condition_flags: initialSnesConditions(),
      condition_value: null,
      condition_compare: null,
      ...(values.current_value_domains === undefined
        ? {}
        : { current_value_domains: values.current_value_domains }),
    };
  let written = 0;
  if (mnemonic === "CLV") {
    forgetSnesValueFlagGuards(after, 8);
    after.condition_flags.overflow = false;
    written |= 8;
  }
  if (["CLC", "SEC", "XCE"].includes(mnemonic)) written |= 1;
  if (
    ["CLC", "SEC", "XCE", "ADC", "SBC", "ASL", "LSR", "ROL", "ROR"].includes(
      mnemonic,
    )
  )
    invalidateSnesComparePredicate(after, undefined, ["carry"]);
  if (mnemonic === "SEP" || mnemonic === "REP") {
    const operand = instruction.source_bytes[1]!.value,
      set = mnemonic === "SEP";
    if ((operand & 4) !== 0) after.interrupt_disable = set;
    if ((operand & 8) !== 0) after.decimal_mode = set;
    if ((operand & 128) !== 0) after.condition_flags.negative = set;
    if ((operand & 2) !== 0) after.condition_flags.zero = set;
    if ((operand & 128) !== 0)
      invalidateSnesRegisterPredicates(after, undefined, ["negative"]);
    if ((operand & 2) !== 0)
      invalidateSnesRegisterPredicates(after, undefined, ["zero"]);
    if ((operand & 1) !== 0)
      invalidateSnesComparePredicate(after, undefined, ["carry"]);
    if ((operand & 64) !== 0) {
      forgetSnesValueFlagGuards(after, 8);
      after.condition_flags.overflow = set;
    }
    written |=
      (operand & 3) |
      ((operand & 128) !== 0 ? 4 : 0) |
      ((operand & 64) !== 0 ? 8 : 0);
  }
  if (written !== 0)
    writeSnesConditionSupport(
      after,
      snesCurrentFlagSupportMask(before, instruction.context_before.c),
      written,
      snesIndependentFlagTransition(
        snesFlagSupportForFlags({
          ...after.condition_flags,
          carry: instruction.context_after.c,
        }),
      ),
      state,
    );
  return after;
};
