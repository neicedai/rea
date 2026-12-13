import type { GameplayTransfer } from "./cartridgeGameplay.js";
import { GameplayControlGraph } from "./gameplayControlGraph.js";

type Site = {
  rom: boolean;
  points: string[];
  outgoing: Set<string>;
  complete: boolean;
  foreignRoot: boolean;
};
type Prefix = { interior: Set<string>; boundary: Set<string> };

/** A private overapproximation supplies cuts and vetoes, never an event identity. */
export class GameplayControlRegion {
  readonly #sites = new Map<string, Site>();
  readonly #keys = new Map<string, string>();
  readonly #actualPoints = new Set<string>();
  readonly #frontierSites = new Set<string>();
  readonly #frontierEdges = new Map<string, Set<string>>();
  readonly #guardSite: string;
  readonly regionPoints = new Set<string>();
  readonly boundaryPoints = new Set<string>();
  readonly boundaryTransfers = new Set<string>();

  private constructor(
    readonly graph: GameplayControlGraph,
    readonly guardPoint: string,
    guardSite: string,
    outcomes: readonly GameplayTransfer[],
  ) {
    this.#guardSite = guardSite;
    graph.allocation?.reserve(2048, "gameplay-control-region");
    const points = this.collect(outcomes.map((edge) => edge.to!));
    for (const id of points) this.addPoint(id);
    for (const id of points) {
      const site = this.#sites.get(this.key(id))!;
      if (
        !this.#actualPoints.has(id) ||
        this.#frontierSites.has(this.key(id)) ||
        this.key(id) === guardSite
      )
        continue;
      const step = graph.codeStep(id);
      if (step.frontier !== undefined) {
        graph.allocation?.reserve(128, "gameplay-control-code-target-edge");
        site.outgoing.add(this.key(step.frontier.candidate_point_ids[0]!));
      }
      for (const edge of step.edges) {
        graph.allocation?.reserve(128, "gameplay-control-site-edge");
        site.outgoing.add(this.key(edge.to!));
      }
    }
  }

  static create(
    graph: GameplayControlGraph,
    guardPoint: string,
    outcomes: readonly GameplayTransfer[],
  ): GameplayControlRegion | null {
    const site = graph.site(guardPoint);
    if (site === null) return null;
    const result = new GameplayControlRegion(graph, guardPoint, site, outcomes),
      left = result.reachable(result.key(outcomes[0]!.to!)),
      right = result.reachable(result.key(outcomes[1]!.to!)),
      common = new Set<string>();
    for (const key of left) {
      const candidate = result.#sites.get(key)!;
      if (right.has(key) && candidate.rom) {
        graph.allocation?.reserve(128, "gameplay-control-common-site");
        common.add(key);
      }
    }
    if (common.size === 0) return null;
    const prefix = result.prefix(
      outcomes.map((edge) => result.key(edge.to!)),
      common,
    );
    if (prefix === null) return null;
    return result.finish(prefix) ? result : null;
  }

  private finish(prefix: Prefix): boolean {
    const { graph } = this;
    for (const key of prefix.interior)
      for (const id of this.#sites.get(key)!.points) {
        graph.allocation?.reserve(128, "gameplay-control-region-point");
        this.regionPoints.add(id);
      }
    for (const key of prefix.boundary)
      for (const id of this.#sites.get(key)!.points) {
        if (!this.#actualPoints.has(id)) continue;
        graph.allocation?.reserve(128, "gameplay-control-boundary-point");
        this.boundaryPoints.add(id);
      }
    for (const key of prefix.boundary)
      for (const ref of this.#frontierEdges.get(key) ?? []) {
        const target = graph.targets.get(ref)!;
        if (this.regionPoints.has(target.from_point_id)) {
          graph.allocation?.reserve(128, "gameplay-control-code-boundary");
          this.boundaryTransfers.add(ref);
        }
      }
    if (this.boundaryPoints.size + this.boundaryTransfers.size === 0)
      return false;
    return !this.bypassed();
  }

  private key(id: string) {
    const previous = this.#keys.get(id);
    if (previous !== undefined) return previous;
    const rom = this.graph.site(id);
    this.graph.allocation?.reserve(
      256 + id.length * 2,
      "gameplay-control-site-key",
    );
    const key = rom ?? `?${id}`;
    this.#keys.set(id, key);
    return key;
  }

  private collect(starts: readonly string[]) {
    const seen = new Set<string>(),
      pending = [...starts];
    for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
      if (this.#actualPoints.has(id)) continue;
      this.graph.allocation?.reserve(512, "gameplay-control-original-point");
      seen.add(id);
      this.#actualPoints.add(id);
      // Re-evaluating this immutable branch code ends the current decision window.
      if (this.key(id) === this.#guardSite || this.graph.roots.has(id))
        continue;
      const step = this.graph.codeStep(id);
      if (step.frontier !== undefined) {
        const key = this.key(step.frontier.candidate_point_ids[0]!);
        this.graph.allocation?.reserve(
          512,
          "gameplay-control-opaque-code-frontier",
        );
        this.#frontierSites.add(key);
        let refs = this.#frontierEdges.get(key);
        if (refs === undefined) {
          refs = new Set();
          this.#frontierEdges.set(key, refs);
        }
        refs.add(step.frontier.edge_ref);
        for (const candidate of step.frontier.candidate_point_ids) {
          this.graph.allocation?.reserve(
            128,
            "gameplay-control-code-candidate",
          );
          seen.add(candidate);
        }
      }
      for (const edge of step.edges) {
        this.graph.allocation?.reserve(128, "gameplay-control-original-edge");
        pending.push(edge.to!);
      }
    }
    return seen;
  }

  private addPoint(id: string) {
    const key = this.key(id),
      foreignRoot = this.graph.roots.has(id) && id !== this.guardPoint,
      complete =
        !this.#frontierSites.has(key) &&
        (key === this.#guardSite || this.graph.codeStep(id).complete);
    let site = this.#sites.get(key);
    this.graph.allocation?.reserve(512, "gameplay-control-site-witness");
    if (site === undefined) {
      site = {
        rom: this.graph.site(id) !== null,
        points: [],
        outgoing: new Set(),
        complete: true,
        foreignRoot: false,
      };
      this.#sites.set(key, site);
    }
    site.points.push(id);
    site.complete &&= complete;
    site.foreignRoot ||= foreignRoot;
  }

  private reachable(start: string) {
    const seen = new Set<string>(),
      pending = [start];
    for (let key = pending.pop(); key !== undefined; key = pending.pop()) {
      if (seen.has(key)) continue;
      this.graph.allocation?.reserve(256, "gameplay-control-site-reachability");
      seen.add(key);
      const site = this.#sites.get(key)!;
      if (!site.complete || site.foreignRoot) continue;
      for (const target of site.outgoing) {
        this.graph.allocation?.reserve(128, "gameplay-control-site-reach-edge");
        pending.push(target);
      }
    }
    return seen;
  }

  private prefix(
    starts: readonly string[],
    common: ReadonlySet<string>,
  ): Prefix | null {
    const interior = new Set<string>(),
      boundary = new Set<string>(),
      active = new Set<string>(),
      done = new Set<string>(),
      pending = starts.map((key) => ({ key, exit: false }));
    for (let task = pending.pop(); task !== undefined; task = pending.pop()) {
      if (common.has(task.key)) {
        this.graph.allocation?.reserve(128, "gameplay-control-first-frontier");
        boundary.add(task.key);
        continue;
      }
      if (task.exit) {
        active.delete(task.key);
        done.add(task.key);
        continue;
      }
      if (done.has(task.key)) continue;
      const site = this.#sites.get(task.key)!;
      if (
        !site.complete ||
        site.foreignRoot ||
        site.outgoing.size === 0 ||
        active.has(task.key)
      )
        return null;
      this.graph.allocation?.reserve(512, "gameplay-control-prefix-point");
      active.add(task.key);
      interior.add(task.key);
      pending.push({ key: task.key, exit: true });
      for (const target of site.outgoing) {
        this.graph.allocation?.reserve(192, "gameplay-control-prefix-edge");
        pending.push({ key: target, exit: false });
      }
    }
    return { interior, boundary };
  }

  private bypassed() {
    for (const id of this.regionPoints)
      for (const edge of this.graph.incoming.get(id) ?? [])
        if (edge.from !== this.guardPoint && !this.regionPoints.has(edge.from))
          return true;
    for (const target of this.graph.targets.values())
      if (
        target.from_point_id !== this.guardPoint &&
        !this.regionPoints.has(target.from_point_id) &&
        target.candidate_point_ids.some((id) => this.regionPoints.has(id))
      )
        return true;
    return false;
  }

  *targetProof(): Generator<string> {
    for (const ref of this.boundaryTransfers)
      yield* this.graph.targets.get(ref)!.source_refs;
  }

  /** Positive reachability always follows original event edges, not quotient edges. */
  witnesses(outcome: GameplayTransfer) {
    const parents = new Map<string, GameplayTransfer>(),
      pending = [outcome];
    for (let edge = pending.pop(); edge !== undefined; edge = pending.pop()) {
      const id = edge.to!;
      if (!this.regionPoints.has(id) || parents.has(id)) continue;
      this.graph.allocation?.reserve(256, "gameplay-control-native-witness");
      parents.set(id, edge);
      for (const next of this.graph.step(id).edges) {
        this.graph.allocation?.reserve(
          128,
          "gameplay-control-native-witness-edge",
        );
        pending.push(next);
      }
    }
    return parents;
  }
}
