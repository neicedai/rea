import type {
  GameplayNode,
  GameplaySource,
  GameplayTransfer,
} from "./cartridgeGameplay.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";

export type GameplayStoredResultHistoryWitness = {
  point_ids: string[];
  transfer_refs: string[];
  source_refs: string[];
};
type Chain = { points: GameplayNode[]; edges: GameplayTransfer[] };
type Position = { chain: Chain; index: number };
type Topology = {
  nodes: ReadonlyMap<string, GameplayNode>;
  outgoing: ReadonlyMap<string, readonly GameplayTransfer[]>;
  incoming: ReadonlyMap<string, readonly GameplayTransfer[]>;
  roots: ReadonlySet<string>;
  boundaries: Set<string>;
};
const stack = new Set([
  "PHA",
  "PLA",
  "PHP",
  "PLP",
  "PHX",
  "PLX",
  "PHY",
  "PLY",
  "PHD",
  "PLD",
  "PHB",
  "PLB",
  "PHK",
  "PEA",
  "PEI",
  "PER",
  "JSR",
  "JSL",
  "RTS",
  "RTL",
  "RTI",
  "BRK",
  "COP",
]);
function qualified(source: GameplaySource) {
  return (
    source.status === "derived" &&
    ((source.platform === "nes" && source.operation === "trace_nes_code") ||
      (source.platform === "snes" && source.operation === "discover_snes_code"))
  );
}
function instruction(node: GameplayNode) {
  return (
    node.point.kind === "instruction" &&
    node.point.instruction_ref !== null &&
    node.point.address !== null &&
    node.point.mnemonic !== null &&
    !stack.has(node.point.mnemonic) &&
    node.accesses.every((access) => access.purpose === "data")
  );
}

/** Actual local event order only; sharing a value ancestor establishes no history. */
export class GameplayStoredResultHistory {
  private readonly positions: Map<string, Position>;
  constructor(
    source: GameplaySource,
    private readonly allocation?: GameplayAllocation,
  ) {
    allocation?.reserve(1024, "gameplay-stored-history-owner");
    this.positions = new Map();
    if (!qualified(source)) return;
    const coverage = source.coverage_ownership ?? [];
    allocation?.reserve(
      2048 +
        source.nodes.length * 1536 +
        source.transfers.length * 768 +
        (source.entries.length +
          source.frontier_refs.length +
          source.pending_refs.length +
          (source.control_boundary_point_ids?.length ?? 0)) *
          192 +
        coverage.reduce(
          (bytes, owner) => bytes + 256 + owner.point_ids.length * 128,
          0,
        ),
      "gameplay-stored-history-indices",
    );
    const topology = this.topology(source);
    if (!this.coverage(source, topology.nodes, topology.boundaries)) return;
    this.chains(source, topology);
  }
  private topology(source: GameplaySource): Topology {
    const nodes = this.nodeIndex(source),
      roots = new Set<string>(),
      boundaries = new Set(source.control_boundary_point_ids);
    for (const entry of source.entries)
      if (entry.point_id !== null) {
        if (!nodes.has(entry.point_id))
          throw new TypeError("Missing original stored-history entry");
        roots.add(entry.point_id);
      }
    for (const id of boundaries)
      if (!nodes.has(id))
        throw new TypeError("Missing original stored-history boundary");
    return { nodes, roots, boundaries, ...this.edgeIndex(source, nodes) };
  }
  private nodeIndex(source: GameplaySource) {
    const nodes = new Map<string, GameplayNode>();
    for (const node of source.nodes) {
      if (
        nodes.has(node.point.id) ||
        node.accesses.some((access) => access.point_id !== node.point.id)
      )
        throw new TypeError("Inconsistent original stored-history point");
      nodes.set(node.point.id, node);
    }
    return nodes;
  }
  private edgeIndex(
    source: GameplaySource,
    nodes: ReadonlyMap<string, GameplayNode>,
  ) {
    const outgoing = new Map<string, GameplayTransfer[]>(),
      incoming = new Map<string, GameplayTransfer[]>(),
      ids = new Set<string>();
    for (const edge of source.transfers) {
      if (
        ids.has(edge.id) ||
        !nodes.has(edge.from) ||
        (edge.to !== null && !nodes.has(edge.to))
      )
        throw new TypeError("Inconsistent original stored-history transfer");
      ids.add(edge.id);
      const exits = outgoing.get(edge.from);
      if (exits === undefined) outgoing.set(edge.from, [edge]);
      else exits.push(edge);
      if (edge.to !== null) {
        const entries = incoming.get(edge.to);
        if (entries === undefined) incoming.set(edge.to, [edge]);
        else entries.push(edge);
      }
    }
    return { outgoing, incoming };
  }
  private chains(source: GameplaySource, topology: Topology) {
    const { nodes, boundaries, roots, outgoing, incoming } = topology;
    const next = new Map<string, GameplayTransfer>(),
      previous = new Set<string>();
    for (const edge of source.transfers) {
      if (
        !this.sequential(edge, nodes, boundaries, roots) ||
        outgoing.get(edge.from)?.length !== 1 ||
        incoming.get(edge.to!)?.length !== 1
      )
        continue;
      next.set(edge.from, edge);
      previous.add(edge.to!);
    }
    const seen = new Set<string>();
    for (const node of nodes.values()) {
      if (
        previous.has(node.point.id) ||
        seen.has(node.point.id) ||
        boundaries.has(node.point.id) ||
        !instruction(node)
      )
        continue;
      const chain: Chain = { points: [], edges: [] };
      let cursor: GameplayNode | undefined = node;
      while (cursor !== undefined && !seen.has(cursor.point.id)) {
        seen.add(cursor.point.id);
        this.positions.set(cursor.point.id, {
          chain,
          index: chain.points.length,
        });
        chain.points.push(cursor);
        const edge = next.get(cursor.point.id);
        if (edge === undefined) break;
        chain.edges.push(edge);
        cursor = nodes.get(edge.to!);
      }
    }
    // Unanchored sequential cycles have no positions and grant no witness.
  }
  private coverage(
    source: GameplaySource,
    nodes: ReadonlyMap<string, GameplayNode>,
    boundaries: Set<string>,
  ): boolean {
    const refs = new Set([...source.frontier_refs, ...source.pending_refs]),
      owners = new Set<string>();
    let located = true;
    for (const binding of source.coverage_ownership ?? []) {
      if (
        !refs.has(binding.source_ref) ||
        owners.has(binding.source_ref) ||
        binding.point_ids.some((id) => !nodes.has(id))
      )
        throw new TypeError(
          "Inconsistent original stored-history coverage owner",
        );
      owners.add(binding.source_ref);
      if (binding.point_ids.length === 0) located = false;
      for (const id of binding.point_ids) boundaries.add(id);
    }
    return located && owners.size === refs.size;
  }
  private sequential(
    edge: GameplayTransfer,
    nodes: ReadonlyMap<string, GameplayNode>,
    boundaries: ReadonlySet<string>,
    roots: ReadonlySet<string>,
  ) {
    const from = nodes.get(edge.from),
      to = edge.to === null ? undefined : nodes.get(edge.to);
    return (
      edge.kind === "sequential" &&
      edge.admission === "followed" &&
      edge.condition === null &&
      !edge.indirect &&
      edge.unresolved_reason === null &&
      edge.target_address !== null &&
      to !== undefined &&
      from !== undefined &&
      edge.target_address === to.point.address &&
      !roots.has(to.point.id) &&
      !boundaries.has(from.point.id) &&
      !boundaries.has(to.point.id) &&
      instruction(from) &&
      instruction(to)
    );
  }
  /** Original qualified chain order; point identifiers themselves carry no time. */
  compare(fromPointId: string, toPointId: string): number | null {
    const from = this.positions.get(fromPointId),
      to = this.positions.get(toPointId);
    return from === undefined || to === undefined || from.chain !== to.chain
      ? null
      : from.index - to.index;
  }
  between(
    fromPointId: string,
    toPointId: string,
  ): GameplayStoredResultHistoryWitness | null {
    const from = this.positions.get(fromPointId),
      to = this.positions.get(toPointId);
    if (
      from === undefined ||
      to === undefined ||
      from.chain !== to.chain ||
      from.index >= to.index
    )
      return null;
    const count = to.index - from.index;
    this.allocation?.reserve(
      512 + (count + 1) * 256 + count * 128,
      "gameplay-stored-history-witness",
    );
    const references = new Set<string>();
    for (let index = from.index; index < to.index; index++) {
      const edge = from.chain.edges[index]!;
      if (references.has(edge.source_ref)) return null;
      references.add(edge.source_ref);
    }
    const points = from.chain.points.slice(from.index, to.index + 1),
      edges = from.chain.edges.slice(from.index, to.index),
      point_ids = points.map((node) => node.point.id),
      transfer_refs = edges.map((edge) => edge.source_ref),
      source_refs = gameplayReferences(
        this.allocation,
        "gameplay-stored-history-proof",
        transfer_refs,
        this.pointReferences(points),
      );
    return { point_ids, transfer_refs, source_refs };
  }
  private *pointReferences(points: readonly GameplayNode[]) {
    for (const { point } of points) {
      yield point.analysis_ref;
      yield point.context_ref;
      yield point.instruction_ref!;
    }
  }
}
