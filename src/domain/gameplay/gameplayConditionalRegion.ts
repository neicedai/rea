import type {
  CartridgeGameplayReport,
  GameplayEffect,
  GameplayNode,
  GameplaySource,
  GameplayTransfer,
} from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayRegionCallContext } from "./gameplayCallContext.js";
import {
  GameplayConditionalCalls,
  type GameplayConditionalCallFrame,
} from "./gameplayConditionalCalls.js";
import {
  gameplayGuardContinuation,
  type GameplayGuardContinuation,
  type GameplayGuardCorridor,
} from "./gameplayGuardContinuation.js";

type Region = CartridgeGameplayReport["conditional_rules"][number]["region"];
type Rule = CartridgeGameplayReport["conditional_rules"][number];
type Step =
  | { visit: false; reason: Region["stop_reason"] }
  | {
      visit: true;
      successor: GameplayTransfer | undefined;
      call?: GameplayRegionCallContext;
    };
type Target = { to: string } | { reason: Region["stop_reason"] };
type Owner = {
  source: GameplaySource;
  nodes: ReadonlyMap<string, GameplayNode>;
  changes: ReadonlyMap<string, GameplayEffect>;
  allocation?: GameplayAllocation | undefined;
};

/** Own conditional continuity separately from the source producer's physical return proof. */
export class GameplayConditionalRegionIndex {
  readonly #owner: Owner;
  readonly #outgoing: Map<string, GameplayTransfer[]>;
  readonly #incoming: Map<string, number>;
  readonly #calls: GameplayConditionalCalls;
  readonly #boundaries: ReadonlySet<string>;
  readonly #roots: ReadonlySet<string>;
  readonly #corridors: Map<string, GameplayGuardCorridor>;

  constructor(owner: Owner) {
    const { source, allocation } = owner;
    allocation?.reserve(
      1024 +
        source.transfers.length * 512 +
        (source.call_contexts?.length ?? 0) * 512 +
        (source.control_boundary_point_ids?.length ?? 0) * 128 +
        source.entries.length * 128,
      "gameplay-region-indices",
    );
    this.#owner = owner;
    this.#outgoing = new Map();
    this.#incoming = new Map();
    this.#corridors = new Map();
    this.#boundaries = new Set(source.control_boundary_point_ids);
    const roots = new Set<string>();
    for (const entry of source.entries)
      if (entry.point_id !== null) roots.add(entry.point_id);
    this.#roots = roots;
    for (const id of this.#boundaries)
      if (!owner.nodes.has(id))
        throw new TypeError(`Missing gameplay control boundary ${id}`);
    this.#indexTransfers();
    this.#calls = new GameplayConditionalCalls({
      ...owner,
      outgoing: this.#outgoing,
    });
  }

  #indexTransfers(): void {
    const ids = new Set<string>(),
      { source, nodes } = this.#owner;
    for (const edge of source.transfers) {
      if (
        ids.has(edge.id) ||
        !nodes.has(edge.from) ||
        (edge.to !== null && !nodes.has(edge.to))
      )
        throw new TypeError(`Inconsistent gameplay transfer ${edge.id}`);
      ids.add(edge.id);
      const siblings = this.#outgoing.get(edge.from);
      if (siblings === undefined) this.#outgoing.set(edge.from, [edge]);
      else siblings.push(edge);
      if (edge.admission === "followed" && edge.to !== null)
        this.#incoming.set(edge.to, (this.#incoming.get(edge.to) ?? 0) + 1);
    }
  }

  #point(
    id: string,
    visited: ReadonlySet<string>,
  ): GameplayNode | Region["stop_reason"] {
    if (this.#roots.has(id)) return "control-transfer";
    if (visited.has(id)) return "cycle";
    if ((this.#incoming.get(id) ?? 0) > 1) return "join";
    const node = this.#owner.nodes.get(id);
    if (node === undefined) throw new TypeError(`Missing gameplay point ${id}`);
    return node.point.kind !== "instruction" || this.#boundaries.has(id)
      ? "control-transfer"
      : node;
  }

  #next(id: string, step: Extract<Step, { visit: true }>): Target {
    const outgoing = this.#outgoing.get(id) ?? [];
    if (outgoing.length === 0) return { reason: "end" };
    if (
      outgoing.some((item) => item.kind !== "sequential") &&
      step.successor?.kind !== "call" &&
      step.successor?.kind !== "return"
    )
      return { reason: "control-transfer" };
    if (outgoing.length !== 1 || step.successor === undefined)
      return { reason: "unresolved" };
    const successor = step.successor;
    if (successor.admission === "excluded") return { reason: "excluded" };
    if (successor.admission !== "followed" || successor.to === null)
      return { reason: "unresolved" };
    return { to: successor.to };
  }

  #step(node: GameplayNode, active: GameplayConditionalCallFrame[]): Step {
    const edges = this.#outgoing.get(node.point.id) ?? [];
    if (
      edges.some(
        (edge) =>
          edge.kind === "branch-taken" || edge.kind === "branch-not-taken",
      )
    )
      return { visit: false, reason: "branch" };
    const next = edges[0];
    if (
      ["JSR", "JSL"].includes(node.point.mnemonic ?? "") &&
      edges.length === 1
    ) {
      const call = this.#calls.enter(node.point.id);
      if (call !== null) {
        active.push(call);
        return { visit: true, successor: next, call: call.context };
      }
    } else if (
      ["RTS", "RTL"].includes(node.point.mnemonic ?? "") &&
      edges.length === 1
    ) {
      if (this.#calls.leave(node.point.id, next, active.at(-1))) {
        active.pop();
        return { visit: true, successor: next };
      }
    } else if (
      !edges.some(
        (edge) =>
          edge.kind === "call" ||
          edge.kind === "jump" ||
          edge.kind === "return",
      ) &&
      !["JSR", "JSL", "RTS", "RTL", "JMP", "JML", "RTI"].includes(
        node.point.mnemonic ?? "",
      )
    )
      return { visit: true, successor: edges.length === 1 ? next : undefined };
    return { visit: false, reason: "control-transfer" };
  }

  #actualTransfer(edge: GameplayTransfer): boolean {
    return (
      edge.admission === "followed" &&
      edge.to !== null &&
      edge.target_address === this.#owner.nodes.get(edge.to)?.point.address
    );
  }

  /** Resolve only original conditional outcome owners after every rule exists. */
  continuations(rules: readonly Rule[]): GameplayGuardContinuation[] {
    const { source, nodes, allocation } = this.#owner;
    allocation?.reserve(
      512 + rules.length * 256 + this.#corridors.size * 128,
      "gameplay-guard-continuation-index",
    );
    const byRef = new Map<string, Rule>(),
      result: GameplayGuardContinuation[] = [];
    for (const rule of rules) {
      if (byRef.has(rule.edge_ref))
        throw new TypeError(
          `Duplicate gameplay condition owner ${rule.edge_ref}`,
        );
      byRef.set(rule.edge_ref, rule);
    }
    const qualification =
      source.operation === "trace_nes_code"
        ? source.platform === "nes"
          ? "conditional-trace-path-order"
          : null
        : "local-discovery-path-order";
    if (qualification === null) return result;
    for (const corridor of this.#corridors.values()) {
      const from = byRef.get(corridor.from.source_ref);
      if (
        from?.admission !== "followed" ||
        from.branch.id !== corridor.from.from ||
        from.outcome !== corridor.from.kind
      )
        continue;
      for (const edge of this.#outgoing.get(corridor.terminal) ?? []) {
        if (!this.#actualTransfer(edge) || edge.condition === null) continue;
        const to = byRef.get(edge.source_ref);
        if (
          to?.admission !== "followed" ||
          to.branch.id !== corridor.terminal ||
          to.outcome !== edge.kind
        )
          continue;
        result.push(
          gameplayGuardContinuation({ from, to }, corridor, {
            qualification,
            nodes,
            allocation,
          }),
        );
      }
    }
    return result;
  }

  /** A region owns its actual unique call stack; source proof alone never grants an outer frame. */
  branch(edge: GameplayTransfer): {
    effects: GameplayEffect[];
    region: Region;
  } {
    const { nodes, changes, allocation } = this.#owner;
    allocation?.reserve(
      1024 + nodes.size * 384 + this.#calls.size * 128,
      "gameplay-region-walk",
    );
    const effects: GameplayEffect[] = [],
      point_ids: string[] = [],
      call_contexts: GameplayRegionCallContext[] = [],
      active: GameplayConditionalCallFrame[] = [],
      transfers: GameplayTransfer[] = [edge],
      visited = new Set<string>(),
      finish = (stop_reason: Region["stop_reason"]) => ({
        effects,
        region: {
          point_ids,
          stop_reason,
          ...(call_contexts.length === 0 ? {} : { call_contexts }),
        },
      });
    if (edge.admission === "excluded") return finish("excluded");
    if (edge.admission !== "followed" || edge.to === null)
      return finish("unresolved");
    let id: string = edge.to;
    let corridorAdmitted = this.#actualTransfer(edge);
    for (;;) {
      const node = this.#point(id, visited);
      if (typeof node === "string") return finish(node);
      const step = this.#step(node, active);
      if (!step.visit) {
        if (step.reason === "branch" && corridorAdmitted && id !== edge.from) {
          allocation?.reserve(256, "gameplay-guard-continuation-corridor");
          this.#corridors.set(edge.id, {
            from: edge,
            terminal: id,
            point_ids,
            transfers,
            call_contexts,
          });
        }
        return finish(step.reason);
      }
      visited.add(id);
      point_ids.push(id);
      if (step.call !== undefined) call_contexts.push(step.call);
      const change = changes.get(id);
      if (change !== undefined) effects.push(change);
      const target = this.#next(id, step);
      if ("reason" in target) return finish(target.reason);
      corridorAdmitted &&=
        step.successor?.from === id && this.#actualTransfer(step.successor);
      transfers.push(step.successor!);
      id = target.to;
    }
  }
}
