import type { CartridgeGameplayReport } from "./cartridgeGameplay.js";
import type {
  GameplayGameInput,
  GameplayStatement,
} from "./gameplayExplanation.js";
import {
  cellPointKey,
  technicalName,
  outcomeNames,
} from "./gameplayDraftLabels.js";
import {
  gameplayInputId,
  gameplayRuleId,
  gameplayVariableId,
} from "./gameplayMechanicGraph.js";
import { gameplayConditionText } from "./gameplayConditionText.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import {
  gameplayReferenceValues,
  gameplayText,
} from "./gameplayAllocationCollections.js";

const hex = (value: number) => `$${value.toString(16).toUpperCase()}`;
export function gameplayCallerEvidenceIndex(
  clues: Pick<CartridgeGameplayReport, "memory_accesses" | "conditional_rules">,
  allocation?: GameplayAllocation,
) {
  const variables = new Map<string, Set<string>>();
  const add = (key: string, refs: readonly string[]) => {
    const collected = variables.get(key) ?? new Set<string>();
    for (const ref of refs) {
      if (collected.has(ref)) continue;
      allocation?.reserve(64 + ref.length * 2, "draft-evidence-index");
      collected.add(ref);
    }
    variables.set(key, collected);
  };
  for (const access of clues.memory_accesses)
    if (access.address !== null)
      add(cellPointKey(access.space, access.address, access.point_id), [
        access.source_ref,
      ]);
  for (const rule of clues.conditional_rules)
    for (const subject of rule.condition.subjects)
      if (subject.kind === "state-variable")
        add(
          cellPointKey(subject.space, subject.address, subject.at_point_id),
          subject.source_refs,
        );
  return {
    variables,
    rules: new Map(
      clues.conditional_rules.map((rule) => [rule.edge_ref, rule]),
    ),
  };
}
export type GameplayCallerEvidenceIndex = ReturnType<
  typeof gameplayCallerEvidenceIndex
>;

function callerVariableStatement(
  variable: GameplayGameInput["variables"][number],
  evidence: GameplayCallerEvidenceIndex,
  allocation?: GameplayAllocation,
): Omit<GameplayStatement, "basis" | "verification"> {
  return {
    topic: "state",
    text: gameplayText(
      allocation,
      "draft-caller-variable-text",
    )`状态解释：${variable.label}（${technicalName(variable.space, variable.address)}）— ${variable.description}；仅适用于所指定的分析点，含义待验证。`,
    source_refs: gameplayReferences(
      allocation,
      "draft-caller-variable",
      gameplayReferenceValues(
        variable.at_point_ids,
        (point) =>
          evidence.variables.get(
            cellPointKey(variable.space, variable.address, point),
          ) ?? [],
      ),
    ),
    annotation_ids: [variable.id],
    mechanic_node_ids: [gameplayVariableId(variable.space, variable.address)],
  };
}

export function gameplayCallerStatements(
  game: GameplayGameInput | undefined,
  evidence: GameplayCallerEvidenceIndex,
  allocation?: GameplayAllocation,
) {
  allocation?.reserve(256, "draft-caller-supports");
  const statements: GameplayStatement[] = [],
    control_supports = new Map<string, GameplayStatement>(),
    outcome_supports = new Map<string, GameplayStatement>(),
    variable_supports = new Map<string, GameplayStatement>();
  if (game === undefined)
    return {
      statements,
      control_supports,
      outcome_supports,
      variable_supports,
    };
  const add = (input: Omit<GameplayStatement, "basis" | "verification">) => {
    const statement: GameplayStatement = {
      ...input,
      basis: "caller-interpretation",
      verification: "unverified-meaning",
    };
    statements.push(statement);
    return statement;
  };
  if (game.objective !== null)
    add({
      topic: "objective",
      text: gameplayText(
        allocation,
        "draft-caller-objective-text",
      )`候选目标：${game.objective.text}（调用者解释，待验证）。`,
      source_refs: game.objective.source_refs,
      annotation_ids: [],
      mechanic_node_ids: [],
    });
  for (const control of game.controls) {
    const statement = add({
      topic: "controls",
      text: gameplayText(
        allocation,
        "draft-caller-control-text",
      )`按键解释：${control.button}${control.mask === null ? "" : gameplayText(allocation, "draft-caller-control-mask")`（输入掩码 ${hex(control.mask)}）`} — ${control.description}（待验证）。`,
      source_refs: [control.access_ref],
      annotation_ids: [control.id],
      mechanic_node_ids: [gameplayInputId(control.access_ref)],
    });
    allocation?.reserve(128, "draft-caller-control-support");
    control_supports.set(control.id, statement);
  }
  for (const variable of game.variables) {
    const statement = add(
      callerVariableStatement(variable, evidence, allocation),
    );
    allocation?.reserve(128, "draft-caller-variable-support");
    variable_supports.set(variable.id, statement);
  }
  for (const outcome of game.outcomes) {
    const rule = evidence.rules.get(outcome.edge_ref);
    if (rule === undefined || rule.admission !== "followed")
      throw new TypeError(
        gameplayText(
          allocation,
          "draft-caller-outcome-error",
        )`Missing followed gameplay outcome ${outcome.edge_ref}`,
      );
    const statement = add({
      topic:
        outcome.kind === "win" || outcome.kind === "loss"
          ? "win-loss"
          : "progression",
      text: gameplayText(
        allocation,
        "draft-caller-outcome-text",
      )`候选${outcomeNames[outcome.kind]}条件：${gameplayConditionText(rule.condition)}；${outcome.description}（调用者解释，待验证）。`,
      source_refs: gameplayReferences(
        allocation,
        "draft-caller-outcome",
        [outcome.edge_ref],
        rule.condition.predicate_refs,
        gameplayReferenceValues(
          rule.condition.subjects,
          (subject) => subject.source_refs,
        ),
      ),
      annotation_ids: [outcome.id],
      mechanic_node_ids: [gameplayRuleId(outcome.edge_ref)],
    });
    outcome_supports.set(outcome.id, statement);
  }
  return { statements, control_supports, outcome_supports, variable_supports };
}
