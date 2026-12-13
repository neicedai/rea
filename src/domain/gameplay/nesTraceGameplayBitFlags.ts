import type {
  GameplayCondition,
  GameplayConditionSubject,
} from "./cartridgeGameplay.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import {
  nesTraceGameplayOpcode,
  type NesTraceGameplayInstruction as Instruction,
} from "./nesTraceGameplayInstruction.js";
import type { NesTraceGameplayFlagConditionQuery } from "./nesTraceGameplayOperationFlags.js";
import {
  nesBitReferences,
  nesBitProof,
  type NesGameplayByte,
} from "./nesTraceGameplayBitValue.js";

export type NesTraceGameplayBitKnowledge = {
  possible_ones: number;
  constant_value: number | null;
};
export type NesTraceGameplayBitZeroInput = {
  a: NesTraceGameplayBitKnowledge & {
    subjects: readonly GameplayConditionSubject[];
    source_refs: readonly string[];
  };
  operand: NesTraceGameplayBitKnowledge & { source_refs: readonly string[] };
};
/** The existing Boolean owner reserves 0/1 for structural constants, not sampled values. */
export function nesTraceGameplayBitKnowledge(
  value: NesGameplayByte | null,
): NesTraceGameplayBitKnowledge {
  if (value === null) return { possible_ones: 255, constant_value: null };
  let possible_ones = 0,
    constant_value = 0,
    complete = true;
  for (const [position, bit] of value.bits.entries()) {
    if (!bit.expression_qualified) {
      possible_ones |= 1 << position;
      complete = false;
      continue;
    }
    if (bit.expression !== 0) possible_ones |= 1 << position;
    if (bit.expression === 1) constant_value |= 1 << position;
    else if (bit.expression !== 0) complete = false;
  }
  return { possible_ones, constant_value: complete ? constant_value : null };
}
export function captureNesTraceGameplayBitZeroInput(
  query: {
    instruction: Instruction;
    a: NesGameplayByte | null;
    subjects: readonly GameplayConditionSubject[];
    operand: () => NesGameplayByte;
  },
  allocation?: GameplayAllocation,
): NesTraceGameplayBitZeroInput | undefined {
  const { instruction, a } = query,
    read = instruction.data_reads[0];
  if (
    instruction.mnemonic !== "BIT" ||
    instruction.data_reads.length !== 1 ||
    read === undefined
  )
    return undefined;
  allocation?.reserve(2048, "nes-bit-zero-input");
  const operand = query.operand(),
    nativeA = `/code_trace/instructions/${instruction.index}/cpu_after`,
    aRefs = [
      `${nativeA}/a`,
      ...("register_bits" in instruction.cpu_after &&
      instruction.cpu_after.register_bits.a !== undefined
        ? [`${nativeA}/register_bits/a`]
        : []),
    ],
    operandKnowledge =
      read.file_offset !== null && read.value !== null
        ? { possible_ones: read.value, constant_value: read.value }
        : nesTraceGameplayBitKnowledge(operand);
  return {
    a: {
      ...nesTraceGameplayBitKnowledge(a),
      subjects: query.subjects,
      source_refs: nesBitReferences(allocation, nesBitProof(aRefs, a?.proof)),
    },
    operand: {
      ...operandKnowledge,
      source_refs: nesBitReferences(allocation, operand.proof),
    },
  };
}

export type NesTraceGameplayBitOwner = {
  kind: "bit-operand";
  producer: number;
  producer_ref: string;
  read_ref: string;
  read: Instruction["data_reads"][number];
  native: Record<
    "n" | "v" | "z",
    { value: boolean | null; source_ref: string }
  >;
  zero?: NesTraceGameplayBitZeroInput;
};

/** BIT copies N/V from its actual memory operand; it produces no register result. */
export function captureNesTraceGameplayBit(
  instruction: Instruction,
  allocation?: GameplayAllocation,
  zero?: NesTraceGameplayBitZeroInput,
): NesTraceGameplayBitOwner | undefined {
  const opcode = nesTraceGameplayOpcode(instruction),
    read = instruction.data_reads[0];
  if (
    opcode?.mnemonic !== "BIT" ||
    (opcode.mode !== "zp" && opcode.mode !== "abs") ||
    instruction.data_reads.length !== 1 ||
    read?.address == null ||
    instruction.writes.length !== 0
  )
    return undefined;
  allocation?.reserve(2048, "nes-bit-operand-flag-owner");
  const producer_ref = `/code_trace/instructions/${instruction.index}`;
  return {
    kind: "bit-operand",
    producer: instruction.index,
    producer_ref,
    read_ref: `${producer_ref}/data_reads/0`,
    read,
    ...(zero === undefined ? {} : { zero }),
    native: {
      z: {
        value: instruction.cpu_after.z,
        source_ref: `${producer_ref}/cpu_after/z`,
      },
      n: {
        value: instruction.cpu_after.n,
        source_ref: `${producer_ref}/cpu_after/n`,
      },
      v: {
        value: instruction.cpu_after.v,
        source_ref: `${producer_ref}/cpu_after/v`,
      },
    },
  };
}
function operandSubject(
  owner: NesTraceGameplayBitOwner,
  mask: number,
  allocation?: GameplayAllocation,
): GameplayConditionSubject[] {
  const address = owner.read.address;
  if (
    address === null ||
    (address >= 0x2000 && address !== 0x4016 && address !== 0x4017)
  )
    return [];
  allocation?.reserve(768, "nes-bit-operand-subject");
  const common = {
    access_ref: owner.read_ref,
    mask,
    role: "bit-operand" as const,
    byte_position: 0 as const,
    at_point_id: `nes-trace:${owner.producer}`,
    relation: "actual-read" as const,
    source_refs: gameplayReferences(
      allocation,
      "nes-bit-operand-subject-proof",
      [owner.producer_ref, owner.read_ref],
    ),
  };
  return [
    address < 0x2000
      ? {
          ...common,
          kind: "state-variable",
          space: "nes-ram",
          address: address & 0x7ff,
        }
      : { ...common, kind: "input-read" },
  ];
}
export function nesTraceGameplayBitCondition(
  owner: NesTraceGameplayBitOwner,
  query: NesTraceGameplayFlagConditionQuery,
  allocation?: GameplayAllocation,
): GameplayCondition | undefined {
  const { flag, value, outcome_basis, assumed } = query;
  if (flag === "z") return zeroCondition(owner, query, allocation);
  if (flag !== "n" && flag !== "v") return undefined;
  const bit_index = flag === "n" ? 7 : 6,
    native = owner.native[flag];
  return {
    flag,
    value,
    outcome_basis,
    predicate: {
      kind: "bit-test",
      width_bits: 8,
      expression: "operand",
      bit_index,
      is_set: value,
    },
    summary: `Original BIT operand bit ${bit_index} is ${value ? "set" : "clear"}; original native ${flag.toUpperCase()}=${native.value === null ? "unknown" : Number(native.value)}${assumed}`,
    producer_refs: [owner.producer_ref],
    predicate_refs: gameplayReferences(
      allocation,
      "nes-bit-operand-predicate-proof",
      query.predicate_refs,
      [owner.read_ref, native.source_ref],
    ),
    subjects: operandSubject(owner, 1 << bit_index, allocation),
  };
}

function zeroCondition(
  owner: NesTraceGameplayBitOwner,
  query: NesTraceGameplayFlagConditionQuery,
  allocation?: GameplayAllocation,
): GameplayCondition | undefined {
  const zero = owner.zero;
  if (zero === undefined) return undefined;
  allocation?.reserve(1536, "nes-bit-zero-condition");
  const active = zero.a.possible_ones & zero.operand.possible_ones,
    aConstant = zero.a.constant_value,
    bConstant = zero.operand.constant_value,
    expression =
      aConstant !== null
        ? "masked-operand"
        : bConstant !== null
          ? "masked-value"
          : "retained-expression",
    mask = aConstant ?? bConstant,
    proof = gameplayReferences(
      allocation,
      "nes-bit-zero-predicate-proof",
      query.predicate_refs,
      [owner.producer_ref, owner.read_ref, owner.native.z.source_ref],
      zero.a.source_refs,
      zero.operand.source_refs,
    );
  const subjects: GameplayConditionSubject[] = [];
  if (active !== 0) {
    allocation?.reserve(
      128 + (zero.a.subjects.length + 1) * 128,
      "nes-bit-zero-subjects",
    );
    const selected =
      aConstant !== null
        ? operandSubject(owner, active, allocation)
        : bConstant !== null
          ? zero.a.subjects
          : [...zero.a.subjects, ...operandSubject(owner, active, allocation)];
    for (const subject of selected) {
      const narrowed = (subject.mask ?? 255) & active;
      if (narrowed === 0) continue;
      allocation?.reserve(768, "nes-bit-zero-subject");
      subjects.push({
        ...subject,
        mask: narrowed === 255 ? null : narrowed,
        source_refs: gameplayReferences(
          allocation,
          "nes-bit-zero-subject-proof",
          subject.source_refs,
          proof,
        ),
      });
    }
  }
  return {
    flag: "z",
    value: query.value,
    outcome_basis: query.outcome_basis,
    predicate:
      expression === "retained-expression"
        ? {
            kind: "zero-test",
            width_bits: 8,
            operation_width_bits: 8,
            expression,
            mask: null,
            equals_zero: query.value,
          }
        : {
            kind: "zero-test",
            width_bits: 8,
            operation_width_bits: 8,
            expression,
            mask: mask!,
            equals_zero: query.value,
          },
    summary: `Original BIT tests the retained A AND operand expression; native Z=${owner.native.z.value === null ? "unknown" : Number(owner.native.z.value)}${query.assumed}`,
    producer_refs: [owner.producer_ref],
    predicate_refs: proof,
    subjects,
  };
}
