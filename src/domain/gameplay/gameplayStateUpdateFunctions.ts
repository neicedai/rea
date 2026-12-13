import type { GameplayAccess } from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type {
  GameplaySensitivityFunctions,
  GameplaySensitivityReason,
} from "./gameplaySensitivityFunctions.js";
import type { GameplayConditionFormulaReason } from "./gameplayConditionFormulaSuppliers.js";
import {
  gameplaySensitivityAdd,
  gameplaySensitivityEqual,
} from "./gameplaySensitivityArithmetic.js";

export type GameplayStateUpdateBits = {
  preserved_mask: number;
  forced_zero_mask: number;
  forced_one_mask: number;
  toggled_mask: number;
  unclassified_mask: number;
  unknown_mask: number;
};
export type GameplayStateUpdateFacts = {
  identity: boolean;
  constant: number | null;
  modular_delta: number | null;
  bits: GameplayStateUpdateBits;
  reasons: readonly (
    | GameplayConditionFormulaReason
    | GameplaySensitivityReason
  )[];
};
type Functions = GameplaySensitivityFunctions<
  { access: GameplayAccess },
  GameplayConditionFormulaReason
>;
type Query = {
  functions: Functions;
  allocation: GameplayAllocation | undefined;
};

function constant(terms: readonly number[]): number | null {
  let value = 0;
  for (const [position, term] of terms.entries()) {
    if (term !== 0 && term !== 1) return null;
    value += term * 2 ** position;
  }
  return value;
}

/** One candidate assignment selects a delta; only exact equality proves it. */
function delta(
  before: readonly number[],
  after: readonly number[],
  query: Query,
): number | null {
  const { f } = query.functions;
  query.allocation?.reserve(512 + before.length * 192, "state-update-delta");
  const assignment = new Map<number, boolean>();
  for (const vector of [before, after])
    for (const term of vector)
      for (const order of f.support(term)) {
        if (assignment.has(order)) continue;
        query.allocation?.reserve(96, "state-update-delta-variable");
        assignment.set(order, false);
      }
  let oldValue = 0,
    newValue = 0;
  for (const [position, term] of before.entries()) {
    const oldBit = f.evaluate(term, assignment),
      newBit = f.evaluate(after[position]!, assignment);
    if (oldBit === null || newBit === null) return null;
    oldValue += Number(oldBit) * 2 ** position;
    newValue += Number(newBit) * 2 ** position;
  }
  const modulus = 2 ** before.length,
    candidate = (newValue - oldValue + modulus) % modulus,
    literal = Array.from(
      { length: before.length },
      (_, bit) => (candidate >>> bit) & 1,
    ),
    expected = gameplaySensitivityAdd(before, literal, 0, f).result;
  return gameplaySensitivityEqual(expected, after, f) === 1 ? candidate : null;
}

/** Exact relations in the original retained formula domain, with no state-domain cut. */
export function gameplayStateUpdateFunctions(
  before: readonly number[],
  after: readonly number[],
  query: Query,
): GameplayStateUpdateFacts {
  if (
    (before.length !== 8 && before.length !== 16) ||
    before.length !== after.length
  )
    throw new TypeError(
      "State relations require matching architectural widths",
    );
  query.allocation?.reserve(
    1024 + before.length * 256,
    "state-update-functions",
  );
  const bits: GameplayStateUpdateBits = {
      preserved_mask: 0,
      forced_zero_mask: 0,
      forced_one_mask: 0,
      toggled_mask: 0,
      unclassified_mask: 0,
      unknown_mask: 0,
    },
    reasons = new Set<
      GameplayConditionFormulaReason | GameplaySensitivityReason
    >(),
    f = query.functions.f;
  for (const [position, oldBit] of before.entries()) {
    const newBit = after[position]!,
      difference = f.xor(oldBit, newBit),
      mask = 2 ** position;
    if (difference === 0) bits.preserved_mask |= mask;
    if (difference === 1) bits.toggled_mask |= mask;
    if (newBit === 0) bits.forced_zero_mask |= mask;
    if (newBit === 1) bits.forced_one_mask |= mask;
    const originalReasons = query.functions.unknownReasons(oldBit),
      resultReasons = query.functions.unknownReasons(newBit);
    for (const reason of originalReasons) reasons.add(reason);
    for (const reason of resultReasons) reasons.add(reason);
    if (difference !== 0 && difference !== 1 && newBit !== 0 && newBit !== 1) {
      if (originalReasons.length + resultReasons.length > 0)
        bits.unknown_mask |= mask;
      else bits.unclassified_mask |= mask;
    }
  }
  return {
    identity: gameplaySensitivityEqual(before, after, f) === 1,
    constant: constant(after),
    modular_delta: delta(before, after, query),
    bits,
    reasons: [...reasons],
  };
}
