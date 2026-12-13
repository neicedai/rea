import { expect } from "vitest";
import type { GameplayDraft } from "../../src/domain/gameplay/gameplayExplanation.js";

/** Resolve one canonical chain owner through its original structured condition identity. */
export function stateUpdateChainStatement(
  draft: GameplayDraft,
  conditionRef: string,
) {
  const summaries = draft.rule_summaries.filter(
    (summary) =>
      summary.condition_ref === conditionRef &&
      summary.relation === "state-update-chain",
  );
  expect(summaries).toHaveLength(1);
  const summary = summaries[0];
  if (summary === undefined)
    throw new Error("Missing exact state-update-chain summary");
  expect(summary.condition.statement_indices).toHaveLength(1);
  const [index] = summary.condition.statement_indices;
  const statement = index === undefined ? undefined : draft.statements[index];
  expect(statement).toBeDefined();
  if (statement === undefined)
    throw new Error("Missing indexed canonical update-chain statement");
  return { summary, statement };
}
