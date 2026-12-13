import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayStateConditionBinding } from "./gameplayStateConditionBindings.js";
import type {
  GameplayStateConditionChange,
  GameplayStateConditionChangeCase,
  GameplayStateConditionChangeReason,
  GameplayStateConditionCaseBeforeValues,
} from "./gameplayStateConditionChanges.js";
import type { GameplayStateUpdateFormula } from "./gameplayStateUpdateFormula.js";
import {
  gameplayStateConditionImages,
  type GameplayStateConditionImageResult,
} from "./gameplayStateConditionImages.js";
import type { GameplayNumericValueSets } from "./gameplayNumericValueSets.js";

type Bits = readonly number[];
type OriginalCase = Omit<GameplayStateConditionChangeCase, "before_values">;
type ImageOwner = {
  binding: GameplayStateConditionBinding;
  formula: GameplayStateUpdateFormula;
  sets: GameplayNumericValueSets;
  allocation: GameplayAllocation | undefined;
};

function predicate(
  binding: GameplayStateConditionBinding,
  values: Bits,
  formula: GameplayStateUpdateFormula,
) {
  const { functions } = formula,
    retained = binding.state.predicate,
    constant = Array.from(
      { length: values.length },
      (_, bit) => (binding.literal >> bit) & 1,
    ),
    left = binding.role === "lhs" ? values : constant,
    right = binding.role === "rhs" ? values : constant;
  if (retained.kind === "wrapped-subtraction-sign") {
    const sign = functions.comparisonFlag(left, right, "n");
    return retained.is_set ? sign : functions.f.not(sign);
  }
  const equal = retained.operator === "eq" || retained.operator === "ne",
    root = functions.comparisonFlag(left, right, equal ? "z" : "c");
  return retained.operator === "eq" || retained.operator === "unsigned-ge"
    ? root
    : functions.f.not(root);
}
function vectorValue(
  values: Bits,
  formula: GameplayStateUpdateFormula,
  assignment: ReadonlyMap<number, boolean>,
) {
  let result = 0;
  for (const [bit, term] of values.entries()) {
    const value = formula.functions.f.evaluate(term, assignment);
    if (value === null) return null;
    if (value) result |= 1 << bit;
  }
  return result;
}
function completeAssignment(
  root: number,
  binding: GameplayStateConditionBinding,
  formula: GameplayStateUpdateFormula,
  allocation?: GameplayAllocation,
) {
  const { functions } = formula,
    partial = functions.f.witness(root);
  if (partial === null) return null;
  allocation?.reserve(
    512 + functions.parameters.length * 1024,
    "state-condition-assignment",
  );
  const assignment = new Map<number, boolean>(partial);
  for (const parameter of functions.parameters) {
    const original = functions.parameterBinding(parameter.key);
    if (original === null) return null;
    for (const order of original.orders)
      if (!assignment.has(order)) assignment.set(order, false);
  }
  for (const values of [binding.before, binding.after])
    for (const term of values)
      for (const order of functions.f.support(term)) {
        if (assignment.has(order)) continue;
        allocation?.reserve(128, "state-condition-assignment-support");
        assignment.set(order, false);
      }
  return assignment;
}
function witness(
  root: number,
  binding: GameplayStateConditionBinding,
  formula: GameplayStateUpdateFormula,
  allocation?: GameplayAllocation,
): GameplayStateConditionChangeCase["witness"] {
  for (const values of [binding.before, binding.after])
    for (const term of values)
      if (formula.functions.unknownReasons(term).length > 0) return null;
  const assignment = completeAssignment(root, binding, formula, allocation);
  if (
    assignment === null ||
    formula.functions.f.evaluate(root, assignment) !== true
  )
    return null;
  const before_value = vectorValue(binding.before, formula, assignment),
    after_value = vectorValue(binding.after, formula, assignment);
  if (before_value === null || after_value === null) return null;
  allocation?.reserve(
    256 + formula.functions.parameters.length * 192,
    "state-condition-witness",
  );
  const parameters: NonNullable<
    GameplayStateConditionChangeCase["witness"]
  >["parameters"][number][] = [];
  for (const parameter of formula.functions.parameters) {
    const original = formula.functions.parameterBinding(parameter.key);
    if (original === null) return null;
    const value = vectorValue(original.bits, formula, assignment);
    if (value === null) return null;
    parameters.push({ access: parameter.parameter.access, value });
  }
  return { before_value, after_value, parameters };
}

function ambiguity(
  original: OriginalCase,
  value: number,
  owner: ImageOwner,
): GameplayStateConditionCaseBeforeValues["ambiguity"] {
  const { binding, formula, allocation } = owner,
    { functions } = formula,
    f = functions.f;
  allocation?.reserve(
    512 + binding.before.length * 64,
    "state-condition-same-value",
  );
  const literal = binding.before.map((_, bit) => (value >> bit) & 1),
    sameValue = functions.comparisonFlag(binding.before, literal, "z"),
    matching = witness(
      f.and(sameValue, original.root),
      binding,
      formula,
      allocation,
    ),
    alternative = witness(
      f.and(sameValue, f.not(original.root)),
      binding,
      formula,
      allocation,
    );
  if (matching === null || alternative === null) return null;
  if (matching.before_value !== value || alternative.before_value !== value)
    throw new TypeError(
      "Projected same-value witnesses disagree with the original operand",
    );
  return { before_value: value, matching, alternative };
}

function caseValues(
  image: GameplayStateConditionImageResult<
    OriginalCase,
    GameplayStateConditionChangeReason
  >["cases"][number],
  owner: ImageOwner,
): GameplayStateConditionCaseBeforeValues {
  const { possible, guaranteed } = image,
    { allocation, formula, binding } = owner;
  allocation?.reserve(512, "state-condition-case-values");
  if (possible.status !== "exact" || guaranteed.status !== "exact")
    return { possible, guaranteed, ambiguity: null, reasons: [] };
  const difference = owner.sets.difference(possible.set, guaranteed.set),
    value = difference.min;
  if (value === null)
    return { possible, guaranteed, ambiguity: null, reasons: [] };
  allocation?.reserve(256, "state-condition-ambiguity-reasons");
  const reasons = new Set<GameplayStateConditionChangeReason>();
  for (const values of [binding.before, binding.after])
    for (const root of values)
      for (const reason of formula.functions.unknownReasons(root)) {
        allocation?.reserve(64, "state-condition-ambiguity-reason");
        reasons.add(reason);
      }
  const pair = reasons.size === 0 ? ambiguity(image.case, value, owner) : null;
  if (pair === null && reasons.size === 0) reasons.add("incomplete-assignment");
  allocation?.reserve(
    128 + reasons.size * 64,
    "state-condition-ambiguity-reason-result",
  );
  return { possible, guaranteed, ambiguity: pair, reasons: [...reasons] };
}

/** Four joint outcomes in the single retained source domain; no fresh state variables. */
export function gameplayStateConditionTruth(
  binding: GameplayStateConditionBinding,
  formula: GameplayStateUpdateFormula,
  allocation?: GameplayAllocation,
): Pick<
  GameplayStateConditionChange,
  | "before"
  | "after"
  | "before_root"
  | "after_root"
  | "before_values"
  | "cases"
  | "reasons"
> {
  allocation?.reserve(
    4096 + formula.reasons.length * 64,
    "state-condition-truth",
  );
  const { functions } = formula,
    f = functions.f,
    before_root = predicate(binding, binding.before, formula),
    after_root = predicate(binding, binding.after, formula),
    cases: OriginalCase[] = [],
    reasons = new Set<GameplayStateConditionChangeReason>(formula.reasons);
  for (const before_satisfies of [false, true])
    for (const after_satisfies of [false, true]) {
      const root = f.and(
          before_satisfies ? before_root : f.not(before_root),
          after_satisfies ? after_root : f.not(after_root),
        ),
        unknown = functions.unknownReasons(root),
        status =
          root === 0
            ? "impossible"
            : unknown.length > 0
              ? "unknown"
              : root === 1
                ? "always"
                : "conditional";
      for (const reason of unknown) reasons.add(reason);
      const example =
        status === "impossible" || status === "unknown"
          ? null
          : witness(root, binding, formula, allocation);
      cases.push({
        before_satisfies,
        after_satisfies,
        root,
        status,
        reasons: unknown,
        witness: example,
      });
    }
  for (const values of [binding.before, binding.after])
    for (const root of values)
      for (const reason of functions.unknownReasons(root)) reasons.add(reason);
  allocation?.reserve(128 + reasons.size * 64, "state-condition-reasons");
  const images = gameplayStateConditionImages({
    functions,
    before: binding.before,
    cases,
    ...(allocation === undefined ? {} : { allocation }),
  });
  allocation?.reserve(
    512 + cases.length * 512,
    "state-condition-value-products",
  );
  const owner: ImageOwner = {
      binding,
      formula,
      sets: images.owner,
      allocation,
    },
    completedCases = images.cases.map((image) =>
      Object.assign(image.case, { before_values: caseValues(image, owner) }),
    );
  return {
    before: binding.before,
    after: binding.after,
    before_root,
    after_root,
    before_values: {
      coordinate: images.coordinate,
      width_bits: images.width_bits,
      owner: images.owner,
      domain: images.domain,
    },
    cases: completedCases,
    reasons: [...reasons],
  };
}
