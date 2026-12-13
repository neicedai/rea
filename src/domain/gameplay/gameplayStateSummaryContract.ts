import { z } from "zod";
import type {
  GameplayRuleSummary,
  GameplayStatement,
} from "./gameplayExplanation.js";
import { gameplayVariableId } from "./gameplayMechanicGraph.js";

const id = z.string().min(1);
const reference = z.string().startsWith("/");
const index = z.number().int().nonnegative();

/** A physical-cell inventory and navigation index, without inferred gameplay meaning. */
export const gameplayStateSummarySchema = z.strictObject({
  space: z.enum(["nes-ram", "snes-wram"]),
  address: z.number().int().min(0).max(0xffffff),
  semantic_role: z.null(),
  read_refs: z.array(reference),
  write_refs: z.array(reference),
  operation_point_ids: z.array(id),
  condition_uses: z.array(
    z.strictObject({
      condition_ref: reference,
      at_point_id: id,
      access_ref: reference.nullable(),
      relation: z.enum(["actual-read", "value-equivalent"]),
      role: z.enum(["lhs", "rhs", "result", "bit-input", "bit-operand"]),
      mask: z.number().int().min(0).max(65535).nullable(),
      byte_position: z.union([z.literal(0), z.literal(1)]),
      source_refs: z.array(reference),
    }),
  ),
  related_rules: z.array(
    z.strictObject({
      rule_summary_index: index,
      roles: z
        .array(
          z.enum([
            "tested-value",
            "guard-value",
            "write-target",
            "update-operand",
            "value-source",
            "address-source",
          ]),
        )
        .min(1),
    }),
  ),
  meanings: z.array(
    z.strictObject({
      annotation_id: id,
      at_point_ids: z.array(id).min(1),
      statement_index: index,
    }),
  ),
  statement_indices: z.array(index).min(1),
  boundaries: z.array(z.string().min(1)),
});
export type GameplayStateSummary = z.infer<typeof gameplayStateSummarySchema>;

type Path = (string | number)[];
function issue(context: z.RefinementCtx, path: Path, message: string) {
  context.addIssue({ code: "custom", path, message });
}
function unique(
  values: readonly (string | number)[],
  context: z.RefinementCtx,
  path: Path,
) {
  if (new Set(values).size !== values.length)
    issue(
      context,
      path,
      "State summary identities must be unique within each list.",
    );
}

type Owner = {
  summary: GameplayStateSummary;
  variable: string;
  scope: ReadonlySet<string>;
  statements: readonly GameplayStatement[];
  rules: readonly GameplayRuleSummary[];
  context: z.RefinementCtx;
  path: Path;
};
function refineOverview(owner: Owner) {
  const { summary, variable, scope, statements, context, path } = owner,
    sourceRefs = new Set<string>();
  for (const field of [
    "read_refs",
    "write_refs",
    "operation_point_ids",
    "statement_indices",
    "boundaries",
  ] as const)
    unique(summary[field], context, [...path, field]);
  for (const point of summary.operation_point_ids)
    if (!scope.has(point))
      issue(
        context,
        [...path, "operation_point_ids"],
        "State operations must remain in the draft scope.",
      );
  for (const statementIndex of summary.statement_indices) {
    const statement = statements[statementIndex];
    if (
      statement === undefined ||
      statement.topic !== "state" ||
      statement.basis !== "static-derivation" ||
      statement.verification !== "machine-evidence" ||
      statement.annotation_ids.length !== 0 ||
      !statement.mechanic_node_ids.includes(variable)
    )
      issue(
        context,
        [...path, "statement_indices"],
        "State overviews require pure machine state statements for their exact physical cell.",
      );
    if (statement !== undefined)
      for (const ref of statement.source_refs) sourceRefs.add(ref);
  }
  for (const field of ["read_refs", "write_refs"] as const)
    if (summary[field].some((ref) => !sourceRefs.has(ref)))
      issue(
        context,
        [...path, field],
        "State inventories must be supported by their canonical overview statements.",
      );
  return sourceRefs;
}
function refineConditions(owner: Owner, sourceRefs: ReadonlySet<string>) {
  const { summary, scope, context, path } = owner,
    reads = new Set(summary.read_refs);
  for (const [useIndex, use] of summary.condition_uses.entries()) {
    const usePath = [...path, "condition_uses", useIndex];
    unique(use.source_refs, context, [...usePath, "source_refs"]);
    if (!scope.has(use.at_point_id))
      issue(
        context,
        [...usePath, "at_point_id"],
        "Condition state uses must remain in the draft scope.",
      );
    if (
      use.relation === "actual-read" &&
      (use.access_ref === null || !reads.has(use.access_ref))
    )
      issue(
        context,
        [...usePath, "access_ref"],
        "An actual-read state use must identify a retained read of this cell.",
      );
    if (
      !sourceRefs.has(use.condition_ref) ||
      use.source_refs.some((ref) => !sourceRefs.has(ref))
    )
      issue(
        context,
        [...usePath, "source_refs"],
        "Condition state proofs must be supported by their canonical overview statements.",
      );
  }
}
function refineRelatedRules(owner: Owner) {
  const { summary, rules, context, path } = owner;
  unique(
    summary.related_rules.map((rule) => rule.rule_summary_index),
    context,
    [...path, "related_rules"],
  );
  for (const [ruleIndex, rule] of summary.related_rules.entries()) {
    const rulePath = [...path, "related_rules", ruleIndex];
    unique(rule.roles, context, [...rulePath, "roles"]);
    if (rules[rule.rule_summary_index] === undefined)
      issue(
        context,
        [...rulePath, "rule_summary_index"],
        "Related state rules must identify an existing rule summary.",
      );
  }
}
function refineMeanings(owner: Owner) {
  const { summary, variable, scope, statements, context, path } = owner;
  unique(
    summary.meanings.map((meaning) => meaning.annotation_id),
    context,
    [...path, "meanings"],
  );
  unique(
    summary.meanings.map((meaning) => meaning.statement_index),
    context,
    [...path, "meanings"],
  );
  for (const [meaningIndex, meaning] of summary.meanings.entries()) {
    const meaningPath = [...path, "meanings", meaningIndex],
      statement = statements[meaning.statement_index];
    unique(meaning.at_point_ids, context, [...meaningPath, "at_point_ids"]);
    if (meaning.at_point_ids.some((point) => !scope.has(point)))
      issue(
        context,
        [...meaningPath, "at_point_ids"],
        "Caller state meanings must retain their scoped analysis points.",
      );
    if (
      statement === undefined ||
      statement.topic !== "state" ||
      statement.basis !== "caller-interpretation" ||
      statement.verification !== "unverified-meaning" ||
      !statement.annotation_ids.includes(meaning.annotation_id) ||
      !statement.mechanic_node_ids.includes(variable)
    )
      issue(
        context,
        [...meaningPath, "statement_index"],
        "State meanings require their caller state statement, annotation and physical cell.",
      );
  }
}

/** Validate retained ownership only; shared cell identity never creates a causal link. */
export function refineGameplayStateSummaries(
  draft: {
    scope_point_ids: readonly string[];
    statements: readonly GameplayStatement[];
    rule_summaries: readonly GameplayRuleSummary[];
    state_summaries: readonly GameplayStateSummary[];
  },
  context: z.RefinementCtx,
): void {
  const cells = new Set<string>(),
    scope = new Set(draft.scope_point_ids);
  for (const [summaryIndex, summary] of draft.state_summaries.entries()) {
    const path: Path = ["state_summaries", summaryIndex],
      variable = gameplayVariableId(summary.space, summary.address),
      owner: Owner = {
        summary,
        variable,
        scope,
        statements: draft.statements,
        rules: draft.rule_summaries,
        context,
        path,
      };
    if (cells.has(variable))
      issue(
        context,
        path,
        "A physical state cell must have one summary per draft.",
      );
    cells.add(variable);
    refineConditions(owner, refineOverview(owner));
    refineRelatedRules(owner);
    refineMeanings(owner);
  }
}
