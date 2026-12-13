import type { SnesInstruction } from "./snesCpu.js";
import { snesDataOperation } from "./snesOperandWidth.js";

const registerNzWriters = new Set([
  "TAX",
  "TAY",
  "TXY",
  "TYX",
  "TXA",
  "TYA",
  "TSX",
  "TSC",
  "TCD",
  "TDC",
  "XBA",
  "INX",
  "DEX",
  "INY",
  "DEY",
  "PLA",
  "PLX",
  "PLY",
  "PLB",
  "PLD",
]);
const preserved = new Set([
  "BRK",
  "COP",
  "PHP",
  "PHD",
  "TCS",
  "WDM",
  "MVP",
  "PHA",
  "PHK",
  "JMP",
  "MVN",
  "CLI",
  "PHY",
  "JML",
  "RTS",
  "PER",
  "RTL",
  "SEI",
  "BRA",
  "PHB",
  "TXS",
  "BPL",
  "BMI",
  "BVC",
  "BVS",
  "BCC",
  "BCS",
  "BNE",
  "BEQ",
  "BRL",
  "JSR",
  "JSL",
  "PEI",
  "CLD",
  "PHX",
  "STP",
  "PEA",
  "SED",
  "NOP",
  "WAI",
]);

function immediateStatusMask(instruction: SnesInstruction): number | null {
  const operand = instruction.source_bytes[1]?.value;
  return operand === undefined ||
    !Number.isInteger(operand) ||
    operand < 0 ||
    operand > 255
    ? null
    : (operand & 3) | ((operand & 128) >>> 5) | ((operand & 64) >>> 3);
}

/** Architectural writes to C=1, Z=2, N=4, V=8, regardless of old/new values.
 * This classifies authenticated instructions, not continuity across stack/control
 * boundaries. Unknown instructions or missing status operands return null.
 */
export function snesWrittenConditionMask(
  instruction: SnesInstruction,
): number | null {
  const { mnemonic, addressing_mode } = instruction;
  if (mnemonic === "REP" || mnemonic === "SEP")
    return immediateStatusMask(instruction);
  if (["PLP", "RTI", "ADC", "SBC"].includes(mnemonic)) return 15;
  if (["CLC", "SEC", "XCE"].includes(mnemonic)) return 1;
  if (mnemonic === "CLV") return 8;
  if (mnemonic === "BIT") return addressing_mode === "immediate-m" ? 2 : 14;
  if (mnemonic === "TSB" || mnemonic === "TRB") return 2;
  if (["CMP", "CPX", "CPY"].includes(mnemonic)) return 7;
  const operation = snesDataOperation(instruction);
  if (operation.modify || operation.accumulator_modify)
    return mnemonic === "INC" || mnemonic === "DEC" ? 6 : 7;
  if (operation.load || operation.alu || registerNzWriters.has(mnemonic))
    return 6;
  return operation.write || preserved.has(mnemonic) ? 0 : null;
}
