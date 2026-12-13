import type { GameplayAllocation } from "./gameplayAllocation.js";
import type {
  GameplayCausalIndex,
  GameplayCausalSlice,
  GameplayCausalStop,
} from "./gameplayCausalSlice.js";
import {
  GameplayCausalAncestry,
  gameplayCausalKey,
} from "./gameplayCausalAncestry.js";
import {
  gameplayValueRegisterResultInputs,
  type GameplayValueByte,
  type GameplayValueCondition,
} from "./gameplayValueProvenance.js";

export function gameplayCausalConditionTask(condition: GameplayValueCondition) {
  if ("operation_id" in condition)
    return { kind: "value", ref: condition.operation_id } as const;
  if ("comparison_id" in condition)
    return { kind: "comparison", ref: condition.comparison_id } as const;
  if ("memory_test_id" in condition)
    return { kind: "memory-test", ref: condition.memory_test_id } as const;
  return {
    kind: "register-result",
    ref: condition.register_result_id,
    flag: condition.flag,
  } as const;
}

/** The tested destination slot determines N, independently of source byte coordinates. */
export function visitGameplayCausalRegisterResult(
  task: { ref: string; flag: "z" | "n" },
  index: GameplayCausalIndex,
  slice: GameplayCausalSlice,
  owner: {
    scope: ReadonlySet<string>;
    stop(ref: string, reason: GameplayCausalStop["reason"]): void;
    enqueue(source: GameplayValueByte): void;
  },
) {
  const record = index.values.registerResults.get(task.ref);
  if (record === undefined) return owner.stop(task.ref, "missing-value");
  if (!owner.scope.has(record.point_id))
    return owner.stop(task.ref, "out-of-scope");
  const qualification =
    record.model === "nes-2a03"
      ? "conditional-trace-register-value"
      : "local-discovery-register-value";
  if (index.values.qualification !== qualification)
    return owner.stop(task.ref, "qualification");
  index.allocation?.reserve(128, "causal-register-result");
  slice.register_results.push(record);
  const relevant = task.flag === "n" ? [record.sources.at(-1)] : record.sources;
  if (relevant.some((source) => source === null))
    owner.stop(task.ref, "unknown-value");
  for (const source of gameplayValueRegisterResultInputs(record, task.flag))
    owner.enqueue(source);
}

/** A value use remains readable even when no physical or register update precedes it. */
export function gameplayCausalConditionValueReach(
  ancestry: GameplayCausalAncestry,
  slice: GameplayCausalSlice,
  selection: { roots: readonly string[]; updated: ReadonlySet<string> },
  allocation?: GameplayAllocation,
) {
  if (slice.register_results.length === 0 && slice.memory_tests.length === 0)
    return selection.updated;
  allocation?.reserve(
    512 +
      (slice.register_results.length + slice.memory_tests.length) * 128 +
      selection.updated.size * 64,
    "causal-register-result-reach",
  );
  const uses = [
    ...slice.register_results.map((record) =>
      gameplayCausalKey("register-result", record.id, allocation),
    ),
    ...slice.memory_tests.map((record) =>
      gameplayCausalKey("memory-test", record.id, allocation),
    ),
  ];
  const reached = ancestry.useDependencies(selection.roots, uses),
    nodes = new Set(selection.updated);
  for (const key of reached.nodes) {
    allocation?.reserve(64, "causal-register-result-retained");
    nodes.add(key);
  }
  return nodes;
}
