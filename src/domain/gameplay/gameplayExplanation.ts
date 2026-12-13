import { z } from "zod";
import {
  gameplayEffectControlIdentitySchema,
  gameplayEffectControlIdentityMatches,
} from "./gameplayEffectControl.js";
import { gameplayEffectId, gameplayRuleId } from "./gameplayMechanicGraph.js";
import {
  gameplayGuardPathIdentityMatches,
  gameplayGuardPathIdentitySchema,
} from "./gameplayGuardContinuation.js";
import {
  gameplayStateSummarySchema,
  refineGameplayStateSummaries,
} from "./gameplayStateSummaryContract.js";
import {
  gameplayVerificationTaskSchema,
  refineGameplayVerificationTasks,
} from "./gameplayVerificationTaskContract.js";

const id = z.string().min(1);
const reference = z.string().startsWith("/");
const address = z.number().int().min(0).max(0xffffff);
const space = z.enum(["nes-ram", "snes-wram"]);

/** Caller interpretations are never promoted to observed or proven game semantics. */
export const gameplayGameInputSchema = z.strictObject({
  id,
  title: z.string().min(1),
  entry_point_ids: z.array(id).min(1),
  controls: z.array(
    z.strictObject({
      id,
      access_ref: reference,
      mask: z.number().int().min(1).max(65535).nullable(),
      button: z.string().min(1),
      description: z.string().min(1),
    }),
  ),
  variables: z.array(
    z.strictObject({
      id,
      space,
      address,
      label: z.string().min(1),
      description: z.string().min(1),
      at_point_ids: z.array(id).min(1),
    }),
  ),
  outcomes: z.array(
    z.strictObject({
      id,
      edge_ref: reference,
      kind: z.enum(["win", "loss", "progression", "restart"]),
      description: z.string().min(1),
    }),
  ),
  objective: z
    .strictObject({
      text: z.string().min(1),
      source_refs: z.array(reference).min(1),
    })
    .nullable(),
});
export type GameplayGameInput = z.infer<typeof gameplayGameInputSchema>;

export {
  gameplayMechanicGraphSchema,
  type GameplayMechanicGraph,
} from "./gameplayMechanicGraphSchema.js";

const inputLayoutUseSchema = z.strictObject({
  layout: z.literal("snes-standard-controller-auto"),
  access_ref: reference,
  mask: z.number().int().min(1).max(255).nullable(),
});
export type GameplayInputLayoutUse = z.infer<typeof inputLayoutUseSchema>;

export function gameplayInputLayoutUseMatches(
  actual: GameplayInputLayoutUse | undefined,
  expected: GameplayInputLayoutUse,
): boolean {
  return (
    actual !== undefined &&
    actual.layout === expected.layout &&
    actual.access_ref === expected.access_ref &&
    actual.mask === expected.mask
  );
}

const statementSchema = z.strictObject({
  topic: z.enum([
    "controls",
    "state",
    "mechanic",
    "objective",
    "progression",
    "win-loss",
  ]),
  text: z.string().min(1),
  basis: z.enum([
    "static-derivation",
    "caller-interpretation",
    "hardware-layout-hypothesis",
  ]),
  verification: z.enum(["machine-evidence", "unverified-meaning"]),
  source_refs: z.array(reference),
  annotation_ids: z.array(id),
  mechanic_node_ids: z.array(id),
  input_layout: inputLayoutUseSchema.optional(),
  guard_path: gameplayGuardPathIdentitySchema.exactOptional(),
  effect_control: gameplayEffectControlIdentitySchema.exactOptional(),
});
export type GameplayStatement = z.infer<typeof statementSchema>;

function refineStatementMetadata(
  statement: Pick<
    GameplayStatement,
    | "input_layout"
    | "guard_path"
    | "effect_control"
    | "mechanic_node_ids"
    | "basis"
    | "verification"
    | "source_refs"
  >,
  context: z.RefinementCtx,
): void {
  if (
    statement.input_layout !== undefined &&
    (statement.basis !== "hardware-layout-hypothesis" ||
      statement.verification !== "unverified-meaning" ||
      !statement.source_refs.includes(statement.input_layout.access_ref))
  )
    context.addIssue({
      code: "custom",
      path: ["input_layout"],
      message:
        "Input layouts must retain their actual input reference and unverified hardware basis.",
    });
  const path = statement.guard_path;
  if (
    path !== undefined &&
    (statement.basis === "hardware-layout-hypothesis" ||
      !statement.source_refs.includes(path.from_edge_ref) ||
      !statement.source_refs.includes(path.to_edge_ref))
  )
    context.addIssue({
      code: "custom",
      path: ["guard_path"],
      message:
        "Path-order statements must retain both original conditions and their own derivation or caller basis.",
    });
  const gate = statement.effect_control;
  if (
    gate !== undefined &&
    (statement.basis === "hardware-layout-hypothesis" ||
      !statement.source_refs.includes(gate.guard_edge_ref) ||
      !statement.mechanic_node_ids.includes(
        gameplayRuleId(gate.guard_edge_ref),
      ) ||
      !statement.mechanic_node_ids.includes(
        gameplayEffectId(gate.effect_point_id),
      ))
  )
    context.addIssue({
      code: "custom",
      path: ["effect_control"],
      message:
        "Effect control metadata retains its exact guard and candidate effect without a hardware interpretation.",
    });
}

const canonicalStatementSchema = statementSchema.superRefine(
  refineStatementMetadata,
);

const ruleSummaryPartSchema = statementSchema
  .omit({ topic: true })
  .extend({
    statement_indices: z.array(z.number().int().nonnegative()).min(1),
  })
  .superRefine((part, context) => {
    refineStatementMetadata(part, context);
    if (
      part.basis === "static-derivation"
        ? part.verification !== "machine-evidence" ||
          part.annotation_ids.length !== 0
        : part.verification !== "unverified-meaning"
    )
      context.addIssue({
        code: "custom",
        message:
          "Summary parts must preserve machine derivation or unverified interpretation semantics.",
      });
  });
export type GameplayRuleSummaryPart = z.infer<typeof ruleSummaryPartSchema>;

const ruleSummarySchema = z.strictObject({
  condition_ref: reference,
  relation: z.enum(["condition", "memory-flow", "state-update-chain"]),
  qualification: z
    .enum([
      "conditional-trace-last-writer",
      "local-path-last-writer",
      "local-join-last-writer",
    ])
    .nullable(),
  inputs_and_guards: z.array(ruleSummaryPartSchema),
  state_changes: z.array(ruleSummaryPartSchema),
  condition: ruleSummaryPartSchema,
  candidate_results: z.array(ruleSummaryPartSchema),
  boundaries: z.array(z.string().min(1)),
});
export type GameplayRuleSummary = z.infer<typeof ruleSummarySchema>;

function refineRuleSummaryPart(
  part: GameplayRuleSummaryPart,
  statements: readonly GameplayStatement[],
  context: z.RefinementCtx,
  path: (string | number)[],
): void {
  const indices = new Set<number>(),
    sourceRefs = new Set<string>(),
    annotations = new Set<string>(),
    nodes = new Set<string>();
  let layoutSupported = part.input_layout === undefined;
  let guardPathSupported = part.guard_path === undefined;
  let effectControlSupported = part.effect_control === undefined;
  for (const index of part.statement_indices) {
    const statement = statements[index];
    if (indices.has(index) || statement === undefined)
      context.addIssue({
        code: "custom",
        path: [...path, "statement_indices"],
        message:
          "Summary parts must reference unique canonical statement indices within bounds.",
      });
    indices.add(index);
    if (statement !== undefined) {
      if (
        gameplayGuardPathIdentityMatches(statement.guard_path, part.guard_path)
      )
        guardPathSupported = true;
      else if (statement.guard_path !== undefined)
        context.addIssue({
          code: "custom",
          path: [...path, "guard_path"],
          message:
            "Summary excerpts must retain their canonical path identity.",
        });
      if (
        gameplayEffectControlIdentityMatches(
          statement.effect_control,
          part.effect_control,
        )
      )
        effectControlSupported = true;
      else if (statement.effect_control !== undefined)
        context.addIssue({
          code: "custom",
          path: [...path, "effect_control"],
          message:
            "Summary excerpts retain their exact canonical outcome gate identity.",
        });
      if (
        part.input_layout !== undefined &&
        gameplayInputLayoutUseMatches(statement.input_layout, part.input_layout)
      )
        layoutSupported = true;
      for (const ref of statement.source_refs) sourceRefs.add(ref);
      for (const annotation of statement.annotation_ids)
        annotations.add(annotation);
      for (const node of statement.mechanic_node_ids) nodes.add(node);
    }
  }
  if (!layoutSupported)
    context.addIssue({
      code: "custom",
      path: [...path, "input_layout"],
      message:
        "Summary input layout identity must match an actual canonical statement.",
    });
  if (!guardPathSupported)
    context.addIssue({
      code: "custom",
      path: [...path, "guard_path"],
      message:
        "Summary path identity must match an actual canonical statement.",
    });
  if (!effectControlSupported)
    context.addIssue({
      code: "custom",
      path: [...path, "effect_control"],
      message:
        "Summary outcome gate identity must match an actual canonical statement.",
    });
  for (const [field, values, admitted] of [
    ["source_refs", part.source_refs, sourceRefs],
    ["annotation_ids", part.annotation_ids, annotations],
    ["mechanic_node_ids", part.mechanic_node_ids, nodes],
  ] as const)
    if (values.some((value) => !admitted.has(value)))
      context.addIssue({
        code: "custom",
        path: [...path, field],
        message:
          "Summary provenance must be retained by its referenced canonical statements.",
      });
}

function refineRuleSummary(
  summary: GameplayRuleSummary,
  statements: readonly GameplayStatement[],
  context: z.RefinementCtx,
  summaryIndex: number,
): void {
  const partGroups = [
    ["inputs_and_guards", summary.inputs_and_guards],
    ["state_changes", summary.state_changes],
    ["condition", [summary.condition]],
    ["candidate_results", summary.candidate_results],
  ] as const;
  for (const [group, parts] of partGroups)
    for (const [partIndex, part] of parts.entries())
      refineRuleSummaryPart(
        part,
        statements,
        context,
        group === "condition"
          ? ["rule_summaries", summaryIndex, group]
          : ["rule_summaries", summaryIndex, group, partIndex],
      );
  if (!summary.condition.source_refs.includes(summary.condition_ref))
    context.addIssue({
      code: "custom",
      path: ["rule_summaries", summaryIndex, "condition_ref"],
      message:
        "A summary condition must retain its own source condition reference.",
    });
}

const section = <T extends GameplayStatement["topic"]>(topic: T) =>
  z.strictObject({
    topic: z.literal(topic),
    title: z.string().min(1),
    statement_indices: z.array(z.number().int().nonnegative()),
    question_indices: z.array(z.number().int().nonnegative()),
  });

export const gameplayDraftSchema = z
  .strictObject({
    game_id: id.nullable(),
    title: z.string().min(1),
    identity: z.enum(["unassigned", "caller-defined"]),
    interpretation_origin: z.enum([
      "none",
      "caller",
      "hardware-layout-hypothesis",
      "caller-and-hardware-layout-hypothesis",
    ]),
    meaning_verification: z.literal("unverified"),
    entry_point_ids: z.array(id),
    scope_point_ids: z.array(id),
    statements: z.array(canonicalStatementSchema),
    rule_summaries: z.array(ruleSummarySchema),
    state_summaries: z.array(gameplayStateSummarySchema),
    verification_tasks: z.array(gameplayVerificationTaskSchema),
    sections: z.tuple([
      section("objective"),
      section("controls"),
      section("state"),
      section("mechanic"),
      section("progression"),
      section("win-loss"),
    ]),
    coverage: z.strictObject({
      source_status: z.enum(["derived", "unavailable"]),
      frontier_refs: z.array(reference),
      pending_refs: z.array(reference),
      unresolved_transfer_refs: z.array(reference),
      unassigned_frontier_refs: z.array(reference),
      unassigned_pending_refs: z.array(reference),
    }),
    draft_text: z.string().min(1),
    unresolved_questions: z.array(z.string().min(1)),
    whole_game_rules_complete: z.literal(false),
  })
  .superRefine((draft, context) => {
    refineGameplayStateSummaries(draft, context);
    refineGameplayVerificationTasks(draft, context);
    for (const [index, summary] of draft.rule_summaries.entries())
      refineRuleSummary(summary, draft.statements, context, index);
    const statements = new Set<number>(),
      questions = new Set<number>();
    for (const [position, section] of draft.sections.entries()) {
      for (const index of section.statement_indices) {
        if (
          statements.has(index) ||
          draft.statements[index]?.topic !== section.topic
        )
          context.addIssue({
            code: "custom",
            path: ["sections", position, "statement_indices"],
            message:
              "Section statements must occur once and match their canonical topic.",
          });
        statements.add(index);
      }
      for (const index of section.question_indices) {
        if (questions.has(index) || index >= draft.unresolved_questions.length)
          context.addIssue({
            code: "custom",
            path: ["sections", position, "question_indices"],
            message:
              "Section questions must refer once to the canonical question list.",
          });
        questions.add(index);
      }
    }
    if (
      statements.size !== draft.statements.length ||
      questions.size !== draft.unresolved_questions.length
    )
      context.addIssue({
        code: "custom",
        path: ["sections"],
        message:
          "Every statement and question must belong to exactly one section.",
      });
  });
export type GameplayDraft = z.infer<typeof gameplayDraftSchema>;
