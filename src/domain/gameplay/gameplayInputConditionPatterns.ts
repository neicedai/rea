import type {
  CartridgeGameplayReport,
  GameplayAccess,
} from "./cartridgeGameplay.js";
import type {
  GameplayPlayGuideIndex,
  GameplayPlayGuideQuery,
} from "./gameplayPlayGuideTypes.js";
import type { GameplayInputConditionAnalysis } from "./gameplayInputConditionAnalysis.js";
import { gameplayConditionFormulaMatches } from "./gameplayConditionFormula.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayReferenceValues } from "./gameplayAllocationCollections.js";
import type { GameplaySensitivityParameterBinding } from "./gameplaySensitivityFunctions.js";

export type GameplayInputConditionPatternQuery = GameplayPlayGuideQuery & {
  index: GameplayPlayGuideIndex;
  input_conditions: readonly GameplayInputConditionAnalysis[];
};
export type GameplayInputConditionPatternLiteral = {
  read: GameplayAccess;
  input: CartridgeGameplayReport["input_candidates"][number];
  bit: number;
  value: 0 | 1;
  coordinate: { order: number; term: number };
  cofactors: { zero: number; one: number };
  source_refs: readonly string[];
};
export type GameplayInputConditionPatternCandidate = {
  root: number;
  equivalent: boolean;
};
export type GameplayInputConditionPattern = {
  context: Pick<
    GameplayInputConditionPatternQuery,
    "index" | "scope" | "labels"
  >;
  analysis: GameplayInputConditionAnalysis;
  rule: GameplayInputConditionAnalysis["formula"]["decision"]["rule"];
  root: number;
  kind: "literal" | "all" | "any" | "partial" | "constant";
  constant: boolean | null;
  necessary: readonly GameplayInputConditionPatternLiteral[];
  sufficient: readonly GameplayInputConditionPatternLiteral[];
  all: GameplayInputConditionPatternCandidate | null;
  any: GameplayInputConditionPatternCandidate | null;
  assumptions: GameplayInputConditionAnalysis["formula"]["functions"]["assumptions"];
  reasons: GameplayInputConditionAnalysis["formula"]["reasons"];
  source_refs: readonly string[];
  status: "unverified-game-meaning";
};

type Literal = GameplayInputConditionPatternLiteral;
type Query = GameplayInputConditionPatternQuery;

function originalInput(read: GameplayAccess, query: Query) {
  query.allocation?.reserve(
    128 + read.source_ref.length * 2,
    "input-condition-pattern-input-key",
  );
  const input = query.index.inputs.get(read.source_ref);
  return input !== undefined &&
    query.clues.input_candidates.includes(input) &&
    query.clues.memory_accesses.includes(read) &&
    query.index.accesses.get(read.source_ref) === read &&
    read.kind === "read" &&
    read.purpose === "data" &&
    query.scope.has(read.point_id) &&
    input.access_ref === read.source_ref &&
    input.point_id === read.point_id
    ? input
    : null;
}

class ConditionPattern {
  private readonly necessary: Literal[];
  private readonly sufficient: Literal[];
  private readonly support: ReadonlySet<number>;
  constructor(
    private readonly query: Query,
    private readonly analysis: GameplayInputConditionAnalysis,
  ) {
    const support = analysis.formula.functions.f.support(analysis.formula.root);
    query.allocation?.reserve(
      768 + support.length * 128,
      "input-condition-pattern-owner",
    );
    this.necessary = [];
    this.sufficient = [];
    this.support = new Set(support);
  }
  private bit(
    read: GameplayAccess,
    input: Literal["input"],
    binding: GameplaySensitivityParameterBinding,
    bit: number,
  ) {
    const order = binding.orders[bit]!,
      term = binding.bits[bit]!;
    if (!this.support.has(order)) return;
    const { root, functions } = this.analysis.formula,
      zero = functions.f.restrict(root, order, false),
      one = functions.f.restrict(root, order, true);
    for (let index = 0; index < 2; index++) {
      const value = index === 0 ? 0 : 1,
        necessary = (value === 0 ? one : zero) === 0,
        sufficient = (value === 0 ? zero : one) === 1;
      if (!necessary && !sufficient) continue;
      this.query.allocation?.reserve(512, "input-condition-pattern-literal");
      const literal: Literal = {
        read,
        input,
        bit,
        value,
        coordinate: { order, term },
        cofactors: { zero, one },
        source_refs: gameplayReferences(
          this.query.allocation,
          "input-condition-pattern-literal-proof",
          [read.source_ref],
        ),
      };
      if (necessary) this.necessary.push(literal);
      if (sufficient) this.sufficient.push(literal);
    }
  }
  private literals() {
    const { formula } = this.analysis;
    this.query.allocation?.reserve(
      256 + formula.inputs.length * 128,
      "input-condition-pattern-reads",
    );
    const seen = new Set<GameplayAccess>();
    for (const read of formula.inputs) {
      if (seen.has(read)) continue;
      seen.add(read);
      const input = originalInput(read, this.query),
        binding = formula.functions.parameterBinding(read);
      if (
        input === null ||
        binding === null ||
        binding.bits.length !== 8 ||
        binding.orders.length !== 8
      )
        continue;
      for (let bit = 0; bit < 8; bit++) this.bit(read, input, binding, bit);
    }
  }
  private candidate(literals: readonly Literal[], operation: "and" | "or") {
    if (literals.length === 0) return null;
    const { f } = this.analysis.formula.functions;
    let root = operation === "and" ? 1 : 0;
    for (const literal of literals) {
      const term =
        literal.value === 1
          ? literal.coordinate.term
          : f.not(literal.coordinate.term);
      root = f[operation](root, term);
    }
    this.query.allocation?.reserve(128, "input-condition-pattern-candidate");
    return { root, equivalent: root === this.analysis.formula.root };
  }
  project(): GameplayInputConditionPattern | null {
    const { formula } = this.analysis,
      { root } = formula,
      constant = root < 2;
    if (!constant) this.literals();
    if (
      !constant &&
      this.necessary.length === 0 &&
      this.sufficient.length === 0
    )
      return null;
    const all = this.candidate(this.necessary, "and"),
      any = this.candidate(this.sufficient, "or"),
      kind = constant
        ? "constant"
        : (all?.equivalent && this.necessary.length === 1) ||
            (any?.equivalent && this.sufficient.length === 1)
          ? "literal"
          : all?.equivalent
            ? "all"
            : any?.equivalent
              ? "any"
              : "partial";
    this.query.allocation?.reserve(768, "input-condition-pattern-result");
    return {
      context: {
        index: this.query.index,
        scope: this.query.scope,
        labels: this.query.labels,
      },
      analysis: this.analysis,
      rule: formula.decision.rule,
      root,
      kind,
      constant: constant ? root === 1 : null,
      necessary: this.necessary,
      sufficient: this.sufficient,
      all,
      any,
      assumptions: formula.functions.assumptions,
      reasons: formula.reasons,
      source_refs: gameplayReferences(
        this.query.allocation,
        "input-condition-pattern-proof",
        formula.source_refs,
        [formula.decision.rule.edge_ref],
        gameplayReferenceValues(
          this.necessary,
          (literal) => literal.source_refs,
        ),
        gameplayReferenceValues(
          this.sufficient,
          (literal) => literal.source_refs,
        ),
      ),
      status: "unverified-game-meaning",
    };
  }
}

/** Necessary/sufficient literals describe one retained Boolean condition, never execution feasibility. */
export function projectGameplayInputConditionPatterns(
  original: GameplayInputConditionPatternQuery,
): readonly GameplayInputConditionPattern[] {
  if (original.input_conditions.length === 0) return [];
  const allocation = original.allocation ?? original.labels.allocation;
  allocation?.reserve(
    768 + original.input_conditions.length * 256,
    "input-condition-patterns",
  );
  const query = { ...original, allocation },
    result: GameplayInputConditionPattern[] = [],
    seen = new Set<GameplayInputConditionAnalysis>();
  for (const analysis of query.input_conditions) {
    if (seen.has(analysis)) continue;
    seen.add(analysis);
    if (!gameplayConditionFormulaMatches(analysis.formula, query)) continue;
    const pattern = new ConditionPattern(query, analysis).project();
    if (pattern !== null) result.push(pattern);
  }
  return result;
}
