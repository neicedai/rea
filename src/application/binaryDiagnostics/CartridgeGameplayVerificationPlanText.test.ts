import { beforeAll, expect, it, vi } from "vitest";
import { createEvidence } from "../../domain/evidence.js";
import { NES_CARTRIDGE_PROVIDER } from "../InvestigationProviders.js";
import { gameplayComparisonVerificationPlansFixture } from "../../domain/gameplay/gameplayComparisonVerificationPlans.fixture.js";
import * as plansModule from "../../domain/gameplay/gameplayComparisonVerificationPlans.js";
import { projectCartridgeGameplayComparison } from "../../domain/gameplay/gameplayComparisonProjection.js";
import { gameplayComparisonVerificationPlanText } from "../../domain/gameplay/gameplayComparisonVerificationPlanText.js";

type Plan = ReturnType<
  typeof plansModule.projectGameplayComparisonVerificationPlans
>[number];
let plan: Plan;
beforeAll(async () => {
  const sample =
      await gameplayComparisonVerificationPlansFixture("opposite-branches"),
    scenario = (value: typeof sample.left) => ({
      report: value.raw,
      source: value.source,
      parent: createEvidence(
        {
          path: value.raw.artifact.path,
          sha256: value.raw.artifact.sha256,
          format: "nes",
          architecture: "6502",
        },
        NES_CARTRIDGE_PROVIDER,
        {
          operation: "trace_nes_code",
          parameters: value.native_request,
          result: value.raw,
          confidence: "derived",
          limitations: value.raw.limitations,
        },
      ),
    }),
    spy = vi.spyOn(plansModule, "projectGameplayComparisonVerificationPlans");
  try {
    projectCartridgeGameplayComparison({
      left: scenario(sample.left),
      right: scenario(sample.right),
      games: [sample.game],
    });
    const result = spy.mock.results[0];
    if (result?.type !== "return") throw new Error("Missing actual plan");
    const selected = result.value.find(
      (item) => item.mask_known && item.mask === 1,
    );
    if (selected === undefined || selected.left.selections.length === 0)
      throw new Error("Missing qualified native input plan");
    plan = selected;
  } finally {
    spy.mockRestore();
  }
});

it("uses the selected allocation for caller labels and both original side routes", () => {
  const labels = plan.left.reading!.query.labels,
    previous = labels.allocation,
    phases: string[] = [];
  labels.allocation = {
    reserve: () => {
      throw new Error("Superseded policy");
    },
  };
  try {
    const text = gameplayComparisonVerificationPlanText([plan], {
      allocation: {
        reserve: (_bytes, phase) => {
          phases.push(phase);
        },
      },
    });
    expect(text).toContain("LeftCounter");
    expect(text).toContain("RightCounter");
    expect(text).toContain("LeftThreshold");
    expect(text).toContain("RightThreshold");
    expect(phases).toContain("comparison-plan-control-label-key");
    expect(phases).toContain("comparison-plan-state-label-key");
  } finally {
    labels.allocation = previous;
  }
});

it("admits an original input reference before making its control-label lookup key", () => {
  const input = plan.left.input;
  if (input === null) throw new Error("Missing actual input");
  const previous = input.source_ref,
    long = "/" + "input".repeat(4096),
    refused = new Error("Input label capacity refused");
  let admitted = 0;
  input.source_ref = long;
  try {
    expect(() =>
      gameplayComparisonVerificationPlanText([plan], {
        allocation: {
          reserve: (bytes, phase) => {
            if (phase === "comparison-plan-control-label-key") {
              admitted = bytes;
              throw refused;
            }
          },
        },
      }),
    ).toThrow(refused);
    expect(admitted).toBeGreaterThanOrEqual(long.length * 4);
  } finally {
    input.source_ref = previous;
  }
});

it("admits original state-point keys before formatting historical variable labels", () => {
  const write = plan.left.selections[0]?.entries[0]?.event.effect.writes[0];
  if (write === undefined) throw new Error("Missing original update");
  const previous = write.point_id,
    long = "point".repeat(4096),
    refused = new Error("State label capacity refused");
  let admitted = 0;
  write.point_id = long;
  try {
    expect(() =>
      gameplayComparisonVerificationPlanText([plan], {
        allocation: {
          reserve: (bytes, phase) => {
            if (phase === "comparison-plan-state-label-key") {
              admitted = bytes;
              throw refused;
            }
          },
        },
      }),
    ).toThrow(refused);
    expect(admitted).toBeGreaterThanOrEqual(long.length * 4);
  } finally {
    write.point_id = previous;
  }
});
