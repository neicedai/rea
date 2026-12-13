import type { SnesInstruction } from "./snesCpu.js";

const indexOperands = new Set(["LDX", "LDY", "STX", "STY", "CPX", "CPY"]);
const registerWidths = new Map<string, "m" | "x">([
  ["TXA", "m"],
  ["TYA", "m"],
  ...[
    "TAX",
    "TAY",
    "TXY",
    "TYX",
    "TSX",
    "INX",
    "DEX",
    "INY",
    "DEY",
    "MVN",
    "MVP",
  ].map((mnemonic) => [mnemonic, "x"] as const),
]);
const loads = new Set(["LDA", "LDX", "LDY"]);
const stores = new Set(["STA", "STX", "STY", "STZ"]);
const modifiers = new Set([
  "ASL",
  "LSR",
  "ROL",
  "ROR",
  "INC",
  "DEC",
  "TSB",
  "TRB",
]);
const aluReads = new Set([
  "ADC",
  "SBC",
  "AND",
  "ORA",
  "EOR",
  "CMP",
  "CPX",
  "CPY",
  "BIT",
]);

/** One ISA classification owns scalar operand reads/writes and their width dependency. */
export const snesDataOperation = (
  instruction: Pick<SnesInstruction, "mnemonic" | "addressing_mode">,
) => {
  const { mnemonic, addressing_mode: mode } = instruction,
    modifier = modifiers.has(mnemonic),
    modify = modifier && mode !== "accumulator",
    accumulator_modify = modifier && mode === "accumulator",
    load = loads.has(mnemonic),
    read = load || aluReads.has(mnemonic) || modify,
    write = stores.has(mnemonic) || modify;
  return {
    arithmetic: mnemonic === "ADC" || mnemonic === "SBC",
    carry_input: ["ADC", "SBC", "ROL", "ROR"].includes(mnemonic),
    load,
    read,
    write,
    modify,
    accumulator_modify,
    alu: modifier || aluReads.has(mnemonic),
    memory: (read && !mode.startsWith("immediate")) || write,
  };
};

/** Scalar data operands select X for index loads/stores/comparisons, otherwise M. */
export const snesDataOperandWidth = (
  instruction: Pick<SnesInstruction, "mnemonic" | "context_before">,
): { flag: "m" | "x"; width: boolean | null } => {
  const flag = indexOperands.has(instruction.mnemonic) ? "x" : "m";
  return { flag, width: instruction.context_before[flag] };
};

/** Qualify destination or block-index width before any register, flag or bus effect. */
export const snesDataWidthCondition = (
  instruction: SnesInstruction,
):
  | { flag: "m" | "x"; cause: "operand-width" }
  | { flag: "m"; cause: "accumulator-width" }
  | { flag: "m" | "x"; cause: "register-width" }
  | null => {
  const registerFlag = registerWidths.get(instruction.mnemonic);
  if (
    registerFlag !== undefined &&
    instruction.context_before[registerFlag] === null
  )
    return { flag: registerFlag, cause: "register-width" };
  const operation = snesDataOperation(instruction);
  const { flag, width } = snesDataOperandWidth(instruction);
  if (width !== null) return null;
  if (operation.memory) return { flag, cause: "operand-width" };
  return operation.accumulator_modify
    ? { flag: "m", cause: "accumulator-width" }
    : null;
};
