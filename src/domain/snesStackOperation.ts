import type { SnesInstruction } from "./snesCpu.js";

interface StackOperation {
  readonly count: 1 | 2 | 3 | null;
  readonly pull: boolean;
  /** Full-word movement between bus accesses, followed by emulation SP projection. */
  readonly native: boolean;
  readonly width_flag: "m" | "x" | null;
}
const variable: Readonly<Partial<Record<string, "m" | "x">>> = {
  PHA: "m",
  PLA: "m",
  PHX: "x",
  PLX: "x",
  PHY: "x",
  PLY: "x",
};
const fixed: Readonly<Partial<Record<string, StackOperation>>> = {
  PHP: { count: 1, pull: false, native: false, width_flag: null },
  PHB: { count: 1, pull: false, native: false, width_flag: null },
  PHK: { count: 1, pull: false, native: false, width_flag: null },
  PLP: { count: 1, pull: true, native: false, width_flag: null },
  PLB: { count: 1, pull: true, native: true, width_flag: null },
  PHD: { count: 2, pull: false, native: true, width_flag: null },
  PLD: { count: 2, pull: true, native: true, width_flag: null },
  PEA: { count: 2, pull: false, native: true, width_flag: null },
  PEI: { count: 2, pull: false, native: true, width_flag: null },
  PER: { count: 2, pull: false, native: true, width_flag: null },
  JSL: { count: 3, pull: false, native: true, width_flag: null },
  RTS: { count: 2, pull: true, native: false, width_flag: null },
  RTL: { count: 3, pull: true, native: true, width_flag: null },
};

/** One instruction-owned byte count and bus movement for mode qualification and actual saves/pulls. */
export const snesStackOperation = (
  instruction: SnesInstruction,
): StackOperation | null => {
  const flag = Object.hasOwn(variable, instruction.mnemonic)
    ? variable[instruction.mnemonic]
    : undefined;
  if (flag !== undefined) {
    const byte = instruction.context_before[flag];
    return {
      count: byte === null ? null : byte ? 1 : 2,
      pull: instruction.mnemonic.startsWith("PL"),
      native: false,
      width_flag: flag,
    };
  }
  if (instruction.mnemonic === "JSR")
    return {
      count: 2,
      pull: false,
      native: instruction.addressing_mode === "absolute-indexed-indirect",
      width_flag: null,
    };
  return Object.hasOwn(fixed, instruction.mnemonic)
    ? (fixed[instruction.mnemonic] ?? null)
    : null;
};
