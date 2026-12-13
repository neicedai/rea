import type {
  GameplayAccess,
  GameplayEffect,
  GameplaySource,
} from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

type WriteAnchor = {
  write_ref: string;
  write_point_id: string;
  address: number;
  source_refs: readonly string[];
} & (
  | {
      space: "nes-ram";
      relation: "conditional-trace-bit-copy" | "conditional-trace-bit-function";
    }
  | {
      space: "snes-wram";
      byte_position: 0 | 1;
      relation:
        | "local-path-bit-copy"
        | "local-path-bit-inversion"
        | "local-path-bit-function";
    }
);
type Position = { chain: number; ordinal: number };
export interface GameplayInputWriteContext {
  effects: readonly GameplayEffect[];
  allocation?: GameplayAllocation | undefined;
}
type LocalConnections = {
  nodes: ReadonlyMap<string, GameplaySource["nodes"][number]>;
  roots: ReadonlySet<string | null>;
  incoming: ReadonlyMap<string, number>;
  outgoing: ReadonlyMap<string, number>;
  successors: ReadonlyMap<string, string>;
};
function connectedLocalStep(
  connections: LocalConnections,
  point: string,
  previous: string | undefined,
) {
  return (
    connections.nodes.get(point)?.point.kind === "instruction" &&
    (previous === undefined ||
      (!connections.roots.has(point) &&
        connections.successors.get(previous) === point &&
        connections.incoming.get(point) === 1 &&
        connections.outgoing.get(previous) === 1))
  );
}
function localBackEdge(
  connections: LocalConnections,
  point: string,
  position: Position,
  points: ReadonlyMap<string, Position>,
) {
  const next = connections.successors.get(point),
    successor = next === undefined ? undefined : points.get(next);
  return (
    next !== undefined &&
    !connections.roots.has(next) &&
    connections.outgoing.get(point) === 1 &&
    connections.incoming.get(next) === 1 &&
    successor?.chain === position.chain &&
    successor.ordinal <= position.ordinal
  );
}

/** One admission index for input-derived identities at definite physical trace writes. */
export class GameplayInputWriteBoundary {
  private readonly inputs: ReadonlyMap<string, string>;
  private readonly results: ReadonlyMap<
    string,
    { effect: GameplayEffect; fact: GameplayEffect["write_facts"][number] }
  >;
  private readonly points = new Map<string, Position>();
  private readonly conditionalTrace: boolean;
  constructor(
    source: GameplaySource,
    private readonly accesses: ReadonlyMap<string, GameplayAccess>,
    candidates: readonly { access_ref: string; point_id: string }[],
    { effects, allocation }: GameplayInputWriteContext,
  ) {
    this.conditionalTrace =
      source.platform === "nes" && source.operation === "trace_nes_code";
    if (
      !this.conditionalTrace &&
      (source.platform !== "snes" || source.operation !== "discover_snes_code")
    )
      throw new TypeError(
        "Input identities require the original conditional NES trace or a unique SFC local discovery path.",
      );
    allocation?.reserve(
      6 * 128 +
        candidates.length * 128 +
        source.entries.length * 128 +
        source.nodes.length * 192 +
        source.transfers.length * 192,
      "input-write-boundary-index",
    );
    this.inputs = new Map(
      candidates.map((input) => [input.access_ref, input.point_id]),
    );
    const results = new Map<
      string,
      { effect: GameplayEffect; fact: GameplayEffect["write_facts"][number] }
    >();
    for (const effect of effects)
      for (const fact of effect.write_facts) {
        allocation?.reserve(256, "input-write-boundary-result");
        results.set(fact.write_ref, { effect, fact });
      }
    this.results = results;
    if (this.conditionalTrace)
      for (const [ordinal, node] of source.nodes.entries())
        this.points.set(node.point.id, { chain: 0, ordinal });
    else this.localPositions(source, allocation);
  }
  private localPositions(
    source: GameplaySource,
    allocation?: GameplayAllocation,
  ) {
    const nodes = new Map(source.nodes.map((node) => [node.point.id, node])),
      roots = new Set(source.entries.map((entry) => entry.point_id)),
      incoming = new Map<string, number>(),
      outgoing = new Map<string, number>(),
      successors = new Map<string, string>();
    for (const edge of source.transfers) {
      if (edge.admission !== "followed") continue;
      outgoing.set(edge.from, (outgoing.get(edge.from) ?? 0) + 1);
      if (edge.to === null) continue;
      incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1);
      if (edge.kind === "sequential") successors.set(edge.from, edge.to);
    }
    const connections = { nodes, roots, incoming, outgoing, successors };
    for (const [chain, path] of (source.local_paths ?? []).entries())
      for (const [ordinal, point] of path.entries()) {
        const previous = path[ordinal - 1];
        if (
          this.points.has(point) ||
          !connectedLocalStep(connections, point, previous)
        )
          throw new TypeError("Inconsistent gameplay local input path.");
        allocation?.reserve(192, "input-write-boundary-local-point");
        this.points.set(point, { chain, ordinal });
      }
    for (const [point, position] of this.points)
      if (localBackEdge(connections, point, position, this.points))
        throw new TypeError("Inconsistent gameplay local input path order.");
  }
  input(ref: string, point: string, sourceRefs: readonly string[]): boolean {
    const input = this.accesses.get(ref);
    return (
      this.inputs.get(ref) === point &&
      input?.kind === "read" &&
      input.purpose === "data" &&
      input.point_id === point &&
      sourceRefs.includes(ref)
    );
  }
  write(link: WriteAnchor): boolean {
    const write = this.accesses.get(link.write_ref),
      result = this.results.get(link.write_ref);
    return (
      write?.kind === "write" &&
      write.purpose === "data" &&
      write.space === link.space &&
      write.address === link.address &&
      write.point_id === link.write_point_id &&
      result?.effect.point.id === link.write_point_id &&
      result.fact.certainty === "definite" &&
      (this.conditionalTrace
        ? link.space === "nes-ram" && result.fact.byte_position === 0
        : link.space === "snes-wram" &&
          result.fact.byte_position === link.byte_position &&
          (link.byte_position === 0 || result.effect.width_bits === 16)) &&
      ["store", "rmw-result"].includes(result.fact.phase) &&
      link.source_refs.includes(link.write_ref) &&
      link.source_refs.includes(result.effect.point.analysis_ref)
    );
  }
  ordered(earlier: string, later: string, strict = false): boolean {
    const first = this.points.get(earlier),
      last = this.points.get(later);
    return (
      first !== undefined &&
      last !== undefined &&
      first.chain === last.chain &&
      (strict ? first.ordinal < last.ordinal : first.ordinal <= last.ordinal)
    );
  }
}
