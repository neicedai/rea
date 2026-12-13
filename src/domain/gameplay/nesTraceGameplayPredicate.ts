import type { GameplayCondition } from "./cartridgeGameplay.js";
import type { GameplayPredicate } from "./gameplayPredicate.js";
import type { NesTraceGameplayInstruction as Instruction } from "./nesTraceGameplayInstruction.js";
type Flag = GameplayCondition["flag"];
type Owner = { kind: "result" | "compare"; operand: number | null };

const hex = (value: number) =>
  `$${value.toString(16).toUpperCase().padStart(2, "0")}`;

function comparisonOperand(
  instruction: Instruction,
): Extract<GameplayPredicate, { kind: "comparison" }>["operand"] {
  if (instruction.addressing_mode === "imm")
    return {
      origin: "immediate",
      known_mask: 255,
      value: Number.parseInt(instruction.bytes_hex.slice(2, 4), 16),
    };
  const read = instruction.data_reads.at(-1);
  if (read === undefined) return null;
  if (read.value !== null)
    return { origin: "evaluated-operand", known_mask: 255, value: read.value };
  return "known_bits" in read
    ? {
        origin: "evaluated-operand",
        known_mask: read.known_bits.mask,
        value: read.known_bits.value,
      }
    : null;
}

export function nesTraceGameplayPredicate(
  owner: Owner,
  instruction: Instruction,
  flag: Flag,
  value: boolean,
): GameplayPredicate | null {
  if (flag === "v") return null;
  if (owner.kind === "compare") {
    const operand = comparisonOperand(instruction);
    return flag === "n"
      ? {
          kind: "wrapped-subtraction-sign",
          width_bits: 8,
          operand,
          is_set: value,
        }
      : {
          kind: "comparison",
          width_bits: 8,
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
  if (flag === "c") return null;
  const mask =
    instruction.mnemonic === "AND" && instruction.addressing_mode === "imm"
      ? Number.parseInt(instruction.bytes_hex.slice(2, 4), 16)
      : null;
  if (flag === "z") {
    const zero = {
      kind: "zero-test",
      width_bits: 8,
      operation_width_bits: 8,
      equals_zero: value,
    } as const;
    return mask === null
      ? { ...zero, expression: "result", mask: null }
      : { ...zero, expression: "masked-value", mask };
  }
  return {
    kind: "bit-test",
    width_bits: 8,
    expression: "result",
    bit_index: 7,
    is_set: value,
  };
}
export function nesTraceGameplaySummary(
  owner: Owner,
  instruction: Instruction,
  flag: Flag,
  value: boolean,
): string {
  if (owner.kind === "compare") {
    const operand =
      owner.operand === null
        ? "the original operand (unknown)"
        : hex(owner.operand);
    return flag === "c"
      ? `Compared byte ${value ? ">=" : "<"} ${operand} (unsigned)`
      : flag === "z"
        ? `Compared byte ${value ? "==" : "!="} ${operand}`
        : `Bit 7 of (compared byte - ${operand}) modulo 256 is ${value ? "set" : "clear"}`;
  }
  const label =
    instruction.mnemonic === "AND" && instruction.addressing_mode === "imm"
      ? `AND #${hex(Number.parseInt(instruction.bytes_hex.slice(2, 4), 16))} result`
      : `${instruction.mnemonic} result`;
  return flag === "z"
    ? `${label} ${value ? "equals zero" : "is nonzero"}`
    : `${label} bit 7 is ${value ? "set" : "clear"}`;
}
