import type { GameplayAccess } from "./cartridgeGameplay.js";
import type {
  GameplayInputStateUseBase,
  GameplayInputStateUseQuery,
} from "./gameplayInputStateUses.js";
import type { GameplayStateUseClue } from "./gameplayStateUseClues.js";
import type { GameplayInputDataRoute } from "./gameplayInputDataRoutes.js";
import type { GameplayInputConditionAnalysis } from "./gameplayInputConditionAnalysis.js";
import type {
  GameplayInputRoleClue,
  GameplayInputRole,
} from "./gameplayInputRoleClues.js";
import type {
  GameplayWriteOutput,
  GameplayWriteOutputByte,
} from "./gameplayWriteOutput.js";
import {
  gameplayInputRoleViewClaims,
  gameplayInputRoleViewMatches,
  type GameplayInputRoleClaim,
} from "./gameplayInputRoleViews.js";
import { gameplayInputDataRouteMatches } from "./gameplayInputDataRouteContext.js";
import { GameplayFormulaTraceScope } from "./gameplayFormulaTraceScope.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayVerificationRouteCandidatePart } from "./gameplayVerificationRouteTasks.js";

type Role = Extract<GameplayInputRole, { kind: "gate" | "region" }>;
export type GameplayInputStateUseBackground = GameplayInputStateUseBase & {
  kind: "gate-background" | "region-background";
  clue: GameplayInputRoleClue;
  role: Role;
};
export type GameplayInputStateUseConditionEndpoint = {
  route: GameplayInputDataRoute;
  analysis: GameplayInputConditionAnalysis;
  row: GameplayInputConditionAnalysis["bytes"][number];
  rule: GameplayInputConditionAnalysis["formula"]["decision"]["rule"];
  candidates: GameplayInputDataRoute["candidates"];
  source_refs: readonly string[];
};
type Target = {
  analysis: GameplayWriteOutput;
  output: GameplayWriteOutputByte;
};

/** Occurrence backgrounds and downstream tests retain their own evidence and mathematical domains. */
export class GameplayInputStateUseContext {
  readonly query: GameplayInputStateUseQuery;
  private readonly traceScope: GameplayFormulaTraceScope;
  private claims: readonly GameplayInputRoleClaim[] | undefined;
  constructor(original: GameplayInputStateUseQuery) {
    const allocation = original.allocation ?? original.labels.allocation;
    allocation?.reserve(512, "input-state-use-context");
    this.query = { ...original, allocation };
    this.traceScope = new GameplayFormulaTraceScope(this.query);
  }
  /** Reuse the branded route, then recheck the currently selected scope and original supplier proofs. */
  matches(route: GameplayInputDataRoute): boolean {
    const q = this.query;
    q.allocation?.reserve(
      128 + route.read.source_ref.length * 2,
      "input-state-use-route-key",
    );
    if (
      !q.input_data_routes.includes(route) ||
      !gameplayInputDataRouteMatches(route, q) ||
      !this.target(route) ||
      !q.clues.input_candidates.includes(route.input) ||
      !this.traceScope.actual(route.read)
    )
      return false;
    return this.traceScope.matches(route.graph);
  }
  private target(route: GameplayInputDataRoute) {
    if (route.target.kind !== "condition") return true;
    const q = this.query,
      rule = route.target.analysis.formula.decision.rule;
    q.allocation?.reserve(
      128 + rule.edge_ref.length * 2,
      "input-state-use-route-rule-key",
    );
    return (
      route.analysis === route.target.analysis &&
      q.index.rules.get(rule.edge_ref) === rule &&
      q.clues.conditional_rules.includes(rule) &&
      rule.admission === "followed" &&
      q.scope.has(rule.branch.id)
    );
  }
  private originalInput(clue: GameplayInputRoleClue, role: Role) {
    const q = this.query;
    q.allocation?.reserve(
      128 + role.rule.edge_ref.length * 2,
      "input-state-use-background-rule-key",
    );
    if (
      !clue.roles.includes(role) ||
      !clue.mask_known ||
      clue.mask === 0 ||
      role.subject.access_ref !== clue.read.source_ref ||
      role.subject.mask !== clue.mask ||
      !role.rule.condition.subjects.includes(role.subject) ||
      q.index.rules.get(role.rule.edge_ref) !== role.rule ||
      role.rule.admission !== "followed" ||
      !q.scope.has(role.rule.branch.id) ||
      !this.traceScope.actual(clue.read) ||
      q.index.inputs.get(clue.read.source_ref) !== clue.input ||
      !q.clues.input_candidates.includes(clue.input)
    )
      return false;
    return (
      role.views.length > 0 &&
      role.views.every(
        (view) =>
          q.views.includes(view) && gameplayInputRoleViewMatches(view, q),
      )
    );
  }
  private claimed(clue: GameplayInputRoleClue, role: Role) {
    this.claims ??= gameplayInputRoleViewClaims(this.query);
    return this.claims.some((claim) => {
      const current = claim.role;
      if (
        claim.input_ref !== clue.read.source_ref ||
        claim.mask !== clue.mask ||
        !claim.mask_known ||
        current.kind !== role.kind ||
        current.rule !== role.rule ||
        current.subject !== role.subject
      )
        return false;
      return current.kind === "gate" && role.kind === "gate"
        ? current.control === role.control
        : current.kind === "region" &&
            role.kind === "region" &&
            current.item === role.item &&
            current.relation === role.relation &&
            current.effect === role.effect;
    });
  }
  backgrounds(
    use: GameplayStateUseClue,
  ): readonly GameplayInputStateUseBackground[] {
    const q = this.query;
    q.allocation?.reserve(
      256 + use.entry.inputs.length * 128,
      "input-state-use-backgrounds",
    );
    const result: GameplayInputStateUseBackground[] = [];
    for (const part of use.entry.inputs) {
      if (part.kind !== "gate" && part.kind !== "region") continue;
      const { clue, role } = part,
        effect = use.entry.event.effect;
      const owner = role.kind === "gate" ? role.control.effect : role.effect;
      if (
        owner !== effect ||
        !this.originalInput(clue, role) ||
        !this.claimed(clue, role)
      )
        continue;
      q.allocation?.reserve(768, "input-state-use-background");
      result.push({
        context: { index: q.index, scope: q.scope, labels: q.labels },
        use,
        read: clue.read,
        input: clue.input,
        status: "unverified-game-meaning",
        kind: role.kind === "gate" ? "gate-background" : "region-background",
        clue,
        role,
        source_refs: gameplayReferences(
          q.allocation,
          "input-state-use-background-proof",
          use.source_refs,
          clue.source_refs,
          role.source_refs,
        ),
      });
    }
    return result;
  }
  private supplied(route: GameplayInputDataRoute, target: Target) {
    const version = route.writes.find(
      (item) =>
        item.analysis === target.analysis && item.output === target.output,
    );
    if (version === undefined) return false;
    return route.graph.edges.some(
      (edge) =>
        edge.kind === "supplier" &&
        edge.from === version.node &&
        edge.supplier?.effect === target.analysis.effect &&
        edge.supplier.write === target.output.write,
    );
  }
  private candidate(
    route: GameplayInputDataRoute,
    candidate: GameplayInputDataRoute["candidates"][number],
  ) {
    const q = this.query,
      rule = route.analysis?.formula.decision.rule;
    return (
      rule !== undefined &&
      candidate.edge_ref === rule.edge_ref &&
      q.game?.outcomes.includes(candidate) === true &&
      q.views.some(
        (view) =>
          gameplayInputRoleViewMatches(view, q) &&
          view.query.owner.condition_ref === rule.edge_ref &&
          view.query.owner.candidate_results.some(
            (part) =>
              q.statements.includes(part.statement) &&
              gameplayVerificationRouteCandidatePart(part, rule, candidate.id),
          ),
      )
    );
  }
  conditions(
    use: GameplayStateUseClue,
    read: GameplayAccess,
    routes: readonly GameplayInputDataRoute[],
    target: Target,
  ): readonly GameplayInputStateUseConditionEndpoint[] {
    if (
      use.kind === "hardware-field-source" ||
      use.condition.direction !== "write-to-condition"
    )
      return [];
    const q = this.query,
      rule = use.condition.rule;
    q.allocation?.reserve(
      128 + rule.edge_ref.length * 2,
      "input-state-use-condition-rule-key",
    );
    q.allocation?.reserve(
      256 + routes.length * 256,
      "input-state-use-condition-endpoints",
    );
    const result: GameplayInputStateUseConditionEndpoint[] = [];
    for (const route of routes) {
      if (
        route.read !== read ||
        route.target.kind !== "condition" ||
        route.analysis !== route.target.analysis ||
        !this.matches(route) ||
        !this.supplied(route, target)
      )
        continue;
      const analysis = route.analysis;
      if (
        analysis.formula.decision.rule !== rule ||
        q.index.rules.get(rule.edge_ref) !== rule ||
        !q.scope.has(rule.branch.id) ||
        rule.admission !== "followed"
      )
        continue;
      const row = analysis.bytes.find((value) => value.read === read);
      if (
        row === undefined ||
        !route.candidates.every((item) => this.candidate(route, item))
      )
        continue;
      q.allocation?.reserve(768, "input-state-use-condition-endpoint");
      result.push({
        route,
        analysis,
        row,
        rule,
        candidates: route.candidates,
        source_refs: gameplayReferences(
          q.allocation,
          "input-state-use-condition-proof",
          route.source_refs,
          use.condition.source_refs,
          [target.output.write.source_ref, read.source_ref],
        ),
      });
    }
    return result;
  }
}
