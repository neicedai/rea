import { createHash } from "node:crypto";
import { constants } from "node:buffer";
import { beforeAll, expect, it } from "vitest";
import { z } from "zod";

import { nesTraceGameplayCartridge } from "../../../tests/fixtures/nesTraceGameplayCartridge.js";
import { createEvidence, type Evidence } from "../../domain/evidence.js";
import { AnalysisResourceConstraintError } from "../../domain/analysisErrorCore.js";
import { cartridgeGameplayComparisonReportSchema } from "../../domain/gameplay/gameplayComparison.js";
import { nesCodeTraceReportSchema } from "../../domain/nesCodeTrace.js";
import { deriveNesFixtureTrace } from "../../domain/nesSource.fixture.js";
import { NES_CARTRIDGE_PROVIDER } from "../InvestigationProviders.js";
import { compareCartridgeGameplayValidated } from "./CartridgeGameplayComparisonService.js";
import { createGameplayAllocation } from "./GameplayAllocation.js";
import type { GameplayComparisonGameInput } from "../../domain/gameplay/gameplayComparisonGames.js";

const OPERATION = "compare_cartridge_gameplay";
type Report = z.infer<typeof nesCodeTraceReportSchema>;
let left: Evidence, right: Evidence;

function sourceEvidence(
  report: Report,
  parameters: Evidence["parameters"],
): Evidence {
  return createEvidence(
    {
      path: report.artifact.path,
      sha256: report.artifact.sha256,
      format: "nes",
      architecture: "6502",
    },
    NES_CARTRIDGE_PROVIDER,
    {
      operation: "trace_nes_code",
      parameters,
      result: report,
      confidence: "derived",
      limitations: report.limitations,
      locations: [{ kind: "artifact-path", path: report.artifact.path }],
    },
  );
}
async function source(buttons: boolean, path: string): Promise<Evidence> {
  const fixture = nesTraceGameplayCartridge(buttons ? "held-a" : "released-a"),
    derived = await deriveNesFixtureTrace(
      fixture.bytes,
      fixture.bytes.subarray(16, 16 + 16384),
      { ...fixture.request, path },
    ),
    report = nesCodeTraceReportSchema.parse({
      artifact: {
        path,
        bytes: fixture.bytes.length,
        sha256: createHash("sha256").update(fixture.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: [
        "Authored conditional source trace; no physical input observation.",
      ],
    });
  return sourceEvidence(report, derived.input);
}
beforeAll(async () => {
  [left, right] = await Promise.all([
    source(true, "/original/held-a.nes"),
    source(false, "/copy/released-a.nes"),
  ]);
});

function pairedGame(): GameplayComparisonGameInput {
  const side = () => ({
    entry_point_ids: ["nes-trace:0"],
    controls: [],
    variables: [],
    outcomes: [],
    objective: null,
  });
  return {
    id: "selected-mode",
    title: "Caller-selected mode",
    left: side(),
    right: side(),
  };
}

it("rejects original ordinal ownership violations at the selected comparison side", () => {
  const malformed = nesCodeTraceReportSchema.parse(right.normalized_result);
  if (malformed.code_trace.status !== "derived")
    throw new Error("Missing trace");
  malformed.code_trace.instructions[1]!.index = 0;
  expect(
    compareCartridgeGameplayValidated({
      left,
      right: sourceEvidence(malformed, right.parameters),
    }),
  ).toMatchObject({
    ok: false,
    error: {
      _tag: "AnalysisInputError",
      operation: OPERATION,
      issues: [
        {
          path: [
            "right",
            "normalized_result",
            "code_trace",
            "instructions",
            1,
            "index",
          ],
        },
      ],
    },
  });
});

it("retains an authenticated unavailable trace as partial comparison coverage", () => {
  const report = nesCodeTraceReportSchema.parse(left.normalized_result);
  report.code_trace = {
    status: "unsupported",
    reason: "Original trace model is unavailable.",
  };
  const unavailable = sourceEvidence(report, left.parameters),
    result = compareCartridgeGameplayValidated({ left: unavailable, right });
  if (!result.ok) throw result.error;
  const compared = cartridgeGameplayComparisonReportSchema.parse(
    result.value.normalized_result,
  );
  expect(compared.scenarios.left).toMatchObject({
    evidence_id: unavailable.evidence_id,
    trace_status: "unavailable",
    instruction_count: 0,
  });
  expect(compared.alignment).toMatchObject({
    paired_instruction_count: 0,
    boundary: { reason: "source-unavailable" },
  });
  expect(compared.paired_events).toEqual([]);
  expect(compared.limitations.join("\n")).toContain(
    "Original trace model is unavailable.",
  );
});

it("reports comparison-owned capacity failures at each native copy boundary without hiding programming errors", () => {
  const before = JSON.stringify([left, right]);
  for (const selected of [
    "source-report-schema",
    "gameplay-comparison-report-schema",
    "gameplay-comparison-evidence-create",
  ]) {
    const result = compareCartridgeGameplayValidated(
      { left, right },
      undefined,
      {
        reserve(_bytes, phase) {
          if (phase === selected)
            throw new AnalysisResourceConstraintError(
              OPERATION,
              "memory",
              "Injected boundary headroom failure",
              { phase },
            );
        },
      },
    );
    expect(result).toMatchObject({
      ok: false,
      error: {
        _tag: "AnalysisResourceConstraintError",
        operation: OPERATION,
        reportedLimits: { phase: selected },
      },
    });
  }
  const low = createGameplayAllocation(
    () => ({ total_available_size: 0, heap_size_limit: 1024 }),
    OPERATION,
  );
  expect(
    compareCartridgeGameplayValidated({ left, right }, undefined, low),
  ).toMatchObject({
    ok: false,
    error: { _tag: "AnalysisResourceConstraintError", operation: OPERATION },
  });
  const strings = createGameplayAllocation(undefined, OPERATION);
  expect(() =>
    strings.checkString?.(constants.MAX_STRING_LENGTH + 1, "comparison-text"),
  ).toThrow(expect.objectContaining({ operation: OPERATION }));
  expect(() =>
    compareCartridgeGameplayValidated({ left, right }, undefined, {
      reserve() {
        throw new RangeError("Programming error");
      },
    }),
  ).toThrow("Programming error");
  expect(JSON.stringify([left, right])).toBe(before);
});

it("admits independent game validation, clue projection and caller-option copies before publishing paired explanations", () => {
  const games = [pairedGame()],
    before = JSON.stringify([left, right, games]);
  for (const selected of [
    "gameplay-game-validation-index",
    "gameplay-clue-collections",
    "gameplay-comparison-parameters-json",
  ]) {
    let reached = false;
    const result = compareCartridgeGameplayValidated(
      { left, right, games },
      undefined,
      {
        reserve(_bytes, phase) {
          if (phase === selected) {
            reached = true;
            throw new AnalysisResourceConstraintError(
              OPERATION,
              "memory",
              "Selected game expansion exhausted headroom",
              { phase },
            );
          }
        },
      },
    );
    expect(reached).toBe(true);
    expect(result).toMatchObject({
      ok: false,
      error: {
        _tag: "AnalysisResourceConstraintError",
        operation: OPERATION,
        reportedLimits: { phase: selected },
      },
    });
  }
  const oldPath = compareCartridgeGameplayValidated(
    { left, right },
    undefined,
    {
      reserve(_bytes, phase) {
        if (phase === "gameplay-clue-collections")
          throw new Error("Unrequested game projection");
      },
    },
  );
  if (!oldPath.ok) throw oldPath.error;
  expect(oldPath.value.normalized_result).not.toHaveProperty("game_drafts");
  expect(JSON.stringify([left, right, games])).toBe(before);
});

it("keeps game-scope validation and explanation publication cancellation inside the Result boundary", () => {
  const games = [pairedGame()];
  for (const selected of [
    "gameplay-game-validation-scope",
    "gameplay-clue-collections",
    "gameplay-comparison-parameters-json",
  ]) {
    const controller = new AbortController();
    let reached = false;
    const result = compareCartridgeGameplayValidated(
      { left, right, games },
      undefined,
      {
        reserve(_bytes, phase) {
          if (phase === selected) {
            reached = true;
            controller.abort();
          }
        },
      },
      controller.signal,
    );
    expect(reached).toBe(true);
    expect(result).toMatchObject({
      ok: false,
      error: { _tag: "AnalysisCancelledError", operation: OPERATION },
    });
  }
});
