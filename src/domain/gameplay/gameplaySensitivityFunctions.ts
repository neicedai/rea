import type { GameplayEffect } from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { GameplayBooleanFunctions } from "./gameplayBooleanFunctions.js";
import type { GameplayValueFlagOperation } from "./gameplayValueProvenance.js";
import {
  gameplaySensitivityEqual,
  gameplaySensitivityLess,
  gameplaySensitivityOperationFacts,
  gameplaySensitivityUnary,
  type GameplaySensitivityAssumption,
  type GameplaySensitivityOperands,
  type GameplaySensitivityOperationFacts,
} from "./gameplaySensitivityArithmetic.js";

export type GameplaySensitivityReason =
  | "invalid-root"
  | "missing-or-unscoped"
  | "original-unknown"
  | "invalid-byte"
  | "cyclic"
  | "unknown-carry"
  | "unknown-decimal-mode"
  | "unsupported-operation"
  | "incomplete-word-source"
  | "unsupported-predicate"
  | "incomplete-assignment";
export type GameplaySensitivityWitness<P> = {
  bit: number;
  zero: { value: number; truth: boolean };
  one: { value: number; truth: boolean };
  other_values: readonly { parameter: P; value: number }[];
};
export type GameplaySensitivityResult<
  P,
  R extends string = GameplaySensitivityReason,
> = {
  sensitive_mask: number;
  insensitive_mask: number;
  unknown_mask: number;
  witnesses: readonly GameplaySensitivityWitness<P>[];
  reasons: readonly R[];
};
export type GameplaySensitivityParameterEntry<P> = {
  key: object;
  parameter: P;
};
export type GameplaySensitivityParameterBinding = {
  readonly bits: readonly number[];
  readonly orders: readonly number[];
};
type Bits = readonly number[];
type Opaque = { bits: Bits; orders: readonly number[] };
type Parameter<P> = GameplaySensitivityParameterEntry<P> & {
  orders: readonly number[];
  bits: Bits;
};
type OperationEntry = GameplaySensitivityOperands & {
  facts: GameplaySensitivityOperationFacts;
};
type MemoryOperands = { inputs: Bits; register_inputs: Bits };
const memoryOperators = {
  INC: { operation: "increment", operator: "INC" },
  DEC: { operation: "decrement", operator: "DEC" },
  ASL: { operation: "shift", operator: "ASL" },
  LSR: { operation: "shift", operator: "LSR" },
  ROL: { operation: "rotate", operator: "ROL" },
  ROR: { operation: "rotate", operator: "ROR" },
} as const;
const same = (left: Bits, right: Bits) =>
  left.length === right.length &&
  left.every((term, index) => term === right[index]);
function memoryOperator(effect: GameplayEffect) {
  const mnemonic = effect.point.mnemonic,
    entry =
      mnemonic !== null && Object.hasOwn(memoryOperators, mnemonic)
        ? memoryOperators[mnemonic as keyof typeof memoryOperators]
        : undefined;
  return entry?.operation === effect.operation ? entry.operator : undefined;
}
function objectKey(key: object) {
  if (key === null || (typeof key !== "object" && typeof key !== "function"))
    throw new TypeError("Sensitivity identities require original object keys");
}

/** One exact Boolean domain shared by retained stored values and actual-read formulas. */
export class GameplaySensitivityFunctions<
  P,
  R extends string = GameplaySensitivityReason,
> {
  readonly f: GameplayBooleanFunctions;
  readonly assumptions: GameplaySensitivityAssumption[];
  private readonly entries: Parameter<P>[];
  private readonly identities: Map<object, Parameter<P>>;
  private readonly taint: Map<number, Set<R | GameplaySensitivityReason>>;
  private readonly opaques: Map<object, Map<number, Opaque>>;
  private readonly operations: Map<
    GameplayValueFlagOperation,
    OperationEntry[]
  >;
  private slot = 0;
  constructor(
    private readonly family_bound: number,
    private readonly allocation?: GameplayAllocation,
  ) {
    if (
      !Number.isSafeInteger(family_bound) ||
      family_bound < 1 ||
      !Number.isSafeInteger(family_bound * 16)
    )
      throw new RangeError(
        "Sensitivity variable coordinates exceed safe integers",
      );
    allocation?.reserve(2048, "sensitivity-functions");
    this.f = new GameplayBooleanFunctions(allocation);
    this.assumptions = [];
    this.entries = [];
    this.identities = new Map();
    this.taint = new Map();
    this.opaques = new Map();
    this.operations = new Map();
  }
  get parameters(): readonly GameplaySensitivityParameterEntry<P>[] {
    return this.entries;
  }
  /** Look up an existing original parameter without allocating a variable family. */
  parameterBinding(key: object): GameplaySensitivityParameterBinding | null {
    return this.identities.get(key) ?? null;
  }
  private orders(width: number) {
    if (!Number.isSafeInteger(width) || width < 1 || width > 16)
      throw new RangeError(
        "Sensitivity terms require an architectural width from1 to16",
      );
    if (this.slot >= this.family_bound)
      throw new TypeError(
        "Sensitivity variable family exceeds its recipe bound",
      );
    this.allocation?.reserve(128 + width * 64, "sensitivity-orders");
    const slot = this.slot++;
    return Array.from(
      { length: width },
      (_, bit) => bit * this.family_bound + slot,
    );
  }
  parameter(key: object, description: P): Bits {
    objectKey(key);
    const previous = this.identities.get(key);
    if (previous !== undefined) return previous.bits;
    this.allocation?.reserve(1024, "sensitivity-parameter");
    const orders = this.orders(8),
      parameter = {
        key,
        parameter: description,
        orders,
        bits: orders.map((order) => this.f.variable(order)),
      };
    this.identities.set(key, parameter);
    this.entries.push(parameter);
    return parameter.bits;
  }
  opaque(
    reason: R | GameplaySensitivityReason,
    width: number,
    key?: object,
  ): Bits {
    if (!Number.isSafeInteger(width) || width < 1 || width > 16)
      throw new RangeError(
        "Sensitivity terms require an architectural width from 1 to 16",
      );
    if (key !== undefined) objectKey(key);
    let bytes = key === undefined ? undefined : this.opaques.get(key);
    let result = bytes?.get(width);
    this.allocation?.reserve(128 + width * 192, "sensitivity-opaque");
    if (result === undefined) {
      const orders = this.orders(width);
      result = { bits: orders.map((order) => this.f.variable(order)), orders };
      if (key !== undefined) {
        bytes ??= new Map();
        bytes.set(width, result);
        this.opaques.set(key, bytes);
      }
    }
    for (const order of result.orders) {
      const reasons =
        this.taint.get(order) ?? new Set<R | GameplaySensitivityReason>();
      reasons.add(reason);
      this.taint.set(order, reasons);
    }
    return result.bits;
  }
  private facts(
    source: GameplayValueFlagOperation,
    operands: GameplaySensitivityOperands,
  ) {
    this.allocation?.reserve(128, "sensitivity-operation-lookup");
    const previous = this.operations
      .get(source)
      ?.find(
        (entry) =>
          same(entry.left, operands.left) &&
          same(entry.right, operands.right) &&
          same(entry.inputs, operands.inputs),
      );
    if (previous !== undefined) return previous.facts;
    const values =
      source.kind === "unary"
        ? [operands.inputs]
        : [operands.left, operands.right];
    if (values.some((value) => value.length !== source.width_bits))
      return {
        result: [...this.opaque("incomplete-word-source", source.width_bits)],
        c: null,
        v: null,
        reason: "incomplete-word-source" as const,
      };
    this.allocation?.reserve(
      512 + source.width_bits * 192,
      "sensitivity-operation-cache",
    );
    const facts = gameplaySensitivityOperationFacts(source, operands, {
        functions: this.f,
        allocation: this.allocation,
        opaque: (reason, width) => [...this.opaque(reason, width)],
        assumptions: this.assumptions,
      }),
      entries = this.operations.get(source) ?? [];
    entries.push({
      left: [...operands.left],
      right: [...operands.right],
      inputs: [...operands.inputs],
      facts,
    });
    this.operations.set(source, entries);
    return facts;
  }
  operation(
    source: GameplayValueFlagOperation,
    operands: GameplaySensitivityOperands,
  ): Bits {
    return this.facts(source, operands).result;
  }
  private zero(values: Bits) {
    let nonzero = 0;
    for (const value of values) nonzero = this.f.or(nonzero, value);
    return this.f.not(nonzero);
  }
  operationFlag(
    source: GameplayValueFlagOperation,
    operands: GameplaySensitivityOperands,
    flag: "c" | "z" | "n" | "v",
  ): number {
    const facts = this.facts(source, operands);
    if (flag === "z") return this.zero(facts.result);
    if (flag === "n") return facts.result.at(-1)!;
    return (
      (flag === "c" ? facts.c : facts.v) ??
      this.opaque(facts.reason ?? "unsupported-operation", 1)[0]!
    );
  }
  comparisonFlag(left: Bits, right: Bits, flag: "c" | "z" | "n"): number {
    if (
      (left.length !== 8 && left.length !== 16) ||
      left.length !== right.length
    )
      return this.opaque("incomplete-word-source", 1)[0]!;
    if (flag === "z") return gameplaySensitivityEqual(left, right, this.f);
    if (flag === "c")
      return this.f.not(gameplaySensitivityLess(left, right, this.f));
    let carry = 1,
      sign = 0;
    for (let bit = 0; bit < left.length; bit++) {
      const a = left[bit]!,
        b = this.f.not(right[bit]!),
        different = this.f.xor(a, b);
      sign = this.f.xor(different, carry);
      carry = this.f.or(this.f.and(a, b), this.f.and(different, carry));
    }
    return sign;
  }
  memory(effect: GameplayEffect, operands: MemoryOperands): Bits {
    const width = effect.width_bits;
    this.allocation?.reserve(
      512 + (width ?? 16) * 256,
      "sensitivity-memory-operation",
    );
    if (width === null || operands.inputs.length !== width)
      return this.opaque("incomplete-word-source", width ?? 16);
    if (
      (effect.operation === "bit-set" && effect.point.mnemonic === "TSB") ||
      (effect.operation === "bit-clear" && effect.point.mnemonic === "TRB")
    ) {
      if (operands.register_inputs.length !== width)
        return this.opaque("incomplete-word-source", width);
      return operands.inputs.map((value, bit) =>
        effect.operation === "bit-set"
          ? this.f.or(value, operands.register_inputs[bit]!)
          : this.f.and(value, this.f.not(operands.register_inputs[bit]!)),
      );
    }
    const operation = memoryOperator(effect);
    if (operation === undefined)
      return this.opaque("unsupported-operation", width);
    return gameplaySensitivityUnary(
      operation,
      operands.inputs,
      operation === "ROL" || operation === "ROR"
        ? this.opaque("unknown-carry", 1, effect)[0]!
        : 0,
      this.f,
    ).result;
  }
  memoryFlag(
    effect: GameplayEffect,
    operands: MemoryOperands,
    flag: "c" | "z" | "n",
  ): number {
    const width = effect.width_bits;
    if (width === null || operands.inputs.length !== width)
      return this.opaque("incomplete-word-source", 1)[0]!;
    if (effect.operation === "bit-set" || effect.operation === "bit-clear") {
      if (
        flag !== "z" ||
        operands.register_inputs.length !== width ||
        (effect.operation === "bit-set"
          ? effect.point.mnemonic !== "TSB"
          : effect.point.mnemonic !== "TRB")
      )
        return this.opaque("unsupported-operation", 1)[0]!;
      return this.memoryTestFlag(width, operands);
    }
    if (flag === "c") {
      const operator = memoryOperator(effect);
      return operator === "ASL" || operator === "ROL"
        ? operands.inputs[width - 1]!
        : operator === "LSR" || operator === "ROR"
          ? operands.inputs[0]!
          : this.opaque("unsupported-operation", 1)[0]!;
    }
    const values = this.memory(effect, operands);
    return flag === "z" ? this.zero(values) : values.at(-1)!;
  }
  /** TSB/TRB Z tests both original operands before any writeback; no physical effect is required. */
  memoryTestFlag(width: 8 | 16, operands: MemoryOperands): number {
    if (
      operands.inputs.length !== width ||
      operands.register_inputs.length !== width
    )
      return this.opaque("incomplete-word-source", 1)[0]!;
    this.allocation?.reserve(256 + width * 32, "sensitivity-memory-test");
    return this.zero(
      operands.inputs.map((value, bit) =>
        this.f.and(value, operands.register_inputs[bit]!),
      ),
    );
  }
  private value(
    parameter: Parameter<P>,
    assignment: ReadonlyMap<number, boolean>,
  ) {
    let value = 0;
    for (const [bit, order] of parameter.orders.entries())
      if (assignment.get(order) === true) value |= 1 << bit;
    return value;
  }
  private witness(
    root: number,
    target: Parameter<P>,
    bit: number,
    difference: number,
  ): GameplaySensitivityWitness<P> | null {
    const partial = this.f.witness(difference);
    if (partial === null) return null;
    this.allocation?.reserve(
      512 + this.entries.length * 768,
      "sensitivity-witness",
    );
    const assignment = new Map<number, boolean>();
    for (const parameter of this.entries)
      for (const order of parameter.orders)
        assignment.set(order, partial.get(order) ?? false);
    const order = target.orders[bit]!;
    assignment.set(order, false);
    const zero = {
      value: this.value(target, assignment),
      truth: this.f.evaluate(root, assignment),
    };
    assignment.set(order, true);
    const one = {
      value: this.value(target, assignment),
      truth: this.f.evaluate(root, assignment),
    };
    if (zero.truth === null || one.truth === null || zero.truth === one.truth)
      return null;
    return {
      bit,
      zero: { value: zero.value, truth: zero.truth },
      one: { value: one.value, truth: one.truth },
      other_values: this.entries
        .filter((parameter) => parameter !== target)
        .map((parameter) => ({
          parameter: parameter.parameter,
          value: this.value(parameter, assignment),
        })),
    };
  }
  unknownReasons(root: number): readonly (R | GameplaySensitivityReason)[] {
    this.allocation?.reserve(256, "sensitivity-unknown-reasons");
    const reasons = new Set<R | GameplaySensitivityReason>();
    for (const order of this.f.support(root))
      for (const reason of this.taint.get(order) ?? []) {
        this.allocation?.reserve(64, "sensitivity-unknown-reason");
        reasons.add(reason);
      }
    this.allocation?.reserve(
      128 + reasons.size * 64,
      "sensitivity-unknown-result",
    );
    return [...reasons];
  }
  sensitivity(
    root: number,
    targetKey: object,
  ): GameplaySensitivityResult<P, R | GameplaySensitivityReason> {
    const target = this.identities.get(targetKey);
    this.allocation?.reserve(512, "sensitivity-byte-result");
    const initial = this.unknownReasons(root),
      reasons = new Set<R | GameplaySensitivityReason>(initial),
      witnesses: GameplaySensitivityWitness<P>[] = [];
    if (target === undefined) reasons.add("invalid-root");
    let sensitive_mask = 0,
      insensitive_mask = 0,
      unknown_mask = 0;
    for (let bit = 0; bit < 8; bit++) {
      if (initial.length > 0 || target === undefined) {
        unknown_mask |= 1 << bit;
        continue;
      }
      const difference = this.f.xor(
        this.f.restrict(root, target.orders[bit]!, false),
        this.f.restrict(root, target.orders[bit]!, true),
      );
      if (difference === 0) {
        insensitive_mask |= 1 << bit;
        continue;
      }
      const witness = this.witness(root, target, bit, difference);
      if (witness === null) {
        unknown_mask |= 1 << bit;
        reasons.add("incomplete-assignment");
      } else {
        sensitive_mask |= 1 << bit;
        witnesses.push(witness);
      }
    }
    return {
      sensitive_mask,
      insensitive_mask,
      unknown_mask,
      witnesses,
      reasons: [...reasons],
    };
  }
}
