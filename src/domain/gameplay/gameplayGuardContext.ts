import type {
  CartridgeGameplayReport,
  GameplaySource,
} from "./cartridgeGameplay.js";
import type { GameplayStatement } from "./gameplayExplanation.js";
import type { GameplayGuardContinuation } from "./gameplayGuardContinuation.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import type { Labels } from "./gameplayDraftLabels.js";
import { gameplayGuardContextNarratives } from "./gameplayGuardContextNarrative.js";
import {
  attachGameplayRuleSummaryInput,
  type PendingGameplayRuleSummary,
} from "./gameplayRuleSummaries.js";

type Rule = CartridgeGameplayReport["conditional_rules"][number];
type Owner = {
  source: GameplaySource;
  rules: readonly Rule[];
  continuations: readonly GameplayGuardContinuation[];
  scope: ReadonlySet<string>;
  labels: Labels;
  allocation?: GameplayAllocation | undefined;
};
type Task =
  | { kind: "rule" | "exit"; rule: Rule }
  | { kind: "packet"; packet: GameplayGuardContinuation };

/** Source path adjacency is separate from direct effect ownership and value provenance. */
export class GameplayGuardContextIndex {
  private readonly rules: ReadonlyMap<string, Rule>;
  private readonly predecessors: ReadonlyMap<
    string,
    readonly GameplayGuardContinuation[]
  >;
  private readonly narratives: Map<
    GameplayGuardContinuation,
    readonly GameplayStatement[]
  >;

  constructor(private readonly owner: Owner) {
    owner.allocation?.reserve(
      1024 + (owner.rules.length + owner.continuations.length) * 512,
      "draft-guard-context-indices",
    );
    const rules = new Map<string, Rule>(),
      predecessors = new Map<string, GameplayGuardContinuation[]>();
    this.narratives = new Map();
    for (const rule of owner.rules) {
      if (rules.has(rule.edge_ref))
        throw new TypeError("Duplicate gameplay guard condition identity");
      rules.set(rule.edge_ref, rule);
    }
    for (const packet of owner.continuations) {
      const from = rules.get(packet.from_edge_ref),
        to = rules.get(packet.to_edge_ref),
        qualification =
          owner.source.operation === "trace_nes_code"
            ? "conditional-trace-path-order"
            : "local-discovery-path-order";
      if (
        from?.admission !== "followed" ||
        to?.admission !== "followed" ||
        packet.qualification !== qualification
      )
        throw new TypeError(
          "Guard continuation requires its original qualified endpoints",
        );
      if (
        !owner.scope.has(from.branch.id) ||
        !owner.scope.has(to.branch.id) ||
        packet.corridor_point_ids.some((point) => !owner.scope.has(point))
      )
        continue;
      const group = predecessors.get(packet.to_edge_ref);
      if (group === undefined) predecessors.set(packet.to_edge_ref, [packet]);
      else {
        if (group.some((item) => item.from_edge_ref === packet.from_edge_ref))
          throw new TypeError("Duplicate gameplay guard continuation identity");
        group.push(packet);
      }
    }
    this.rules = rules;
    this.predecessors = predecessors;
  }

  private packetStatements(packet: GameplayGuardContinuation) {
    let statements = this.narratives.get(packet);
    if (statements === undefined) {
      statements = gameplayGuardContextNarratives({
        packet,
        from: this.rules.get(packet.from_edge_ref)!,
        to: this.rules.get(packet.to_edge_ref)!,
        labels: this.owner.labels,
        scope: this.owner.scope,
      });
      this.owner.allocation?.reserve(
        128,
        "draft-guard-context-narrative-cache",
      );
      this.narratives.set(packet, statements);
    }
    return statements;
  }

  /** Alternatives stay individual adjacent records; cycles never become a flattened guard list. */
  forRules(rules: readonly Rule[]) {
    const allocation = this.owner.allocation;
    allocation?.reserve(
      512 + (rules.length + this.predecessors.size) * 256,
      "draft-guard-context-walk",
    );
    const tasks: Task[] = rules.map((rule) => ({ kind: "rule", rule })),
      colors = new Map<string, "active" | "done">(),
      statements: GameplayStatement[] = [],
      packets = new Set<GameplayGuardContinuation>(),
      boundaries = new Set<string>();
    for (let task = tasks.pop(); task !== undefined; task = tasks.pop()) {
      if (task.kind === "packet") {
        if (!packets.has(task.packet)) {
          packets.add(task.packet);
          statements.push(...this.packetStatements(task.packet));
        }
        continue;
      }
      const ref = task.rule.edge_ref;
      if (task.kind === "exit") {
        colors.set(ref, "done");
        continue;
      }
      if (this.rules.get(ref) !== task.rule)
        throw new TypeError(
          "Guard context seeds require their original rule object",
        );
      if (colors.has(ref)) continue;
      colors.set(ref, "active");
      const predecessors = this.predecessors.get(ref) ?? [];
      tasks.push({ kind: "exit", rule: task.rule });
      if (predecessors.length > 1)
        boundaries.add(
          "此处有多个较早路径来源，各相邻关联分别保留，不合并成共同前提或展开上游组合。",
        );
      for (const packet of predecessors) {
        if (colors.get(packet.from_edge_ref) === "active") {
          boundaries.add(
            "较早判断的路径回溯遇到循环，未将循环闭合部分展开为条件顺序。",
          );
          continue;
        }
        allocation?.reserve(256, "draft-guard-context-walk-entry");
        tasks.push({ kind: "packet", packet });
        if (predecessors.length === 1)
          tasks.push({
            kind: "rule",
            rule: this.rules.get(packet.from_edge_ref)!,
          });
      }
    }
    return { statements, boundaries };
  }
}

/** Append canonical path-order records only from explicitly described event owners. */
export function attachGameplayGuardContexts(
  query: Owner & { summaries: readonly PendingGameplayRuleSummary[] },
): GameplayStatement[] {
  if (query.continuations.length === 0) return [];
  const index = new GameplayGuardContextIndex(query),
    statements = new Set<GameplayStatement>();
  for (const summary of query.summaries) {
    const context = index.forRules(summary.context_rules);
    for (const statement of context.statements) {
      query.allocation?.reserve(64, "draft-guard-context-attachment");
      statements.add(statement);
      attachGameplayRuleSummaryInput(
        summary,
        statement,
        statement,
        query.allocation,
      );
    }
    summary.boundaries = gameplayReferences(
      query.allocation,
      "draft-guard-context-boundaries",
      summary.boundaries,
      context.boundaries,
    );
  }
  query.allocation?.reserve(
    128 + statements.size * 64,
    "draft-guard-context-statements",
  );
  return [...statements];
}
