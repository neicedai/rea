import type { GameplayBooleanFunctions } from "./gameplayBooleanFunctions.js";
import type { GameplayValueFlagOperation } from "./gameplayValueProvenance.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

export type GameplaySensitivityAssumption = {
  operation: GameplayValueFlagOperation;
  parameter: "carry_in" | "decimal_mode" | "model";
  value: boolean | "nes-2a03" | "snes-65c816";
};
type Bits = readonly number[];
export type GameplaySensitivityArithmeticContext = {
  functions: GameplayBooleanFunctions;
  allocation: GameplayAllocation | undefined;
  opaque: (
    reason: "unknown-carry" | "unknown-decimal-mode" | "unsupported-operation",
    width: number,
  ) => number[];
  assumptions: GameplaySensitivityAssumption[];
};
type Context = GameplaySensitivityArithmeticContext;
export type GameplaySensitivityOperands = {
  left: Bits;
  right: Bits;
  inputs: Bits;
};
export type GameplaySensitivityOperationFacts = {
  result: number[];
  c: number | null;
  v: number | null;
  reason?: "unknown-decimal-mode" | "incomplete-word-source";
};
const constant = (value: number, width: number) =>
  Array.from({ length: width }, (_, bit) => (value >>> bit) & 1);

export function gameplaySensitivityEqual(
  left: Bits,
  right: Bits,
  f: GameplayBooleanFunctions,
) {
  let equal = 1;
  for (let bit = 0; bit < left.length; bit++)
    equal = f.and(equal, f.not(f.xor(left[bit]!, right[bit]!)));
  return equal;
}
export function gameplaySensitivityLess(
  left: Bits,
  right: Bits,
  f: GameplayBooleanFunctions,
) {
  let less = 0;
  for (let bit = 0; bit < left.length; bit++) {
    const a = left[bit]!,
      b = right[bit]!;
    less = f.or(f.and(f.not(a), b), f.and(f.not(f.xor(a, b)), less));
  }
  return less;
}

export function gameplaySensitivityAdd(
  left: Bits,
  right: Bits,
  carry: number,
  f: GameplayBooleanFunctions,
): GameplaySensitivityOperationFacts {
  const result: number[] = [];
  let overflow = 0;
  for (let bit = 0; bit < left.length; bit++) {
    const a = left[bit]!,
      b = right[bit]!,
      different = f.xor(a, b);
    result.push(f.xor(different, carry));
    const next = f.or(f.and(a, b), f.and(different, carry));
    if (bit === left.length - 1) overflow = f.xor(carry, next);
    carry = next;
  }
  return { result, c: carry, v: overflow };
}
function choose(
  test: number,
  yes: number,
  no: number,
  f: GameplayBooleanFunctions,
) {
  return f.or(f.and(test, yes), f.and(f.not(test), no));
}

/** WDC digit rule also accepts A-F digits; adjustment precedes nibble extraction. */
function decimal(
  left: Bits,
  right: Bits,
  operation: { carry: number; subtract: boolean },
  f: GameplayBooleanFunctions,
): GameplaySensitivityOperationFacts {
  let { carry } = operation;
  const { subtract } = operation;
  const result: number[] = [];
  let overflow = 0;
  for (let digit = 0; digit < left.length; digit += 4) {
    const a = [...left.slice(digit, digit + 4), 0],
      b = [
        ...right
          .slice(digit, digit + 4)
          .map((bit) => (subtract ? f.not(bit) : bit)),
        0,
      ],
      raw = gameplaySensitivityAdd(a, b, carry, f),
      correction = subtract
        ? f.not(raw.result[4]!)
        : gameplaySensitivityLess(constant(9, 5), raw.result, f),
      adjusted = gameplaySensitivityAdd(
        raw.result.slice(0, 4),
        constant(subtract ? 10 : 6, 4),
        0,
        f,
      );
    for (let bit = 0; bit < 4; bit++)
      result.push(
        choose(correction, adjusted.result[bit]!, raw.result[bit]!, f),
      );
    if (digit === left.length - 4)
      overflow = f.and(
        f.not(f.xor(a[3]!, b[3]!)),
        f.xor(a[3]!, raw.result[3]!),
      );
    carry = subtract ? raw.result[4]! : correction;
  }
  return { result, c: carry, v: overflow };
}

function assumption(
  source: GameplayValueFlagOperation,
  parameter: GameplaySensitivityAssumption["parameter"],
  value: GameplaySensitivityAssumption["value"],
  context: Context,
) {
  context.allocation?.reserve(128, "sensitivity-assumption");
  context.assumptions.push({ operation: source, parameter, value });
}
function carry(
  source: Extract<GameplayValueFlagOperation, { kind: "arithmetic" | "unary" }>,
  context: Context,
) {
  if (source.carry_in === null) return context.opaque("unknown-carry", 1)[0]!;
  assumption(source, "carry_in", source.carry_in, context);
  return Number(source.carry_in);
}

/** One unary circuit serves original register and physical-memory producers. */
export function gameplaySensitivityUnary(
  operator: Extract<GameplayValueFlagOperation, { kind: "unary" }>["operator"],
  values: Bits,
  incoming: number,
  f: GameplayBooleanFunctions,
): GameplaySensitivityOperationFacts {
  const width = values.length;
  switch (operator) {
    case "ASL":
      return {
        result: [0, ...values.slice(0, width - 1)],
        c: values[width - 1]!,
        v: null,
      };
    case "LSR":
      return { result: [...values.slice(1), 0], c: values[0]!, v: null };
    case "ROL":
      return {
        result: [incoming, ...values.slice(0, width - 1)],
        c: values[width - 1]!,
        v: null,
      };
    case "ROR":
      return { result: [...values.slice(1), incoming], c: values[0]!, v: null };
    case "INC":
    case "INX":
    case "INY":
      return {
        result: gameplaySensitivityAdd(values, constant(1, width), 0, f).result,
        c: null,
        v: null,
      };
    case "DEC":
    case "DEX":
    case "DEY":
      return {
        result: gameplaySensitivityAdd(
          values,
          constant(2 ** width - 1, width),
          0,
          f,
        ).result,
        c: null,
        v: null,
      };
  }
}

/** Numeric results and written flags share the original fixed-width circuit. */
export function gameplaySensitivityOperationFacts(
  source: GameplayValueFlagOperation,
  operands: GameplaySensitivityOperands,
  context: Context,
): GameplaySensitivityOperationFacts {
  const { functions: f } = context,
    width = source.width_bits;
  context.allocation?.reserve(512 + width * 256, "sensitivity-operation");
  if (source.kind === "logical")
    return {
      result: operands.left.map((a, bit) => {
        const b = operands.right[bit]!;
        return source.operator === "AND"
          ? f.and(a, b)
          : source.operator === "ORA"
            ? f.or(a, b)
            : f.xor(a, b);
      }),
      c: null,
      v: null,
    };
  assumption(source, "model", source.model, context);
  if (source.kind === "arithmetic") {
    const incoming = carry(source, context),
      subtract = source.operator === "SBC";
    if (source.model === "snes-65c816") {
      if (source.decimal_mode === null)
        return {
          result: context.opaque("unknown-decimal-mode", width),
          c: null,
          v: null,
          reason: "unknown-decimal-mode",
        };
      assumption(source, "decimal_mode", source.decimal_mode, context);
      if (source.decimal_mode)
        return decimal(
          operands.left,
          operands.right,
          { carry: incoming, subtract },
          f,
        );
    }
    return gameplaySensitivityAdd(
      operands.left,
      subtract ? operands.right.map((bit) => f.not(bit)) : operands.right,
      incoming,
      f,
    );
  }
  return gameplaySensitivityUnary(
    source.operator,
    operands.inputs,
    source.operator === "ROL" || source.operator === "ROR"
      ? carry(source, context)
      : 0,
    f,
  );
}
