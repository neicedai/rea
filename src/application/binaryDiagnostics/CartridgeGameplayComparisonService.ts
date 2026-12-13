import { z } from "zod";

import type { CompareCartridgeGameplayInput } from "../../contracts/cartridgeGameplayToolContracts.js";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import {
  AnalysisCancelledError,
  AnalysisInputError,
  AnalysisOutputError,
  AnalysisResourceConstraintError,
  type AnalysisInputIssue,
} from "../../domain/analysisErrorCore.js";
import { createEvidence, type Evidence } from "../../domain/evidence.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "../../domain/gameplay/gameplayAllocation.js";
import {
  cartridgeGameplayComparisonReportSchema,
  type GameplayComparisonScenario,
} from "../../domain/gameplay/gameplayComparison.js";
import { projectCartridgeGameplayComparison } from "../../domain/gameplay/gameplayComparisonProjection.js";
import { gameplayComparisonSideGames } from "../../domain/gameplay/gameplayComparisonGames.js";
import { jsonValueSchema } from "../../domain/jsonValue.js";
import { err, ok, type Result } from "../../domain/result.js";
import {
  resolvePairedEvidenceRequest,
  type EvidenceLookup,
} from "../EvidenceInputResolver.js";
import { REA_WORKFLOW_PROVIDER } from "../InvestigationProviders.js";
import {
  authenticateCartridgeGameplayEvidence,
  loadNesGameplayTraceEvidence,
} from "./CartridgeGameplayEvidence.js";
import { createGameplayAllocation } from "./GameplayAllocation.js";
import { reserveGameplayJson } from "./GameplayJsonAllocation.js";
import { validateGameplayGames } from "./CartridgeGameplayValidation.js";

const OPERATION = "compare_cartridge_gameplay";

type ProjectionQuery = {
  left: GameplayComparisonScenario;
  right: GameplayComparisonScenario;
  games: CompareCartridgeGameplayInput["games"];
  allocation: GameplayAllocation;
  checkCancelled: () => void;
};

/** Each caller scope is validated only against its selected side's original facts. */
function validateComparisonGames(query: ProjectionQuery): AnalysisInputIssue[] {
  if (query.games === undefined || query.games.length === 0) return [];
  query.allocation.reserve(256, "gameplay-comparison-validation-issues");
  const issues: AnalysisInputIssue[] = [];
  for (const side of ["left", "right"] as const) {
    query.checkCancelled();
    const games = gameplayComparisonSideGames(
      query.games,
      side,
      query.allocation,
      query.checkCancelled,
    );
    const selected = query[side];
    const failures = validateGameplayGames(
      selected.source,
      games,
      selected.parent.normalized_result,
      { allocation: query.allocation, checkCancelled: query.checkCancelled },
    );
    for (const issue of failures) {
      query.allocation.reserve(
        256 + issue.path.length * 64,
        "gameplay-comparison-validation-issue",
      );
      // Shared game identity is outside the side objects in the paired input.
      const path =
        issue.path[2] === "id"
          ? issue.path
          : ["games", issue.path[1]!, side, ...issue.path.slice(2)];
      issues.push({ ...issue, path });
    }
    query.checkCancelled();
  }
  return issues;
}

function scenario(
  value: Evidence,
  side: "left" | "right",
  allocation: GameplayAllocation,
): Result<GameplayComparisonScenario, AnalysisError> {
  const authenticated = authenticateCartridgeGameplayEvidence(
    value,
    allocation,
    OPERATION,
  );
  if (!authenticated.ok) return authenticated;
  const parent = authenticated.value;
  const loaded = loadNesGameplayTraceEvidence(
    parent,
    allocation,
    OPERATION,
    side,
  );
  if (!loaded.ok) return loaded;
  allocation.reserve(128, "gameplay-comparison-scenario");
  return ok({ parent, ...loaded.value });
}

/** Compare two completed conditional traces without acquiring or executing a ROM. */
export function compareCartridgeGameplayValidated(
  input: CompareCartridgeGameplayInput,
  lookup?: EvidenceLookup,
  allocation: GameplayAllocation = createGameplayAllocation(
    undefined,
    OPERATION,
  ),
  signal?: AbortSignal,
): Result<Evidence, AnalysisError> {
  const checkCancelled = () => {
    if (signal?.aborted) throw new AnalysisCancelledError(OPERATION);
  };
  try {
    checkCancelled();
    const resolved = resolvePairedEvidenceRequest(input, lookup);
    if (!resolved.ok) return resolved;
    const left = scenario(resolved.value.left, "left", allocation);
    if (!left.ok) return left;
    checkCancelled();
    const right = scenario(resolved.value.right, "right", allocation);
    if (!right.ok) return right;
    checkCancelled();
    if (
      left.value.report.artifact.sha256 !== right.value.report.artifact.sha256
    )
      return err(
        new AnalysisInputError(OPERATION, undefined, [
          {
            path: ["right", "normalized_result", "artifact", "sha256"],
            reason: "invalid_value",
            message:
              "Gameplay comparison requires two conditional traces of the same full NES ROM SHA-256; source paths may differ.",
          },
        ]),
      );
    const query: ProjectionQuery = {
      left: left.value,
      right: right.value,
      games: input.games,
      allocation,
      checkCancelled,
    };
    const issues = validateComparisonGames(query);
    checkCancelled();
    if (issues.length > 0)
      return err(new AnalysisInputError(OPERATION, undefined, issues));
    try {
      return ok(projectComparisonEvidence(query));
    } catch (cause: unknown) {
      if (!(cause instanceof z.ZodError) && !(cause instanceof TypeError))
        throw cause;
      return err(
        new AnalysisOutputError(
          OPERATION,
          "Cartridge gameplay comparison returned inconsistent evidence.",
          { cause },
        ),
      );
    }
  } catch (cause: unknown) {
    if (
      cause instanceof AnalysisResourceConstraintError ||
      cause instanceof AnalysisCancelledError
    )
      return err(cause);
    throw cause;
  }
}

/** Own output validation, expanded JSON copies and the final publication cancellation boundary. */
function projectComparisonEvidence({
  left,
  right,
  games,
  allocation,
  checkCancelled,
}: ProjectionQuery): Evidence {
  const projected = projectCartridgeGameplayComparison({
    left,
    right,
    games,
    allocation,
    checkCancelled,
  });
  checkCancelled();
  reserveGameplayJson(
    projected,
    allocation,
    "gameplay-comparison-report-schema",
    { operation: OPERATION },
  );
  const report = cartridgeGameplayComparisonReportSchema.parse(projected);
  checkCancelled();
  reserveGameplayJson(report, allocation, "gameplay-comparison-result-json", {
    operation: OPERATION,
  });
  if (games !== undefined)
    reserveGameplayJson(
      games,
      allocation,
      "gameplay-comparison-parameters-json",
      { operation: OPERATION },
    );
  allocation.reserve(
    512 + (left.parent.locations.length + right.parent.locations.length) * 64,
    "gameplay-comparison-observation",
  );
  const observation = {
    predicateType: "rea.cartridge-gameplay-comparison",
    operation: OPERATION,
    parameters: {
      left_evidence_id: left.parent.evidence_id,
      right_evidence_id: right.parent.evidence_id,
      ...(games === undefined ? {} : { games: jsonValueSchema.parse(games) }),
    },
    result: jsonValueSchema.parse(report),
    confidence:
      games !== undefined && games.length > 0
        ? ("inferred" as const)
        : ("derived" as const),
    authority: "analyst-inference" as const,
    evidenceLinks: gameplayReferences(
      allocation,
      "gameplay-comparison-source-links",
      [left.parent.evidence_id, right.parent.evidence_id],
    ),
    locations: [...left.parent.locations, ...right.parent.locations],
    limitations: gameplayReferences(
      allocation,
      "gameplay-comparison-limitations",
      left.parent.limitations,
      right.parent.limitations,
      report.limitations,
    ),
  };
  reserveGameplayJson(
    observation,
    allocation,
    "gameplay-comparison-evidence-create",
    { copies: 2, operation: OPERATION },
  );
  checkCancelled();
  const evidence = createEvidence(
    undefined,
    REA_WORKFLOW_PROVIDER,
    observation,
  );
  checkCancelled();
  return evidence;
}
