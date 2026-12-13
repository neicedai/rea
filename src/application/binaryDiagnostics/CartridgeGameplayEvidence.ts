import { z } from "zod";

import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import {
  EvidenceIntegrityError,
  EvidenceReferenceError,
} from "../../domain/evidenceErrors.js";
import {
  isImmutableEvidence,
  parseEvidence,
  type Evidence,
} from "../../domain/evidence.js";
import type { GameplayAllocation } from "../../domain/gameplay/gameplayAllocation.js";
import type { GameplaySource } from "../../domain/gameplay/cartridgeGameplay.js";
import {
  adaptNesTraceGameplaySource,
  validateNesTraceGameplaySource,
} from "../../domain/gameplay/nesTraceGameplaySource.js";
import { analysisInputErrorFromIssues } from "../../domain/inputIssueProjection.js";
import { nesCodeTraceReportSchema } from "../../domain/nesCodeTrace.js";
import { err, ok, type Result } from "../../domain/result.js";
import { reserveGameplayJson } from "./GameplayJsonAllocation.js";

/** Authenticate the complete original snapshot before interpreting its cartridge facts. */
export function authenticateCartridgeGameplayEvidence(
  value: Evidence,
  allocation: GameplayAllocation,
  operation = "analyze_cartridge_gameplay",
): Result<Evidence, EvidenceIntegrityError> {
  try {
    if (!isImmutableEvidence(value))
      reserveGameplayJson(value, allocation, "source-evidence-parse", {
        copies: 2,
        operation,
      });
    return ok(parseEvidence(value));
  } catch (cause: unknown) {
    if (!(cause instanceof z.ZodError) && !(cause instanceof TypeError))
      throw cause;
    return err(
      new EvidenceIntegrityError(
        "Gameplay analysis requires authenticated, unmodified source Evidence.",
        { cause },
      ),
    );
  }
}

/** Paths authenticate each selected source; digest equality across two sources is separate. */
export function matchesCartridgeGameplayArtifact(
  parent: Evidence,
  format: "nes" | "snes",
  artifact: { readonly path: string; readonly sha256: string },
): Result<null, EvidenceIntegrityError> {
  const subject = parent.subject;
  return subject !== null &&
    subject.format === format &&
    subject.local_path === artifact.path &&
    subject.digest.sha256 === artifact.sha256
    ? ok(null)
    : err(
        new EvidenceIntegrityError(
          "Source Evidence subject must match its original cartridge path, format and SHA-256.",
        ),
      );
}

/** Parse one conditional trace without rereading its ROM or replaying its CPU. */
export function loadNesGameplayTraceEvidence(
  parent: Evidence,
  allocation: GameplayAllocation,
  operation = "analyze_cartridge_gameplay",
  side: "source" | "left" | "right" = "source",
): Result<
  { report: z.infer<typeof nesCodeTraceReportSchema>; source: GameplaySource },
  AnalysisError
> {
  if (parent.operation !== "trace_nes_code")
    return err(
      new EvidenceReferenceError(
        parent.evidence_id,
        "wrong_operation",
        "trace_nes_code",
        parent.operation,
      ),
    );
  reserveGameplayJson(
    parent.normalized_result,
    allocation,
    "source-report-schema",
    { operation },
  );
  const report = nesCodeTraceReportSchema.safeParse(parent.normalized_result);
  if (!report.success)
    return err(
      analysisInputErrorFromIssues(
        operation,
        report.error.issues.map((issue) => ({
          ...issue,
          path: [side, "normalized_result", ...issue.path],
        })),
        { [side]: parent },
        { cause: report.error },
      ),
    );
  const identity = matchesCartridgeGameplayArtifact(
    parent,
    "nes",
    report.data.artifact,
  );
  if (!identity.ok) return identity;
  const issues = validateNesTraceGameplaySource(report.data);
  if (issues.length > 0)
    return err(
      new AnalysisInputError(
        operation,
        undefined,
        issues.map((issue) => ({
          ...issue,
          path: [side, "normalized_result", ...issue.path],
        })),
      ),
    );
  allocation.reserve(128, "source-trace-admission");
  return ok({
    report: report.data,
    source: adaptNesTraceGameplaySource(report.data, allocation),
  });
}
