import type { GameplayAccess, GameplayEffect } from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayInputDataClue } from "./gameplayInputDataClues.js";
import type { GameplaySensitivityFunctions } from "./gameplaySensitivityFunctions.js";
import type { GameplayConditionFormulaReason } from "./gameplayConditionFormulaSuppliers.js";

export type GameplayFormulaProofPlan<B> =
  | {
      kind: "register";
      base: B | null;
      reads: readonly {
        input: GameplayEffect["register_inputs"][number];
        byte: B;
      }[];
    }
  | {
      kind: "certificates";
      certificates: readonly GameplayInputDataClue[];
      reads: ReadonlyMap<GameplayAccess, B>;
      base: B | null;
    };
type Query<B> = {
  functions: GameplaySensitivityFunctions<
    { access: GameplayAccess },
    GameplayConditionFormulaReason
  >;
  allocation: GameplayAllocation | undefined;
  bits: (byte: B) => readonly number[];
  key: object;
};
type Assignment = (position: number, term: number) => void;
function pair<B>(
  clue: Extract<GameplayInputDataClue, { kind: "pair" }>,
  plan: Extract<GameplayFormulaProofPlan<B>, { kind: "certificates" }>,
  query: Query<B>,
) {
  const f = query.functions.f,
    source = query.bits(plan.reads.get(clue.read)!),
    other = query.bits(plan.reads.get(clue.other_read)!),
    a =
      clue.position === "earlier"
        ? source[clue.link.earlier_source_bit]!
        : other[clue.link.earlier_source_bit]!,
    b =
      clue.position === "later"
        ? source[clue.link.later_source_bit]!
        : other[clue.link.later_source_bit]!;
  let term = 0;
  for (let row = 0; row < 4; row++)
    if ((clue.link.truth_table & (1 << row)) !== 0)
      term = f.or(
        term,
        f.and((row & 2) !== 0 ? a : f.not(a), (row & 1) !== 0 ? b : f.not(b)),
      );
  return term;
}
function certificate<B>(
  clue: GameplayInputDataClue,
  plan: Extract<GameplayFormulaProofPlan<B>, { kind: "certificates" }>,
  query: Query<B>,
  assign: Assignment,
) {
  const bits = query.bits(plan.reads.get(clue.read)!);
  if (clue.kind === "copy") {
    for (let bit = 0; bit < 8; bit++)
      if (((clue.mask ?? 255) & (1 << bit)) !== 0) assign(bit, bits[bit]!);
  } else if (clue.kind === "bit") {
    const value = bits[clue.link.source_bit]!;
    assign(
      clue.link.target_bit,
      clue.link.relation === "local-path-bit-inversion"
        ? query.functions.f.not(value)
        : value,
    );
  } else if (clue.kind === "pair")
    assign(clue.link.target_bit, pair(clue, plan, query));
}

/** Complete numeric register sources own their domain; weaker copy facts cannot fill their unknowns. */
export function gameplayConditionFormulaProofBits<B>(
  plan: GameplayFormulaProofPlan<B>,
  query: Query<B>,
): readonly number[] {
  query.allocation?.reserve(2048, "condition-formula-proof-bits");
  const base = plan.base !== null ? query.bits(plan.base) : null,
    result = [
      ...(base ?? query.functions.opaque("missing-write-source", 8, query.key)),
    ],
    assigned = new Map<number, number>(),
    conflicts = new Set<number>();
  const assign: Assignment = (position, term) => {
    const previous = assigned.get(position);
    if (previous !== undefined && previous !== term) conflicts.add(position);
    else assigned.set(position, term);
  };
  if (plan.kind === "register") {
    for (const item of plan.reads) {
      const bits = query.bits(item.byte);
      for (let bit = 0; bit < 8; bit++)
        if (((item.input.mask ?? 255) & (1 << bit)) !== 0)
          assign(bit, bits[bit]!);
    }
  } else
    for (const clue of plan.certificates)
      certificate(clue, plan, query, assign);
  for (const [position, term] of assigned) {
    const precise =
      base !== null &&
      query.functions.unknownReasons(base[position]!).length === 0;
    result[position] =
      conflicts.has(position) || (precise && base[position] !== term)
        ? query.functions.opaque("ambiguous-supplier", 1, {
            key: query.key,
            position,
          })[0]!
        : plan.kind === "register" && base !== null
          ? base[position]!
          : term;
  }
  return result;
}
