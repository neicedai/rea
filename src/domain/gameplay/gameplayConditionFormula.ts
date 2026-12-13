import type { GameplayAccess } from "./cartridgeGameplay.js";
import type { GameplayConditionDecision } from "./gameplayConditionDecision.js";
import { GameplaySensitivityFunctions } from "./gameplaySensitivityFunctions.js";
import {
  GameplayConditionFormulaValues,
  type GameplayFormulaByte,
} from "./gameplayConditionFormulaValues.js";
import type {
  GameplayConditionFormulaQuery,
  GameplayConditionFormulaReason,
  GameplayConditionFormulaSupplier,
} from "./gameplayConditionFormulaSuppliers.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayReferenceValues } from "./gameplayAllocationCollections.js";
import {
  gameplayValueId,
  gameplayComparisonId,
  gameplayMemoryTestId,
} from "./gameplayValueProvenanceGraph.js";
import { gameplayRegisterResultId } from "./gameplayRegisterResultGraph.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import { gameplayMemoryTestSourceMatches } from "./gameplayValueSourceQualification.js";
import type {
  GameplayFormulaTrace,
  GameplayFormulaTraceRoot,
} from "./gameplayFormulaTrace.js";
import { gameplayFormulaTraceMatches } from "./gameplayFormulaTrace.js";
import { GameplayFormulaTraceScope } from "./gameplayFormulaTraceScope.js";

export type GameplayConditionFormula = {
  decision: GameplayConditionDecision;
  functions: GameplaySensitivityFunctions<
    { access: GameplayAccess },
    GameplayConditionFormulaReason
  >;
  root: number;
  inputs: readonly GameplayAccess[];
  suppliers: readonly GameplayConditionFormulaSupplier[];
  source_refs: string[];
  reasons: readonly GameplayConditionFormulaReason[];
  trace: GameplayFormulaTrace;
};
type OriginalFormula = {
  clues: GameplayConditionFormulaQuery["clues"];
  decision: GameplayConditionDecision;
  native: GameplayConditionDecision["native"];
  native_root: unknown;
  native_producer: unknown;
  native_flag: unknown;
  qualification: unknown;
  rule: GameplayConditionDecision["rule"];
  condition: GameplayConditionDecision["rule"]["condition"];
  predicate: GameplayConditionDecision["rule"]["condition"]["predicate"];
  memory_result: GameplayConditionDecision["rule"]["condition"]["memory_result"];
  flag: GameplayConditionDecision["rule"]["condition"]["flag"];
  required_value: boolean;
  functions: GameplayConditionFormula["functions"];
  boolean_functions: GameplayConditionFormula["functions"]["f"];
  root: number;
  trace: GameplayFormulaTrace;
  inputs: GameplayConditionFormula["inputs"];
  input_values: GameplayConditionFormula["inputs"];
  suppliers: GameplayConditionFormula["suppliers"];
  supplier_values: GameplayConditionFormula["suppliers"];
  source_refs: GameplayConditionFormula["source_refs"];
  source_values: readonly string[];
  reasons: GameplayConditionFormula["reasons"];
  reason_values: GameplayConditionFormula["reasons"];
  flow_records: GameplayConditionFormulaQuery["clues"]["memory_flows"];
  flow_proofs: GameplayConditionFormulaQuery["index"]["memory_flow_proofs"];
};
let originalFormulas:
  | WeakMap<GameplayConditionFormula, OriginalFormula>
  | undefined;
import { gameplayConditionFormulaMemoryTestInputs } from "./gameplayConditionFormulaMemoryTests.js";

function registerFormula(
  formula: GameplayConditionFormula,
  query: GameplayConditionFormulaQuery,
) {
  const { decision, functions } = formula,
    { native, rule } = decision;
  (query.allocation ?? query.labels.allocation)?.reserve(
    1536 +
      (formula.inputs.length +
        formula.suppliers.length +
        formula.source_refs.length +
        formula.reasons.length) *
        128,
    "condition-formula-owner",
  );
  originalFormulas ??= new WeakMap();
  originalFormulas.set(formula, {
    clues: query.clues,
    decision,
    native,
    native_root: native.kind === "unavailable" ? null : native.root,
    native_producer: native.kind === "unavailable" ? null : native.producer,
    native_flag: native.kind === "unavailable" ? null : native.native,
    qualification: native.kind === "unavailable" ? null : native.qualification,
    rule,
    condition: rule.condition,
    predicate: rule.condition.predicate,
    memory_result: rule.condition.memory_result,
    flag: rule.condition.flag,
    required_value: rule.condition.value,
    functions,
    boolean_functions: functions.f,
    root: formula.root,
    trace: formula.trace,
    inputs: formula.inputs,
    input_values: [...formula.inputs],
    suppliers: formula.suppliers,
    supplier_values: [...formula.suppliers],
    source_refs: formula.source_refs,
    source_values: [...formula.source_refs],
    reasons: formula.reasons,
    reason_values: [...formula.reasons],
    flow_records: query.clues.memory_flows,
    flow_proofs: query.index.memory_flow_proofs,
  });
  return formula;
}

type Root =
  | {
      kind: "comparison";
      left: GameplayFormulaByte[];
      right: GameplayFormulaByte[];
    }
  | {
      kind: "operation";
      task: ReturnType<GameplayConditionFormulaValues["value"]>["task"];
    }
  | { kind: "register-result"; sources: GameplayFormulaByte[] }
  | ({ kind: "memory-test"; width_bits: 8 | 16 } & ReturnType<
      typeof gameplayConditionFormulaMemoryTestInputs
    >)
  | {
      kind: "memory-result";
      task: ReturnType<GameplayConditionFormulaValues["memory"]>;
    };
function traceRoots(
  root: Root,
  decision: GameplayConditionDecision,
): GameplayFormulaTraceRoot[] {
  if (root.kind === "operation" || root.kind === "memory-result")
    return [
      {
        kind: "producer",
        task: root.task,
        flag: decision.rule.condition.flag,
        role: root.kind,
      },
    ];
  const result: GameplayFormulaTraceRoot[] = [];
  const append = (bytes: readonly GameplayFormulaByte[], role: string) => {
    for (const [slot, byte] of bytes.entries())
      result.push({ kind: "byte", byte, role, slot: slot === 0 ? 0 : 1 });
  };
  if (root.kind === "comparison") {
    append(root.left, "comparison-left");
    append(root.right, "comparison-right");
  } else if (root.kind === "register-result")
    append(
      decision.rule.condition.flag === "n"
        ? [root.sources[root.sources.length - 1]!]
        : root.sources,
      "register-result",
    );
  else {
    append(root.inputs, "memory-test-old-operand");
    append(root.register_inputs, "memory-test-before-a");
  }
  return result;
}
function canonical(
  decision: GameplayConditionDecision,
  query: GameplayConditionFormulaQuery,
) {
  const { rule, native } = decision,
    allocation = query.allocation ?? query.labels.allocation;
  if (
    query.index.rules.get(rule.edge_ref) !== rule ||
    rule.admission !== "followed" ||
    !query.scope.has(rule.branch.id) ||
    native.kind === "unavailable"
  )
    return false;
  if (native.kind === "memory-result") {
    allocation?.reserve(
      128 + native.producer.point.id.length * 2,
      "condition-formula-root-effect-key",
    );
    return (
      rule.condition.memory_result === native.root &&
      query.index.effects.get(gameplayEffectId(native.producer.point.id)) ===
        native.producer &&
      query.clues.state_changes.includes(native.producer) &&
      query.scope.has(native.producer.point.id)
    );
  }
  if (
    query.index.value_conditions
      ?.get(rule.branch.id)
      ?.get(rule.condition.flag) !== native.root
  )
    return false;
  return valueOwner(native, query);
}
function originalFields(
  formula: GameplayConditionFormula,
  original: OriginalFormula,
) {
  const { decision, functions } = formula,
    { rule, native } = decision;
  return (
    decision === original.decision &&
    native === original.native &&
    rule === original.rule &&
    rule.condition === original.condition &&
    rule.condition.predicate === original.predicate &&
    rule.condition.memory_result === original.memory_result &&
    rule.condition.flag === original.flag &&
    rule.condition.value === original.required_value &&
    native.kind !== "unavailable" &&
    native.root === original.native_root &&
    native.producer === original.native_producer &&
    native.native === original.native_flag &&
    native.qualification === original.qualification &&
    functions === original.functions &&
    functions.f === original.boolean_functions &&
    formula.root === original.root &&
    formula.trace === original.trace
  );
}
function sameItems<T>(values: readonly T[], original: readonly T[]) {
  return (
    values.length === original.length &&
    values.every((value, index) => value === original[index])
  );
}
function originalCollections(
  formula: GameplayConditionFormula,
  original: OriginalFormula,
) {
  return (
    formula.inputs === original.inputs &&
    sameItems(formula.inputs, original.input_values) &&
    formula.suppliers === original.suppliers &&
    sameItems(formula.suppliers, original.supplier_values) &&
    formula.source_refs === original.source_refs &&
    sameItems(formula.source_refs, original.source_values) &&
    formula.reasons === original.reasons &&
    sameItems(formula.reasons, original.reason_values)
  );
}
function originalFlows(
  original: OriginalFormula,
  query: GameplayConditionFormulaQuery,
) {
  const records = query.clues.memory_flows,
    proofs = query.index.memory_flow_proofs;
  return (
    records === original.flow_records &&
    proofs === original.flow_proofs &&
    (records === undefined
      ? proofs === undefined
      : proofs !== undefined && sameItems(records, proofs))
  );
}
/** Consume only the producer's original compiled formula, with its current exact native root and scoped sources. */
export function gameplayConditionFormulaMatches(
  formula: GameplayConditionFormula,
  query: GameplayConditionFormulaQuery,
): boolean {
  const original = originalFormulas?.get(formula),
    allocation = query.allocation ?? query.labels.allocation;
  allocation?.reserve(
    512 +
      formula.decision.rule.edge_ref.length * 2 +
      (formula.inputs.length +
        formula.suppliers.length +
        formula.source_refs.length +
        formula.reasons.length) *
        64,
    "condition-formula-identity",
  );
  return (
    original !== undefined &&
    original.clues === query.clues &&
    originalFields(formula, original) &&
    originalCollections(formula, original) &&
    originalFlows(original, query) &&
    query.clues.conditional_rules.includes(formula.decision.rule) &&
    canonical(formula.decision, query) &&
    gameplayFormulaTraceMatches(formula.trace, query) &&
    new GameplayFormulaTraceScope(query).matches(formula.trace)
  );
}
function valueOwner(
  native: Exclude<
    GameplayConditionDecision["native"],
    { kind: "memory-result" | "unavailable" }
  >,
  query: GameplayConditionFormulaQuery,
) {
  const allocation = query.allocation ?? query.labels.allocation;
  if (native.kind === "memory-test")
    return (
      query.clues.value_provenance?.memory_tests?.includes(native.producer) ===
        true &&
      query.index.memory_tests?.get(
        gameplayMemoryTestId(native.producer.id, allocation),
      ) === native.producer &&
      gameplayMemoryTestSourceMatches(
        native.producer,
        query.index.source,
        query.index.value_qualification,
      ) &&
      query.scope.has(native.producer.point_id)
    );
  if (native.kind === "comparison")
    return (
      query.clues.value_provenance?.comparisons?.includes(native.producer) ===
        true &&
      query.index.comparisons.get(
        gameplayComparisonId(native.producer.id, allocation),
      ) === native.producer &&
      query.scope.has(native.producer.point_id)
    );
  if (native.kind === "operation")
    return (
      query.index.values.get(
        gameplayValueId(native.producer.id, allocation),
      ) === native.producer && query.scope.has(native.producer.point_id)
    );
  return (
    query.clues.value_provenance?.register_results?.includes(
      native.producer,
    ) === true &&
    query.index.register_results.get(
      gameplayRegisterResultId(native.producer.id, allocation),
    ) === native.producer &&
    query.scope.has(native.producer.point_id)
  );
}
function roots(
  decision: GameplayConditionDecision,
  graph: GameplayConditionFormulaValues,
): Root | null {
  const { native } = decision;
  graph.allocation?.reserve(768, "condition-formula-root-inputs");
  if (native.kind === "comparison")
    return {
      kind: native.kind,
      left: native.producer.left.map((source) => graph.value(source)),
      right: native.producer.right.map((source) => graph.value(source)),
    };
  if (native.kind === "operation")
    return {
      kind: native.kind,
      task: graph.value({ node_id: native.producer.id, byte_position: 0 }).task,
    };
  if (native.kind === "register-result")
    return {
      kind: native.kind,
      sources: native.producer.sources.map((source) => graph.value(source)),
    };
  if (native.kind === "memory-result")
    return { kind: native.kind, task: graph.memory(native.producer) };
  if (native.kind === "memory-test")
    return {
      kind: native.kind,
      width_bits: native.producer.width_bits,
      ...gameplayConditionFormulaMemoryTestInputs(native.producer, graph),
    };
  return null;
}
function flag(
  root: Root,
  decision: GameplayConditionDecision,
  graph: GameplayConditionFormulaValues,
) {
  const f = graph.functions,
    selected = decision.rule.condition.flag;
  if (root.kind === "comparison")
    return selected === "v"
      ? f.opaque("unsupported-predicate", 1)[0]!
      : f.comparisonFlag(
          graph.tuple(root.left),
          graph.tuple(root.right),
          selected,
        );
  if (root.kind === "register-result") {
    const input = graph.tuple(root.sources);
    return selected === "z"
      ? f.comparisonFlag(
          input,
          input.map(() => 0),
          "z",
        )
      : selected === "n"
        ? input[input.length - 1]!
        : f.opaque("unsupported-predicate", 1)[0]!;
  }
  if (root.kind === "memory-test")
    return selected === "z"
      ? f.memoryTestFlag(root.width_bits, {
          inputs: graph.tuple(root.inputs),
          register_inputs: graph.tuple(root.register_inputs),
        })
      : f.opaque("unsupported-predicate", 1)[0]!;
  const plan = root.task.plan;
  if (root.kind === "operation" && plan.kind === "operation")
    return f.operationFlag(plan.source, graph.operands(root.task), selected);
  if (
    root.kind === "memory-result" &&
    plan.kind === "memory" &&
    selected !== "v"
  )
    return f.memoryFlag(
      plan.effect,
      {
        inputs: graph.tuple(plan.inputs),
        register_inputs: graph.tuple(plan.register_inputs),
      },
      selected,
    );
  return f.opaque("invalid-root", 1)[0]!;
}

/** Formalize exactly the admitted original flag; native samples never constrain its parameters. */
export function projectGameplayConditionFormula(
  decision: GameplayConditionDecision,
  original: GameplayConditionFormulaQuery,
): GameplayConditionFormula | null {
  if (!canonical(decision, original)) return null;
  const allocation = original.allocation ?? original.labels.allocation;
  allocation?.reserve(1024, "condition-formula");
  const query = { ...original, allocation },
    bound =
      64 +
      (query.clues.value_provenance?.nodes.length ?? 0) * 16 +
      query.clues.memory_accesses.length * 12 +
      query.clues.state_changes.length * 8,
    functions = new GameplaySensitivityFunctions<
      { access: GameplayAccess },
      GameplayConditionFormulaReason
    >(bound, allocation),
    graph = new GameplayConditionFormulaValues(query, functions),
    root = roots(decision, graph);
  if (root === null) return null;
  graph.compile();
  const actual = flag(root, decision, graph),
    truth = decision.rule.condition.value ? actual : functions.f.not(actual);
  return registerFormula(
    {
      decision,
      functions,
      root: truth,
      inputs: graph.inputs,
      suppliers: graph.suppliers.suppliers,
      reasons: functions.unknownReasons(truth),
      trace: graph.trace(traceRoots(root, decision)),
      source_refs: gameplayReferences(
        allocation,
        "condition-formula-proof",
        decision.source_refs,
        root.kind === "memory-test" ? root.source_refs : [],
        gameplayReferenceValues(graph.tasks, (task) => task.source_refs),
        gameplayReferenceValues(
          graph.suppliers.suppliers,
          (supplier) => supplier.source_refs,
        ),
      ),
    },
    query,
  );
}
