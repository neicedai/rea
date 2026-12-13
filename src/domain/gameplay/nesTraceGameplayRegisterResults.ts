import type { GameplayAllocation } from "./gameplayAllocation.js";
import type {
  GameplayValueByteFact,
  GameplayValueRegisterResult,
} from "./gameplayValueProvenance.js";
import type { NesTraceGameplayLocalValue } from "./nesTraceGameplayValueProvenance.js";
import {
  nesTraceGameplayOpcode,
  type NesTraceGameplayInstruction as Instruction,
} from "./nesTraceGameplayInstruction.js";

type Register = "a" | "x" | "y" | "sp";
type Operator = "LDA" | "LDX" | "LDY" | "TAX" | "TAY" | "TXA" | "TYA" | "TSX";
const targets = new Map<Operator, "a" | "x" | "y">([
  ["LDA", "a"],
  ["LDX", "x"],
  ["LDY", "y"],
  ["TAX", "x"],
  ["TAY", "y"],
  ["TXA", "a"],
  ["TYA", "a"],
  ["TSX", "x"],
]);

export function nesTraceGameplayRegisterFact(
  cpu: Instruction["cpu_after"] | undefined,
  register: Register,
): GameplayValueByteFact {
  const bits =
    cpu !== undefined && "register_bits" in cpu
      ? cpu.register_bits[register]
      : undefined;
  return {
    value: cpu?.[register] ?? null,
    bits:
      bits === undefined ? null : { known_mask: bits.mask, value: bits.value },
  };
}

function resultTarget(instruction: Instruction) {
  const opcode = nesTraceGameplayOpcode(instruction),
    register = targets.get(instruction.mnemonic as Operator);
  if (
    opcode?.encoding !== "official" ||
    instruction.encoding !== "official" ||
    register === undefined ||
    instruction.writes.length !== 0
  )
    return undefined;
  const load = instruction.mnemonic.startsWith("LD"),
    reads = load
      ? opcode.mode === "imm"
        ? 0
        : opcode.mode === "izx" || opcode.mode === "izy"
          ? 3
          : 1
      : 0;
  return instruction.data_reads.length === reads &&
    (load || opcode.mode === "imp")
    ? register
    : undefined;
}

/** A native load/transfer owns flags and an immutable value snapshot, not an update node. */
export function captureNesTraceGameplayRegisterResult(
  instruction: Instruction,
  values: Readonly<Partial<Record<Register, NesTraceGameplayLocalValue>>>,
  allocation?: GameplayAllocation,
): GameplayValueRegisterResult | undefined {
  const register = resultTarget(instruction);
  if (register === undefined) return undefined;
  allocation?.reserve(3072, "nes-value-register-result-facts");
  const reference = `/code_trace/instructions/${instruction.index}`,
    source = values[register],
    native = (flag: "z" | "n") => ({
      value: instruction.cpu_after[flag],
      source_ref: `${reference}/cpu_after/${flag}`,
    });
  return {
    id: `nes-register-result:${instruction.index}`,
    point_id: `nes-trace:${instruction.index}`,
    model: "nes-2a03",
    operator: instruction.mnemonic as Operator,
    register,
    width_bits: 8,
    sources: [source?.local_continuity === true ? source.source : null],
    result: [nesTraceGameplayRegisterFact(instruction.cpu_after, register)],
    flags_after: { z: native("z"), n: native("n") },
    source_refs: [
      reference,
      `${reference}/bytes_hex`,
      `${reference}/cpu_after`,
      `${reference}/cpu_after/${register}`,
      `${reference}/cpu_after/z`,
      `${reference}/cpu_after/n`,
      `${reference}/data_reads`,
    ],
  };
}
