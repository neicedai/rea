import type {
  GameplayBitExpressions,
  GameplayBooleanOperation,
} from "./gameplayBitExpressions.js";
import type { NesTraceGameplayInstruction as Instruction } from "./nesTraceGameplayInstruction.js";
import type { NesTraceGameplayInputOrigin } from "./nesTraceGameplayInputLinks.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import type { GameplayValueByte } from "./gameplayValueProvenance.js";

export type NesGameplayInputLeaf = {
  access_ref: string;
  point: number;
  bit: number;
  epoch: number;
};
export type NesGameplayBitProof = {
  parents: readonly NesGameplayBitProof[];
  refs: readonly string[];
};
export type NesGameplayBit = {
  expression: number;
  expression_qualified: boolean;
  transformed: boolean;
  legacy_eligible: boolean;
  proof: NesGameplayBitProof;
};
export type NesGameplayByte = {
  bits: readonly NesGameplayBit[];
  masked: boolean;
  local: boolean;
  proof: NesGameplayBitProof;
  value_source?: GameplayValueByte;
};
/** Transient reads carry both channels; the persistent symbolic owner keeps its original shape. */
export function nesBitSymbolicValue(
  value: NesGameplayByte | null,
): NesGameplayByte | null {
  if (value === null) return null;
  const { value_source: _source, ...symbolic } = value;
  return symbolic;
}
export const nesBitProof = (
  refs: readonly string[],
  ...parents: (NesGameplayBitProof | undefined)[]
): NesGameplayBitProof => ({
  parents: parents.filter(
    (parent): parent is NesGameplayBitProof => parent !== undefined,
  ),
  refs,
});
export function* nesBitReferenceValues(
  allocation: GameplayAllocation | undefined,
  ...roots: (NesGameplayBitProof | undefined)[]
): Generator<string> {
  allocation?.reserve(2 * 128, "nes-proof-worklist");
  const seen = new Set<NesGameplayBitProof>(),
    pending: NesGameplayBitProof[] = [];
  for (const root of roots) {
    if (root === undefined) continue;
    allocation?.reserve(64, "nes-proof-pending");
    pending.push(root);
  }
  while (pending.length > 0) {
    const current = pending.pop()!;
    if (seen.has(current)) continue;
    allocation?.reserve(64, "nes-proof-visited");
    seen.add(current);
    yield* current.refs;
    for (const parent of current.parents) {
      allocation?.reserve(64, "nes-proof-pending");
      pending.push(parent);
    }
  }
}
export function nesBitReferences(
  allocation: GameplayAllocation | undefined,
  ...roots: (NesGameplayBitProof | undefined)[]
): string[] {
  return gameplayReferences(
    allocation,
    "nes-proof-references",
    nesBitReferenceValues(allocation, ...roots),
  );
}
export function nesBitWithRefs(
  value: NesGameplayByte,
  refs: readonly string[],
): NesGameplayByte {
  return {
    ...value,
    proof: nesBitProof(refs, value.proof),
    bits: value.bits.map((bit) => ({
      ...bit,
      proof: nesBitProof(refs, bit.proof),
    })),
  };
}
export function nesBitConstant(value: number, ref: string): NesGameplayByte {
  const proof = nesBitProof([ref]);
  return {
    bits: Array.from({ length: 8 }, (_, bit) => ({
      expression: Number((value & (1 << bit)) !== 0),
      expression_qualified: true,
      transformed: false,
      legacy_eligible: true,
      proof,
    })),
    masked: false,
    local: false,
    proof,
  };
}

export function nesBitInputOrigin(
  value: NesGameplayByte | null,
  expressions: GameplayBitExpressions<NesGameplayInputLeaf>,
  epoch: number,
  allocation?: GameplayAllocation,
): NesTraceGameplayInputOrigin | null {
  if (value === null) return null;
  const inputs = value.bits.flatMap((bit) => {
    const source = expressions.inputSource(bit.expression);
    return source === null ? [] : [source];
  });
  const first = inputs[0];
  if (
    first === undefined ||
    value.bits.some((bit, position) => {
      if (expressions.isZero(bit.expression)) return false;
      const source = expressions.inputSource(bit.expression);
      return (
        source === null ||
        source.access_ref !== first.access_ref ||
        source.point !== first.point ||
        source.bit !== position ||
        source.epoch !== epoch ||
        !bit.legacy_eligible
      );
    })
  )
    return null;
  const mask = inputs.reduce((result, source) => result | (1 << source.bit), 0);
  return {
    access_ref: first.access_ref,
    point: first.point,
    mask: value.masked || mask !== 255 ? mask : null,
    relation: value.local ? "local-dataflow" : "actual-read",
    source_refs: nesBitReferences(allocation, value.proof),
  };
}

export function nesBitOpaque(
  expressions: GameplayBitExpressions<NesGameplayInputLeaf>,
  ref: string,
  event = ref,
): NesGameplayByte {
  const source = nesBitProof([ref]);
  return {
    bits: Array.from({ length: 8 }, (_, bit) => ({
      expression: expressions.opaque(event, bit),
      expression_qualified: true,
      transformed: false,
      legacy_eligible: false,
      proof: source,
    })),
    masked: false,
    local: false,
    proof: source,
  };
}

export function nesBitShift(
  expressions: GameplayBitExpressions<NesGameplayInputLeaf>,
  instruction: Instruction,
  input: { value: NesGameplayByte | null; carry: NesGameplayBit | null },
) {
  const left = instruction.mnemonic === "ASL" || instruction.mnemonic === "ROL",
    rotate = instruction.mnemonic === "ROL" || instruction.mnemonic === "ROR",
    ref = `/code_trace/instructions/${instruction.index}`,
    original =
      input.value ?? nesBitOpaque(expressions, ref, `${ref}:input-value`),
    carry =
      input.carry ??
      nesBitOpaque(expressions, ref, `${ref}:input-carry`).bits[0]!,
    zero = nesBitConstant(0, ref).bits[0]!,
    bits = left
      ? [rotate ? carry : zero, ...original.bits.slice(0, 7)]
      : [...original.bits.slice(1), rotate ? carry : zero],
    transformed = (bit: NesGameplayBit): NesGameplayBit => ({
      ...bit,
      transformed: true,
      proof: nesBitProof([ref], bit.proof),
    });
  return {
    carry: transformed(original.bits[left ? 7 : 0]!),
    value: {
      bits: bits.map(transformed),
      masked: input.value?.masked ?? false,
      local: true,
      proof: nesBitProof([ref], input.value?.proof, carry.proof),
    },
  };
}
export function nesBitLogical(
  expressions: GameplayBitExpressions<NesGameplayInputLeaf>,
  instruction: Instruction,
  lhs: NesGameplayByte | null,
  right: NesGameplayByte,
): NesGameplayByte {
  const ref = `/code_trace/instructions/${instruction.index}`,
    left = lhs ?? nesBitOpaque(expressions, ref, `${ref}:input-a`),
    operation = instruction.mnemonic as GameplayBooleanOperation,
    legacy = instruction.addressing_mode === "imm" && operation === "AND";
  return {
    bits: left.bits.map((bit, index) => {
      const rhs = right.bits[index]!;
      return {
        expression: expressions.operation(
          operation,
          bit.expression,
          rhs.expression,
        ),
        expression_qualified:
          (bit.expression_qualified && rhs.expression_qualified) ||
          (operation === "AND" &&
            ((bit.expression_qualified && bit.expression === 0) ||
              (rhs.expression_qualified && rhs.expression === 0))) ||
          (operation === "ORA" &&
            ((bit.expression_qualified && bit.expression === 1) ||
              (rhs.expression_qualified && rhs.expression === 1))),
        transformed: bit.transformed || rhs.transformed || !legacy,
        legacy_eligible: legacy && bit.legacy_eligible,
        proof: nesBitProof([ref], bit.proof, rhs.proof),
      };
    }),
    masked: legacy || left.masked,
    local: true,
    proof: nesBitProof([ref], left.proof, right.proof),
  };
}
