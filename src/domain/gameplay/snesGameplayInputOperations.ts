import type {
  GameplayBooleanOperation,
  GameplayBitExpressions,
} from "./gameplayBitExpressions.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import {
  snesGameplayStateRef as stateRef,
  snesGameplayInputProof as proof,
  type SnesGameplayInputState as State,
  type SnesGameplayInputLeaf as Leaf,
  type SnesGameplayInputByte as Byte,
  type SnesGameplayRegisterRequest as RegisterRequest,
  type SnesGameplayInputRequest as Request,
  type SnesGameplayInputPlan as Plan,
} from "./snesGameplayInputValue.js";
import {
  SnesGameplayValueSources,
  snesGameplayRegisterValueFact,
  snesGameplayResultFlags,
  snesGameplayCarryFlag,
} from "./snesGameplayValueSources.js";
import type {
  GameplayValueByte,
  GameplayValueByteFact,
  GameplayValueNode,
} from "./gameplayValueProvenance.js";

type Operation = GameplayBooleanOperation | "ADC" | "SBC";
type Owner = {
  values: SnesGameplayValueSources;
  allocation: GameplayAllocation | undefined;
  expressions: GameplayBitExpressions<Leaf>;
  opaque: (event: string, reference: string) => Byte;
  constant: (state: State, value: number, ref: string) => Byte;
};
function arithmeticFlags(state: State) {
  const source = stateRef(state.index);
  return {
    c: snesGameplayCarryFlag(state),
    ...snesGameplayResultFlags(state),
    v: {
      value: state.facts_after.condition_flags.overflow,
      source_ref: `${source}/facts_after/condition_flags/overflow`,
    },
  };
}
function operationValue(
  state: State,
  operation: {
    operator: Operation;
    narrow: boolean;
    left: readonly Byte[];
    right: readonly Byte[];
  },
  owner: Owner,
): GameplayValueByte {
  owner.allocation?.reserve(8192, "snes-value-operation");
  const { operator, narrow, left, right } = operation;
  const source = stateRef(state.index),
    before = (high: boolean) =>
      snesGameplayRegisterValueFact(state, high ? "a_high" : "a_low", false),
    result = (high: boolean) =>
      snesGameplayRegisterValueFact(state, high ? "a_high" : "a_low", true),
    operand = (index: number): GameplayValueByteFact =>
      state.instruction.addressing_mode === "immediate-m"
        ? {
            value: state.instruction.source_bytes[index + 1]?.value ?? null,
            bits: null,
          }
        : owner.values.readFact(state, index),
    common = {
      id: `snes-value:operation:${state.index}`,
      point_id: `snes-state:${state.index}`,
      source_refs: [
        `${source}/instruction`,
        `${source}/context`,
        `${source}/facts`,
        `${source}/facts_after`,
        `${source}/instruction/context_before/m`,
        `${source}/instruction/context_before/c`,
        `${source}/facts/decimal_mode`,
        `${source}/data_reads`,
      ],
    },
    operands = narrow
      ? {
          width_bits: 8 as const,
          left: [owner.values.source(left[0]!)] as [GameplayValueByte],
          right: [owner.values.source(right[0]!)] as [GameplayValueByte],
          before: [before(false)] as [GameplayValueByteFact],
          operand: [operand(0)] as [GameplayValueByteFact],
          result: [result(false)] as [GameplayValueByteFact],
        }
      : {
          width_bits: 16 as const,
          left: [
            owner.values.source(left[0]!),
            owner.values.source(left[1]!),
          ] as [GameplayValueByte, GameplayValueByte],
          right: [
            owner.values.source(right[0]!),
            owner.values.source(right[1]!),
          ] as [GameplayValueByte, GameplayValueByte],
          before: [before(false), before(true)] as [
            GameplayValueByteFact,
            GameplayValueByteFact,
          ],
          operand: [operand(0), operand(1)] as [
            GameplayValueByteFact,
            GameplayValueByteFact,
          ],
          result: [result(false), result(true)] as [
            GameplayValueByteFact,
            GameplayValueByteFact,
          ],
        };
  const node: GameplayValueNode =
    operator === "ADC" || operator === "SBC"
      ? {
          ...common,
          ...operands,
          kind: "arithmetic",
          operator,
          carry_in: state.instruction.context_before.c,
          decimal_mode: state.facts.decimal_mode,
          model: "snes-65c816",
          flags_after: arithmeticFlags(state),
        }
      : {
          ...common,
          ...operands,
          kind: "logical",
          operator,
          flags_after: snesGameplayResultFlags(state),
        };
  return owner.values.operation(state, node);
}

/** Scalar results remain original native facts; only dependency edges are constructed here. */
export function snesGameplayOperationPlan(
  query: RegisterRequest,
  refs: readonly string[],
  config: { operation: Operation; narrow: boolean },
  owner: Owner,
): Plan {
  const { operation, narrow } = config;
  const state = query.state,
    count = narrow ? 1 : 2,
    immediate = state.instruction.addressing_mode === "immediate-m",
    high = query.field === "a_high",
    dependencies: Request[] = [{ ...query, field: "a_low", after: false }];
  if (!narrow) dependencies.push({ ...query, field: "a_high", after: false });
  if (!immediate && state.data_reads.length === count)
    for (let index = 0; index < count; index++)
      dependencies.push({ kind: "read", state, index });
  return {
    dependencies,
    build(values) {
      owner.allocation?.reserve(4096, "snes-input-operation-plan-output");
      const left = values.slice(0, count),
        right: Byte[] = [];
      for (let index = 0; index < count; index++) {
        const selected = state.instruction.source_bytes[index + 1];
        right.push(
          immediate && selected !== undefined
            ? owner.constant(
                state,
                selected.value,
                `${stateRef(state.index)}/instruction/source_bytes/${index + 1}`,
              )
            : (values[count + index] ?? {
                ...owner.opaque(
                  `${stateRef(state.index)}:operand:${index}`,
                  `${stateRef(state.index)}/data_reads`,
                ),
                value_source: owner.values.missing(state, index),
              }),
        );
      }
      const root = operationValue(
          state,
          { operator: operation, narrow, left, right },
          owner,
        ),
        value_source = high ? { ...root, byte_position: 1 as const } : root;
      if (operation === "ADC" || operation === "SBC")
        return {
          ...owner.opaque(
            `register:${state.index}:${query.field}:after`,
            stateRef(state.index),
          ),
          value_source,
        };
      const lhs = left[high ? 1 : 0]!,
        rhs = right[high ? 1 : 0]!,
        legacy = immediate && operation === "AND";
      owner.allocation?.reserve(128 + 8 * 320, "snes-input-logical-byte");
      return {
        value_source,
        proof: proof(owner.allocation, refs, lhs.proof, rhs.proof),
        bits: lhs.bits.map((bit, index) => {
          const rightBit = rhs.bits[index]!,
            expression = owner.expressions.operation(
              operation,
              bit.expression,
              rightBit.expression,
            );
          return {
            expression,
            transformed: bit.transformed || rightBit.transformed || !legacy,
            proof: proof(owner.allocation, refs, bit.proof, rightBit.proof),
            copy:
              legacy &&
              !owner.expressions.isZero(expression) &&
              bit.copy !== null
                ? { read: null, parent: bit.copy, local: true }
                : null,
          };
        }),
      };
    },
  };
}
