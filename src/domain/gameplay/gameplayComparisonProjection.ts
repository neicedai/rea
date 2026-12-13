import type {
  CartridgeGameplayComparisonReport,
  GameplayComparisonQuery,
  GameplayComparisonScenario,
} from "./gameplayComparison.js";
import { gameplayComparisonAssumptions } from "./gameplayComparisonAssumptions.js";
import { gameplayComparisonAlignment } from "./gameplayComparisonAlignment.js";
import {
  gameplayComparisonIndex,
  gameplayComparisonSuffix,
} from "./gameplayComparisonFacts.js";
import { gameplayComparisonText } from "./gameplayComparisonText.js";
import { buildGameplayComparisonGameDrafts } from "./gameplayComparisonGameDrafts.js";
import { gameplayReferences } from "./gameplayAllocation.js";

function scenario(
  value: GameplayComparisonScenario,
): CartridgeGameplayComparisonReport["scenarios"]["left"] {
  const trace = value.report.code_trace;
  return {
    evidence_id: value.parent.evidence_id,
    provider: value.parent.provider,
    parameters: value.parent.parameters,
    trace_status: trace.status === "derived" ? "derived" : "unavailable",
    instruction_count:
      trace.status === "derived" ? trace.instructions.length : 0,
    termination: trace.status === "derived" ? trace.stop.reason : null,
    stop_ref: trace.status === "derived" ? "/code_trace/stop" : "/code_trace",
    branch_choices_used:
      trace.status === "derived" ? trace.branch_choices_used : null,
    ...(trace.status === "derived" && trace.controller_updates !== undefined
      ? { controller_updates: trace.controller_updates }
      : {}),
  };
}

/** Compare existing committed scenarios only; no ROM file or provider is acquired here. */
export function projectCartridgeGameplayComparison(
  query: GameplayComparisonQuery,
): CartridgeGameplayComparisonReport {
  query.checkCancelled?.();
  query.allocation?.reserve(2048, "gameplay-comparison-report");
  const assumptions = gameplayComparisonAssumptions(
      query.left,
      query.right,
      query.allocation,
      query.checkCancelled,
    ),
    left = gameplayComparisonIndex(query.left, query),
    right = gameplayComparisonIndex(query.right, query),
    paired = gameplayComparisonAlignment(left, right, query);
  const report: Omit<CartridgeGameplayComparisonReport, "summary_text"> = {
    platform: "nes",
    artifact: {
      sha256: query.left.report.artifact.sha256,
      left_path: query.left.report.artifact.path,
      right_path: query.right.report.artifact.path,
    },
    scenarios: { left: scenario(query.left), right: scenario(query.right) },
    assumptions,
    ...paired,
    suffixes: {
      left: gameplayComparisonSuffix(left, query),
      right: gameplayComparisonSuffix(right, query),
    },
    limitations: gameplayReferences(
      query.allocation,
      "gameplay-comparison-limitations",
      query.left.parent.limitations,
      query.right.parent.limitations,
      query.left.source.limitations,
      query.right.source.limitations,
      [
        "Only the synchronized committed ROM instruction prefix is aligned. Repeated addresses after a divergence are not rejoined; RAM code, entry/automatic interrupts and committed OAM/DMC DMA transfers end alignment.",
        "Read/write slots retain each source's actual values, targets and physical write roles. Common known bits may be compared only at a paired known target; unknown bits never become equal values.",
        "Unpaired tails are separate selected-path inventories, not proof of absence or a final RAM image. Device-event histories, timing and all possible inputs are not compared.",
        "A controller-buttons-only basis describes supplied initial button values or explicit updates at identical instruction/address/port anchors; it does not couple unknown values across scenarios, establish frames or input time, or verify physical button effects, gameplay actions or victory.",
      ],
    ),
    whole_game_rules_complete: false,
    physical_gameplay_observed: false,
  };
  const games = buildGameplayComparisonGameDrafts(query, report, {
    left,
    right,
  });
  if (games !== undefined) report.game_drafts = games;
  query.checkCancelled?.();
  return {
    ...report,
    summary_text: gameplayComparisonText(
      report,
      { left, right },
      query.allocation,
    ),
  };
}
