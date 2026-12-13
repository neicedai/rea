import type {
  GameplayStateUseBase,
  GameplayStateUseOwner,
  GameplayStateUseOutput,
} from "./gameplayStateUseClues.js";
import type { GameplayStateUpdateRelation } from "./gameplayStateUpdateRelations.js";
import type { GameplayExplanationEntryCondition } from "./gameplayExplanationEntries.js";
import type {
  GameplayComparisonStatePredicate,
  GameplayComparisonStatePredicateOperand,
} from "./gameplayComparisonStatePredicate.js";
import type { GameplayValueByte } from "./gameplayValueProvenance.js";
import { gameplayValueSourceQualificationMatches } from "./gameplayValueSourceQualification.js";
import {
  gameplayComparisonId,
  gameplayValueId,
} from "./gameplayValueProvenanceGraph.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayReferenceValues } from "./gameplayAllocationCollections.js";

type Condition = Extract<
  GameplayExplanationEntryCondition,
  { kind: "flow-card" }
>;
type Literal = Extract<
  GameplayComparisonStatePredicateOperand,
  { kind: "constant" }
>;
type RamByte = Extract<
  GameplayComparisonStatePredicateOperand,
  { kind: "ram-byte" }
>["byte"];
export type GameplayStateStepUseClue = GameplayStateUseBase & {
  kind: "step-literal-test";
  basis: "analyst-inference";
  relation: GameplayStateUpdateRelation;
  condition: Condition;
  state: GameplayComparisonStatePredicate;
  storage_side: "lhs" | "rhs";
  literal: Literal;
};

function originalRelation(
  relation: GameplayStateUpdateRelation,
  owner: GameplayStateUseOwner,
): boolean {
  const { query, entry } = owner;
  return (
    relation.effect === entry.event.effect &&
    relation.context.index === query.index &&
    relation.context.scope === query.scope &&
    relation.context.labels === query.labels &&
    relation.domain !== "unknown-source" &&
    relation.modular_delta !== null &&
    relation.modular_delta !== 0 &&
    relation.outputs.length === relation.width_bits / 8 &&
    relation.outputs.every((output) =>
      owner.outputs.some(
        (value) =>
          value.slot === output.slot &&
          value.write.source_ref === output.write.source_ref,
      ),
    )
  );
}

function originalState(
  condition: Condition,
  owner: GameplayStateUseOwner,
): GameplayComparisonStatePredicate | null {
  const { query, entry } = owner,
    { evidence, route, rule } = condition;
  if (
    condition.direction !== "write-to-condition" ||
    evidence.kind !== "comparison-memory" ||
    evidence.state === null ||
    !query.cards.includes(route.card) ||
    route.card.effect !== entry.event.effect ||
    !entry.event.routes.includes(route) ||
    !route.card.exits.includes(route.exit) ||
    route.exit.rule !== rule ||
    !route.exit.evidence.includes(evidence) ||
    query.index.rules.get(rule.edge_ref) !== rule ||
    rule.admission !== "followed" ||
    !query.scope.has(rule.branch.id)
  )
    return null;
  const state = evidence.state;
  return state.rule === rule &&
    state.predicate === rule.condition.predicate &&
    state.comparison === route.card.comparison &&
    query.scope.has(state.comparison.point_id) &&
    query.index.comparisons.get(
      gameplayComparisonId(state.comparison.id, owner.allocation),
    ) === state.comparison
    ? state
    : null;
}

function originalRead(
  byte: RamByte,
  condition: Condition,
  owner: GameplayStateUseOwner,
  output: GameplayStateUseOutput,
): boolean {
  if (condition.evidence.kind !== "comparison-memory") return false;
  const packet = byte.packet;
  return !(
    !condition.reads.includes(byte.read) ||
    owner.query.index.accesses.get(byte.read.source_ref) !== byte.read ||
    !owner.query.scope.has(byte.read.point_id) ||
    !owner.query.clues.comparison_memory_sources?.includes(packet) ||
    !owner.query.index.comparison_memory_sources
      ?.get(packet.comparison_id)
      ?.get(packet.effect_point_id)
      ?.includes(packet) ||
    !pathNodes(packet.value_path, owner) ||
    !condition.evidence.bindings.some(
      (binding) =>
        binding.packet === packet &&
        binding.read === byte.read &&
        binding.write.source_ref === output.write.source_ref,
    )
  );
}

function matchingOutputs(
  bytes: readonly RamByte[],
  relation: GameplayStateUpdateRelation,
  condition: Condition,
  owner: GameplayStateUseOwner,
): readonly GameplayStateUseOutput[] | null {
  if (condition.evidence.kind !== "comparison-memory") return null;
  owner.allocation?.reserve(
    256 + bytes.length * 192,
    "state-use-step-output-mapping",
  );
  const result: GameplayStateUseOutput[] = [];
  let slots = 0;
  for (const [position, byte] of bytes.entries()) {
    const packet = byte.packet,
      output = owner.outputs.find(
        (value) =>
          value.slot === packet.write_byte_position &&
          value.write.source_ref === packet.write_ref,
      );
    if (
      output === undefined ||
      packet.operand_byte_position !== position ||
      (relation.width_bits === 16 && output.slot !== position) ||
      packet.effect_point_id !== owner.entry.event.effect.point.id ||
      !relation.outputs.some(
        (value) =>
          value.slot === output.slot &&
          value.write.source_ref === output.write.source_ref,
      ) ||
      !originalRead(byte, condition, owner, output)
    )
      return null;
    if (output.slot === null || (slots & (1 << output.slot)) !== 0) return null;
    slots |= 1 << output.slot;
    result.push(output);
  }
  return result;
}

function pathNodes(
  path: readonly GameplayValueByte[],
  owner: GameplayStateUseOwner,
) {
  for (const source of path) {
    const node = owner.query.index.values.get(
      gameplayValueId(source.node_id, owner.allocation),
    );
    if (
      node === undefined ||
      !owner.query.scope.has(node.point_id) ||
      !owner.query.clues.value_provenance?.nodes.includes(node)
    )
      return false;
  }
  return true;
}
function literalProof(
  literal: Literal,
  state: GameplayComparisonStatePredicate,
  storage: "lhs" | "rhs",
  owner: GameplayStateUseOwner,
) {
  const sources =
    storage === "lhs" ? state.comparison.right : state.comparison.left;
  for (const [position, byte] of literal.bytes.entries()) {
    if (byte.path.length === 0 || !pathNodes(byte.path, owner)) return false;
    const start = byte.path[0]!,
      original = sources[position];
    if (
      original === undefined ||
      start.node_id !== original.node_id ||
      start.byte_position !== original.byte_position
    )
      return false;
    for (const [offset, part] of byte.path.entries()) {
      const node = owner.query.index.values.get(
        gameplayValueId(part.node_id, owner.allocation),
      );
      if (part.byte_position !== 0 || node?.width_bits !== 8) return false;
      const next = byte.path[offset + 1];
      if (next === undefined) {
        if (node.kind !== "constant" || node.value !== byte.value) return false;
      } else if (
        node.kind !== "transport" ||
        node.source.node_id !== next.node_id ||
        node.source.byte_position !== next.byte_position
      )
        return false;
    }
  }
  return true;
}

function clue(
  relation: GameplayStateUpdateRelation,
  condition: Condition,
  state: GameplayComparisonStatePredicate,
  owner: GameplayStateUseOwner,
): GameplayStateStepUseClue | null {
  const width = state.comparison.width_bits;
  if (width !== relation.width_bits) return null;
  for (const storage_side of ["lhs", "rhs"] as const) {
    const stored = state[storage_side],
      literal = state[storage_side === "lhs" ? "rhs" : "lhs"];
    if (
      literal.kind !== "constant" ||
      literal.bytes.length !== width / 8 ||
      !literalProof(literal, state, storage_side, owner)
    )
      continue;
    const bytes =
      stored.kind === "ram-byte"
        ? [stored.byte]
        : stored.kind === "ram-word"
          ? stored.bytes
          : null;
    if (bytes === null || bytes.length !== width / 8) continue;
    const outputs = matchingOutputs(bytes, relation, condition, owner);
    if (outputs === null) continue;
    owner.allocation?.reserve(1024, "state-use-step-clue");
    return {
      kind: "step-literal-test",
      basis: "analyst-inference",
      status: "unverified-game-meaning",
      context: owner.context,
      entry: owner.entry,
      outputs,
      relation,
      condition,
      state,
      storage_side,
      literal,
      source_refs: gameplayReferences(
        owner.allocation,
        "state-use-step-proof",
        relation.source_refs,
        condition.source_refs,
        state.source_refs,
        gameplayReferenceValues(bytes, (byte) => byte.packet.source_refs),
      ),
      limits: [
        "original-formula-domain-only",
        "one-update-no-repeat-count",
        "unverified-execution-reachability",
        "game-meaning-unverified",
      ],
    };
  }
  return null;
}

/** Recognize an exact saved version's step and typed-literal test; no sampled operand becomes a threshold. */
export function gameplayStateStepUseClues(
  owner: GameplayStateUseOwner,
): readonly GameplayStateStepUseClue[] {
  owner.allocation?.reserve(512, "state-use-step-clues");
  const result: GameplayStateStepUseClue[] = [];
  const source = owner.query.index.source,
    provenance = owner.query.clues.value_provenance;
  if (
    source === undefined ||
    provenance === undefined ||
    owner.query.index.value_qualification !== provenance.qualification ||
    !gameplayValueSourceQualificationMatches(source, provenance.qualification)
  )
    return result;
  for (const relation of owner.entry.event.relations) {
    if (!originalRelation(relation, owner)) continue;
    for (const condition of owner.entry.conditions) {
      if (condition.kind !== "flow-card") continue;
      const state = originalState(condition, owner);
      if (state === null) continue;
      const selected = clue(relation, condition, state, owner);
      if (selected !== null) result.push(selected);
    }
  }
  return result;
}
