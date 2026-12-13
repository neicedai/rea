import type { NesCodeDiscovery } from "../nesCodeDiscovery.js";
import type { GameplaySource } from "./cartridgeGameplay.js";

type Graph = Extract<NesCodeDiscovery, { status: "derived" }>;
type Ownership = NonNullable<GameplaySource["coverage_ownership"]>[number];
type Location = {
  context_index: number;
  invocation_index: number;
  partition_index: number;
  address: number;
};
const locationKey = (location: Location) =>
  `${location.context_index}:${location.invocation_index}:${location.partition_index}:${location.address}`;
const sourceRef = (pool: string, index: number) =>
  `/code_discovery/${pool}/${index}`;
const frontierEdgeKey = (from: number, location: Location, reason: string) =>
  `${from}:${locationKey(location)}:${reason}`;

class CoverageOwner {
  private readonly byNode = new Map<number, number[]>();
  private readonly byLocation = new Map<string, number[]>();
  private readonly incoming = new Map<string, number[]>();
  private readonly frontierEdges = new Map<string, number[]>();
  constructor(
    private readonly graph: Graph,
    private readonly points: ReadonlyMap<number, string>,
  ) {
    for (const analysis of graph.analyses) {
      const node = graph.nodes[analysis.node_index]!;
      this.add(this.byNode, node.index, analysis.index);
      this.add(
        this.byLocation,
        locationKey({
          ...node,
          invocation_index: analysis.invocation_index,
          partition_index: analysis.partition_index,
        }),
        analysis.index,
      );
    }
    for (const edge of graph.edges)
      if (
        edge.target_context_index !== null &&
        edge.target_invocation_index !== null &&
        edge.target_partition_index !== null &&
        edge.target_address !== null
      ) {
        const target = {
          context_index: edge.target_context_index,
          invocation_index: edge.target_invocation_index,
          partition_index: edge.target_partition_index,
          address: edge.target_address,
        };
        if (edge.resolution === "resolved")
          this.add(this.incoming, locationKey(target), edge.analysis_index);
        else
          this.add(
            this.frontierEdges,
            frontierEdgeKey(edge.from, target, edge.reason),
            edge.analysis_index,
          );
      }
  }
  private add<K>(map: Map<K, number[]>, key: K, index: number) {
    const values = map.get(key) ?? [];
    values.push(index);
    map.set(key, values);
  }
  private all(indices: readonly number[]) {
    const ids = indices.map((index) => this.points.get(index));
    return ids.some((id) => id === undefined)
      ? []
      : [...new Set(ids.flatMap((id) => (id === undefined ? [] : [id])))];
  }
  private one(indices: readonly number[] | undefined) {
    const unique = [...new Set(indices)];
    return unique.length === 1 ? this.all(unique) : [];
  }
  private atLocation(location: Location) {
    return this.one(this.incoming.get(locationKey(location)));
  }
  private frontierPoints(frontier: Graph["frontiers"][number]) {
    if (frontier.from !== null) {
      if (
        frontier.invocation_index !== null &&
        frontier.partition_index !== null &&
        frontier.address !== null
      ) {
        const edges = this.frontierEdges.get(
          frontierEdgeKey(
            frontier.from,
            {
              context_index: frontier.context_index,
              invocation_index: frontier.invocation_index,
              partition_index: frontier.partition_index,
              address: frontier.address,
            },
            frontier.reason,
          ),
        );
        if (edges !== undefined) return this.one(edges);
      }
      const analyses = this.byNode.get(frontier.from);
      if (analyses?.length === 1) return this.one(analyses);
      const node = this.graph.nodes[frontier.from];
      if (
        node?.context_index !== frontier.context_index ||
        node.invocation_index !== frontier.invocation_index ||
        frontier.invocation_index === null ||
        frontier.partition_index === null
      )
        return [];
      return this.one(
        this.byLocation.get(
          locationKey({
            context_index: frontier.context_index,
            invocation_index: frontier.invocation_index,
            partition_index: frontier.partition_index,
            address: node.address,
          }),
        ),
      );
    }
    return frontier.invocation_index === null ||
      frontier.partition_index === null ||
      frontier.address === null
      ? []
      : this.atLocation({
          context_index: frontier.context_index,
          invocation_index: frontier.invocation_index,
          partition_index: frontier.partition_index,
          address: frontier.address,
        });
  }
  records(): Ownership[] {
    const graph = this.graph;
    return [
      ...graph.frontiers.map((frontier, index) => ({
        source_ref: sourceRef("frontiers", index),
        point_ids: this.frontierPoints(frontier),
      })),
      ...graph.pending.map((pending, index) => ({
        source_ref: sourceRef("pending", index),
        point_ids: this.atLocation(pending),
      })),
      ...graph.pending_returns.map((pending, index) => ({
        source_ref: sourceRef("pending_returns", index),
        point_ids: this.all(
          graph.continuations[pending.continuation_index]
            ?.call_analysis_indices ?? [],
        ),
      })),
      ...graph.pending_refinements.map((pending, index) => ({
        source_ref: sourceRef("pending_refinements", index),
        point_ids: this.one(this.byLocation.get(locationKey(pending))),
      })),
    ];
  }
}

/** Gap ownership comes from original node/analysis and complete work identities. */
export function nesGameplayCoverageOwnership(
  graph: Graph,
  points: ReadonlyMap<number, string>,
): Ownership[] {
  return new CoverageOwner(graph, points).records();
}
