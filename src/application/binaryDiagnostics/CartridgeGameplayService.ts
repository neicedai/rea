import { z } from "zod";

import type { AnalyzeCartridgeGameplayInput } from "../../contracts/cartridgeGameplayToolContracts.js";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import {
  AnalysisInputError,
  AnalysisOutputError,
  AnalysisResourceConstraintError,
} from "../../domain/analysisErrorCore.js";
import { EvidenceReferenceError } from "../../domain/evidenceErrors.js";
import {
  createEvidence,
  type Evidence,
  type EvidenceObservation,
} from "../../domain/evidence.js";
import type { GameplaySource } from "../../domain/gameplay/cartridgeGameplay.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "../../domain/gameplay/gameplayAllocation.js";
import { cartridgeGameplayReportSchema } from "../../domain/gameplay/cartridgeGameplay.js";
import { projectCartridgeGameplay } from "../../domain/gameplay/cartridgeGameplayProjection.js";
import { adaptNesGameplaySource } from "../../domain/gameplay/nesGameplaySource.js";
import { adaptSnesGameplaySource } from "../../domain/gameplay/snesGameplaySource.js";
import { analysisInputErrorFromIssues } from "../../domain/inputIssueProjection.js";
import { jsonValueSchema } from "../../domain/jsonValue.js";
import { nesCodeDiscoveryReportSchema } from "../../domain/nesCodeDiscovery.js";
import { err, ok, type Result } from "../../domain/result.js";
import { snesCodeDiscoveryReportSchema } from "../../domain/snesCodeDiscovery.js";
import {
  resolveEvidenceInput,
  type EvidenceLookup,
} from "../EvidenceInputResolver.js";
import { REA_WORKFLOW_PROVIDER } from "../InvestigationProviders.js";
import { validateGameplayGames } from "./CartridgeGameplayValidation.js";
import { createGameplayAllocation } from "./GameplayAllocation.js";
import { reserveGameplayJson } from "./GameplayJsonAllocation.js";
import {
  authenticateCartridgeGameplayEvidence,
  loadNesGameplayTraceEvidence,
  matchesCartridgeGameplayArtifact,
} from "./CartridgeGameplayEvidence.js";

const OPERATION = "analyze_cartridge_gameplay";

/** Analyze one authenticated cartridge source; caller choices stay in its Evidence. */
export const analyzeCartridgeGameplayValidated = (
  input: AnalyzeCartridgeGameplayInput,
  lookup?: EvidenceLookup,
  allocation: GameplayAllocation = createGameplayAllocation(),
): Result<Evidence, AnalysisError> => {
  try {
    const resolved = resolveEvidenceInput(input.source, lookup);
    if (!resolved.ok) return resolved;
    const authenticated = authenticateCartridgeGameplayEvidence(
      resolved.value,
      allocation,
    );
    if (!authenticated.ok) return authenticated;
    const parent = authenticated.value;
    const source = gameplaySource(parent, allocation);
    if (!source.ok) return source;
    const issues = validateGameplayGames(
      source.value,
      input.games,
      parent.normalized_result,
      { allocation },
    );
    if (issues.length > 0)
      return err(new AnalysisInputError(OPERATION, undefined, issues));
    try {
      return ok(
        projectGameplayEvidence(source.value, parent, input.games, allocation),
      );
    } catch (cause: unknown) {
      if (!(cause instanceof z.ZodError) && !(cause instanceof TypeError))
        throw cause;
      return err(
        new AnalysisOutputError(
          OPERATION,
          "Cartridge gameplay projection returned inconsistent evidence.",
          { cause },
        ),
      );
    }
  } catch (cause: unknown) {
    if (cause instanceof AnalysisResourceConstraintError) return err(cause);
    throw cause;
  }
};

/** Own projection validation and every native result/Evidence copy admission. */
function projectGameplayEvidence(
  source: GameplaySource,
  parent: Evidence,
  games: AnalyzeCartridgeGameplayInput["games"],
  allocation: GameplayAllocation,
): Evidence {
  const projected = projectCartridgeGameplay(
    source,
    parent.evidence_id,
    games,
    allocation,
  );
  reserveGameplayJson(projected, allocation, "gameplay-report-schema");
  const report = cartridgeGameplayReportSchema.parse(projected);
  if (games !== undefined)
    reserveGameplayJson(games, allocation, "gameplay-parameters-json");
  reserveGameplayJson(report, allocation, "gameplay-result-json");
  allocation.reserve(128, "gameplay-evidence-observation");
  const observation = {
    predicateType: "rea.cartridge-gameplay",
    operation: OPERATION,
    parameters: {
      source_evidence_id: parent.evidence_id,
      ...(games === undefined ? {} : { games: jsonValueSchema.parse(games) }),
    },
    result: jsonValueSchema.parse(report),
    confidence:
      (games !== undefined && games.length > 0) ||
      report.input_candidates.some(
        (candidate) => candidate.layout_hypotheses.length > 0,
      )
        ? "inferred"
        : "derived",
    authority: parent.authority,
    evidenceLinks: [parent.evidence_id],
    locations: parent.locations,
    limitations: gameplayReferences(
      allocation,
      "gameplay-evidence-limitations",
      parent.limitations,
      report.limitations,
    ),
  } satisfies EvidenceObservation;
  // createEvidence parses its mutable result into a snapshot and hashes its
  // semantic representation; admit both native passes before invoking it.
  reserveGameplayJson(observation, allocation, "gameplay-evidence-create", 2);
  return createEvidence(
    {
      path: source.artifact.path,
      sha256: source.artifact.sha256,
      format: source.platform,
      ...(parent.subject?.architecture == null
        ? {}
        : { architecture: parent.subject.architecture }),
    },
    REA_WORKFLOW_PROVIDER,
    observation,
  );
}

const gameplaySource = (
  parent: Evidence,
  allocation: GameplayAllocation,
): Result<GameplaySource, AnalysisError> => {
  if (parent.operation === "discover_nes_code") {
    reserveGameplayJson(
      parent.normalized_result,
      allocation,
      "source-report-schema",
    );
    const report = nesCodeDiscoveryReportSchema.safeParse(
      parent.normalized_result,
    );
    if (!report.success) return invalidReport(report.error, parent);
    const identity = matchesCartridgeGameplayArtifact(
      parent,
      "nes",
      report.data.artifact,
    );
    return identity.ok
      ? ok(adaptNesGameplaySource(report.data, allocation))
      : identity;
  }
  if (parent.operation === "trace_nes_code") {
    const trace = loadNesGameplayTraceEvidence(parent, allocation);
    return trace.ok ? ok(trace.value.source) : trace;
  }
  if (parent.operation === "discover_snes_code") {
    reserveGameplayJson(
      parent.normalized_result,
      allocation,
      "source-report-schema",
    );
    const report = snesCodeDiscoveryReportSchema.safeParse(
      parent.normalized_result,
    );
    if (!report.success) return invalidReport(report.error, parent);
    const identity = matchesCartridgeGameplayArtifact(
      parent,
      "snes",
      report.data.cartridge.artifact,
    );
    return identity.ok
      ? ok(adaptSnesGameplaySource(report.data, allocation))
      : identity;
  }
  return err(
    new EvidenceReferenceError(
      parent.evidence_id,
      "wrong_operation",
      "discover_nes_code, discover_snes_code or trace_nes_code",
      parent.operation,
    ),
  );
};

const invalidReport = (cause: z.ZodError, parent: Evidence) =>
  err(
    analysisInputErrorFromIssues(
      OPERATION,
      cause.issues.map((issue) => ({
        ...issue,
        path: ["source", "normalized_result", ...issue.path],
      })),
      { source: parent },
      { cause },
    ),
  );
