import {
  nesTraceGameplayPredicate,
  nesTraceGameplaySummary,
} from "./nesTraceGameplayPredicate.js";
import type { NesCodePath } from "../nesCodeTrace.js";
import {
  nesTraceGameplayComparisonOperation,
  nesTraceGameplayOpcode,
} from "./nesTraceGameplayInstruction.js";
import { nesDiscoveryRegisterEffect } from "../nesCodeDiscoveryRegisterRelations.js";
import { nesDiscoveryWrittenFlags } from "../nesCodeDiscoveryCpuEffects.js";
import type {
  GameplayCondition,
  GameplayConditionSubject,
} from "./cartridgeGameplay.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import {
  NesTraceGameplayInputBits,
  type NesTraceGameplayInputOrigin,
} from "./nesTraceGameplayInputBits.js";
import {
  nesTraceGameplayMemoryCondition,
  nesTraceGameplayRegisterResultReferences,
  type NesTraceGameplayFlagOwner as OperationOwner,
  type NesTraceGameplayFlagConditionQuery as ConditionQuery,
} from "./nesTraceGameplayOperationFlags.js";
import { nesTraceGameplayBitCondition } from "./nesTraceGameplayBitFlags.js";

type Instruction = NesCodePath["instructions"][number];
type Register = "a" | "x" | "y" | "sp";
type SubjectFields<T> = T extends GameplayConditionSubject
  ? Omit<T, "role" | "byte_position" | "at_point_id" | "source_refs">
  : never;
type Proof = { parent: Proof | null; refs: readonly string[] };
type MemoryRead = {
  address: number;
  access_ref: string;
  point: number;
  mask: number | null;
};
type Origin = SubjectFields<GameplayConditionSubject> & {
  proof: Proof;
  point: number;
  memory_read: MemoryRead | null;
};
type Owner = {
  kind: "result" | "compare";
  producer: number;
  origin: Origin | null;
  operand: number | null;
  rhs: Origin | null;
};
type Flag = GameplayCondition["flag"];
type Owners = Record<Flag, Owner | null>;
const instructionRef = (index: number) => `/code_trace/instructions/${index}`;
const emptyRegisters = (): Record<Register, Origin | null> => ({
  a: null,
  x: null,
  y: null,
  sp: null,
});
const emptyOwners = (): Owners => ({ c: null, z: null, n: null, v: null });
function* referenceValues(
  proof: Proof,
  allocation: GameplayAllocation | undefined,
): Generator<string> {
  allocation?.reserve(128, "nes-subject-proof-chain");
  const chain: Proof[] = [];
  for (let node: Proof | null = proof; node; node = node.parent) {
    allocation?.reserve(64, "nes-subject-proof-chain");
    chain.push(node);
  }
  for (let index = chain.length - 1; index >= 0; index--)
    yield* chain[index]!.refs;
}
function subject(
  origin: Origin | null,
  owner: Pick<Owner, "kind">,
  query: {
    flag: Flag;
    role: GameplayConditionSubject["role"];
    allocation: GameplayAllocation | undefined;
  },
): GameplayConditionSubject[] {
  if (origin === null) return [];
  const { flag, role, allocation } = query;
  const mask =
    owner.kind === "result" && flag === "n"
      ? (origin.mask ?? 255) & 128
      : origin.mask;
  const { proof, point, memory_read, ...value } = origin;
  const source_refs = gameplayReferences(
    allocation,
    "nes-subject-references",
    referenceValues(proof, allocation),
  );
  const subjects: GameplayConditionSubject[] =
    mask === 0
      ? []
      : [
          {
            ...value,
            mask,
            role,
            byte_position: 0,
            at_point_id: `nes-trace:${point}`,
            source_refs,
          },
        ];
  const memoryMask =
    owner.kind === "result" && flag === "n"
      ? (memory_read?.mask ?? 255) & 128
      : memory_read?.mask;
  if (memory_read !== null && memoryMask !== 0)
    subjects.push({
      kind: "state-variable",
      space: "nes-ram",
      address: memory_read.address,
      access_ref: memory_read.access_ref,
      at_point_id: `nes-trace:${memory_read.point}`,
      mask: memoryMask ?? null,
      role,
      byte_position: 0,
      relation: "actual-read",
      source_refs,
    });
  return subjects;
}

function maskedOrigin(origin: Origin, operand: number): Origin | null {
  const mask = (origin.mask ?? 255) & operand;
  const memory_read =
    origin.memory_read === null
      ? null
      : {
          ...origin.memory_read,
          mask: (origin.memory_read.mask ?? 255) & operand,
        };
  if (mask === 0)
    return memory_read === null || memory_read.mask === 0
      ? null
      : {
          kind: "state-variable",
          space: "nes-ram",
          ...memory_read,
          relation: "actual-read",
          memory_read: null,
          proof: origin.proof,
        };
  return origin.kind === "input-read"
    ? { ...origin, mask, memory_read, relation: "local-dataflow" }
    : { ...origin, mask, memory_read };
}
function registerResultOwner(
  owner: Owner | null,
  operation: OperationOwner | undefined,
): Owner | null {
  if (operation?.kind !== "register-result") return owner;
  if (
    operation.result.sources[0] !== null &&
    owner?.kind === "result" &&
    owner.producer === operation.producer
  )
    return owner;
  return {
    kind: "result",
    producer: operation.producer,
    origin: null,
    operand: null,
    rhs: null,
  };
}
function operationControlCondition(
  operation: OperationOwner | undefined,
  query: ConditionQuery,
): GameplayCondition | undefined {
  const { flag, value, outcome_basis, predicate_refs, assumed } = query;
  if (operation !== undefined && operation.kind !== "value-operation")
    return undefined;
  if (
    operation?.operation.kind === "arithmetic" &&
    (flag === "c" || flag === "v")
  )
    return {
      flag,
      value,
      outcome_basis,
      summary: `${operation.operation.operator} result ${flag.toUpperCase()} is ${value ? "set" : "clear"}${assumed}`,
      predicate: {
        kind: "arithmetic-flag",
        operator: operation.operation.operator,
        width_bits: 8,
        flag,
        is_set: value,
      },
      producer_refs: [operation.producer_ref],
      predicate_refs,
      subjects: [],
    };
  const shift = operation?.operation;
  if (
    operation !== undefined &&
    shift?.kind === "unary" &&
    flag === "c" &&
    (shift.operator === "ASL" ||
      shift.operator === "LSR" ||
      shift.operator === "ROL" ||
      shift.operator === "ROR")
  )
    return {
      flag,
      value,
      outcome_basis,
      summary: `${shift.operator} result carry is ${value ? "set" : "clear"}${assumed}`,
      predicate: {
        kind: "shift-carry",
        width_bits: 8,
        operator: shift.operator,
        is_set: value,
      },
      producer_refs: [operation.producer_ref],
      predicate_refs,
      subjects: [],
    };
  return undefined;
}
/** Local actual-path def/use only; no flag or input identity crosses a control boundary. */
export class NesTraceGameplaySubjects {
  private registers = emptyRegisters();
  private owners = emptyOwners();
  constructor(
    private readonly trace: NesCodePath,
    private readonly inputs: NesTraceGameplayInputBits,
    private readonly allocation?: GameplayAllocation,
  ) {}
  reset(): void {
    this.registers = emptyRegisters();
    this.owners = emptyOwners();
  }
  condition(
    instruction: Instruction,
    flag: Flag,
    value: boolean,
  ): GameplayCondition {
    const previous = this.owners[flag],
      operation = this.inputs.valueCondition(
        instruction,
        flag,
        previous?.kind === "compare" ? previous.producer : undefined,
      ),
      owner = registerResultOwner(previous, operation),
      predicate_refs = [
        `${instructionRef(instruction.index)}/cpu_after/${flag}`,
        ...nesTraceGameplayRegisterResultReferences(operation, flag),
      ];
    if (instruction.branch_assumption !== null)
      predicate_refs.push(
        `${instructionRef(instruction.index)}/branch_assumption`,
      );
    const assumed =
      instruction.branch_assumption === null
        ? ""
        : "; this outcome is an explicit caller branch assumption";
    const outcome_basis =
      instruction.branch_assumption === null
        ? ("source-condition" as const)
        : ("caller-branch-choice" as const);
    const query = { flag, value, outcome_basis, predicate_refs, assumed };
    const control =
      operation?.kind === "memory-effect"
        ? nesTraceGameplayMemoryCondition(
            operation,
            this.trace.instructions[operation.producer]!,
            query,
            this.allocation,
          )
        : operation?.kind === "bit-operand"
          ? nesTraceGameplayBitCondition(operation, query, this.allocation)
          : operationControlCondition(operation, query);
    if (control !== undefined) return control;
    if (
      owner === null &&
      operation !== undefined &&
      operation.kind === "value-operation" &&
      (flag === "n" || flag === "z")
    ) {
      const producer = this.trace.instructions[operation.producer]!;
      const result = { kind: "result" as const, operand: null };
      return {
        flag,
        value,
        outcome_basis,
        summary: `${nesTraceGameplaySummary(result, producer, flag, value)}${assumed}`,
        predicate: nesTraceGameplayPredicate(result, producer, flag, value),
        producer_refs: [operation.producer_ref],
        predicate_refs,
        subjects: [],
      };
    }
    return owner === null
      ? {
          flag,
          value,
          outcome_basis,
          summary: `${flag.toUpperCase()}=${Number(value)} on this conditional source path; no local value relation identifies its input${assumed}`,
          predicate: null,
          predicate_refs,
          producer_refs: [],
          subjects: [],
        }
      : {
          flag,
          value,
          outcome_basis,
          summary: `${nesTraceGameplaySummary(owner, this.trace.instructions[owner.producer]!, flag, value)}${assumed}`,
          predicate: nesTraceGameplayPredicate(
            owner,
            this.trace.instructions[owner.producer]!,
            flag,
            value,
          ),
          producer_refs: [instructionRef(owner.producer)],
          predicate_refs,
          subjects: [
            ...subject(owner.origin, owner, {
              flag,
              role: owner.kind === "compare" ? "lhs" : "result",
              allocation: this.allocation,
            }),
            ...(owner.kind === "compare"
              ? subject(owner.rhs, owner, {
                  flag,
                  role: "rhs",
                  allocation: this.allocation,
                })
              : []),
          ],
        };
  }
  private read(instruction: Instruction, index: number): Origin | null {
    const read = instruction.data_reads[index]!;
    const access_ref = `${instructionRef(instruction.index)}/data_reads/${index}`;
    const proof: Proof = {
      parent: null,
      refs: this.inputs.readReferences(instruction, index),
    };
    if (read.address === null || read.address >= 0x2000) return null;
    const address = read.address & 0x7ff;
    const memory_read: MemoryRead = {
      address,
      access_ref,
      point: instruction.index,
      mask: null,
    };
    return {
      kind: "state-variable",
      space: "nes-ram",
      ...memory_read,
      relation: "actual-read",
      memory_read: null,
      proof,
    };
  }
  private origin(
    input: NesTraceGameplayInputOrigin | null,
    state: Origin | null,
  ): Origin | null {
    if (input === null) return state;
    return {
      kind: "input-read",
      access_ref: input.access_ref,
      mask: input.mask,
      relation: input.relation,
      point: input.point,
      proof: { parent: state?.proof ?? null, refs: input.source_refs },
      memory_read:
        state?.kind === "state-variable" && state.access_ref !== null
          ? {
              address: state.address,
              access_ref: state.access_ref,
              point: state.point,
              mask: state.mask,
            }
          : null,
    };
  }
  advance(instruction: Instruction): void {
    const opcode = nesTraceGameplayOpcode(instruction);
    if (opcode === undefined) {
      this.reset();
      this.inputs.reset();
      return;
    }
    const before = this.registers;
    const beforeInputs = Object.fromEntries(
      (["a", "x", "y", "sp"] as const).map((register) => [
        register,
        this.inputs.registerOrigin(register),
      ]),
    ) as Record<Register, NesTraceGameplayInputOrigin | null>;
    const after = { ...before };
    const effect = nesDiscoveryRegisterEffect(opcode);
    for (const register of effect.written) after[register] = null;
    if (effect.copy !== null) after[effect.copy[1]] = before[effect.copy[0]];
    const destination =
      instruction.mnemonic === "LDA"
        ? "a"
        : instruction.mnemonic === "LDX"
          ? "x"
          : instruction.mnemonic === "LDY"
            ? "y"
            : null;
    if (destination !== null && instruction.data_reads.length === 1)
      after[destination] = this.read(instruction, 0);
    if (
      instruction.mnemonic === "AND" &&
      instruction.addressing_mode === "imm" &&
      before.a !== null
    ) {
      after.a = maskedOrigin(
        before.a,
        Number.parseInt(instruction.bytes_hex.slice(2, 4), 16),
      );
    }
    for (const register of ["a", "x", "y", "sp"] as const) {
      const origin = after[register];
      if (origin !== null)
        after[register] = {
          ...origin,
          proof: {
            parent: origin.proof,
            refs: [instructionRef(instruction.index)],
          },
        };
    }
    const bitInput =
      instruction.mnemonic === "BIT" && this.inputs.bitInputAvailable()
        ? subject(
            this.origin(beforeInputs.a, before.a),
            { kind: "result" },
            { flag: "z", role: "bit-input", allocation: this.allocation },
          )
        : undefined;
    this.inputs.advance(instruction, bitInput);
    this.registers = after;
    for (const flag of nesDiscoveryWrittenFlags(opcode))
      this.owners[flag] = null;
    this.recordOwners(instruction, before, effect.written, beforeInputs);
  }
  private recordOwners(
    instruction: Instruction,
    before: Record<Register, Origin | null>,
    written: readonly Register[],
    beforeInputs: Record<Register, NesTraceGameplayInputOrigin | null>,
  ): void {
    const register =
      nesTraceGameplayComparisonOperation(instruction.mnemonic)?.register ??
      null;
    if (register !== null) {
      const operand =
        instruction.addressing_mode === "imm"
          ? Number.parseInt(instruction.bytes_hex.slice(2, 4), 16)
          : (instruction.data_reads.at(-1)?.value ?? null);
      const owner: Owner = {
        kind: "compare",
        producer: instruction.index,
        origin: this.origin(beforeInputs[register], before[register]),
        operand,
        rhs:
          instruction.data_reads.length === 1
            ? this.origin(
                this.inputs.readOrigin(instruction, 0),
                this.read(instruction, 0),
              )
            : null,
      };
      this.owners.c = owner;
      this.owners.z = owner;
      this.owners.n = owner;
    } else {
      const result = written.find((item) => item !== "sp");
      if (result !== undefined) {
        const owner: Owner = {
          kind: "result",
          producer: instruction.index,
          origin: this.origin(
            this.inputs.registerOrigin(result),
            this.registers[result],
          ),
          operand: null,
          rhs: null,
        };
        this.owners.z = owner;
        this.owners.n = owner;
      }
    }
  }
}
