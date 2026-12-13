import type { GameplayEffect } from "./cartridgeGameplay.js";
import type {
  GameplayStateUpdateOutput,
  GameplayStateUpdateRelation,
} from "./gameplayStateUpdateRelations.js";
import type {
  GameplayStateBehaviorBefore,
  GameplayStateBehaviorSources,
} from "./gameplayStateBehaviorSources.js";
import type { GameplayConditionFormulaQuery } from "./gameplayConditionFormulaSuppliers.js";
import type { GameplaySensitivityFunctions } from "./gameplaySensitivityFunctions.js";
import type { GameplayAccess } from "./cartridgeGameplay.js";
import type { GameplayConditionFormulaReason } from "./gameplayConditionFormulaSuppliers.js";
import {
  gameplayFormulaTraceMatches,
  type GameplayFormulaTrace,
} from "./gameplayFormulaTrace.js";
import { GameplayFormulaTraceScope } from "./gameplayFormulaTraceScope.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import type { GameplayStateUpdateSources } from "./gameplayStateUpdateSources.js";

type Query = GameplayConditionFormulaQuery & {
  sources: GameplayStateBehaviorSources;
};
type Functions = GameplaySensitivityFunctions<
  { access: GameplayAccess },
  GameplayConditionFormulaReason
>;
export type GameplayStateUpdateFormula = Readonly<{
  relation: GameplayStateUpdateRelation;
  functions: Functions;
  before: readonly number[];
  after: readonly number[];
  trace: GameplayFormulaTrace;
  domain: GameplayStateUpdateRelation["domain"];
  assumptions: GameplayStateUpdateRelation["assumptions"];
  reasons: GameplayStateUpdateRelation["reasons"];
  source_refs: readonly string[];
}>;
type Registration = {
  relation: GameplayStateUpdateRelation;
  query: Query;
  functions: Functions;
  before: readonly number[];
  after: readonly number[];
  trace: GameplayFormulaTrace;
  semantics: GameplayStateUpdateSources;
};
type Original = {
  formula: GameplayStateUpdateFormula;
  query: Query;
  context: GameplayStateUpdateRelation["context"];
  effect: GameplayEffect;
  width: 8 | 16;
  outputs: GameplayStateUpdateRelation["outputs"];
  output_values: readonly {
    output: GameplayStateUpdateOutput;
    write: GameplayAccess;
    slot: 0 | 1;
    before: GameplayStateBehaviorBefore;
    proof: GameplayStateBehaviorBefore["proof"];
    read: GameplayAccess;
  }[];
  source: GameplayConditionFormulaQuery["clues"]["source"];
  provenance: GameplayConditionFormulaQuery["clues"]["value_provenance"];
  qualification: GameplayConditionFormulaQuery["index"]["value_qualification"];
  flows: GameplayConditionFormulaQuery["clues"]["memory_flows"];
  flow_values: GameplayConditionFormulaQuery["clues"]["memory_flows"];
  boolean_functions: Functions["f"];
  assumptions: GameplayStateUpdateRelation["assumptions"];
  assumption_values: readonly {
    original: GameplayStateUpdateRelation["assumptions"][number];
    operation: GameplayStateUpdateRelation["assumptions"][number]["operation"];
    parameter: GameplayStateUpdateRelation["assumptions"][number]["parameter"];
    value: GameplayStateUpdateRelation["assumptions"][number]["value"];
  }[];
  reasons: GameplayStateUpdateRelation["reasons"];
  source_refs: GameplayStateUpdateRelation["source_refs"];
  identity: boolean;
  constant: number | null;
  modular_delta: number | null;
  bits: GameplayStateUpdateRelation["bits"];
  bit_values: GameplayStateUpdateRelation["bits"];
  semantics: GameplayStateUpdateSources;
};
let originals: WeakMap<GameplayStateUpdateRelation, Original> | undefined;

export function gameplayStateUpdateContextMatches(
  effect: GameplayEffect,
  query: Query,
) {
  const original = query.sources.query;
  query.allocation?.reserve(
    128 + effect.point.id.length * 2,
    "state-update-effect-key",
  );
  return (
    original.index === query.index &&
    original.scope === query.scope &&
    original.labels === query.labels &&
    original.control_target_frontiers ===
      query.clues.control_target_frontiers &&
    query.clues.source === query.index.source &&
    query.index.effects.get(gameplayEffectId(effect.point.id)) === effect &&
    query.clues.state_changes.includes(effect) &&
    query.scope.has(effect.point.id)
  );
}

function consumeProof(counts: Map<object, number>, packet: object): boolean {
  const count = counts.get(packet);
  if (count === undefined) return false;
  if (count === 1) counts.delete(packet);
  else counts.set(packet, count - 1);
  return true;
}

/** Keep the complete original proof inventory even when its writer is outside the selected scope. */
export function gameplayStateUpdateFlowProofsMatch(
  query: GameplayConditionFormulaQuery,
): boolean {
  const current = query.clues.memory_flows,
    original = query.index.memory_flow_proofs,
    scoped = query.index.memory_flows;
  if (current === undefined)
    return original === undefined && scoped === undefined;
  if (original === undefined || scoped === undefined) return false;
  let indexed = 0;
  for (const group of scoped.values()) indexed += group.length;
  query.allocation?.reserve(
    512 + current.length * 128 + original.length * 256 + indexed * 128,
    "state-update-flow-proof-context",
  );
  const counts = new Map<object, number>();
  for (const packet of current)
    counts.set(packet, (counts.get(packet) ?? 0) + 1);
  for (const packet of original)
    if (!consumeProof(counts, packet)) return false;
  if (counts.size !== 0) return false;
  for (const packet of original)
    if (
      query.scope.has(packet.read_point_id) &&
      query.scope.has(packet.write_point_id)
    )
      counts.set(packet, (counts.get(packet) ?? 0) + 1);
  for (const [reference, group] of scoped)
    for (const packet of group)
      if (packet.read_ref !== reference || !consumeProof(counts, packet))
        return false;
  return counts.size === 0;
}

/** Authenticate a target-before separately from its saved-value source. */
export function gameplayStateUpdateBefore(
  effect: GameplayEffect,
  part: GameplayStateBehaviorBefore,
  query: Query,
): GameplayStateUpdateOutput | null {
  if (part.slot === null || part.proof.kind === "unknown") return null;
  const write = query.index.accesses.get(part.write.source_ref);
  if (
    write === undefined ||
    (write !== part.write && !effect.writes.includes(part.write)) ||
    !query.sources.actual(part.write)
  )
    return null;
  const proof = query.sources.before(
    effect,
    write,
    part.slot,
    query.allocation,
  );
  if (
    proof.kind === "unknown" ||
    proof.kind !== part.proof.kind ||
    proof.read !== part.proof.read ||
    (proof.kind === "store-read" &&
      (part.proof.kind !== "store-read" ||
        proof.packet !== part.proof.packet ||
        !query.clues.store_before_reads?.includes(proof.packet)))
  )
    return null;
  return { write, slot: part.slot, before: part, read: proof.read };
}

/** Called only after the original producer finishes byte/word qualification and reasons. */
export function registerGameplayStateUpdateFormula(record: Registration): void {
  const { relation, query, functions } = record;
  if (
    record.before.length !== relation.width_bits ||
    record.after.length !== relation.width_bits
  )
    throw new TypeError(
      "State-update formula requires its original architectural vectors",
    );
  query.allocation?.reserve(
    2048 +
      relation.outputs.length * 512 +
      (relation.width_bits +
        relation.source_refs.length +
        relation.reasons.length +
        relation.assumptions.length +
        (query.clues.memory_flows?.length ?? 0)) *
        192,
    "state-update-formula-owner",
  );
  const formula: GameplayStateUpdateFormula = Object.freeze({
    relation,
    functions,
    before: Object.freeze([...record.before]),
    after: Object.freeze([...record.after]),
    trace: record.trace,
    domain: relation.domain,
    assumptions: Object.freeze([...relation.assumptions]),
    reasons: Object.freeze([...relation.reasons]),
    source_refs: Object.freeze([...relation.source_refs]),
  });
  originals ??= new WeakMap();
  originals.set(relation, {
    formula,
    query,
    context: relation.context,
    effect: relation.effect,
    width: relation.width_bits,
    outputs: relation.outputs,
    output_values: relation.outputs.map((output) => ({
      output,
      write: output.write,
      slot: output.slot,
      before: output.before,
      proof: output.before.proof,
      read: output.read,
    })),
    source: query.clues.source,
    provenance: query.clues.value_provenance,
    qualification: query.index.value_qualification,
    flows: query.clues.memory_flows,
    flow_values:
      query.clues.memory_flows === undefined
        ? undefined
        : [...query.clues.memory_flows],
    boolean_functions: functions.f,
    assumptions: relation.assumptions,
    assumption_values: relation.assumptions.map((original) => ({
      original,
      operation: original.operation,
      parameter: original.parameter,
      value: original.value,
    })),
    reasons: relation.reasons,
    source_refs: relation.source_refs,
    identity: relation.identity,
    constant: relation.constant,
    modular_delta: relation.modular_delta,
    bits: relation.bits,
    bit_values: { ...relation.bits },
    semantics: record.semantics,
  });
}

function sameItems<T>(values: readonly T[], original: readonly T[]): boolean {
  return (
    values.length === original.length &&
    values.every((value, index) => value === original[index])
  );
}
function originalRelation(
  relation: GameplayStateUpdateRelation,
  original: Original,
) {
  return (
    relation.context === original.context &&
    relation.effect === original.effect &&
    relation.width_bits === original.width &&
    relation.outputs === original.outputs &&
    relation.domain === original.formula.domain &&
    relation.identity === original.identity &&
    relation.constant === original.constant &&
    relation.modular_delta === original.modular_delta &&
    relation.bits === original.bits &&
    relation.bits.preserved_mask === original.bit_values.preserved_mask &&
    relation.bits.forced_zero_mask === original.bit_values.forced_zero_mask &&
    relation.bits.forced_one_mask === original.bit_values.forced_one_mask &&
    relation.bits.toggled_mask === original.bit_values.toggled_mask &&
    relation.bits.unclassified_mask === original.bit_values.unclassified_mask &&
    relation.bits.unknown_mask === original.bit_values.unknown_mask
  );
}
function originalCollections(
  relation: GameplayStateUpdateRelation,
  original: Original,
) {
  return (
    relation.reasons === original.reasons &&
    sameItems(relation.reasons, original.formula.reasons) &&
    relation.source_refs === original.source_refs &&
    sameItems(relation.source_refs, original.formula.source_refs) &&
    relation.assumptions === original.assumptions &&
    relation.assumptions.length === original.assumption_values.length &&
    original.assumption_values.every((part, index) => {
      const value = relation.assumptions[index];
      return (
        value === part.original &&
        value.operation === part.operation &&
        value.parameter === part.parameter &&
        value.value === part.value
      );
    })
  );
}
function originalOutputs(
  relation: GameplayStateUpdateRelation,
  original: Original,
  query: Query,
) {
  if (relation.outputs.length !== original.output_values.length) return false;
  return original.output_values.every((part, index) => {
    const output = relation.outputs[index];
    if (
      output !== part.output ||
      output.write !== part.write ||
      output.slot !== part.slot ||
      output.before !== part.before ||
      output.before.proof !== part.proof ||
      output.read !== part.read
    )
      return false;
    const current = gameplayStateUpdateBefore(
      relation.effect,
      output.before,
      query,
    );
    return (
      current !== null &&
      current.write === output.write &&
      current.read === output.read &&
      current.slot === output.slot
    );
  });
}
function originalFlows(
  original: Original,
  query: GameplayConditionFormulaQuery,
) {
  const current = query.clues.memory_flows;
  return (
    current === original.flows &&
    (current === undefined
      ? original.flow_values === undefined
      : original.flow_values !== undefined &&
        sameItems(current, original.flow_values)) &&
    gameplayStateUpdateFlowProofsMatch(query)
  );
}

function originalContext(original: Original, query: Query) {
  const relation = original.formula.relation;
  return (
    original.query.clues === query.clues &&
    original.source === query.clues.source &&
    original.provenance === query.clues.value_provenance &&
    original.qualification === query.index.value_qualification &&
    original.formula.functions.f === original.boolean_functions &&
    relation.context.index === query.index &&
    relation.context.scope === query.scope &&
    relation.context.labels === query.labels
  );
}

/** Read only the original joint before/after domain, rechecking current source and physical proof owners. */
export function gameplayStateUpdateFormula(
  relation: GameplayStateUpdateRelation,
  original: GameplayConditionFormulaQuery,
): GameplayStateUpdateFormula | null {
  const allocation = original.allocation ?? original.labels.allocation;
  allocation?.reserve(768, "state-update-formula-admission");
  const record = originals?.get(relation);
  if (record === undefined) return null;
  const query = { ...original, allocation, sources: record.query.sources };
  if (
    !originalContext(record, query) ||
    !originalRelation(relation, record) ||
    !originalCollections(relation, record) ||
    !originalFlows(record, query) ||
    !record.semantics.matches(allocation) ||
    !gameplayStateUpdateContextMatches(relation.effect, query) ||
    !originalOutputs(relation, record, query) ||
    !gameplayFormulaTraceMatches(record.formula.trace, query) ||
    !new GameplayFormulaTraceScope(query).matches(record.formula.trace)
  )
    return null;
  return record.formula;
}
