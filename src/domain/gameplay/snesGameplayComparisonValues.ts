import { snesDataOperandWidth } from "../snesOperandWidth.js";
import type { SnesRegisterByte } from "../snesRegisterByte.js";
import type {
  GameplayValueByte,
  GameplayValueByteFact,
  GameplayValueComparison,
} from "./gameplayValueProvenance.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import {
  snesGameplayRegisterValueFact,
  type SnesGameplayValueSources,
} from "./snesGameplayValueSources.js";
import {
  snesGameplayStateRef as stateRef,
  type SnesGameplayInputState as State,
  type SnesGameplayInputByte as Byte,
  type SnesGameplayRegisterRequest as RegisterRequest,
} from "./snesGameplayInputValue.js";

type Owner = {
  values: SnesGameplayValueSources;
  allocation: GameplayAllocation | undefined;
  register: (query: Omit<RegisterRequest, "kind">) => Byte;
  read: (state: State, index: number) => Byte;
};
/** A comparison consumes original values without creating a register result byte. */
export function snesGameplayComparisonValue(
  state: State,
  owner: Owner,
): GameplayValueComparison | null {
  const operator = state.instruction.mnemonic,
    width = snesDataOperandWidth(state.instruction).width;
  if (
    (operator !== "CMP" && operator !== "CPX" && operator !== "CPY") ||
    width === null
  )
    return null;
  const register = operator === "CPX" ? "x" : operator === "CPY" ? "y" : "a",
    count = width ? 1 : 2,
    immediate = state.instruction.addressing_mode.startsWith("immediate"),
    source = stateRef(state.index);
  if (
    immediate
      ? state.instruction.source_bytes.length !== count + 1
      : state.data_reads.length !== count
  )
    return null;
  owner.allocation?.reserve(8192, "snes-value-comparison-inputs");
  const left: GameplayValueByte[] = [],
    right: GameplayValueByte[] = [],
    before: GameplayValueByteFact[] = [],
    operand: GameplayValueByteFact[] = [];
  for (let position = 0; position < count; position++) {
    const field =
      `${register}_${position === 0 ? "low" : "high"}` as SnesRegisterByte;
    left.push(
      owner.values.source(owner.register({ state, field, after: false })),
    );
    before.push(snesGameplayRegisterValueFact(state, field, false));
    if (immediate) {
      const byte = state.instruction.source_bytes[position + 1]!;
      right.push(
        owner.values.constant(
          state,
          byte.value,
          `${source}/instruction/source_bytes/${position + 1}`,
        ),
      );
      operand.push({ value: byte.value, bits: null });
    } else {
      right.push(owner.values.source(owner.read(state, position)));
      operand.push(owner.values.readFact(state, position));
    }
  }
  const common: Omit<
    GameplayValueComparison,
    "width_bits" | "left" | "right" | "before" | "operand"
  > = {
    id: `snes-comparison:${state.index}`,
    point_id: `snes-state:${state.index}`,
    operator,
    register,
    model: "snes-65c816" as const,
    flags_after: {
      c: {
        value: state.instruction.context_after.c,
        source_ref: `${source}/instruction/context_after/c`,
      },
      z: {
        value: state.facts_after.condition_flags.zero,
        source_ref: `${source}/facts_after/condition_flags/zero`,
      },
      n: {
        value: state.facts_after.condition_flags.negative,
        source_ref: `${source}/facts_after/condition_flags/negative`,
      },
    },
    source_refs: [
      `${source}/instruction`,
      `${source}/context`,
      `${source}/facts`,
      `${source}/facts_after`,
      `${source}/instruction/context_before/${operator === "CMP" ? "m" : "x"}`,
      `${source}/data_reads`,
      `${source}/instruction/source_bytes`,
    ],
  };
  return width
    ? {
        ...common,
        width_bits: 8,
        left: [left[0]!],
        right: [right[0]!],
        before: [before[0]!],
        operand: [operand[0]!],
      }
    : {
        ...common,
        width_bits: 16,
        left: [left[0]!, left[1]!],
        right: [right[0]!, right[1]!],
        before: [before[0]!, before[1]!],
        operand: [operand[0]!, operand[1]!],
      };
}
