import type { NesCodePath } from "../nesCodeTrace.js";
import { decodeNes6502Opcode } from "../nes6502Opcodes.js";
import type { GameplayCondition } from "./cartridgeGameplay.js";

export type NesTraceGameplayInstruction = NesCodePath["instructions"][number];
export function nesTraceGameplayComparisonOperation(mnemonic: string) {
  switch (mnemonic) {
    case "CMP":
      return { operator: mnemonic, register: "a" } as const;
    case "CPX":
      return { operator: mnemonic, register: "x" } as const;
    case "CPY":
      return { operator: mnemonic, register: "y" } as const;
    default:
      return undefined;
  }
}
export const nesTraceGameplayBranches: Readonly<
  Partial<Record<string, readonly [GameplayCondition["flag"], boolean]>>
> = {
  BCC: ["c", false],
  BCS: ["c", true],
  BEQ: ["z", true],
  BNE: ["z", false],
  BMI: ["n", true],
  BPL: ["n", false],
  BVS: ["v", true],
  BVC: ["v", false],
};

/** One native encoding boundary qualifies register, flag and legacy subject owners. */
export function nesTraceGameplayOpcode(
  instruction: NesTraceGameplayInstruction,
) {
  const opcode = decodeNes6502Opcode(
    Number.parseInt(instruction.bytes_hex.slice(0, 2), 16),
  );
  return opcode?.mnemonic === instruction.mnemonic &&
    opcode.mode === instruction.addressing_mode &&
    instruction.bytes_hex.length === opcode.length * 2 &&
    /^[0-9a-f]+$/u.test(instruction.bytes_hex)
    ? opcode
    : undefined;
}
