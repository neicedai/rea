import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayRegisterResultId } from "./gameplayRegisterResultGraph.js";
import { gameplayAddressSelectionId } from "./gameplayAddressSelectionGraph.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import {
  gameplayComparisonId,
  gameplayValueId,
  gameplayMemoryTestId,
} from "./gameplayValueProvenanceGraph.js";
import type {
  GameplayPlayGuideIndex,
  GameplayPlayGuideQuery,
  GameplayStoredComparisonAssociation,
} from "./gameplayPlayGuideTypes.js";
import type {
  GameplayValueCondition,
  GameplayValueStore,
  GameplayMemoryRegisterOperand,
} from "./gameplayValueProvenance.js";
import type { GameplayComparisonMemorySource } from "./gameplayComparisonMemorySource.js";
import type { GameplayMemoryFlow } from "./gameplayMemoryFlow.js";
import type { GameplayGuardContinuation } from "./gameplayGuardContinuation.js";
import type { GameplayHardwareUse } from "./gameplayHardwareUses.js";

function hardwareUses(query: GameplayPlayGuideQuery) {
  const uses = query.clues.hardware_uses;
  if (uses === undefined) return {};
  query.allocation?.reserve(
    256 + uses.length * 256,
    "hardware-use-writer-index",
  );
  const writers = new Map<string, GameplayHardwareUse[]>();
  for (const use of uses) {
    if (use.source_writer === null) continue;
    const key = use.source_writer.point_id,
      group = writers.get(key) ?? [];
    group.push(use);
    writers.set(key, group);
  }
  return { hardware_uses: uses, hardware_use_writers: writers };
}

function guardContinuations(query: GameplayPlayGuideQuery) {
  const packets = query.clues.guard_continuations ?? [];
  query.allocation?.reserve(
    128 + packets.length * 256,
    "draft-play-guide-guard-continuation-index",
  );
  const result = new Map<string, GameplayGuardContinuation[]>();
  for (const packet of packets) {
    const group = result.get(packet.from_edge_ref) ?? [];
    group.push(packet);
    result.set(packet.from_edge_ref, group);
  }
  return result;
}

function valueStores(query: GameplayPlayGuideQuery) {
  const stores = query.clues.value_provenance?.stores ?? [];
  query.allocation?.reserve(
    128 + stores.length * 256,
    "draft-play-guide-value-store-index",
  );
  const result = new Map<string, GameplayValueStore[]>();
  for (const store of stores) {
    if (!query.scope.has(store.point_id)) continue;
    const group = result.get(store.point_id) ?? [];
    group.push(store);
    result.set(store.point_id, group);
  }
  return result;
}
function memoryTests(query: GameplayPlayGuideQuery) {
  const tests = query.clues.value_provenance?.memory_tests;
  return tests === undefined
    ? {}
    : {
        memory_tests: scopedFacts(
          tests,
          query,
          (test) => test.point_id,
          (test, allocation) => gameplayMemoryTestId(test.id, allocation),
        ),
      };
}

function memoryRegisterOperands(query: GameplayPlayGuideQuery) {
  const records = query.clues.value_provenance?.memory_register_operands ?? [];
  query.allocation?.reserve(
    128 + records.length * 256,
    "draft-play-guide-memory-register-operand-index",
  );
  const result = new Map<string, GameplayMemoryRegisterOperand[]>();
  for (const record of records) {
    if (!query.scope.has(record.point_id)) continue;
    const group = result.get(record.point_id) ?? [];
    group.push(record);
    result.set(record.point_id, group);
  }
  return result;
}

function memoryFlows(query: GameplayPlayGuideQuery) {
  const flows = query.clues.memory_flows ?? [];
  query.allocation?.reserve(
    256 + flows.length * 320,
    "draft-play-guide-memory-flow-index",
  );
  const result = new Map<string, GameplayMemoryFlow[]>();
  for (const flow of flows) {
    if (
      !query.scope.has(flow.write_point_id) ||
      !query.scope.has(flow.read_point_id)
    )
      continue;
    const group = result.get(flow.read_ref) ?? [];
    group.push(flow);
    result.set(flow.read_ref, group);
  }
  return {
    memory_flows: result,
    memory_flow_proofs: Object.freeze([...flows]),
  };
}

function storedComparisons(query: GameplayPlayGuideQuery) {
  const identities = query.clues.comparison_stored_results ?? [],
    dependencies = query.clues.comparison_stored_dependencies ?? [];
  query.allocation?.reserve(
    128 + (identities.length + dependencies.length) * 384,
    "draft-play-guide-stored-result-index",
  );
  const result = new Map<string, GameplayStoredComparisonAssociation[]>();
  const append = (association: GameplayStoredComparisonAssociation) => {
    const { packet } = association;
    if (
      !query.scope.has(packet.effect_point_id) ||
      !query.scope.has(packet.comparison_point_id) ||
      !packet.history.point_ids.every((point) => query.scope.has(point))
    )
      return;
    const group = result.get(packet.comparison_id) ?? [];
    group.push(association);
    result.set(packet.comparison_id, group);
  };
  for (const packet of identities) append({ kind: "identity", packet });
  for (const packet of dependencies) append({ kind: "dependency", packet });
  return result;
}

function valueConditions(query: GameplayPlayGuideQuery) {
  const conditions = query.clues.value_provenance?.conditions ?? [];
  query.allocation?.reserve(
    128 + conditions.length * 256,
    "draft-play-guide-condition-index",
  );
  const result = new Map<
    string,
    Map<GameplayValueCondition["flag"], GameplayValueCondition>
  >();
  for (const condition of conditions) {
    if (!query.scope.has(condition.point_id)) continue;
    const flags =
      result.get(condition.point_id) ??
      new Map<GameplayValueCondition["flag"], GameplayValueCondition>();
    flags.set(condition.flag, condition);
    result.set(condition.point_id, flags);
  }
  return result;
}

function comparisonMemorySources(query: GameplayPlayGuideQuery) {
  const packets = query.clues.comparison_memory_sources ?? [];
  query.allocation?.reserve(
    128 + packets.length * 512,
    "draft-play-guide-comparison-source-index",
  );
  const result = new Map<
    string,
    Map<string, GameplayComparisonMemorySource[]>
  >();
  for (const packet of packets) {
    if (
      !query.scope.has(packet.effect_point_id) ||
      !query.scope.has(packet.read_point_id)
    )
      continue;
    const effects =
      result.get(packet.comparison_id) ??
      new Map<string, GameplayComparisonMemorySource[]>();
    const sources = effects.get(packet.effect_point_id) ?? [];
    sources.push(packet);
    effects.set(packet.effect_point_id, sources);
    result.set(packet.comparison_id, effects);
  }
  return result;
}

function scopedFacts<T>(
  values: readonly T[],
  query: Pick<GameplayPlayGuideQuery, "scope" | "allocation">,
  point: (value: T) => string,
  identity: (value: T, allocation: GameplayAllocation | undefined) => string,
): ReadonlyMap<string, T> {
  query.allocation?.reserve(
    128 + values.length * 192,
    "draft-play-guide-fact-index",
  );
  const result = new Map<string, T>();
  for (const value of values)
    if (query.scope.has(point(value)))
      result.set(identity(value, query.allocation), value);
  return result;
}

/** Index original scoped facts once; an owner still selects its exact mechanic IDs. */
export function indexGameplayPlayGuideFacts(
  original: GameplayPlayGuideQuery,
): GameplayPlayGuideIndex {
  const allocation = original.allocation ?? original.labels.allocation;
  allocation?.reserve(512, "draft-play-guide-fact-indices");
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
        };
  const { clues } = query;
  return {
    ...(clues.source === undefined ? {} : { source: clues.source }),
    ...hardwareUses(query),
    ...(clues.guard_continuations === undefined
      ? {}
      : { guard_continuations: guardContinuations(query) }),
    ...(clues.value_provenance == null
      ? {}
      : {
          value_stores: valueStores(query),
          value_qualification: clues.value_provenance.qualification,
          ...(clues.value_provenance.memory_register_operands === undefined
            ? {}
            : { memory_register_operands: memoryRegisterOperands(query) }),
        }),
    ...(clues.memory_flows === undefined ? {} : memoryFlows(query)),
    value_conditions: valueConditions(query),
    comparison_memory_sources: comparisonMemorySources(query),
    stored_comparisons: storedComparisons(query),
    inputs: scopedFacts(
      clues.input_candidates,
      query,
      (input) => input.point_id,
      (input) => input.access_ref,
    ),
    rules: scopedFacts(
      clues.conditional_rules,
      query,
      (rule) => rule.branch.id,
      (rule) => rule.edge_ref,
    ),
    accesses: scopedFacts(
      clues.memory_accesses,
      query,
      (access) => access.point_id,
      (access) => access.source_ref,
    ),
    effects: scopedFacts(
      clues.state_changes,
      query,
      (effect) => effect.point.id,
      (effect, allocation) => {
        allocation?.reserve(
          64 + effect.point.id.length * 2,
          "draft-play-guide-effect-identity",
        );
        return gameplayEffectId(effect.point.id);
      },
    ),
    values: scopedFacts(
      clues.value_provenance?.nodes ?? [],
      query,
      (node) => node.point_id,
      (node, allocation) => gameplayValueId(node.id, allocation),
    ),
    comparisons: scopedFacts(
      clues.value_provenance?.comparisons ?? [],
      query,
      (comparison) => comparison.point_id,
      (comparison, allocation) =>
        gameplayComparisonId(comparison.id, allocation),
    ),
    register_results: scopedFacts(
      clues.value_provenance?.register_results ?? [],
      query,
      (result) => result.point_id,
      (result, allocation) => gameplayRegisterResultId(result.id, allocation),
    ),
    ...memoryTests(query),
    address_selections: scopedFacts(
      clues.value_provenance?.address_selections ?? [],
      query,
      (selection) => selection.point_id,
      (selection, allocation) =>
        gameplayAddressSelectionId(selection.id, allocation),
    ),
  };
}
