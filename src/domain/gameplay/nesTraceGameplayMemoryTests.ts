import type { GameplayValueBuilder } from "./gameplayValueBuilder.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type {
  GameplayMemoryRegisterOperand,
  GameplayValueMemoryTest,
  GameplayValueByte,
} from "./gameplayValueProvenance.js";
import {
  nesTraceGameplayOpcode,
  type NesTraceGameplayInstruction as Instruction,
} from "./nesTraceGameplayInstruction.js";
import { nesTraceGameplayRegisterFact } from "./nesTraceGameplayRegisterResults.js";
import { captureNesTraceGameplayBitZeroInput } from "./nesTraceGameplayBitFlags.js";
import type { NesGameplayByte } from "./nesTraceGameplayBitValue.js";
import type { GameplayConditionSubject } from "./cartridgeGameplay.js";

export type NesTraceGameplayMemoryTest = {
  test: GameplayValueMemoryTest;
  operand: GameplayMemoryRegisterOperand;
};

/** Capture the consumed byte before advancement, without borrowing the legacy Boolean channel. */
function captureNesTraceGameplayMemoryTest(
  instruction: Instruction,
  local: { source: GameplayValueByte; local_continuity: boolean } | undefined,
  builder: GameplayValueBuilder,
  allocation?: GameplayAllocation,
): NesTraceGameplayMemoryTest | undefined {
  const opcode = nesTraceGameplayOpcode(instruction);
  if (
    opcode?.mnemonic !== "BIT" ||
    (opcode.mode !== "zp" && opcode.mode !== "abs") ||
    instruction.data_reads.length !== 1 ||
    instruction.writes.length !== 0
  )
    return undefined;
  allocation?.reserve(4096, "nes-memory-test-capture");
  const ref = `/code_trace/instructions/${instruction.index}`,
    point_id = `nes-trace:${instruction.index}`,
    source_refs = [ref, `${ref}/prg_view`, `${ref}/cpu_after`],
    common = {
      id: `nes-value:${instruction.index}:before-memory-test:a`,
      point_id,
      width_bits: 8 as const,
      source_refs,
    },
    source = builder.add(
      local?.local_continuity === true
        ? { ...common, kind: "transport", source: local.source }
        : {
            ...common,
            kind: "unknown",
            value: nesTraceGameplayRegisterFact(instruction.cpu_after, "a"),
          },
    ),
    z = { value: instruction.cpu_after.z, source_ref: `${ref}/cpu_after/z` };
  return {
    operand: {
      point_id,
      register: "a",
      width_bits: 8,
      sources: [source],
      source_refs,
    },
    test: {
      id: `nes-memory-test:${instruction.index}`,
      point_id,
      width_bits: 8,
      operator: "BIT",
      operand_reads: [{ read_ref: `${ref}/data_reads/0`, byte_position: 0 }],
      flags_after: { z },
      source_refs: [...source_refs, z.source_ref, `${ref}/data_reads/0`],
    },
  };
}
/** Keep the legacy Boolean capture first; the new numeric proof never feeds back into it. */
export function captureNesTraceGameplayBitInputs(
  instruction: Instruction,
  input: {
    a: NesGameplayByte | null;
    local: { source: GameplayValueByte; local_continuity: boolean } | undefined;
    subjects: readonly GameplayConditionSubject[];
    operand: () => NesGameplayByte;
  },
  builder: GameplayValueBuilder,
  allocation?: GameplayAllocation,
) {
  if (instruction.mnemonic !== "BIT") return undefined;
  allocation?.reserve(128, "nes-bit-input-capture");
  const active = input.local?.local_continuity === true;
  return {
    zero: captureNesTraceGameplayBitZeroInput(
      {
        instruction,
        a: active ? input.a : null,
        subjects: active ? input.subjects : [],
        operand: input.operand,
      },
      allocation,
    ),
    memory_test: captureNesTraceGameplayMemoryTest(
      instruction,
      input.local,
      builder,
      allocation,
    ),
  };
}
