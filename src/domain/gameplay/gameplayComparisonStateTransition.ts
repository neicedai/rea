import type { GameplayAccess, GameplayEffect } from "./cartridgeGameplay.js";
import type { GameplayPlayGuideOwnerQuery } from "./gameplayPlayGuideTypes.js";
import {
  gameplayComparisonStatePredicate,
  type GameplayComparisonStatePredicate,
  type GameplayComparisonStatePredicateByte,
  type GameplayComparisonStatePredicateOperand,
} from "./gameplayComparisonStatePredicate.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";

type Byte = GameplayComparisonStatePredicateByte;
type RamByte = Extract<Byte, { kind: "ram" }>;
type Constant = Extract<
  GameplayComparisonStatePredicateOperand,
  { kind: "constant" }
>;
type Predicate = GameplayComparisonStatePredicate["predicate"];
export type GameplayComparisonStateTransitionReason =
  | "complete"
  | "unknown-value"
  | "store-has-no-before"
  | "unmatched-operand"
  | "unknown-coordinate";
export type GameplayComparisonStateTransition = {
  state: GameplayComparisonStatePredicate;
  effect: GameplayEffect;
  role: "lhs" | "rhs";
  input_width_bits: 8 | 16;
  operation_width_bits: 8 | 16 | null;
  before_reads: readonly GameplayAccess[] | null;
  result_writes: readonly GameplayAccess[];
  byte_mapping: readonly {
    operand_slot: 0 | 1;
    write_ref: string;
    write_byte_position: 0 | 1 | null;
  }[];
  before_input_value: number | null;
  after_input_value: number | null;
  before_satisfies: boolean | null;
  after_satisfies: boolean | null;
  before_reason: GameplayComparisonStateTransitionReason;
  after_reason: GameplayComparisonStateTransitionReason;
  source_refs: string[];
};
type Candidate = {
  role: "lhs" | "rhs";
  bytes: readonly Byte[];
  constant: Constant;
};
type Slot = {
  position: 0 | 1;
  byte: RamByte;
  write: GameplayAccess;
  fact: GameplayEffect["write_facts"][number];
};

/** Apply only the retained predicate, without replaying the producing CPU operation. */
export function gameplayComparisonStateTransitionTruth(
  predicate: Predicate,
  lhs: number | null,
  rhs: number | null,
): boolean | null {
  const modulus = 2 ** predicate.width_bits;
  if (
    lhs === null ||
    rhs === null ||
    !Number.isInteger(lhs) ||
    !Number.isInteger(rhs) ||
    lhs < 0 ||
    rhs < 0 ||
    lhs >= modulus ||
    rhs >= modulus
  )
    return null;
  if (predicate.kind === "wrapped-subtraction-sign")
    return (lhs - rhs + modulus) % modulus >= modulus / 2 === predicate.is_set;
  switch (predicate.operator) {
    case "eq":
      return lhs === rhs;
    case "ne":
      return lhs !== rhs;
    case "unsigned-ge":
      return lhs >= rhs;
    case "unsigned-lt":
      return lhs < rhs;
  }
}

function bytes(
  operand: GameplayComparisonStatePredicateOperand,
  allocation: GameplayAllocation | undefined,
): readonly Byte[] | null {
  if (operand.kind === "ram-byte") {
    allocation?.reserve(128, "comparison-transition-byte-slots");
    return [operand.byte];
  }
  return operand.kind === "ram-word" || operand.kind === "byte-tuple"
    ? operand.bytes
    : null;
}
function candidate(
  state: GameplayComparisonStatePredicate,
  allocation: GameplayAllocation | undefined,
): Candidate | null {
  allocation?.reserve(256, "comparison-transition-candidate");
  if (state.rhs.kind === "constant") {
    const selected = bytes(state.lhs, allocation);
    if (selected !== null)
      return { role: "lhs", bytes: selected, constant: state.rhs };
  }
  if (state.lhs.kind === "constant") {
    const selected = bytes(state.rhs, allocation);
    if (selected !== null)
      return { role: "rhs", bytes: selected, constant: state.lhs };
  }
  return null;
}
function writeAccess(
  byte: RamByte,
  effect: GameplayEffect,
  query: GameplayPlayGuideOwnerQuery,
): GameplayAccess | null {
  const write = query.index.accesses.get(byte.packet.write_ref);
  return write?.kind === "write" &&
    write.purpose === "data" &&
    write.point_id === effect.point.id &&
    query.scope.has(write.point_id) &&
    write.source_ref === byte.packet.write_ref &&
    write.space === byte.read.space &&
    write.address === byte.read.address
    ? write
    : null;
}
function sameWrite(original: GameplayAccess, indexed: GameplayAccess) {
  return (
    original.source_ref === indexed.source_ref &&
    original.point_id === indexed.point_id &&
    original.kind === indexed.kind &&
    original.purpose === indexed.purpose &&
    original.space === indexed.space &&
    original.address === indexed.address &&
    original.cpu_address === indexed.cpu_address &&
    original.value === indexed.value &&
    (original.bits === null
      ? indexed.bits === null
      : indexed.bits !== null &&
        original.bits.known_mask === indexed.bits.known_mask &&
        original.bits.value === indexed.bits.value)
  );
}
function selectedWrite(
  byte: RamByte,
  effect: GameplayEffect,
  query: GameplayPlayGuideOwnerQuery,
): { write: GameplayAccess; fact: Slot["fact"] } | null {
  const write = writeAccess(byte, effect, query);
  if (write === null) return null;
  let fact: Slot["fact"] | undefined, original: GameplayAccess | undefined;
  for (const entry of effect.write_facts) {
    if (entry.write_ref !== write.source_ref) continue;
    if (fact !== undefined) return null;
    fact = entry;
  }
  for (const entry of effect.writes) {
    if (entry.source_ref !== write.source_ref) continue;
    if (original !== undefined) return null;
    original = entry;
  }
  if (
    original === undefined ||
    !sameWrite(original, write) ||
    fact === undefined ||
    fact.certainty !== "definite" ||
    (fact.phase !== "store" && fact.phase !== "rmw-result") ||
    fact.byte_position !== byte.packet.write_byte_position
  )
    return null;
  query.allocation?.reserve(128, "comparison-transition-selected-write");
  return { write: original, fact };
}
function slots(
  selected: Candidate,
  query: GameplayPlayGuideOwnerQuery,
): { effect: GameplayEffect; slots: Slot[] } | null {
  query.allocation?.reserve(
    256 + selected.bytes.length * 256,
    "comparison-transition-slots",
  );
  let effect: GameplayEffect | undefined;
  const result: Slot[] = [];
  for (const [position, byte] of selected.bytes.entries()) {
    if (byte.kind === "constant") continue;
    query.allocation?.reserve(
      64 + byte.packet.effect_point_id.length * 2,
      "comparison-transition-effect-key",
    );
    const owner = query.index.effects.get(
      gameplayEffectId(byte.packet.effect_point_id),
    );
    if (
      owner === undefined ||
      (effect !== undefined && effect !== owner) ||
      !query.scope.has(owner.point.id)
    )
      return null;
    effect = owner;
    const resolved = selectedWrite(byte, owner, query);
    if (resolved === null) return null;
    result.push({ position: position === 0 ? 0 : 1, byte, ...resolved });
  }
  return effect === undefined ? null : { effect, slots: result };
}
function beforeRead(
  slot: Slot,
  effect: GameplayEffect,
  query: GameplayPlayGuideOwnerQuery,
): GameplayAccess | GameplayComparisonStateTransitionReason {
  if (slot.fact.phase === "store") return "store-has-no-before";
  if (slot.fact.byte_position === null) return "unknown-coordinate";
  let reference: string | undefined;
  for (const operand of effect.operand_reads ?? []) {
    if (operand.byte_position !== slot.fact.byte_position) continue;
    if (reference !== undefined) return "unmatched-operand";
    reference = operand.read_ref;
  }
  if (reference === undefined) return "unmatched-operand";
  const read = query.index.accesses.get(reference);
  return read?.kind === "read" &&
    read.purpose === "data" &&
    read.source_ref === reference &&
    read.point_id === effect.point.id &&
    query.scope.has(read.point_id) &&
    read.space === slot.write.space &&
    read.address !== null &&
    read.address === slot.write.address
    ? read
    : "unmatched-operand";
}
const scalar = (value: number | null) =>
  value !== null && Number.isInteger(value) && value >= 0 && value <= 255
    ? value
    : null;
function inputValue(
  selected: Candidate,
  values: readonly (number | null)[],
): number | null {
  let result = 0,
    ram = 0;
  for (const [position, byte] of selected.bytes.entries()) {
    const value = scalar(
      byte.kind === "constant" ? byte.value : values[ram++]!,
    );
    if (value === null) return null;
    result += value * 256 ** position;
  }
  return result;
}
function truth(
  state: GameplayComparisonStatePredicate,
  selected: Candidate,
  value: number | null,
) {
  return gameplayComparisonStateTransitionTruth(
    state.predicate,
    selected.role === "lhs" ? value : selected.constant.value,
    selected.role === "rhs" ? value : selected.constant.value,
  );
}

function transition(
  state: GameplayComparisonStatePredicate,
  selected: Candidate,
  resolved: NonNullable<ReturnType<typeof slots>>,
  query: GameplayPlayGuideOwnerQuery,
): GameplayComparisonStateTransition {
  query.allocation?.reserve(
    1024 + resolved.slots.length * 768,
    "comparison-transition-result",
  );
  const { effect } = resolved,
    result_writes = resolved.slots.map((slot) => slot.write),
    before: GameplayAccess[] = [],
    byte_mapping = resolved.slots.map((slot) => ({
      operand_slot: slot.position,
      write_ref: slot.write.source_ref,
      write_byte_position: slot.fact.byte_position,
    }));
  let reason: GameplayComparisonStateTransitionReason = "complete";
  for (const slot of resolved.slots) {
    const read = beforeRead(slot, effect, query);
    if (typeof read === "string") {
      reason = read;
      break;
    }
    before.push(read);
  }
  const before_input_value =
      reason === "complete"
        ? inputValue(
            selected,
            before.map((read) => read.value),
          )
        : null,
    after_input_value = inputValue(
      selected,
      result_writes.map((write) => write.value),
    ),
    source_refs = gameplayReferences(
      query.allocation,
      "comparison-transition-proof",
      state.source_refs,
      effect.source_refs,
      before.map((read) => read.source_ref),
      result_writes.map((write) => write.source_ref),
    );
  return {
    state,
    effect,
    role: selected.role,
    input_width_bits: state.comparison.width_bits,
    operation_width_bits: effect.width_bits,
    before_reads: reason === "complete" ? before : null,
    result_writes,
    byte_mapping,
    before_input_value,
    after_input_value,
    before_satisfies: truth(state, selected, before_input_value),
    after_satisfies: truth(state, selected, after_input_value),
    before_reason:
      reason === "complete" && before_input_value === null
        ? "unknown-value"
        : reason,
    after_reason: after_input_value === null ? "unknown-value" : "complete",
    source_refs,
  };
}

/** Substitute original event bytes into one retained condition; no before-branch observation. */
export function gameplayComparisonStateTransitions(
  original: GameplayPlayGuideOwnerQuery,
): readonly GameplayComparisonStateTransition[] {
  const allocation = original.allocation ?? original.labels.allocation;
  allocation?.reserve(512, "comparison-state-transitions");
  const query =
      original.allocation === allocation &&
      original.labels.allocation === allocation
        ? original
        : {
            ...original,
            allocation,
            labels:
              original.labels.allocation === allocation
                ? original.labels
                : { ...original.labels, allocation },
          },
    state = gameplayComparisonStatePredicate(query);
  if (state === null) return [];
  const selected = candidate(state, allocation);
  if (selected === null) return [];
  const resolved = slots(selected, query);
  return resolved === null
    ? []
    : [transition(state, selected, resolved, query)];
}
