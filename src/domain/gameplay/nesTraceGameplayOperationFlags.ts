import type {
  GameplayCondition,
  GameplayStateChangeFact,
} from "./cartridgeGameplay.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import type { GameplayValueBuilder } from "./gameplayValueBuilder.js";
import {
  gameplayValueOperationFlag,
  type GameplayValueNode,
  type GameplayValueFlagOperation,
  type GameplayValueRegisterResult,
} from "./gameplayValueProvenance.js";
import { captureNesTraceGameplayRegisterResult } from "./nesTraceGameplayRegisterResults.js";
import type { NesTraceGameplayLocalValue } from "./nesTraceGameplayValueProvenance.js";
import {
  nesTraceGameplayBranches,
  nesTraceGameplayOpcode,
  type NesTraceGameplayInstruction as Instruction,
} from "./nesTraceGameplayInstruction.js";
import {
  gameplayMemoryFlag,
  gameplayMemoryResult,
} from "./gameplayMemoryResult.js";
import { nesTraceGameplayPredicate } from "./nesTraceGameplayPredicate.js";
import {
  captureNesTraceGameplayBit,
  type NesTraceGameplayBitOwner,
  type NesTraceGameplayBitZeroInput,
} from "./nesTraceGameplayBitFlags.js";
import type { NesTraceGameplayMemoryTest } from "./nesTraceGameplayMemoryTests.js";

type Flag = GameplayCondition["flag"];
type Arithmetic = Extract<GameplayValueNode, { kind: "arithmetic" }>;
type ValueOwner = {
  kind: "value-operation";
  operation_id: string;
  operation: GameplayValueFlagOperation;
  producer: number;
  producer_ref: string;
};
type MemoryOwner = {
  kind: "memory-effect";
  fact: GameplayStateChangeFact;
  producer: number;
  producer_ref: string;
};
type RegisterOwner = {
  kind: "register-result";
  result: GameplayValueRegisterResult;
  producer: number;
  producer_ref: string;
};
export type NesTraceGameplayFlagOwner =
  | ValueOwner
  | MemoryOwner
  | RegisterOwner
  | (NesTraceGameplayBitOwner & { memory_test?: NesTraceGameplayMemoryTest });
export type NesTraceGameplayFlagConditionQuery = Pick<
  GameplayCondition,
  "flag" | "value" | "outcome_basis" | "predicate_refs"
> & { assumed: string };
export function* nesTraceGameplayRegisterResultReferences(
  owner: NesTraceGameplayFlagOwner | undefined,
  flag: Flag,
): Generator<string> {
  if (owner?.kind === "register-result" && (flag === "z" || flag === "n"))
    yield owner.result.flags_after[flag].source_ref;
}
const ref = (index: number) => `/code_trace/instructions/${index}`;

/** Native flag writers share one lifetime for operations, passive results and memory events. */
export class NesTraceGameplayOperationFlags {
  private readonly owners = new Map<Flag, NesTraceGameplayFlagOwner>();
  constructor(
    private readonly builder: GameplayValueBuilder,
    private readonly allocation?: GameplayAllocation,
  ) {
    allocation?.reserve(512, "nes-value-operation-flag-owners");
  }
  reset(): void {
    this.owners.clear();
  }
  begin(written: readonly Flag[]): void {
    for (const flag of written) this.owners.delete(flag);
  }
  after(instruction: Instruction): NonNullable<Arithmetic["flags_after"]> {
    this.allocation?.reserve(2048, "nes-value-arithmetic-flags");
    const fact = (flag: Flag) => ({
      value: instruction.cpu_after[flag],
      source_ref: `${ref(instruction.index)}/cpu_after/${flag}`,
    });
    return { c: fact("c"), z: fact("z"), n: fact("n"), v: fact("v") };
  }
  resultAfter(instruction: Instruction, carry = false) {
    this.allocation?.reserve(1536, "nes-value-result-flags");
    const fact = (flag: Flag) => ({
      value: instruction.cpu_after[flag],
      source_ref: `${ref(instruction.index)}/cpu_after/${flag}`,
    });
    const result = { z: fact("z"), n: fact("n") };
    return carry ? { c: fact("c"), ...result } : result;
  }
  record(
    instruction: Instruction,
    operation_id: string,
    operation: GameplayValueFlagOperation,
  ): void {
    this.allocation?.reserve(
      1024,
      operation.kind === "arithmetic"
        ? "nes-value-arithmetic-flag-owner"
        : "nes-value-operation-flag-owner",
    );
    const owner = {
      kind: "value-operation" as const,
      operation_id,
      operation,
      producer: instruction.index,
      producer_ref: ref(instruction.index),
    };
    for (const flag of ["c", "z", "n", "v"] as const)
      if (gameplayValueOperationFlag(operation, flag) !== undefined)
        this.owners.set(flag, owner);
  }
  recordMemory(
    instruction: Instruction,
    fact: GameplayStateChangeFact | undefined,
  ): void {
    if (fact?.flags_after === undefined) return;
    this.allocation?.reserve(512, "nes-memory-result-flag-owner");
    const owner: MemoryOwner = {
      kind: "memory-effect",
      fact,
      producer: instruction.index,
      producer_ref: ref(instruction.index),
    };
    for (const flag of ["c", "z", "n"] as const)
      if (gameplayMemoryFlag(fact.flags_after, flag) !== undefined)
        this.owners.set(flag, owner);
  }
  recordBit(
    instruction: Instruction,
    zero?: NesTraceGameplayBitZeroInput,
    memory_test?: NesTraceGameplayMemoryTest,
  ): void {
    const captured = captureNesTraceGameplayBit(
      instruction,
      this.allocation,
      zero,
    );
    if (captured === undefined) return;
    const owner =
      memory_test === undefined ? captured : { ...captured, memory_test };
    this.owners.set("n", owner);
    this.owners.set("v", owner);
    if (owner.zero !== undefined) this.owners.set("z", owner);
  }
  recordRegisterResult(
    instruction: Instruction,
    values: Readonly<
      Partial<Record<"a" | "x" | "y" | "sp", NesTraceGameplayLocalValue>>
    >,
  ): void {
    const result = captureNesTraceGameplayRegisterResult(
      instruction,
      values,
      this.allocation,
    );
    if (result === undefined) return;
    this.allocation?.reserve(512, "nes-value-register-result-owner");
    this.builder.registerResult(result);
    const owner: RegisterOwner = {
      kind: "register-result",
      result,
      producer: instruction.index,
      producer_ref: ref(instruction.index),
    };
    this.owners.set("z", owner);
    this.owners.set("n", owner);
  }
  condition(
    instruction: Instruction,
    flag: Flag,
  ): NesTraceGameplayFlagOwner | undefined {
    const owner = this.owners.get(flag);
    if (
      owner === undefined ||
      nesTraceGameplayOpcode(instruction) === undefined ||
      nesTraceGameplayBranches[instruction.mnemonic]?.[0] !== flag
    )
      return undefined;
    this.allocation?.reserve(
      2048,
      owner.kind === "memory-effect"
        ? "nes-memory-result-condition"
        : owner.kind === "bit-operand"
          ? "nes-bit-operand-condition"
          : owner.kind === "register-result"
            ? "nes-value-register-result-condition"
            : owner.operation.kind === "arithmetic"
              ? "nes-value-arithmetic-condition"
              : "nes-value-operation-condition",
    );
    const branch = ref(instruction.index);
    if (
      owner.kind === "bit-operand" &&
      flag === "z" &&
      owner.memory_test !== undefined
    ) {
      const { test, operand } = owner.memory_test;
      this.builder.memoryRegisterOperand(operand);
      this.builder.memoryTest(test);
      this.builder.condition({
        point_id: `nes-trace:${instruction.index}`,
        flag: "z",
        memory_test_id: test.id,
        source_refs: gameplayReferences(
          this.allocation,
          "nes-memory-test-condition-proof",
          test.source_refs,
          [branch, `${branch}/cpu_after/z`],
          instruction.branch_assumption === null
            ? []
            : [`${branch}/branch_assumption`],
        ),
      });
    }
    if (owner.kind === "register-result") {
      if (flag !== "z" && flag !== "n") return undefined;
      this.builder.condition({
        point_id: `nes-trace:${instruction.index}`,
        flag,
        register_result_id: owner.result.id,
        source_refs: [
          owner.producer_ref,
          owner.result.flags_after[flag].source_ref,
          branch,
          `${branch}/cpu_after/${flag}`,
          ...(instruction.branch_assumption === null
            ? []
            : [`${branch}/branch_assumption`]),
        ],
      });
      return owner;
    }
    if (owner.kind !== "value-operation") return owner;
    this.builder.condition({
      point_id: `nes-trace:${instruction.index}`,
      flag,
      operation_id: owner.operation_id,
      source_refs: [
        owner.producer_ref,
        `${owner.producer_ref}/cpu_after/${flag}`,
        branch,
        `${branch}/cpu_after/${flag}`,
        ...(instruction.branch_assumption === null
          ? []
          : [`${branch}/branch_assumption`]),
      ],
    });
    return owner;
  }
  memoryResult(owner: MemoryOwner, instruction: Instruction, flag: Flag) {
    const branch = ref(instruction.index);
    return gameplayMemoryResult(
      owner.fact,
      {
        width_bits: 8,
        flag,
        qualification: "conditional-trace-memory-result",
        source_refs: [
          owner.producer_ref,
          branch,
          `${branch}/cpu_after/${flag}`,
          ...(instruction.branch_assumption === null
            ? []
            : [`${branch}/branch_assumption`]),
        ],
      },
      this.allocation,
    );
  }
}

/** A physical result is a flag source, never a synthetic register or data read. */
export function nesTraceGameplayMemoryCondition(
  owner: MemoryOwner & {
    memory_result: GameplayCondition["memory_result"] | null;
  },
  producer: Instruction,
  query: NesTraceGameplayFlagConditionQuery,
  allocation?: GameplayAllocation,
): GameplayCondition | undefined {
  const native = gameplayMemoryFlag(owner.fact.flags_after, query.flag);
  if (owner.memory_result == null || native === undefined) return undefined;
  const { flag, value, outcome_basis, predicate_refs, assumed } = query,
    { mnemonic } = producer,
    result = { kind: "result" as const, operand: null };
  return {
    flag,
    value,
    outcome_basis,
    summary: `Original memory ${mnemonic} result ${flag.toUpperCase()}=${Number(value)}${assumed}`,
    predicate:
      flag === "c" &&
      (mnemonic === "ASL" ||
        mnemonic === "LSR" ||
        mnemonic === "ROL" ||
        mnemonic === "ROR")
        ? {
            kind: "shift-carry",
            width_bits: 8,
            operator: mnemonic,
            is_set: value,
          }
        : nesTraceGameplayPredicate(result, producer, flag, value),
    producer_refs: [owner.producer_ref],
    predicate_refs: gameplayReferences(
      allocation,
      "nes-memory-result-predicate-proof",
      predicate_refs,
      [native.source_ref],
    ),
    memory_result: owner.memory_result,
    subjects: [],
  };
}
