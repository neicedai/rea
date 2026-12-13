import type {
  CartridgeGameplayReport,
  GameplayEffect,
  GameplayNode,
  GameplaySource,
  GameplayTransfer,
} from "./cartridgeGameplay.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import type { GameplayEffectControl } from "./gameplayEffectControl.js";
import { GameplayControlGraph } from "./gameplayControlGraph.js";
import { GameplayControlRegion } from "./gameplayControlRegions.js";

type Rule = CartridgeGameplayReport["conditional_rules"][number];
type Owner = {
  source: GameplaySource;
  nodes: ReadonlyMap<string, GameplayNode>;
  changes: ReadonlyMap<string, GameplayEffect>;
  rules: readonly Rule[];
  allocation?: GameplayAllocation | undefined;
};
type Outcome = { edge: GameplayTransfer; rule: Rule };

function qualified(source: GameplaySource) {
  return (
    source.status === "derived" &&
    ((source.platform === "nes" && source.operation === "discover_nes_code") ||
      (source.platform === "snes" && source.operation === "discover_snes_code"))
  );
}
function pairs(owner: Owner) {
  owner.allocation?.reserve(
    1024 + owner.rules.length * 256,
    "gameplay-control-guard-index",
  );
  const groups = new Map<string, Rule[]>();
  for (const rule of owner.rules) {
    const group = groups.get(rule.branch.id);
    if (group === undefined) groups.set(rule.branch.id, [rule]);
    else group.push(rule);
  }
  return [...groups.values()].filter(
    (group) =>
      group.length === 2 &&
      group[0]!.outcome !== group[1]!.outcome &&
      group.every(
        (rule) =>
          rule.admission === "followed" &&
          rule.condition.outcome_basis === "source-condition",
      ) &&
      group[0]!.condition.flag === group[1]!.condition.flag &&
      group[0]!.condition.value !== group[1]!.condition.value,
  );
}
function outcome(graph: GameplayControlGraph, rule: Rule): Outcome | null {
  const edge = graph.outgoing
    .get(rule.branch.id)
    ?.find((item) => item.source_ref === rule.edge_ref);
  return edge !== undefined &&
    edge.condition === rule.condition &&
    edge.kind === rule.outcome &&
    graph.nodes.get(rule.branch.id)?.point === rule.branch &&
    graph.followed(edge)
    ? { edge, rule }
    : null;
}
function witness(
  effect: GameplayEffect,
  guard: string,
  parents: ReadonlyMap<string, GameplayTransfer>,
  allocation?: GameplayAllocation,
) {
  const points: string[] = [],
    transfers: string[] = [];
  for (let id = effect.point.id; id !== guard;) {
    const edge = parents.get(id);
    if (edge === undefined)
      throw new TypeError(`Missing original control witness ${id}`);
    allocation?.reserve(256, "gameplay-control-witness-path");
    points.push(id);
    transfers.push(edge.source_ref);
    id = edge.from;
  }
  return { points: points.reverse(), transfers: transfers.reverse() };
}
function* conditionProof(rule: Rule) {
  yield rule.edge_ref;
  yield rule.branch.analysis_ref;
  if (rule.branch.instruction_ref !== null) yield rule.branch.instruction_ref;
  yield* rule.condition.producer_refs;
  yield* rule.condition.predicate_refs;
  for (const subject of rule.condition.subjects) {
    yield* subject.source_refs;
    if (subject.access_ref !== null) yield subject.access_ref;
  }
}
function* pointProof(region: GameplayControlRegion) {
  for (const ids of [region.regionPoints, region.boundaryPoints])
    for (const id of ids) {
      const point = region.graph.nodes.get(id)!.point;
      yield point.analysis_ref;
      if (point.instruction_ref !== null) yield point.instruction_ref;
    }
}
function* regionTransfers(region: GameplayControlRegion) {
  for (const id of region.regionPoints)
    for (const edge of region.graph.outgoing.get(id) ?? [])
      yield edge.source_ref;
}

function* packets(
  region: GameplayControlRegion,
  selected: Outcome,
  opposite: Outcome,
  owner: Owner,
): Generator<GameplayEffectControl> {
  const { allocation } = owner,
    parents = region.witnesses(selected.edge);
  for (const effect of owner.changes.values()) {
    if (!parents.has(effect.point.id)) continue;
    if (owner.nodes.get(effect.point.id)?.point !== effect.point)
      throw new TypeError(
        `Inconsistent original gated effect ${effect.point.id}`,
      );
    allocation?.reserve(
      2048 + (region.regionPoints.size + region.boundaryPoints.size) * 128,
      "gameplay-control-packet",
    );
    const path = witness(effect, selected.rule.branch.id, parents, allocation),
      transfer_refs = gameplayReferences(
        allocation,
        "gameplay-control-transfer-proof",
        [selected.edge.source_ref, opposite.edge.source_ref],
        regionTransfers(region),
      );
    yield {
      guard_edge_ref: selected.edge.source_ref,
      opposite_edge_ref: opposite.edge.source_ref,
      effect_point_id: effect.point.id,
      qualification: "local-discovery-rom-outcome-gate",
      region_point_ids: [...region.regionPoints],
      boundary_point_ids: [...region.boundaryPoints],
      boundary_transfer_refs: [...region.boundaryTransfers],
      witness_point_ids: path.points,
      witness_transfer_refs: path.transfers,
      transfer_refs,
      source_refs: gameplayReferences(
        allocation,
        "gameplay-control-packet-proof",
        conditionProof(selected.rule),
        conditionProof(opposite.rule),
        effect.source_refs,
        pointProof(region),
        region.targetProof(),
        transfer_refs,
      ),
    };
  }
}

/** Prove outcome-gated ROM instruction reachability only before a shared code frontier.
 * This neither assigns direct effects nor proves a sufficient input or an actual write. */
export function gameplayControlClues(
  owner: Owner,
): Pick<
  CartridgeGameplayReport,
  "guard_effect_controls" | "control_target_frontiers"
> {
  if (!qualified(owner.source)) {
    if ((owner.source.control_target_frontiers?.length ?? 0) > 0)
      throw new TypeError(
        "Code-only frontiers require their original qualified discovery source.",
      );
    return {};
  }
  const candidates = owner.changes.size === 0 ? [] : pairs(owner);
  if (
    candidates.length === 0 &&
    (owner.source.control_target_frontiers?.length ?? 0) === 0
  )
    return {};
  const graph = new GameplayControlGraph(
      owner.source,
      owner.nodes,
      owner.allocation,
    ),
    controls: GameplayEffectControl[] = [];
  for (const pair of candidates) {
    const left = outcome(graph, pair[0]!),
      right = outcome(graph, pair[1]!);
    if (
      left === null ||
      right === null ||
      !graph.step(left.rule.branch.id).complete
    )
      continue;
    const region = GameplayControlRegion.create(graph, left.rule.branch.id, [
      left.edge,
      right.edge,
    ]);
    if (region === null) continue;
    for (const packet of packets(region, left, right, owner))
      controls.push(packet);
    for (const packet of packets(region, right, left, owner))
      controls.push(packet);
  }
  owner.allocation?.reserve(
    256 + graph.targets.size * 64,
    "gameplay-control-target-results",
  );
  const targets = [...graph.targets.values()];
  return {
    ...(controls.length === 0 ? {} : { guard_effect_controls: controls }),
    ...(targets.length === 0 ? {} : { control_target_frontiers: targets }),
  };
}
