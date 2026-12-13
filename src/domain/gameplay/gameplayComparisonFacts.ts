import type {
  GameplayAccess,
  GameplayEffect,
  GameplayInputBinding,
  GameplayNode,
  GameplayTransfer,
} from "./cartridgeGameplay.js";
import type {
  CartridgeGameplayComparisonReport,
  GameplayComparisonAccessPair,
  GameplayComparisonQuery,
  GameplayComparisonScenario,
} from "./gameplayComparison.js";
import { gameplayStateChanges } from "./gameplayStateChanges.js";

export type GameplayComparisonIndex = {
  scenario: GameplayComparisonScenario;
  nodes: ReadonlyMap<string, GameplayNode>;
  accesses: ReadonlyMap<string, GameplayAccess>;
  branches: ReadonlyMap<string, GameplayTransfer>;
  bindings: ReadonlyMap<string, GameplayInputBinding>;
  effects: ReadonlyMap<string, GameplayEffect>;
  matched: Set<string>;
};
type AccessOwner = { index: GameplayComparisonIndex; node: GameplayNode };

function admitEffectFacts(
  source: GameplayComparisonScenario["source"],
  query: GameplayComparisonQuery,
) {
  for (const fact of source.state_change_facts ?? []) {
    query.checkCancelled?.();
    query.allocation?.reserve(
      512 +
        (fact.source_refs.length +
          fact.writes.length +
          (fact.register_inputs ?? []).reduce(
            (count, input) => count + input.source_refs.length,
            0,
          )) *
          192,
      "gameplay-comparison-effect-proof",
    );
  }
}

/** All lookups stay inside one source; local IDs never select a cross-source match. */
export function gameplayComparisonIndex(
  scenario: GameplayComparisonScenario,
  query: GameplayComparisonQuery,
): GameplayComparisonIndex {
  const { source } = scenario;
  query.checkCancelled?.();
  query.allocation?.reserve(
    1024 +
      source.nodes.length * 1024 +
      source.transfers.length * 256 +
      (source.input_bindings?.length ?? 0) * 256,
    "gameplay-comparison-index",
  );
  admitEffectFacts(source, query);
  const nodes = new Map<string, GameplayNode>(),
    accesses = new Map<string, GameplayAccess>(),
    branches = new Map<string, GameplayTransfer>();
  for (const node of source.nodes) {
    query.checkCancelled?.();
    query.allocation?.reserve(
      256 + node.accesses.length * 256,
      "gameplay-comparison-node-accesses",
    );
    for (const access of node.accesses) accesses.set(access.source_ref, access);
    if (
      node.point.kind === "instruction" &&
      node.point.instruction_ref !== null
    )
      nodes.set(node.point.instruction_ref, node);
  }
  for (const transfer of source.transfers)
    if (
      transfer.condition !== null &&
      (transfer.kind === "branch-taken" || transfer.kind === "branch-not-taken")
    ) {
      if (branches.has(transfer.from))
        throw new TypeError(
          "A committed instruction has multiple selected branch outcomes",
        );
      branches.set(transfer.from, transfer);
    }
  return {
    scenario,
    nodes,
    accesses,
    branches,
    bindings: new Map(
      (source.input_bindings ?? []).map((binding) => [
        binding.access_ref,
        binding,
      ]),
    ),
    effects: gameplayStateChanges(source),
    matched: new Set(),
  };
}

function tracked(
  access: GameplayAccess | undefined,
  node: GameplayNode,
): boolean {
  return (
    access !== undefined &&
    (access.space === "nes-ram" || node.input_candidates.includes(access.id))
  );
}
function relation(
  left: GameplayAccess | undefined,
  right: GameplayAccess | undefined,
): GameplayComparisonAccessPair["relation"] {
  if (left === undefined) return "right-only";
  if (right === undefined) return "left-only";
  if (left.address === null || right.address === null) return "target-unknown";
  return left.kind === right.kind &&
    left.purpose === right.purpose &&
    left.space === right.space &&
    left.address === right.address
    ? "same-target"
    : "different-target";
}
function bits(access: GameplayAccess) {
  return access.value !== null
    ? { mask: 255, value: access.value }
    : { mask: access.bits?.known_mask ?? 0, value: access.bits?.value ?? 0 };
}
function writeFact(access: GameplayAccess | undefined, owner: AccessOwner) {
  return access?.kind !== "write"
    ? null
    : (owner.index.effects
        .get(owner.node.point.id)
        ?.write_facts.find((fact) => fact.write_ref === access.source_ref) ??
        null);
}
function accessPair(
  l: GameplayAccess | undefined,
  r: GameplayAccess | undefined,
  owners: { left: AccessOwner; right: AccessOwner },
): GameplayComparisonAccessPair {
  const target = relation(l, r),
    lb = l === undefined ? null : bits(l),
    rb = r === undefined ? null : bits(r),
    common =
      target === "same-target" && lb !== null && rb !== null
        ? lb.mask & rb.mask
        : null;
  return {
    left: l ?? null,
    right: r ?? null,
    relation: target,
    common_known_mask: common,
    differing_known_mask:
      common === null || lb === null || rb === null
        ? null
        : common & (lb.value ^ rb.value),
    left_binding:
      l === undefined
        ? null
        : (owners.left.index.bindings.get(l.source_ref) ?? null),
    right_binding:
      r === undefined
        ? null
        : (owners.right.index.bindings.get(r.source_ref) ?? null),
    left_write_fact: writeFact(l, owners.left),
    right_write_fact: writeFact(r, owners.right),
  };
}

/** Pair original read slots and write slots separately, retaining intermediate writes. */
export function gameplayComparisonAccesses(
  left: AccessOwner,
  right: AccessOwner,
  query: GameplayComparisonQuery,
): GameplayComparisonAccessPair[] {
  query.allocation?.reserve(
    512 + (left.node.accesses.length + right.node.accesses.length) * 256,
    "gameplay-comparison-accesses",
  );
  const result: GameplayComparisonAccessPair[] = [];
  for (const kind of ["read", "write"] as const) {
    const leftAccesses = left.node.accesses.filter(
        (access) => access.kind === kind,
      ),
      rightAccesses = right.node.accesses.filter(
        (access) => access.kind === kind,
      );
    for (
      let slot = 0;
      slot < Math.max(leftAccesses.length, rightAccesses.length);
      slot++
    ) {
      query.checkCancelled?.();
      const l = leftAccesses[slot],
        r = rightAccesses[slot];
      if (!tracked(l, left.node) && !tracked(r, right.node)) continue;
      query.allocation?.reserve(512, "gameplay-comparison-access-pair");
      result.push(accessPair(l, r, { left, right }));
    }
  }
  return result;
}

/** These are separately retained tail events, never an inferred final RAM image. */
export function gameplayComparisonSuffix(
  index: GameplayComparisonIndex,
  query: GameplayComparisonQuery,
): CartridgeGameplayComparisonReport["suffixes"]["left"] {
  query.allocation?.reserve(
    512 + index.scenario.source.frontier_refs.length * 64,
    "gameplay-comparison-suffix",
  );
  const result: CartridgeGameplayComparisonReport["suffixes"]["left"] = {
    point_ids: [],
    effects: [],
    inputs: [],
    branches: [],
    frontier_refs: [...index.scenario.source.frontier_refs],
  };
  for (const node of index.scenario.source.nodes) {
    query.checkCancelled?.();
    if (index.matched.has(node.point.id)) continue;
    query.allocation?.reserve(
      256 + node.input_candidates.length * 192,
      "gameplay-comparison-suffix-point",
    );
    result.point_ids.push(node.point.id);
    const effect = index.effects.get(node.point.id);
    if (effect !== undefined) result.effects.push(effect);
    const branch = index.branches.get(node.point.id);
    if (branch !== undefined) result.branches.push(branch);
    for (const access of node.accesses)
      if (node.input_candidates.includes(access.id))
        result.inputs.push({
          access,
          binding: index.bindings.get(access.source_ref) ?? null,
        });
  }
  return result;
}
