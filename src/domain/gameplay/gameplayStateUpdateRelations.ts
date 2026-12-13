import type { GameplayAccess, GameplayEffect } from "./cartridgeGameplay.js";
import type {
  GameplayStateBehaviorBefore,
  GameplayStateBehaviorSources,
} from "./gameplayStateBehaviorSources.js";
import { GameplayConditionFormulaValues } from "./gameplayConditionFormulaValues.js";
import {
  GameplaySensitivityFunctions,
  type GameplaySensitivityReason,
} from "./gameplaySensitivityFunctions.js";
import type {
  GameplayConditionFormulaQuery,
  GameplayConditionFormulaReason,
} from "./gameplayConditionFormulaSuppliers.js";
import type { GameplayFormulaByte } from "./gameplayFormulaTask.js";
import {
  gameplayStateUpdateFunctions,
  type GameplayStateUpdateFacts,
} from "./gameplayStateUpdateFunctions.js";
import type { GameplaySensitivityAssumption } from "./gameplaySensitivityArithmetic.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayReferenceValues } from "./gameplayAllocationCollections.js";
import {
  gameplayStateUpdateBefore,
  gameplayStateUpdateContextMatches,
  gameplayStateUpdateFlowProofsMatch,
  registerGameplayStateUpdateFormula,
} from "./gameplayStateUpdateFormula.js";
import { GameplayStateUpdateSources } from "./gameplayStateUpdateSources.js";

export type GameplayStateUpdateDomain =
  | "independent-original-reads"
  | "derived-original-source"
  | "unknown-source";
export type GameplayStateUpdateOutput = {
  write: GameplayAccess;
  slot: 0 | 1;
  before: GameplayStateBehaviorBefore;
  read: GameplayAccess;
};
export type GameplayStateUpdateRelation = Omit<
  GameplayStateUpdateFacts,
  "reasons"
> & {
  context: Pick<GameplayConditionFormulaQuery, "index" | "scope" | "labels">;
  effect: GameplayEffect;
  width_bits: 8 | 16;
  outputs: readonly GameplayStateUpdateOutput[];
  domain: GameplayStateUpdateDomain;
  assumptions: readonly GameplaySensitivityAssumption[];
  reasons: readonly (
    | GameplayConditionFormulaReason
    | GameplaySensitivityReason
    | "incomplete-target-word"
  )[];
  source_refs: readonly string[];
};
type Query = GameplayConditionFormulaQuery & {
  sources: GameplayStateBehaviorSources;
};
type Selected = {
  output: GameplayStateUpdateOutput;
  before: GameplayFormulaByte;
  after: GameplayFormulaByte;
};
type Functions = GameplaySensitivityFunctions<
  { access: GameplayAccess },
  GameplayConditionFormulaReason
>;

function selection(
  effect: GameplayEffect,
  before: readonly GameplayStateBehaviorBefore[],
  graph: GameplayConditionFormulaValues,
  query: Query,
): Selected[] {
  graph.allocation?.reserve(
    512 + before.length * 256,
    "state-update-before-bindings",
  );
  const result: Selected[] = [],
    slots = new Map<0 | 1 | null, number>(),
    references = new Map<string, number>();
  for (const part of before) {
    graph.allocation?.reserve(
      128 + part.write.source_ref.length * 2,
      "state-update-before-key",
    );
    slots.set(part.slot, (slots.get(part.slot) ?? 0) + 1);
    references.set(
      part.write.source_ref,
      (references.get(part.write.source_ref) ?? 0) + 1,
    );
  }
  for (const part of before) {
    if (
      slots.get(part.slot) !== 1 ||
      references.get(part.write.source_ref) !== 1
    )
      continue;
    const original = gameplayStateUpdateBefore(effect, part, query);
    if (original === null) continue;
    const output = graph.write(
      effect,
      original.write.source_ref,
      original.slot,
    );
    if (output === null) continue;
    graph.allocation?.reserve(384, "state-update-selected-byte");
    result.push({
      output: original,
      before: graph.read(original.read),
      after: output,
    });
  }
  return result;
}

function domain(
  selected: readonly Selected[],
  graph: GameplayConditionFormulaValues,
  functions: Functions,
): GameplayStateUpdateDomain {
  let derived = false;
  for (const item of selected) {
    if (
      graph
        .bits(item.before)
        .some((term) => functions.unknownReasons(term).length > 0)
    )
      return "unknown-source";
    if (item.before.task.plan.kind !== "read") derived = true;
  }
  return derived ? "derived-original-source" : "independent-original-reads";
}

function relation(
  effect: GameplayEffect,
  selected: readonly Selected[],
  graph: GameplayConditionFormulaValues,
): GameplayStateUpdateRelation {
  const functions = graph.functions,
    query = graph.query;
  graph.allocation?.reserve(
    1024 + graph.tasks.length * 192,
    "state-update-relation",
  );
  const before = selected.flatMap((item) => graph.bits(item.before)),
    after = selected.flatMap((item) => graph.bits(item.after)),
    facts = gameplayStateUpdateFunctions(before, after, {
      functions,
      allocation: graph.allocation,
    });
  return {
    ...facts,
    context: { index: query.index, scope: query.scope, labels: query.labels },
    effect,
    width_bits: before.length === 16 ? 16 : 8,
    outputs: selected.map((item) => item.output),
    domain: domain(selected, graph, functions),
    assumptions: functions.assumptions,
    source_refs: gameplayReferences(
      graph.allocation,
      "state-update-proof",
      effect.source_refs,
      gameplayReferenceValues(selected, ({ output }) => [
        output.read.source_ref,
        output.write.source_ref,
      ]),
      gameplayReferenceValues(selected, ({ output }) =>
        output.before.proof.kind === "store-read"
          ? output.before.proof.packet.source_refs
          : [],
      ),
      gameplayReferenceValues(graph.tasks, (task) => task.source_refs),
      gameplayReferenceValues(
        graph.suppliers.suppliers,
        (supplier) => supplier.source_refs,
      ),
    ),
  };
}

/** Bind original target-before proofs and final-write roots in one unchanged source domain. */
export function projectGameplayStateUpdateRelations(
  effect: GameplayEffect,
  before: readonly GameplayStateBehaviorBefore[],
  original: Query,
): readonly GameplayStateUpdateRelation[] {
  const allocation =
    original.allocation ??
    original.labels.allocation ??
    original.sources.query.allocation;
  allocation?.reserve(1024 + before.length * 256, "state-update-relations");
  const query = { ...original, allocation };
  if (
    !gameplayStateUpdateContextMatches(effect, query) ||
    before.every(
      (part) => part.slot === null || part.proof.kind === "unknown",
    ) ||
    !gameplayStateUpdateFlowProofsMatch(query)
  )
    return [];
  const bound =
      64 +
      (query.clues.value_provenance?.nodes.length ?? 0) * 16 +
      query.clues.memory_accesses.length * 12 +
      query.clues.state_changes.length * 8,
    functions = new GameplaySensitivityFunctions<
      { access: GameplayAccess },
      GameplayConditionFormulaReason
    >(bound, allocation),
    graph = new GameplayConditionFormulaValues(query, functions),
    selected = selection(effect, before, graph, query);
  if (selected.length === 0) return [];
  graph.compile();
  allocation?.reserve(256 + selected.length * 384, "state-update-results");
  const result = selected.map((item) => relation(effect, [item], graph));
  const low = selected.find((item) => item.output.slot === 0),
    high = selected.find((item) => item.output.slot === 1);
  if (
    effect.width_bits === 16 &&
    low !== undefined &&
    high !== undefined &&
    low.output.write.space === high.output.write.space &&
    low.output.write.address !== null &&
    high.output.write.address === low.output.write.address + 1
  )
    result.push(relation(effect, [low, high], graph));
  else if (effect.width_bits === 16)
    for (const item of result)
      item.reasons = [...item.reasons, "incomplete-target-word"];
  for (const item of result) retainFormula(item, selected, graph, query);
  return result;
}

function retainFormula(
  relation: GameplayStateUpdateRelation,
  selected: readonly Selected[],
  graph: GameplayConditionFormulaValues,
  query: Query,
) {
  graph.allocation?.reserve(
    512 + relation.outputs.length * 384,
    "state-update-formula-bindings",
  );
  const before: number[] = [],
    after: number[] = [],
    roots: Parameters<GameplayConditionFormulaValues["trace"]>[0][number][] =
      [];
  for (const output of relation.outputs) {
    const part = selected.find((entry) => entry.output === output);
    if (part === undefined)
      throw new TypeError(
        "State-update formula lost its original selected byte",
      );
    before.push(...graph.bits(part.before));
    after.push(...graph.bits(part.after));
    roots.push(
      {
        kind: "byte",
        byte: part.before,
        role: "target-before",
        slot: output.slot,
      },
      {
        kind: "byte",
        byte: part.after,
        role: "final-write",
        slot: output.slot,
      },
    );
  }
  const trace = graph.trace(roots);
  registerGameplayStateUpdateFormula({
    relation,
    query,
    functions: graph.functions,
    before,
    after,
    trace,
    semantics: new GameplayStateUpdateSources(graph, trace, relation.outputs),
  });
}
