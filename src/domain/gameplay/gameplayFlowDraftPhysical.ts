import type {
  CartridgeGameplayReport,
  GameplayAccess,
  GameplayEffect,
} from "./cartridgeGameplay.js";
import type { GameplayPlayGuideOwnerQuery } from "./gameplayPlayGuideTypes.js";
import type { GameplayComparisonMemorySource } from "./gameplayComparisonMemorySource.js";
import type {
  GameplayValueComparison,
  GameplayValueCondition,
  GameplayValueMemoryTest,
} from "./gameplayValueProvenance.js";
import type { GameplayMemoryResult } from "./gameplayMemoryFlags.js";
import {
  gameplayComparisonMemoryBindings,
  gameplayOwnerEffects,
  gameplayPhysicalWrite,
} from "./gameplayComparisonMemoryBindings.js";
import { gameplayComparisonStatePredicate } from "./gameplayComparisonStatePredicate.js";
import {
  gameplayConditionFlowUses,
  type GameplayMemoryFlow,
} from "./gameplayMemoryFlow.js";
import {
  gameplayMemoryFlag,
  gameplayMemoryResultEffect,
} from "./gameplayMemoryResult.js";
import { gameplayComparisonId } from "./gameplayValueProvenanceGraph.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import { projectGameplayConditionDecision } from "./gameplayConditionDecision.js";
import { gameplayValueSourceQualificationMatches } from "./gameplayValueSourceQualification.js";

type Query = GameplayPlayGuideOwnerQuery;
type Rule = CartridgeGameplayReport["conditional_rules"][number];
type Use = ReturnType<typeof gameplayConditionFlowUses>[number] & {
  read: GameplayAccess;
  write: GameplayAccess;
};
type Write = { write: GameplayAccess; write_byte_position: 0 | 1 | null };
export type GameplayFlowDraftPhysicalEvidence =
  | {
      kind: "memory-test-read";
      root: Extract<GameplayValueCondition, { memory_test_id: string }>;
      test: GameplayValueMemoryTest;
      uses: readonly {
        flow: GameplayMemoryFlow;
        read: GameplayAccess;
        write: GameplayAccess;
      }[];
    }
  | {
      kind: "comparison-memory";
      bindings: readonly {
        packet: GameplayComparisonMemorySource;
        read: GameplayAccess;
        write: GameplayAccess;
      }[];
      state: ReturnType<typeof gameplayComparisonStatePredicate>;
    }
  | { kind: "actual-read-condition"; uses: readonly Use[] }
  | {
      kind: "memory-result";
      root: GameplayMemoryResult;
      native: { value: boolean | null; source_ref: string };
      writes: readonly { write: GameplayAccess; write_byte_position: 0 | 1 }[];
    };
export type GameplayFlowDraftPhysical = {
  effect: GameplayEffect;
  comparison: GameplayValueComparison | null;
  rule: Rule;
  evidence: GameplayFlowDraftPhysicalEvidence;
  writes: readonly Write[];
};

function normalize(original: Query): Query {
  const allocation = original.allocation ?? original.labels.allocation;
  if (
    allocation === original.allocation &&
    allocation === original.labels.allocation
  )
    return original;
  allocation?.reserve(256, "flow-physical-query");
  return {
    ...original,
    allocation,
    labels:
      original.labels.allocation === allocation
        ? original.labels
        : { ...original.labels, allocation },
  };
}

function comparison(query: Query, rule: Rule) {
  const root = query.index.value_conditions
    ?.get(rule.branch.id)
    ?.get(rule.condition.flag);
  if (
    root?.point_id !== rule.branch.id ||
    root.flag !== rule.condition.flag ||
    !("comparison_id" in root)
  )
    return null;
  const value = query.index.comparisons.get(
    gameplayComparisonId(root.comparison_id, query.allocation),
  );
  return value !== undefined && query.scope.has(value.point_id) ? value : null;
}

function comparisons(
  query: Query,
  owned: ReadonlyMap<string, GameplayEffect>,
  rule: Rule,
): GameplayFlowDraftPhysical[] {
  const results: GameplayFlowDraftPhysical[] = [];
  let state: ReturnType<typeof gameplayComparisonStatePredicate> | undefined;
  for (const effect of owned.values()) {
    const bindings = gameplayComparisonMemoryBindings(effect, query, owned);
    if (bindings === null || bindings.length === 0) continue;
    if (state === undefined) state = gameplayComparisonStatePredicate(query);
    query.allocation?.reserve(
      256 + bindings.length * 320,
      "flow-physical-comparison",
    );
    const writes: Write[] = [],
      seen = new Set<string>();
    for (const { packet, write } of bindings) {
      if (seen.has(write.source_ref)) continue;
      seen.add(write.source_ref);
      writes.push({ write, write_byte_position: packet.write_byte_position });
    }
    results.push({
      effect,
      comparison: bindings[0]!.comparison,
      rule,
      writes,
      evidence: {
        kind: "comparison-memory",
        state,
        bindings: bindings.map(({ packet, read, write }) => ({
          packet,
          read,
          write,
        })),
      },
    });
  }
  return results;
}

function actualFlow(
  flow: GameplayMemoryFlow,
  effect: GameplayEffect | undefined,
  query: Query,
) {
  const read = query.index.accesses.get(flow.read_ref),
    write = query.index.accesses.get(flow.write_ref);
  return effect !== undefined &&
    effect.point.id === flow.write_point_id &&
    read?.kind === "read" &&
    read.purpose === "data" &&
    read.point_id === flow.read_point_id &&
    query.scope.has(read.point_id) &&
    write !== undefined &&
    write.point_id === flow.write_point_id &&
    query.scope.has(write.point_id) &&
    read.space === flow.space &&
    read.address === flow.address &&
    write.space === flow.space &&
    write.address === flow.address &&
    flow.source_refs.includes(flow.read_ref) &&
    flow.source_refs.includes(flow.write_ref) &&
    gameplayPhysicalWrite(effect, write)
    ? { effect, read, write }
    : null;
}

type TestNative = Extract<
  NonNullable<ReturnType<typeof projectGameplayConditionDecision>>["native"],
  { kind: "memory-test" }
>;
function memoryTestContext(query: Query, rule: Rule): TestNative | null {
  const binding = query.index.value_conditions
      ?.get(rule.branch.id)
      ?.get(rule.condition.flag),
    source = query.index.source;
  if (
    binding === undefined ||
    !("memory_test_id" in binding) ||
    source === undefined
  )
    return null;
  const decision = projectGameplayConditionDecision(query);
  return decision?.rule === rule &&
    decision.native.kind === "memory-test" &&
    "operand_reads" in decision.native.producer
    ? decision.native
    : null;
}
function memoryTestSupplier(
  flow: GameplayMemoryFlow,
  point: string,
  query: Query,
) {
  if (
    flow.read_point_id !== point ||
    flow.write_point_id === point ||
    query.index.source === undefined ||
    !gameplayValueSourceQualificationMatches(
      query.index.source,
      flow.qualification === "conditional-trace-last-writer"
        ? "conditional-trace-register-value"
        : "local-discovery-register-value",
    )
  )
    return null;
  query.allocation?.reserve(
    128 + flow.write_point_id.length * 2,
    "flow-physical-memory-test-supplier",
  );
  const effect = query.index.effects.get(gameplayEffectId(flow.write_point_id)),
    actual = actualFlow(flow, effect, query);
  return actual !== null &&
    actual.read.source_ref === flow.read_ref &&
    actual.write.source_ref === flow.write_ref
    ? { flow, ...actual }
    : null;
}
/** A test read independently certifies a prior canonical supplier, without expanding view membership. */
function memoryTestReads(
  query: Query,
  rule: Rule,
): GameplayFlowDraftPhysical[] {
  const context = memoryTestContext(query, rule);
  if (context === null || !("operand_reads" in context.producer)) return [];
  const { root, producer: test } = context;
  query.allocation?.reserve(512, "flow-physical-memory-test-groups");
  const groups = new Map<
    GameplayEffect,
    Extract<
      GameplayFlowDraftPhysicalEvidence,
      { kind: "memory-test-read" }
    >["uses"][number][]
  >();
  for (const operand of test.operand_reads) {
    const flows = query.index.memory_flows?.get(operand.read_ref);
    if (flows?.length !== 1 || flows[0]!.read_ref !== operand.read_ref)
      continue;
    const actual = memoryTestSupplier(flows[0]!, test.point_id, query);
    if (actual === null) continue;
    query.allocation?.reserve(256, "flow-physical-memory-test-use");
    const group = groups.get(actual.effect) ?? [];
    group.push({ flow: actual.flow, read: actual.read, write: actual.write });
    groups.set(actual.effect, group);
  }
  const result: GameplayFlowDraftPhysical[] = [];
  for (const [effect, uses] of groups) {
    query.allocation?.reserve(
      512 + uses.length * 256,
      "flow-physical-memory-test-read",
    );
    const seen = new Set<string>(),
      writes: Write[] = [];
    for (const use of uses) {
      if (seen.has(use.write.source_ref)) continue;
      seen.add(use.write.source_ref);
      writes.push({
        write: use.write,
        write_byte_position: effect.write_facts.find(
          (fact) => fact.write_ref === use.write.source_ref,
        )!.byte_position,
      });
    }
    result.push({
      effect,
      comparison: null,
      rule,
      writes,
      evidence: { kind: "memory-test-read", root, test, uses },
    });
  }
  return result;
}

function conditionReads(
  query: Query,
  owned: ReadonlyMap<string, GameplayEffect>,
  rule: Rule,
): GameplayFlowDraftPhysical[] {
  query.allocation?.reserve(
    128 + rule.condition.subjects.length * 192,
    "flow-physical-read-seeds",
  );
  const flows: GameplayMemoryFlow[] = [],
    seen = new Set<GameplayMemoryFlow>();
  for (const subject of rule.condition.subjects) {
    if (
      subject.kind !== "state-variable" ||
      subject.relation !== "actual-read" ||
      subject.access_ref === null
    )
      continue;
    for (const flow of query.index.memory_flows?.get(subject.access_ref) ??
      []) {
      if (seen.has(flow)) continue;
      query.allocation?.reserve(128, "flow-physical-read-flow");
      seen.add(flow);
      flows.push(flow);
    }
  }
  query.allocation?.reserve(
    256 + flows.length * (256 + rule.condition.subjects.length * 64),
    "flow-physical-condition-uses",
  );
  const uses = gameplayConditionFlowUses({ rule, flows, scope: query.scope }),
    groups = new Map<GameplayEffect, Use[]>();
  for (const use of uses) {
    const actual = actualFlow(
      use.flow,
      owned.get(use.flow.write_point_id),
      query,
    );
    if (actual === null) continue;
    const group = groups.get(actual.effect) ?? [];
    group.push({ ...use, read: actual.read, write: actual.write });
    groups.set(actual.effect, group);
  }
  const result: GameplayFlowDraftPhysical[] = [],
    originalComparison = comparison(query, rule);
  for (const [effect, group] of groups) {
    query.allocation?.reserve(
      256 + group.length * 192,
      "flow-physical-read-evidence",
    );
    const writes: Write[] = [],
      refs = new Set<string>();
    for (const use of group) {
      if (refs.has(use.write.source_ref)) continue;
      refs.add(use.write.source_ref);
      writes.push({
        write: use.write,
        write_byte_position: effect.write_facts.find(
          (fact) => fact.write_ref === use.write.source_ref,
        )!.byte_position,
      });
    }
    result.push({
      effect,
      comparison: originalComparison,
      rule,
      writes,
      evidence: { kind: "actual-read-condition", uses: group },
    });
  }
  return result;
}

function resultPredicate(effect: GameplayEffect, rule: Rule) {
  const { predicate, flag, value } = rule.condition,
    width = effect.width_bits;
  if (flag === "z")
    return (
      predicate?.kind === "zero-test" &&
      predicate.expression === "result" &&
      predicate.mask === null &&
      predicate.width_bits === width &&
      predicate.operation_width_bits === width &&
      predicate.equals_zero === value
    );
  if (flag === "n")
    return (
      predicate?.kind === "bit-test" &&
      predicate.expression === "result" &&
      width !== null &&
      predicate.width_bits === width &&
      predicate.bit_index === width - 1 &&
      predicate.is_set === value
    );
  return (
    flag === "c" &&
    predicate?.kind === "shift-carry" &&
    predicate.width_bits === width &&
    predicate.operator === effect.point.mnemonic &&
    predicate.is_set === value
  );
}

function resultOperands(
  effect: GameplayEffect,
  writes: readonly { write: GameplayAccess; write_byte_position: 0 | 1 }[],
  space: "nes-ram" | "snes-wram",
  query: Query,
) {
  return (effect.operand_reads ?? []).every((operand) => {
    const read = query.index.accesses.get(operand.read_ref);
    return (
      read?.kind === "read" &&
      read.purpose === "data" &&
      read.space === space &&
      read.point_id === effect.point.id &&
      query.scope.has(read.point_id) &&
      read.address === writes[operand.byte_position]?.write.address
    );
  });
}

function resultWrites(
  root: GameplayMemoryResult,
  effect: GameplayEffect,
  query: Query,
) {
  query.allocation?.reserve(
    256 + root.result_write_refs.length * 192,
    "flow-physical-memory-result",
  );
  const space =
    root.qualification === "conditional-trace-memory-result"
      ? "nes-ram"
      : "snes-wram";
  const writes: { write: GameplayAccess; write_byte_position: 0 | 1 }[] = [];
  for (const [position, ref] of root.result_write_refs.entries()) {
    const write = query.index.accesses.get(ref),
      byte = position === 0 ? 0 : 1;
    if (
      write === undefined ||
      write.space !== space ||
      !query.scope.has(write.point_id) ||
      !gameplayPhysicalWrite(effect, write, byte) ||
      effect.write_facts.find((fact) => fact.write_ref === ref)?.phase !==
        "rmw-result"
    )
      return null;
    writes.push({ write, write_byte_position: byte });
  }
  return resultOperands(effect, writes, space, query) ? writes : null;
}

function memoryResult(
  query: Query,
  owned: ReadonlyMap<string, GameplayEffect>,
  rule: Rule,
): GameplayFlowDraftPhysical | null {
  const root = rule.condition.memory_result;
  if (root === undefined) return null;
  const effect = gameplayMemoryResultEffect(root, rule.condition.flag, owned),
    native = gameplayMemoryFlag(effect?.flags_after, rule.condition.flag);
  if (
    effect === null ||
    native === undefined ||
    !resultPredicate(effect, rule) ||
    !rule.condition.predicate_refs.includes(native.source_ref) ||
    !rule.condition.producer_refs.some(
      (ref) =>
        ref === effect.point.analysis_ref ||
        ref === effect.point.instruction_ref,
    ) ||
    (native.value !== null && native.value !== rule.condition.value)
  )
    return null;
  const writes = resultWrites(root, effect, query);
  if (writes === null) return null;
  return {
    effect,
    comparison: null,
    rule,
    writes,
    evidence: { kind: "memory-result", root, native, writes },
  };
}

/** Member routes and independent test-read suppliers retain their exact typed source witnesses. */
export function projectGameplayFlowDraftPhysical(
  original: Query,
): readonly GameplayFlowDraftPhysical[] {
  const query = normalize(original),
    rule = query.index.rules.get(query.owner.condition_ref);
  if (rule?.admission !== "followed" || !query.scope.has(rule.branch.id))
    return [];
  query.allocation?.reserve(256, "flow-physical");
  const owned = gameplayOwnerEffects(query),
    result = comparisons(query, owned, rule),
    reads = conditionReads(query, owned, rule),
    memory = memoryResult(query, owned, rule),
    tested = memoryTestReads(query, rule);
  query.allocation?.reserve(
    128 +
      (result.length +
        reads.length +
        tested.length +
        (memory === null ? 0 : 1)) *
        64,
    "flow-physical-results",
  );
  return memory === null
    ? [...result, ...reads, ...tested]
    : [...result, ...reads, ...tested, memory];
}
