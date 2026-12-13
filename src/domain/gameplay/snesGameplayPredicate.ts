import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import type { SnesFlowFacts } from "../snesControlFlow.js";
import type { GameplayCondition } from "./cartridgeGameplay.js";

type Decoded = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
type Compare = NonNullable<SnesFlowFacts["condition_compare"]>;
type Value = NonNullable<SnesFlowFacts["condition_value"]>;
type Flag = GameplayCondition["flag"];

export function snesGameplayComparePredicate(
  compared: Pick<Compare, "width" | "operand">,
  producer: Decoded,
  flag: Flag,
  value: boolean,
): GameplayCondition["predicate"] {
  const width_bits = compared.width ? 8 : 16,
    full = compared.width ? 255 : 65535,
    known_mask = compared.operand.known_mask & full,
    operand =
      known_mask === 0
        ? null
        : {
            origin: producer.instruction.addressing_mode.startsWith("immediate")
              ? ("immediate" as const)
              : ("evaluated-operand" as const),
            known_mask,
            value: compared.operand.value & known_mask,
          };
  if (flag === "n")
    return {
      kind: "wrapped-subtraction-sign",
      width_bits,
      operand,
      is_set: value,
    };
  if (flag !== "c" && flag !== "z") return null;
  return {
    kind: "comparison",
    width_bits,
    operator:
      flag === "c"
        ? value
          ? "unsigned-ge"
          : "unsigned-lt"
        : value
          ? "eq"
          : "ne",
    operand,
  };
}

export function snesGameplayValuePredicate(query: {
  relation: { width: boolean; operation_width?: 8 };
  zero: Value["zero"];
  flag: "n" | "z";
  value: boolean;
  result_mask?: number | undefined;
}): GameplayCondition["predicate"] {
  const { relation, zero, flag, value } = query,
    width_bits = relation.width ? 8 : 16;
  if (flag === "n")
    return {
      kind: "bit-test",
      width_bits,
      expression: "result",
      bit_index: relation.width ? 7 : 15,
      is_set: value,
    };
  if (zero === null) return null;
  if (!("kind" in zero) && query.result_mask !== undefined)
    return {
      kind: "zero-test",
      width_bits,
      operation_width_bits: relation.operation_width ?? width_bits,
      equals_zero: value,
      expression: "masked-result",
      mask: query.result_mask,
    };
  const full = relation.width ? 255 : 65535;
  if (
    "kind" in zero &&
    zero.kind === "bit-test" &&
    (zero.known_mask & full) === full
  )
    return {
      kind: "zero-test",
      width_bits,
      operation_width_bits: relation.operation_width ?? width_bits,
      equals_zero: value,
      expression: "masked-value",
      mask: zero.value & full,
    };
  return {
    kind: "zero-test",
    width_bits,
    operation_width_bits: relation.operation_width ?? width_bits,
    equals_zero: value,
    expression: "kind" in zero ? "retained-expression" : "result",
    mask: null,
  };
}
