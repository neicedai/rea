import type { AnalysisInputIssue } from "../../domain/analysisErrorCore.js";
import type {
  GameplayNode,
  GameplaySource,
  GameplayTransfer,
} from "../../domain/gameplay/cartridgeGameplay.js";
import type { GameplayGameInput } from "../../domain/gameplay/gameplayExplanation.js";
import type { GameplayAllocation } from "../../domain/gameplay/gameplayAllocation.js";
import { gameplayScopeIndex } from "../../domain/gameplay/gameplayScope.js";
import type { JsonValue } from "../../domain/jsonValue.js";

type Path = readonly (string | number)[];
type GameContext = {
  game: GameplayGameInput;
  path: Path;
  nodes: ReadonlyMap<string, GameplayNode>;
  inputs: ReadonlyMap<string, readonly string[]>;
  rules: ReadonlyMap<string, readonly GameplayTransfer[]>;
  cells: ReadonlyMap<string, ReadonlySet<string>>;
  scope: ReadonlySet<string>;
  original: JsonValue;
  issues: AnalysisInputIssue[];
  allocation: GameplayAllocation | undefined;
};
type ValidationOptions = {
  allocation?: GameplayAllocation | undefined;
  checkCancelled?: (() => void) | undefined;
};
const reject = (issues: AnalysisInputIssue[], path: Path, message: string) =>
  issues.push({ path, reason: "invalid_value", message });

/** Resolve only actual JSON members; array metadata and inherited properties are not evidence. */
function referenceExists(
  original: JsonValue,
  reference: string,
  allocation?: GameplayAllocation,
): boolean {
  if (!reference.startsWith("/")) return false;
  allocation?.reserve(
    128 + reference.length * 8,
    "gameplay-game-validation-reference",
  );
  let current: JsonValue = original;
  for (const encoded of reference.slice(1).split("/")) {
    if (/~(?:[^01]|$)/u.test(encoded)) return false;
    const key = encoded.replace(/~1/gu, "/").replace(/~0/gu, "~");
    if (current === null || typeof current !== "object") return false;
    if (Array.isArray(current) && !/^(?:0|[1-9][0-9]*)$/u.test(key))
      return false;
    if (!Object.prototype.hasOwnProperty.call(current, key)) return false;
    current = (current as Record<string, JsonValue>)[key]!;
  }
  return true;
}

function conditionCells(
  source: GameplaySource,
  original: JsonValue,
  cells: Map<string, Set<string>>,
  allocation: GameplayAllocation | undefined,
): void {
  for (const edge of source.transfers)
    for (const subject of edge.condition?.subjects ?? []) {
      if (
        subject.kind !== "state-variable" ||
        subject.source_refs.length === 0 ||
        !subject.source_refs.every((ref) =>
          referenceExists(original, ref, allocation),
        )
      )
        continue;
      const key = `${subject.space}:${subject.address}`;
      const existing = cells.get(subject.at_point_id);
      if (existing === undefined)
        cells.set(subject.at_point_id, new Set([key]));
      else existing.add(key);
    }
}

function sourceIndices(
  source: GameplaySource,
  original: JsonValue,
  allocation: GameplayAllocation | undefined,
) {
  const nodes = new Map(source.nodes.map((node) => [node.point.id, node]));
  const inputs = new Map<string, string[]>();
  const rules = new Map<string, GameplayTransfer[]>();
  const cells = new Map<string, Set<string>>();
  const cell = (point: string, space: string, address: number) => {
    const existing = cells.get(point);
    const key = `${space}:${address}`;
    if (existing === undefined) cells.set(point, new Set([key]));
    else existing.add(key);
  };
  for (const node of source.nodes) {
    const candidateIds = new Set(node.input_candidates);
    for (const access of node.accesses) {
      if (
        access.purpose !== "stack" &&
        (access.space === "nes-ram" || access.space === "snes-wram") &&
        access.address !== null
      )
        cell(node.point.id, access.space, access.address);
      if (access.kind !== "read" || !candidateIds.has(access.id)) continue;
      const points = inputs.get(access.source_ref);
      if (points === undefined) inputs.set(access.source_ref, [node.point.id]);
      else points.push(node.point.id);
    }
  }
  conditionCells(source, original, cells, allocation);
  for (const edge of source.transfers) {
    if (edge.admission !== "followed" || edge.to === null) continue;
    if (
      (edge.kind === "branch-taken" || edge.kind === "branch-not-taken") &&
      edge.condition !== null
    ) {
      const members = rules.get(edge.source_ref);
      if (members === undefined) rules.set(edge.source_ref, [edge]);
      else members.push(edge);
    }
  }
  return { nodes, inputs, rules, cells };
}

function validateIds(context: GameContext): void {
  const ids = new Set<string>();
  for (const kind of ["controls", "variables", "outcomes"] as const)
    for (const [index, annotation] of context.game[kind].entries()) {
      if (ids.has(annotation.id))
        reject(
          context.issues,
          [...context.path, kind, index, "id"],
          "Annotation IDs must be unique across controls, variables and outcomes within this game.",
        );
      ids.add(annotation.id);
    }
}

function validateControls(context: GameContext): void {
  const keys = new Set<string>();
  for (const [index, control] of context.game.controls.entries()) {
    context.allocation?.reserve(
      256 + control.access_ref.length * 2,
      "gameplay-game-validation-control",
    );
    const key = `${control.access_ref}:${control.mask === null ? "null" : control.mask}`;
    if (keys.has(key))
      reject(
        context.issues,
        [...context.path, "controls", index, "access_ref"],
        "Control descriptions for the same input access and exact mask must be unique within a game.",
      );
    keys.add(key);
    const matched = context.inputs
      .get(control.access_ref)
      ?.some((point) => context.scope.has(point));
    if (
      !matched ||
      !referenceExists(context.original, control.access_ref, context.allocation)
    )
      reject(
        context.issues,
        [...context.path, "controls", index, "access_ref"],
        "A control must cite an actual input-read candidate reachable from this game's selected points.",
      );
  }
}

function validateVariables(context: GameContext): void {
  const cells = new Map<string, number>();
  for (const [index, variable] of context.game.variables.entries())
    for (const [position, id] of variable.at_point_ids.entries()) {
      context.allocation?.reserve(
        256 + id.length * 2,
        "gameplay-game-validation-variable",
      );
      const node = context.nodes.get(id);
      if (
        !context.scope.has(id) ||
        node === undefined ||
        !context.cells.get(id)?.has(`${variable.space}:${variable.address}`)
      )
        reject(
          context.issues,
          [...context.path, "variables", index, "at_point_ids", position],
          "Each variable point must be reachable in this game and actually access or prove a condition subject for the selected physical RAM cell.",
        );
      const key = `${variable.space}:${variable.address}:${id}`;
      const previous = cells.get(key);
      if (previous !== undefined && previous !== index)
        reject(
          context.issues,
          [...context.path, "variables", index, "at_point_ids", position],
          "Variable descriptions for the same RAM cell cannot overlap at one point within a game.",
        );
      cells.set(key, index);
    }
}

function validateOutcomes(context: GameContext): void {
  for (const [index, outcome] of context.game.outcomes.entries()) {
    const matched = context.rules
      .get(outcome.edge_ref)
      ?.some(
        (edge) =>
          context.scope.has(edge.from) &&
          edge.to !== null &&
          context.scope.has(edge.to),
      );
    if (
      !matched ||
      !referenceExists(context.original, outcome.edge_ref, context.allocation)
    )
      reject(
        context.issues,
        [...context.path, "outcomes", index, "edge_ref"],
        "An outcome must cite an actual followed conditional rule inside this game's selected scope.",
      );
  }
}

/** Validate caller descriptions against authenticated source facts without verifying their meanings. */
export function validateGameplayGames(
  source: GameplaySource,
  games: readonly GameplayGameInput[] | undefined,
  original: JsonValue,
  options: ValidationOptions = {},
): AnalysisInputIssue[] {
  const issues: AnalysisInputIssue[] = [];
  if (games === undefined || games.length === 0) return issues;
  options.checkCancelled?.();
  options.allocation?.reserve(
    1024 +
      source.nodes.length * 512 +
      source.transfers.length * 512 +
      games.length * 128,
    "gameplay-game-validation-index",
  );
  for (const node of source.nodes)
    options.allocation?.reserve(
      256 + (node.accesses.length + node.input_candidates.length) * 384,
      "gameplay-game-validation-source-point",
    );
  const indices = sourceIndices(source, original, options.allocation);
  const reachable = gameplayScopeIndex(source);
  const { nodes } = indices;
  const ids = new Set<string>();
  for (const [index, game] of games.entries()) {
    options.checkCancelled?.();
    options.allocation?.reserve(
      1024 +
        source.nodes.length * 384 +
        source.transfers.length * 128 +
        (game.controls.length + game.variables.length + game.outcomes.length) *
          256,
      "gameplay-game-validation-scope",
    );
    const path = ["games", index];
    if (ids.has(game.id))
      reject(
        issues,
        [...path, "id"],
        "Game IDs must be unique within this request.",
      );
    ids.add(game.id);
    for (const [position, id] of game.entry_point_ids.entries())
      if (!nodes.has(id))
        reject(
          issues,
          [...path, "entry_point_ids", position],
          "A game scope must start at an actual point in the authenticated discovery.",
        );
    const context: GameContext = {
      game,
      path,
      nodes,
      inputs: indices.inputs,
      rules: indices.rules,
      cells: indices.cells,
      scope: reachable(game.entry_point_ids.filter((id) => nodes.has(id))),
      original,
      issues,
      allocation: options.allocation,
    };
    validateIds(context);
    validateControls(context);
    validateVariables(context);
    validateOutcomes(context);
    if (game.objective !== null)
      for (const [position, ref] of game.objective.source_refs.entries())
        if (!referenceExists(original, ref, options.allocation))
          reject(
            issues,
            [...path, "objective", "source_refs", position],
            "Objective references must resolve to actual JSON values in this source Evidence's normalized result.",
          );
  }
  options.checkCancelled?.();
  return issues;
}
