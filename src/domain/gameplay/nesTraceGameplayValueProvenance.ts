import type { NesCodePath } from "../nesCodeTrace.js";
import type {
  GameplayStateChangeFact,
  GameplayConditionSubject,
  GameplayMemoryFlow,
} from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { GameplayValueBuilder } from "./gameplayValueBuilder.js";
import { NesTraceGameplayOperationFlags } from "./nesTraceGameplayOperationFlags.js";
import { captureNesTraceGameplayBitInputs } from "./nesTraceGameplayMemoryTests.js";
import {
  nesBitConstant,
  type NesGameplayByte,
} from "./nesTraceGameplayBitValue.js";
import { NesTraceGameplayComparison } from "./nesTraceGameplayComparison.js";
import { captureNesTraceGameplayAddressSelection } from "./nesTraceGameplayAddressSelection.js";
import { captureNesTraceGameplayIndirectAddressSelection } from "./nesTraceGameplayIndirectAddressSelection.js";
import { nesTraceGameplayRegisterFact as registerFact } from "./nesTraceGameplayRegisterResults.js";
import type { nesTraceGameplayComparisonOperation } from "./nesTraceGameplayInstruction.js";
import type { GameplayCondition } from "./cartridgeGameplay.js";
import type {
  GameplayValueByte,
  GameplayValueByteFact,
  GameplayValueNode,
} from "./gameplayValueProvenance.js";
import {
  nesTraceGameplayReadPurpose,
  nesTraceGameplayWritePurpose,
} from "./nesTraceGameplayMemoryFlow.js";

type Instruction = NesCodePath["instructions"][number];
type Register = "a" | "x" | "y" | "sp";
export type NesTraceGameplayLocalValue = {
  source: GameplayValueByte;
  local_continuity: boolean;
};
export function nesTraceGameplayLocalValue(
  source: GameplayValueByte,
  local_continuity: boolean,
  allocation?: GameplayAllocation,
): NesTraceGameplayLocalValue {
  allocation?.reserve(128, "nes-local-value-continuity");
  return { source, local_continuity };
}
export function nesTraceGameplayLocalSources(
  values: Partial<Record<Register, NesTraceGameplayLocalValue>>,
  allocation?: GameplayAllocation,
): Partial<Record<Register, GameplayValueByte>> {
  allocation?.reserve(256, "nes-local-value-inputs");
  const sources: Partial<Record<Register, GameplayValueByte>> = {};
  for (const register of ["a", "x", "y", "sp"] as const) {
    const value = values[register];
    if (value !== undefined) sources[register] = value.source;
  }
  return sources;
}
const ref = (index: number) => `/code_trace/instructions/${index}`;
function unaryOperation(instruction: Instruction):
  | {
      operator: Extract<GameplayValueNode, { kind: "unary" }>["operator"];
      register: "a" | "x" | "y";
    }
  | undefined {
  switch (instruction.mnemonic) {
    case "ASL":
    case "LSR":
    case "ROL":
    case "ROR":
      return instruction.addressing_mode === "acc"
        ? { operator: instruction.mnemonic, register: "a" }
        : undefined;
    case "INX":
    case "DEX":
      return instruction.addressing_mode === "imp"
        ? { operator: instruction.mnemonic, register: "x" }
        : undefined;
    case "INY":
    case "DEY":
      return instruction.addressing_mode === "imp"
        ? { operator: instruction.mnemonic, register: "y" }
        : undefined;
    default:
      return undefined;
  }
}
function readFact(
  read: Instruction["data_reads"][number],
): GameplayValueByteFact {
  return {
    value: read.value,
    bits:
      "known_bits" in read
        ? { known_mask: read.known_bits.mask, value: read.known_bits.value }
        : null,
  };
}
function operandFact(instruction: Instruction): GameplayValueByteFact {
  const selected = instruction.data_reads.filter(
    (_, index) => nesTraceGameplayReadPurpose(instruction, index) === "data",
  );
  return instruction.addressing_mode === "imm"
    ? {
        value: Number.parseInt(instruction.bytes_hex.slice(2, 4), 16),
        bits: null,
      }
    : selected.length === 1
      ? readFact(selected[0]!)
      : { value: null, bits: null };
}

/** Factories share nodes; the existing input owner alone advances or kills registers. */
export class NesTraceGameplayValueProvenance {
  private readonly builder: GameplayValueBuilder;
  private readonly flags: NesTraceGameplayOperationFlags;
  private readonly comparisons: NesTraceGameplayComparison;
  private previous: Instruction | undefined;
  constructor(
    private readonly allocation?: GameplayAllocation,
    private readonly pointerFlows?: ReadonlyMap<string, GameplayMemoryFlow>,
  ) {
    this.builder = new GameplayValueBuilder(
      "conditional-trace-register-value",
      allocation,
    );
    this.flags = new NesTraceGameplayOperationFlags(this.builder, allocation);
    this.comparisons = new NesTraceGameplayComparison(this.builder, allocation);
  }
  reset(): void {
    this.previous = undefined;
    this.flags.reset();
    this.comparisons.reset();
  }
  cutFlags(): void {
    this.flags.reset();
    this.comparisons.reset();
  }
  beginFlags(written: readonly GameplayCondition["flag"][]): void {
    this.flags.begin(written);
  }
  memoryEffect(
    instruction: Instruction,
    fact: GameplayStateChangeFact | undefined,
  ): void {
    this.flags.recordMemory(instruction, fact);
  }
  bitOperand(
    instruction: Instruction,
    input: {
      a: NesGameplayByte | null;
      local: NesTraceGameplayLocalValue | undefined;
      subjects: readonly GameplayConditionSubject[];
      operand: () => NesGameplayByte;
    },
  ): void {
    const captured = captureNesTraceGameplayBitInputs(
      instruction,
      input,
      this.builder,
      this.allocation,
    );
    if (captured !== undefined)
      this.flags.recordBit(instruction, captured.zero, captured.memory_test);
  }
  condition(
    instruction: Instruction,
    flag: GameplayCondition["flag"],
    comparisonProducer?: number,
  ) {
    if (comparisonProducer !== undefined)
      this.comparisons.condition(instruction, comparisonProducer, flag);
    const owner = this.flags.condition(instruction, flag);
    return owner?.kind === "memory-effect"
      ? {
          ...owner,
          memory_result: this.flags.memoryResult(owner, instruction, flag),
        }
      : owner;
  }
  completed(
    instruction: Instruction,
    values: Readonly<Partial<Record<Register, NesTraceGameplayLocalValue>>>,
  ): void {
    this.flags.recordRegisterResult(instruction, values);
    this.previous = instruction;
  }
  transportLocals(
    instruction: Instruction,
    values: Partial<Record<Register, NesTraceGameplayLocalValue>>,
  ) {
    for (const register of ["a", "x", "y", "sp"] as const) {
      const value = values[register];
      if (value !== undefined)
        values[register] = nesTraceGameplayLocalValue(
          this.transport(instruction, register, value.source),
          value.local_continuity,
          this.allocation,
        );
    }
    return values;
  }
  finish() {
    return this.builder.finish();
  }
  read(
    instruction: Instruction,
    index: number,
    values?: Readonly<Partial<Record<Register, NesTraceGameplayLocalValue>>>,
  ): GameplayValueByte {
    const read_ref = `${ref(instruction.index)}/data_reads/${index}`;
    const selection =
      captureNesTraceGameplayAddressSelection(
        instruction,
        index,
        values,
        this.allocation,
      ) ??
      captureNesTraceGameplayIndirectAddressSelection(
        instruction,
        index,
        values,
        { pointerFlows: this.pointerFlows, allocation: this.allocation },
      );
    if (selection !== undefined) this.builder.addressSelection(selection);
    return this.builder.add({
      id: `nes-value:${instruction.index}:read:${index}`,
      point_id: `nes-trace:${instruction.index}`,
      kind: "read",
      width_bits: 8,
      read_ref,
      source_refs: [ref(instruction.index), read_ref],
    });
  }
  constant(instruction: Instruction): GameplayValueByte {
    return this.builder.add({
      id: `nes-value:${instruction.index}:constant`,
      point_id: `nes-trace:${instruction.index}`,
      kind: "constant",
      width_bits: 8,
      value: Number.parseInt(instruction.bytes_hex.slice(2, 4), 16),
      source_refs: [ref(instruction.index)],
    });
  }
  immediate(instruction: Instruction) {
    return {
      ...nesBitConstant(
        Number.parseInt(instruction.bytes_hex.slice(2, 4), 16),
        ref(instruction.index),
      ),
      value_source: this.constant(instruction),
    };
  }
  transport(
    instruction: Instruction,
    register: Register,
    source: GameplayValueByte,
  ): GameplayValueByte {
    const reference = ref(instruction.index);
    return this.builder.add({
      id: `nes-value:${instruction.index}:transport:${register}`,
      point_id: `nes-trace:${instruction.index}`,
      kind: "transport",
      width_bits: 8,
      source,
      source_refs: [
        reference,
        `${reference}/cpu_after`,
        ...(instruction.branch_assumption === null
          ? []
          : [`${reference}/branch_assumption`]),
      ],
    });
  }
  private before(instruction: Instruction): Instruction | undefined {
    return this.previous?.index === instruction.index - 1 &&
      this.previous.next_address === instruction.address
      ? this.previous
      : undefined;
  }
  private unknown(
    instruction: Instruction,
    register: Register,
    after: boolean,
  ): GameplayValueByte {
    const owner = after ? instruction : this.before(instruction);
    return this.builder.add({
      id: `nes-value:${instruction.index}:${after ? "after" : "before"}-unknown:${register}`,
      point_id: `nes-trace:${instruction.index}`,
      kind: "unknown",
      width_bits: 8,
      value: registerFact(owner?.cpu_after, register),
      source_refs: [
        ref(instruction.index),
        ...(owner === undefined ? [] : [`${ref(owner.index)}/cpu_after`]),
      ],
    });
  }
  private unknownOperand(instruction: Instruction): GameplayValueByte {
    return this.builder.add({
      id: `nes-value:${instruction.index}:unknown-operand`,
      point_id: `nes-trace:${instruction.index}`,
      kind: "unknown",
      width_bits: 8,
      value: { value: null, bits: null },
      source_refs: [ref(instruction.index)],
    });
  }
  comparison(
    instruction: Instruction,
    selection: NonNullable<
      ReturnType<typeof nesTraceGameplayComparisonOperation>
    >,
    left: GameplayValueByte | undefined,
    right: GameplayValueByte | undefined,
  ): void {
    this.allocation?.reserve(2048, "nes-value-comparison-operands");
    const previous = this.before(instruction),
      reference = ref(instruction.index);
    this.comparisons.record(instruction, selection, {
      left: [left ?? this.unknown(instruction, selection.register, false)],
      right: [right ?? this.unknownOperand(instruction)],
      before: [registerFact(previous?.cpu_after, selection.register)],
      operand: [operandFact(instruction)],
      source_refs: [
        reference,
        `${reference}/cpu_after`,
        ...(previous === undefined ? [] : [`${ref(previous.index)}/cpu_after`]),
      ],
    });
  }
  operation(
    instruction: Instruction,
    left: GameplayValueByte | undefined,
    right: GameplayValueByte | undefined,
    arithmetic: boolean,
  ): GameplayValueByte {
    const previous = this.before(instruction),
      reference = ref(instruction.index),
      values = {
        id: `nes-value:${instruction.index}:operation`,
        point_id: `nes-trace:${instruction.index}`,
        width_bits: 8 as const,
        left: [left ?? this.unknown(instruction, "a", false)] as [
          GameplayValueByte,
        ],
        right: [right ?? this.unknownOperand(instruction)] as [
          GameplayValueByte,
        ],
        before: [registerFact(previous?.cpu_after, "a")] as [
          GameplayValueByteFact,
        ],
        operand: [operandFact(instruction)] as [GameplayValueByteFact],
        result: [registerFact(instruction.cpu_after, "a")] as [
          GameplayValueByteFact,
        ],
        source_refs: [
          reference,
          `${reference}/cpu_after`,
          ...(previous === undefined
            ? []
            : [`${ref(previous.index)}/cpu_after`]),
        ],
      };
    if (arithmetic) {
      const operator = instruction.mnemonic === "ADC" ? "ADC" : "SBC",
        operation: Extract<GameplayValueNode, { kind: "arithmetic" }> = {
          ...values,
          kind: "arithmetic",
          operator,
          carry_in: previous?.cpu_after.c ?? null,
          decimal_mode: previous?.cpu_after.d ?? null,
          model: "nes-2a03",
          flags_after: this.flags.after(instruction),
        },
        source = this.builder.add(operation);
      this.flags.record(instruction, source.node_id, operation);
      return source;
    }
    const operation: Extract<GameplayValueNode, { kind: "logical" }> = {
        ...values,
        kind: "logical",
        operator:
          instruction.mnemonic === "AND"
            ? "AND"
            : instruction.mnemonic === "ORA"
              ? "ORA"
              : "EOR",
        flags_after: this.flags.resultAfter(instruction),
      },
      source = this.builder.add(operation);
    this.flags.record(instruction, source.node_id, operation);
    return source;
  }
  unary(
    instruction: Instruction,
    sources: Partial<Record<Register, GameplayValueByte>>,
  ): { register: "a" | "x" | "y"; source: GameplayValueByte } | undefined {
    this.allocation?.reserve(128, "nes-value-unary-query");
    const selected = unaryOperation(instruction);
    if (selected === undefined) return undefined;
    const { operator, register } = selected;
    this.allocation?.reserve(4096, "nes-value-unary");
    const previous = this.before(instruction),
      reference = ref(instruction.index),
      operation: Extract<GameplayValueNode, { kind: "unary" }> = {
        id: `nes-value:${instruction.index}:unary`,
        point_id: `nes-trace:${instruction.index}`,
        kind: "unary",
        operator,
        register,
        model: "nes-2a03",
        width_bits: 8,
        sources: [
          sources[register] ?? this.unknown(instruction, register, false),
        ],
        before: [registerFact(previous?.cpu_after, register)],
        result: [registerFact(instruction.cpu_after, register)],
        carry_in:
          operator === "ROL" || operator === "ROR"
            ? (previous?.cpu_after.c ?? null)
            : null,
        flags_after: this.flags.resultAfter(
          instruction,
          ["ASL", "LSR", "ROL", "ROR"].includes(operator),
        ),
        source_refs: [
          reference,
          `${reference}/cpu_after`,
          ...(previous === undefined
            ? []
            : [`${ref(previous.index)}/cpu_after`]),
        ],
      },
      source = this.builder.add(operation);
    this.flags.record(instruction, source.node_id, operation);
    return { register, source };
  }
  store(
    instruction: Instruction,
    register: "a" | "x" | "y",
    source: GameplayValueByte | undefined,
    facts: ReadonlyMap<string, GameplayStateChangeFact["writes"][number]>,
  ): void {
    const writes = instruction.writes.flatMap((actual, index) => {
      const write_ref = `${ref(instruction.index)}/writes/${index}`,
        role = facts.get(write_ref);
      return actual.address < 0x2000 &&
        nesTraceGameplayWritePurpose(instruction, index) === "data" &&
        role?.certainty === "definite" &&
        role.phase === "store" &&
        role.byte_position === 0
        ? [
            {
              write_ref,
              byte_position: 0 as const,
              source: source ?? this.unknown(instruction, register, true),
            },
          ]
        : [];
    });
    if (writes.length > 0)
      this.builder.store({
        point_id: `nes-trace:${instruction.index}`,
        register,
        writes,
        source_refs: [
          ref(instruction.index),
          `${ref(instruction.index)}/cpu_after`,
          ...writes.map((write) => write.write_ref),
        ],
      });
  }
}

/** Only committed phase inventories cut history; frontier effects remain unapplied. */
export function nesTraceGameplayValuePhaseIndices(
  trace: NesCodePath,
  allocation?: GameplayAllocation,
): ReadonlySet<number> {
  allocation?.reserve(
    256 + trace.instructions.length * 64,
    "nes-value-phase-index",
  );
  const phases = new Set<number>();
  for (const instruction of trace.instructions)
    if ("oam_dma_reads" in instruction && instruction.oam_dma_reads.length > 0)
      phases.add(instruction.index);
  if ("cpu_dma" in trace)
    for (const transfer of trace.cpu_dma.transfers)
      phases.add(transfer.before_instruction_index);
  if (trace.cpu_bus !== null && "dmc" in trace.cpu_bus)
    for (const transfer of trace.cpu_bus.dmc.transfers)
      phases.add(transfer.before_instruction_index);
  return phases;
}
