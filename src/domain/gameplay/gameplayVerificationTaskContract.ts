import { z } from "zod";
import type {
  GameplayRuleSummary,
  GameplayStatement,
} from "./gameplayExplanation.js";
import type { GameplayStateSummary } from "./gameplayStateSummaryContract.js";
import {
  gameplayInputId,
  gameplayRuleId,
  gameplayVariableId,
} from "./gameplayMechanicGraph.js";

const id = z.string().min(1);
const reference = z.string().startsWith("/");
const index = z.number().int().nonnegative();

/** Questions retain their original claim owner; they never grant runtime authority. */
export const gameplayVerificationTaskSchema = z.strictObject({
  status: z.literal("unverified"),
  question: z.string().min(1),
  suggested_check: z.string().min(1),
  statement_indices: z.array(index).min(1),
  rule_summary_indices: z.array(index),
  state_summary_indices: z.array(index),
  source_refs: z.array(reference),
  target: z.discriminatedUnion("type", [
    z.strictObject({
      type: z.literal("control-meaning"),
      annotation_id: id,
      access_ref: reference,
      mask: z.number().int().min(1).max(65535).nullable(),
    }),
    z.strictObject({
      type: z.literal("state-meaning"),
      annotation_id: id,
      space: z.enum(["nes-ram", "snes-wram"]),
      address: z.number().int().min(0).max(0xffffff),
      at_point_ids: z.array(id).min(1),
    }),
    z.strictObject({
      type: z.literal("outcome-meaning"),
      annotation_id: id,
      edge_ref: reference,
      kind: z.enum(["win", "loss", "progression", "restart"]),
    }),
    z.strictObject({
      type: z.literal("controller-layout"),
      statement_index: index,
    }),
    z.strictObject({
      type: z.literal("rule-behavior"),
      rule_summary_index: index,
    }),
  ]),
});
export type GameplayVerificationTask = z.infer<
  typeof gameplayVerificationTaskSchema
>;

type Path = (string | number)[];
type Draft = {
  scope_point_ids: readonly string[];
  statements: readonly GameplayStatement[];
  rule_summaries: readonly GameplayRuleSummary[];
  state_summaries: readonly GameplayStateSummary[];
  verification_tasks: readonly GameplayVerificationTask[];
};
type Owner = {
  draft: Draft;
  task: GameplayVerificationTask;
  statements: ReadonlyMap<number, GameplayStatement>;
  context: z.RefinementCtx;
  path: Path;
};
function issue(owner: Owner, field: Path, message: string) {
  owner.context.addIssue({
    code: "custom",
    path: [...owner.path, ...field],
    message,
  });
}
function unique(
  owner: Owner,
  field: string,
  values: readonly (string | number)[],
) {
  if (new Set(values).size !== values.length)
    issue(owner, [field], "Verification task references must be unique.");
}
function callerSupport(
  statement: GameplayStatement | undefined,
  expected: {
    topic: GameplayStatement["topic"];
    annotation: string;
    node: string;
    reference?: string;
  },
): boolean {
  return (
    statement !== undefined &&
    statement.topic === expected.topic &&
    statement.basis === "caller-interpretation" &&
    statement.verification === "unverified-meaning" &&
    statement.annotation_ids.includes(expected.annotation) &&
    statement.mechanic_node_ids.includes(expected.node) &&
    (expected.reference === undefined ||
      statement.source_refs.includes(expected.reference))
  );
}

function refineCommon(owner: Owner) {
  const sourceRefs = new Set<string>();
  for (const [field, values, maximum] of [
    [
      "statement_indices",
      owner.task.statement_indices,
      owner.draft.statements.length,
    ],
    [
      "rule_summary_indices",
      owner.task.rule_summary_indices,
      owner.draft.rule_summaries.length,
    ],
    [
      "state_summary_indices",
      owner.task.state_summary_indices,
      owner.draft.state_summaries.length,
    ],
  ] as const) {
    unique(owner, field, values);
    if (values.some((value) => value >= maximum))
      issue(
        owner,
        [field],
        "Verification task indices must belong to the same draft.",
      );
  }
  unique(owner, "source_refs", owner.task.source_refs);
  for (const statement of owner.statements.values())
    for (const ref of statement.source_refs) sourceRefs.add(ref);
  if (owner.task.source_refs.some((ref) => !sourceRefs.has(ref)))
    issue(
      owner,
      ["source_refs"],
      "Verification task proofs must be retained by its canonical support statements.",
    );
}

function refineControl(
  owner: Owner,
  target: Extract<
    GameplayVerificationTask["target"],
    { type: "control-meaning" }
  >,
) {
  for (const statement of owner.statements.values())
    if (
      callerSupport(statement, {
        topic: "controls",
        annotation: target.annotation_id,
        node: gameplayInputId(target.access_ref),
        reference: target.access_ref,
      })
    )
      return;
  issue(
    owner,
    ["target"],
    "A control question requires its caller annotation and actual input source.",
  );
}

function samePoints(left: readonly string[], right: readonly string[]) {
  const points = new Set(left);
  return (
    left.length === right.length && right.every((point) => points.has(point))
  );
}
function refineState(
  owner: Owner,
  target: Extract<
    GameplayVerificationTask["target"],
    { type: "state-meaning" }
  >,
) {
  const scope = new Set(owner.draft.scope_point_ids);
  if (
    new Set(target.at_point_ids).size !== target.at_point_ids.length ||
    target.at_point_ids.some((point) => !scope.has(point))
  )
    issue(
      owner,
      ["target", "at_point_ids"],
      "State questions require unique analysis points in the draft scope.",
    );
  const expected = {
    topic: "state" as const,
    annotation: target.annotation_id,
    node: gameplayVariableId(target.space, target.address),
  };
  if (
    ![...owner.statements.values()].some((statement) =>
      callerSupport(statement, expected),
    )
  )
    issue(
      owner,
      ["target"],
      "A state question requires its exact caller annotation and physical cell.",
    );
  for (const index of owner.task.state_summary_indices) {
    const state = owner.draft.state_summaries[index];
    if (
      state?.space !== target.space ||
      state.address !== target.address ||
      !state.meanings.some(
        (meaning) =>
          meaning.annotation_id === target.annotation_id &&
          samePoints(meaning.at_point_ids, target.at_point_ids) &&
          callerSupport(
            owner.statements.get(meaning.statement_index),
            expected,
          ),
      )
    )
      issue(
        owner,
        ["state_summary_indices"],
        "Every linked state summary must retain the exact cell, caller meaning and analysis points.",
      );
  }
}

function refineOutcome(
  owner: Owner,
  target: Extract<
    GameplayVerificationTask["target"],
    { type: "outcome-meaning" }
  >,
) {
  let supported = false;
  for (const statement of owner.statements.values())
    supported ||= callerSupport(statement, {
      topic:
        target.kind === "win" || target.kind === "loss"
          ? "win-loss"
          : "progression",
      annotation: target.annotation_id,
      node: gameplayRuleId(target.edge_ref),
      reference: target.edge_ref,
    });
  if (!supported)
    issue(
      owner,
      ["target"],
      "An outcome question requires its caller annotation and exact followed condition.",
    );
  if (
    owner.task.rule_summary_indices.some(
      (index) =>
        owner.draft.rule_summaries[index]?.condition_ref !== target.edge_ref,
    )
  )
    issue(
      owner,
      ["rule_summary_indices"],
      "Outcome questions must reference their target condition, never a guard's proof reference.",
    );
}

function refineLayout(
  owner: Owner,
  target: Extract<
    GameplayVerificationTask["target"],
    { type: "controller-layout" }
  >,
) {
  const statement = owner.statements.get(target.statement_index),
    layout = statement?.input_layout;
  if (
    statement?.topic !== "controls" ||
    statement.basis !== "hardware-layout-hypothesis" ||
    statement.verification !== "unverified-meaning" ||
    layout === undefined ||
    !statement.source_refs.includes(layout.access_ref) ||
    !statement.mechanic_node_ids.includes(gameplayInputId(layout.access_ref))
  )
    issue(
      owner,
      ["target", "statement_index"],
      "A layout question must reference its explicit, qualified canonical input layout.",
    );
}

function refineRule(
  owner: Owner,
  target: Extract<
    GameplayVerificationTask["target"],
    { type: "rule-behavior" }
  >,
) {
  const rule = owner.draft.rule_summaries[target.rule_summary_index];
  if (
    rule === undefined ||
    !owner.task.rule_summary_indices.includes(target.rule_summary_index)
  ) {
    issue(
      owner,
      ["target", "rule_summary_index"],
      "A behavior question must include its exact rule summary.",
    );
    return;
  }
  for (const parts of [
    rule.inputs_and_guards,
    rule.state_changes,
    [rule.condition],
    rule.candidate_results,
  ])
    for (const part of parts)
      if (part.statement_indices.some((index) => !owner.statements.has(index)))
        issue(
          owner,
          ["statement_indices"],
          "A behavior question must retain canonical support for every part of its rule.",
        );
}

/** Validate explicit owners and references; provenance membership never discovers a relation. */
export function refineGameplayVerificationTasks(
  draft: Draft,
  context: z.RefinementCtx,
): void {
  for (const [taskIndex, task] of draft.verification_tasks.entries()) {
    const statements = new Map<number, GameplayStatement>();
    for (const index of task.statement_indices) {
      const statement = draft.statements[index];
      if (statement !== undefined) statements.set(index, statement);
    }
    const owner: Owner = {
      draft,
      task,
      statements,
      context,
      path: ["verification_tasks", taskIndex],
    };
    refineCommon(owner);
    const target = task.target;
    switch (target.type) {
      case "control-meaning":
        refineControl(owner, target);
        break;
      case "state-meaning":
        refineState(owner, target);
        break;
      case "outcome-meaning":
        refineOutcome(owner, target);
        break;
      case "controller-layout":
        refineLayout(owner, target);
        break;
      case "rule-behavior":
        refineRule(owner, target);
        break;
    }
  }
}
