import { snesDataOperation } from "../snesOperandWidth.js";
import type { SnesRegisterByte } from "../snesRegisterByte.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type {
  GameplayValueByte,
  GameplayValueByteFact,
  GameplayValueNode,
} from "./gameplayValueProvenance.js";
import {
  snesGameplayStateRef as stateRef,
  type SnesGameplayInputByte as Byte,
  type SnesGameplayInputPlan as Plan,
  type SnesGameplayRegisterRequest as Request,
} from "./snesGameplayInputValue.js";
import {
  snesGameplayRegisterValueFact,
  snesGameplayResultFlags,
  snesGameplayCarryFlag,
  type SnesGameplayValueSources,
} from "./snesGameplayValueSources.js";

type Unary = Extract<GameplayValueNode, { kind: "unary" }>;
type Owner = {
  values: SnesGameplayValueSources;
  allocation: GameplayAllocation | undefined;
  opaque: () => Byte;
};
const accumulator = new Set<Unary["operator"]>([
  "ASL",
  "LSR",
  "ROL",
  "ROR",
  "INC",
  "DEC",
]);
const indexRegisters: Readonly<Partial<Record<string, "x" | "y">>> = {
  INX: "x",
  DEX: "x",
  INY: "y",
  DEY: "y",
};

/** The native instruction's addressing classification separates register and RAM updates. */
export function snesGameplayUnaryTarget(state: Request["state"]):
  | {
      register: Unary["register"];
      operator: Unary["operator"];
      width_bits: 8 | 16;
    }
  | undefined {
  const instruction = state.instruction;
  let register: Unary["register"] | undefined;
  if (
    accumulator.has(instruction.mnemonic as Unary["operator"]) &&
    snesDataOperation(instruction).accumulator_modify
  )
    register = "a";
  else if (instruction.addressing_mode === "implied")
    register = indexRegisters[instruction.mnemonic];
  if (register === undefined) return undefined;
  const narrow = instruction.context_before[register === "a" ? "m" : "x"];
  return narrow === null
    ? undefined
    : {
        register,
        operator: instruction.mnemonic as Unary["operator"],
        width_bits: narrow ? 8 : 16,
      };
}

function unaryValue(
  query: Request,
  config: { register: Unary["register"]; narrow: boolean },
  sources: readonly Byte[],
  owner: Owner,
): GameplayValueByte {
  owner.allocation?.reserve(8192, "snes-value-unary");
  const { register, narrow } = config,
    state = query.state,
    reference = stateRef(state.index),
    operator = state.instruction.mnemonic as Unary["operator"],
    field = (high: boolean) =>
      `${register}_${high ? "high" : "low"}` as SnesRegisterByte,
    before = (high: boolean) =>
      snesGameplayRegisterValueFact(state, field(high), false),
    result = (high: boolean) =>
      snesGameplayRegisterValueFact(state, field(high), true),
    node = {
      id: `snes-value:unary:${state.index}`,
      point_id: `snes-state:${state.index}`,
      kind: "unary" as const,
      operator,
      register,
      model: "snes-65c816" as const,
      carry_in:
        operator === "ROL" || operator === "ROR"
          ? state.instruction.context_before.c
          : null,
      flags_after: ["ASL", "LSR", "ROL", "ROR"].includes(operator)
        ? { c: snesGameplayCarryFlag(state), ...snesGameplayResultFlags(state) }
        : snesGameplayResultFlags(state),
      source_refs: [
        `${reference}/instruction`,
        `${reference}/context`,
        `${reference}/facts`,
        `${reference}/facts_after`,
        `${reference}/instruction/context_before/${register === "a" ? "m" : "x"}`,
        ...(operator === "ROL" || operator === "ROR"
          ? [`${reference}/instruction/context_before/c`]
          : []),
      ],
    };
  return owner.values.operation(
    state,
    narrow
      ? {
          ...node,
          width_bits: 8,
          sources: [owner.values.source(sources[0]!)] as [GameplayValueByte],
          before: [before(false)] as [GameplayValueByteFact],
          result: [result(false)] as [GameplayValueByteFact],
        }
      : {
          ...node,
          width_bits: 16,
          sources: [
            owner.values.source(sources[0]!),
            owner.values.source(sources[1]!),
          ] as [GameplayValueByte, GameplayValueByte],
          before: [before(false), before(true)] as [
            GameplayValueByteFact,
            GameplayValueByteFact,
          ],
          result: [result(false), result(true)] as [
            GameplayValueByteFact,
            GameplayValueByteFact,
          ],
        },
  );
}

/** Add original value dependencies while retaining the pre-existing opaque Boolean result. */
export function snesGameplayUnaryPlan(
  query: Request,
  owner: Owner,
): Plan | undefined {
  if (!query.after) return undefined;
  const target = snesGameplayUnaryTarget(query.state);
  if (target === undefined || !query.field.startsWith(`${target.register}_`))
    return undefined;
  const { register } = target,
    narrow = target.width_bits === 8,
    high = query.field.endsWith("_high");
  if (register !== "a" && narrow && high) return undefined;
  owner.allocation?.reserve(2048, "snes-value-unary-plan");
  if (narrow && high)
    return {
      dependencies: [{ ...query, after: false }],
      build: ([value]) => ({
        ...owner.opaque(),
        value_source: owner.values.source(value!),
      }),
    };
  return {
    dependencies: narrow
      ? [{ ...query, field: `${register}_low`, after: false }]
      : [
          { ...query, field: `${register}_low`, after: false },
          { ...query, field: `${register}_high`, after: false },
        ],
    build(values) {
      const source = unaryValue(query, { register, narrow }, values, owner);
      return {
        ...owner.opaque(),
        value_source: high ? { ...source, byte_position: 1 as const } : source,
      };
    },
  };
}
