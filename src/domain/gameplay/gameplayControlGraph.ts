import type {
  GameplayNode,
  GameplaySource,
  GameplayTransfer,
} from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import {
  gameplayControlTargetFrontierSchema,
  type GameplayControlTargetFrontier,
} from "./gameplayControlTarget.js";

export type GameplayControlStep = {
  readonly complete: boolean;
  readonly edges: readonly GameplayTransfer[];
  readonly frontier?: GameplayControlTargetFrontier;
};
const branch = (edge: GameplayTransfer) =>
  edge.kind === "branch-taken" || edge.kind === "branch-not-taken";

/** Original event topology owns completeness; ROM coordinates never merge events. */
export class GameplayControlGraph {
  readonly outgoing = new Map<string, GameplayTransfer[]>();
  readonly incoming = new Map<string, GameplayTransfer[]>();
  readonly targets = new Map<string, GameplayControlTargetFrontier>();
  readonly roots: ReadonlySet<string>;
  readonly #boundaries: ReadonlySet<string>;
  readonly #sites = new Map<string, string | null>();
  readonly #steps = new Map<string, GameplayControlStep>();
  readonly #coverageComplete: boolean;

  constructor(
    readonly source: GameplaySource,
    readonly nodes: ReadonlyMap<string, GameplayNode>,
    readonly allocation?: GameplayAllocation,
  ) {
    const coverageOwners = source.coverage_ownership ?? [];
    allocation?.reserve(
      2048 +
        nodes.size * 768 +
        source.transfers.length * 768 +
        (source.entries.length +
          coverageOwners.length +
          (source.control_boundary_point_ids?.length ?? 0) +
          source.frontier_refs.length +
          source.pending_refs.length) *
          256 +
        coverageOwners.reduce(
          (bytes, owner) => bytes + owner.point_ids.length * 128,
          0,
        ),
      "gameplay-control-graph-indices",
    );
    const refs = new Set<string>();
    for (const edge of source.transfers) {
      if (
        refs.has(edge.source_ref) ||
        !nodes.has(edge.from) ||
        (edge.to !== null && !nodes.has(edge.to))
      )
        throw new TypeError(
          `Inconsistent original control edge ${edge.source_ref}`,
        );
      refs.add(edge.source_ref);
      const group = this.outgoing.get(edge.from);
      if (group === undefined) this.outgoing.set(edge.from, [edge]);
      else group.push(edge);
      if (edge.admission === "followed" && edge.to !== null) {
        const arrivals = this.incoming.get(edge.to);
        if (arrivals === undefined) this.incoming.set(edge.to, [edge]);
        else arrivals.push(edge);
      }
    }
    this.roots = new Set(
      source.entries.flatMap((entry) =>
        entry.point_id === null ? [] : [entry.point_id],
      ),
    );
    const boundaries = new Set(source.control_boundary_point_ids),
      coverage = new Map<string, Set<string>>();
    for (const owner of coverageOwners) {
      let ids = coverage.get(owner.source_ref);
      if (ids === undefined) {
        ids = new Set();
        coverage.set(owner.source_ref, ids);
      }
      for (const id of owner.point_ids) ids.add(id);
    }
    this.#coverageComplete = [
      ...source.frontier_refs,
      ...source.pending_refs,
    ].every((ref) => {
      const points = coverage.get(ref);
      if (points === undefined || points.size === 0) return false;
      for (const id of points) {
        if (!nodes.has(id)) return false;
        boundaries.add(id);
      }
      return true;
    });
    this.#boundaries = boundaries;
    this.indexTargets();
  }

  private indexTargets() {
    for (const original of this.source.control_target_frontiers ?? []) {
      this.allocation?.reserve(
        2048 +
          original.candidate_point_ids.length * 256 +
          original.file_offsets.length * 64 +
          original.source_refs.reduce(
            (bytes, ref) => bytes + 192 + ref.length * 4,
            0,
          ),
        "gameplay-control-target-admission",
      );
      const target = gameplayControlTargetFrontierSchema.parse(original),
        edge = this.outgoing
          .get(target.from_point_id)
          ?.find((item) => item.source_ref === target.edge_ref);
      if (
        this.source.platform !== "nes" ||
        this.source.operation !== "discover_nes_code" ||
        this.source.status !== "derived" ||
        this.targets.has(target.edge_ref) ||
        edge === undefined ||
        edge.to !== null ||
        edge.admission !== "unresolved" ||
        edge.indirect ||
        (edge.kind !== "sequential" && edge.kind !== "jump") ||
        edge.target_address !== target.cpu_address
      )
        throw new TypeError(
          `Inconsistent original code-only frontier ${target.edge_ref}`,
        );
      for (const id of target.candidate_point_ids) {
        if (!this.candidateMatches(target, id))
          throw new TypeError(
            `Inconsistent original code target candidate ${id}`,
          );
      }
      this.targets.set(target.edge_ref, target);
    }
  }

  private candidateMatches(target: GameplayControlTargetFrontier, id: string) {
    const point = this.nodes.get(id)?.point;
    return (
      point !== undefined &&
      this.site(id) !== null &&
      point.address === target.cpu_address &&
      point.file_offsets.length === target.file_offsets.length &&
      point.file_offsets.every(
        (offset, position) => offset === target.file_offsets[position],
      ) &&
      target.source_refs.includes(point.analysis_ref) &&
      target.source_refs.includes(point.instruction_ref!)
    );
  }

  /** A code-site key is only a conservative cut/veto key inside this one artifact. */
  site(id: string): string | null {
    if (this.#sites.has(id)) return this.#sites.get(id)!;
    const point = this.nodes.get(id)?.point;
    let key: string | null = null;
    if (
      point?.kind === "instruction" &&
      point.instruction_ref !== null &&
      point.file_offsets.length > 0 &&
      point.file_offsets.every((offset) => offset !== null)
    ) {
      this.allocation?.reserve(
        256 + point.file_offsets.length * 64,
        "gameplay-control-rom-site",
      );
      key = JSON.stringify([point.address, point.file_offsets]);
    }
    this.#sites.set(id, key);
    return key;
  }

  followed(edge: GameplayTransfer): boolean {
    return (
      !edge.indirect &&
      edge.admission === "followed" &&
      edge.unresolved_reason === null &&
      edge.to !== null &&
      edge.target_address === this.nodes.get(edge.to)?.point.address
    );
  }

  private complete(edges: readonly GameplayTransfer[]) {
    if (edges.length === 0) return false;
    if (edges.every(branch))
      return (
        edges.length === 2 &&
        edges[0]!.kind !== edges[1]!.kind &&
        edges[0]!.condition?.flag === edges[1]!.condition?.flag &&
        edges[0]!.condition?.value !== edges[1]!.condition?.value &&
        edges.every(
          (edge) =>
            edge.condition?.outcome_basis === "source-condition" &&
            !edge.indirect &&
            (this.followed(edge) ||
              (edge.admission === "excluded" &&
                edge.unresolved_reason !== null)),
        )
      );
    return (
      edges.length === 1 &&
      (edges[0]!.kind === "sequential" || edges[0]!.kind === "jump") &&
      edges[0]!.condition === null &&
      this.followed(edges[0]!)
    );
  }

  step(id: string): GameplayControlStep {
    const previous = this.#steps.get(id);
    if (previous !== undefined) return previous;
    const edges = this.outgoing.get(id) ?? [],
      complete =
        this.#coverageComplete &&
        this.site(id) !== null &&
        !this.#boundaries.has(id) &&
        this.complete(edges),
      step = {
        complete,
        edges: complete
          ? edges.filter((edge) => edge.admission === "followed")
          : [],
      };
    this.#steps.set(id, step);
    return step;
  }

  /** An ambiguous event may end at certified code; it never supplies actual event edges. */
  codeStep(id: string): GameplayControlStep {
    const step = this.step(id);
    if (
      step.complete ||
      !this.#coverageComplete ||
      this.#boundaries.has(id) ||
      this.site(id) === null
    )
      return step;
    const edges = this.outgoing.get(id) ?? [],
      frontier =
        edges.length === 1 ? this.targets.get(edges[0]!.source_ref) : undefined;
    return frontier === undefined
      ? step
      : { complete: true, edges: [], frontier };
  }
}
