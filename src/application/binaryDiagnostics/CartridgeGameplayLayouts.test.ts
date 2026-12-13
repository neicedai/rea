import { expect, it } from "vitest";
import { createEvidence } from "../../domain/evidence.js";
import { AnalysisResourceConstraintError } from "../../domain/analysisErrorCore.js";
import { cartridgeGameplayReportSchema } from "../../domain/gameplay/cartridgeGameplay.js";
import {
  snesGameplayFixture,
  type SnesGameplayFixtureKind,
} from "../../domain/gameplay/snesGameplay.fixture.js";
import { SNES_CARTRIDGE_PROVIDER } from "../InvestigationProviders.js";
import { analyzeCartridgeGameplayValidated } from "./CartridgeGameplayService.js";

async function source(kind: SnesGameplayFixtureKind) {
  const { report } = await snesGameplayFixture(kind);
  const artifact = report.cartridge.artifact;
  return createEvidence(
    {
      path: artifact.path,
      sha256: artifact.sha256,
      format: "snes",
      architecture: "65816",
    },
    SNES_CARTRIDGE_PROVIDER,
    {
      operation: "discover_snes_code",
      parameters: { path: artifact.path },
      result: report,
      confidence: "derived",
      locations: [{ kind: "artifact-path", path: artifact.path }],
    },
  );
}

it("keeps source-only SFC layouts inferred without rewriting raw reads or the authenticated parent", async () => {
  for (const kind of ["flow-button", "flow-input"] as const) {
    const parent = await source(kind),
      original = structuredClone(parent),
      inline = analyzeCartridgeGameplayValidated({ source: parent }),
      retained = analyzeCartridgeGameplayValidated(
        {
          source: {
            kind: "retained-evidence",
            evidence_id: parent.evidence_id,
          },
        },
        () => parent,
      );
    if (!inline.ok) throw inline.error;
    if (!retained.ok) throw retained.error;
    expect(retained.value).toEqual(inline.value);
    expect(inline.value.confidence).toBe("inferred");
    expect(inline.value.subject).toEqual(parent.subject);
    expect(inline.value.authority).toBe(parent.authority);
    expect(inline.value.evidence_links).toEqual([parent.evidence_id]);
    expect(inline.value.parameters).toEqual({
      source_evidence_id: parent.evidence_id,
    });
    const report = cartridgeGameplayReportSchema.parse(
      inline.value.normalized_result,
    );
    const input = report.input_candidates[0]!;
    expect(input.button_mapping).toBeNull();
    expect(input.layout_hypotheses).toHaveLength(1);
    expect(input.layout_hypotheses[0]).toMatchObject({
      access_ref: input.access_ref,
      qualification: "standard-layout-hypothesis",
      buttons: expect.arrayContaining([{ button: "A", mask: 0x80 }]),
    });
    expect(
      report.memory_accesses.find(
        (access) => access.source_ref === input.access_ref,
      ),
    ).toMatchObject({ value: null, bits: null });
    const hypotheses = report.game_drafts[0]!.statements.filter(
      (statement) => statement.basis === "hardware-layout-hypothesis",
    );
    if (kind === "flow-button") {
      expect(hypotheses.length).toBeGreaterThan(0);
      expect(
        hypotheses.every(
          (statement) => statement.verification === "unverified-meaning",
        ),
      ).toBe(true);
    } else expect(hypotheses).toEqual([]);
    expect(parent).toEqual(original);
    expect(parent.confidence).toBe("derived");
  }
});

it("preserves layout uncertainty with explicit empty games and leaves sources without layouts derived", async () => {
  const parent = await source("flow-input"),
    empty = analyzeCartridgeGameplayValidated({ source: parent, games: [] });
  if (!empty.ok) throw empty.error;
  expect(empty.value.confidence).toBe("inferred");
  expect(empty.value.parameters).toEqual({
    source_evidence_id: parent.evidence_id,
    games: [],
  });
  const report = cartridgeGameplayReportSchema.parse(
    empty.value.normalized_result,
  );
  expect(report.game_drafts).toEqual([]);
  expect(report.input_candidates[0]!.layout_hypotheses).toHaveLength(1);
  const noLayout = analyzeCartridgeGameplayValidated({
    source: await source("flag-cpx-byte"),
  });
  if (!noLayout.ok) throw noLayout.error;
  expect(noLayout.value.confidence).toBe("derived");
  expect(
    cartridgeGameplayReportSchema.parse(noLayout.value.normalized_result)
      .input_candidates,
  ).toEqual([]);
});

it("returns typed input and per-rule layout capacity failures without publishing partial Evidence or consuming the parent", async () => {
  const parent = await source("input-mask"),
    original = structuredClone(parent);
  for (const phase of [
    "draft-rule-summary-direct-input",
    "draft-layout-identity",
    "draft-layout-rule-input",
    "draft-rule-summary-attached-input",
  ] as const) {
    const failure = new AnalysisResourceConstraintError(
      "analyze_cartridge_gameplay",
      "memory",
      "The complete per-rule input explanation cannot fit.",
      { boundary: "cartridge-gameplay-allocation", phase },
    );
    let visited = 0;
    const result = analyzeCartridgeGameplayValidated(
      {
        source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
      },
      () => parent,
      {
        reserve(_bytes, current) {
          if (current === phase) {
            visited++;
            throw failure;
          }
        },
      },
    );
    if (result.ok) throw new Error(`Expected the ${phase} allocation refusal`);
    expect(visited).toBe(1);
    expect(result.error).toBe(failure);
    expect("value" in result).toBe(false);
    expect(parent).toEqual(original);
  }
  const complete = analyzeCartridgeGameplayValidated({ source: parent });
  if (!complete.ok) throw complete.error;
  const report = cartridgeGameplayReportSchema.parse(
    complete.value.normalized_result,
  );
  expect(
    report.game_drafts[0]!.rule_summaries.flatMap(
      (summary) => summary.inputs_and_guards,
    ).some((part) => part.basis === "hardware-layout-hypothesis"),
  ).toBe(true);
  expect(parent).toEqual(original);
});
