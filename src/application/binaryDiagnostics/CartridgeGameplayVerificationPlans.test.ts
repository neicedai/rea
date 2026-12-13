import { expect, it, vi } from "vitest";
import { createEvidence } from "../../domain/evidence.js";
import { AnalysisResourceConstraintError } from "../../domain/analysisErrorCore.js";
import { NES_CARTRIDGE_PROVIDER } from "../InvestigationProviders.js";
import { compareCartridgeGameplayValidated } from "./CartridgeGameplayComparisonService.js";
import {
  gameplayComparisonVerificationPlansFixture,
  type GameplayComparisonVerificationPlanKind,
} from "../../domain/gameplay/gameplayComparisonVerificationPlans.fixture.js";
import {
  cartridgeGameplayComparisonReportSchema,
  type GameplayComparisonScenario,
} from "../../domain/gameplay/gameplayComparison.js";
import { projectCartridgeGameplayComparison } from "../../domain/gameplay/gameplayComparisonProjection.js";
import { projectCartridgeGameplay } from "../../domain/gameplay/cartridgeGameplayProjection.js";
import * as plansModule from "../../domain/gameplay/gameplayComparisonVerificationPlans.js";
import { gameplayComparisonVerificationPlanText } from "../../domain/gameplay/gameplayComparisonVerificationPlanText.js";

type Fixture = Awaited<
  ReturnType<typeof gameplayComparisonVerificationPlansFixture>
>;
type Game = Fixture["game"];
type Raw = Fixture["left"];
type Plan = ReturnType<
  typeof plansModule.projectGameplayComparisonVerificationPlans
>[number];
const samples = new Map<
  GameplayComparisonVerificationPlanKind,
  Promise<Fixture>
>();
function sample(kind: GameplayComparisonVerificationPlanKind) {
  let result = samples.get(kind);
  if (result === undefined) {
    result = gameplayComparisonVerificationPlansFixture(kind);
    samples.set(kind, result);
  }
  return result;
}
function scenario(value: Raw): GameplayComparisonScenario {
  const parent = createEvidence(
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
  );
  return { parent, report: value.raw, source: value.source };
}
function capture(value: Fixture, game: Game = value.game) {
  const left = scenario(value.left),
    right = scenario(value.right),
    before = JSON.stringify([left, right]),
    spy = vi.spyOn(plansModule, "projectGameplayComparisonVerificationPlans");
  try {
    const original = projectCartridgeGameplayComparison({
      left,
      right,
      games: [game],
    });
    expect(spy).toHaveBeenCalledTimes(1);
    const result = spy.mock.results[0];
    if (result?.type !== "return")
      throw new Error("Original plan projector did not return");
    const report = cartridgeGameplayComparisonReportSchema.parse(original);
    expect(JSON.stringify([left, right])).toBe(before);
    expect(JSON.stringify(value.left.raw)).toBe(value.left.rawSnapshot);
    expect(JSON.stringify(value.right.raw)).toBe(value.right.rawSnapshot);
    for (const side of ["left", "right"] as const) {
      const selected = projectCartridgeGameplay(
        value[side].source,
        side === "left" ? left.parent.evidence_id : right.parent.evidence_id,
        [{ id: game.id, title: game.title, ...game[side] }],
      );
      expect(report.game_drafts?.[0]?.[side].draft).toEqual(
        selected.game_drafts[0],
      );
    }
    return {
      report,
      query: spy.mock.calls[0]![0],
      plans: result.value,
      left,
      right,
    };
  } finally {
    spy.mockRestore();
  }
}
function inputPlan(
  plans: readonly Plan[],
  query: Parameters<
    typeof plansModule.projectGameplayComparisonVerificationPlans
  >[0],
) {
  const selected = plans.filter(
    (plan) =>
      query.report.paired_events[plan.paired_event_index]?.ordinal === 4,
  );
  expect(selected).toHaveLength(1);
  return selected[0]!;
}

it("links the controlled D0 anchor to each side's own update, exact later read and threshold candidate without pairing suffixes", async () => {
  const value = await sample("opposite-branches"),
    { report, query, plans, left, right } = capture(value),
    plan = inputPlan(plans, query);
  expect(plan.basis).toMatchObject({
    controlled: true,
    difference: "known-different",
    differing_mask: 1,
  });
  expect(plan.basis.assumptions).toBe(query.report.assumptions);
  expect(report.alignment).toMatchObject({
    paired_instruction_count: 7,
    boundary: { reason: "continuation-divergence" },
  });
  for (const side of ["left", "right"] as const) {
    const selected = plan[side],
      parent = side === "left" ? left.parent : right.parent;
    expect(selected.source_evidence_id).toBe(parent.evidence_id);
    expect(selected.input?.source_ref).toBe(
      "/code_trace/instructions/4/data_reads/0",
    );
    expect(selected.selections.length).toBeGreaterThan(0);
    const routes = selected.selections.map((selection) => selection.route);
    expect(
      routes.some((route) =>
        route.hops.some(
          (hop) =>
            hop.from.edge_ref === "/code_trace/instructions/6" &&
            hop.to.edge_ref === "/code_trace/instructions/10",
        ),
      ),
    ).toBe(true);
    expect(
      routes.some((route) =>
        route.candidates.some(
          (candidate) =>
            candidate.rule.edge_ref === "/code_trace/instructions/10" &&
            candidate.outcome.id === "threshold-candidate",
        ),
      ),
    ).toBe(true);
    const entries = selected.selections.flatMap(
        (selection) => selection.entries,
      ),
      update = entries.find(
        (entry) => entry.event.effect.point.id === "nes-trace:7",
      );
    if (update === undefined)
      throw new Error("Missing own scenario update entry");
    expect(update.event.effect.point.mnemonic).toBe(
      side === "left" ? "INC" : "DEC",
    );
    expect(
      update.conditions.some(
        (condition) =>
          condition.direction === "write-to-condition" &&
          condition.rule.edge_ref === "/code_trace/instructions/10" &&
          condition.reads.some(
            (read) =>
              read.source_ref === "/code_trace/instructions/8/data_reads/0",
          ),
      ),
    ).toBe(true);
    expect(
      update.event.writes.some(
        (item) =>
          item.write.source_ref === "/code_trace/instructions/7/writes/1",
      ),
    ).toBe(true);
    expect(
      selected.selections.some((selection) =>
        selection.event_links.some(
          (link) => link.entry === update && link.link.event === update.event,
        ),
      ),
    ).toBe(true);
    expect(
      report.game_drafts?.[0]?.rule_contrasts?.[0]?.[side]?.condition_ref,
    ).toBe("/code_trace/instructions/6");
  }
  expect(
    value.left.trace.instructions.find(
      (item) => item.address === value.left.addresses.common_end,
    )?.index,
  ).toBe(14);
  expect(
    value.right.trace.instructions.find(
      (item) => item.address === value.right.addresses.common_end,
    )?.index,
  ).toBe(13);
  expect(report.paired_events.every((event) => event.ordinal <= 6)).toBe(true);
});

it("does not turn different actual D0 samples into different actions when both selected branches and updates agree", async () => {
  const { report, plans, query } = capture(await sample("same-branch")),
    plan = inputPlan(plans, query);
  expect(plan.basis).toMatchObject({
    controlled: true,
    difference: "known-different",
    differing_mask: 1,
  });
  expect(report.alignment.boundary.reason).toBe("both-ended");
  const branch = report.game_drafts?.[0]?.rule_contrasts?.find(
    (contrast) =>
      report.paired_events[contrast.paired_event_index]?.ordinal === 7,
  );
  expect(branch?.outcome_comparison).toBe("same-selected-branch");
  for (const side of ["left", "right"] as const)
    expect(
      plan[side].selections
        .flatMap((selection) => selection.entries)
        .some((entry) => entry.event.effect.point.mnemonic === "INC"),
    ).toBe(true);
});

it("keeps unknown controller samples and explicit caller branch choices as mixed assumptions", async () => {
  const { report, plans, query } = capture(await sample("caller-choices")),
    plan = inputPlan(plans, query);
  expect(report.assumptions.basis).toBe("mixed-assumptions");
  expect(plan.basis.controlled).toBe(false);
  expect(plan.basis.difference).toBe("no-known-difference");
  expect(plan.basis.differing_mask).toBe(0);
  expect(plan.access.common_known_mask).toBe(0);
  for (const side of ["left", "right"] as const) {
    expect(plan[side].input?.value).toBeNull();
    expect(plan[side].input?.bits).toBeNull();
    expect(
      query.report.paired_events.find((event) => event.ordinal === 6)?.branch?.[
        side
      ]?.condition?.outcome_basis,
    ).toBe("caller-branch-choice");
  }
});

it("rejects missing or foreign continuation and memory-flow certificates without borrowing the other side's route", async () => {
  const value = await sample("opposite-branches"),
    { plans, query } = capture(value),
    plan = inputPlan(plans, query),
    reading = plan.left.reading;
  if (reading === null) throw new Error("Missing original left reading");
  const clues = reading.query.clues,
    continuations = clues.guard_continuations,
    flows = clues.memory_flows;
  expect(continuations?.length ?? 0).toBeGreaterThan(0);
  expect(flows?.length ?? 0).toBeGreaterThan(0);
  try {
    for (const packets of [
      [],
      continuations?.map((packet) => ({ ...packet })),
    ]) {
      if (packets === undefined)
        throw new Error("Missing continuation proof table");
      clues.guard_continuations = packets;
      const invalid = inputPlan(
        plansModule.projectGameplayComparisonVerificationPlans(query),
        query,
      );
      expect(invalid.left.selections).toEqual([]);
      expect(invalid.right.selections.length).toBeGreaterThan(0);
    }
  } finally {
    if (continuations === undefined) delete clues.guard_continuations;
    else clues.guard_continuations = continuations;
  }
  try {
    for (const packets of [[], flows?.map((packet) => ({ ...packet }))]) {
      if (packets === undefined) throw new Error("Missing memory proof table");
      clues.memory_flows = packets;
      const invalid = inputPlan(
        plansModule.projectGameplayComparisonVerificationPlans(query),
        query,
      );
      expect(invalid.left.reading).toBeNull();
      expect(invalid.left.selections).toEqual([]);
      expect(invalid.right.selections.length).toBeGreaterThan(0);
    }
  } finally {
    if (flows === undefined) delete clues.memory_flows;
    else clues.memory_flows = flows;
  }
  const detached = plansModule.projectGameplayComparisonVerificationPlans({
      ...query,
      left: { ...query.left, draft: structuredClone(query.left.draft) },
    }),
    swapped = plansModule.projectGameplayComparisonVerificationPlans({
      ...query,
      left: { ...query.left, index: query.right.index },
    });
  expect(detached.every((item) => item.left.selections.length === 0)).toBe(
    true,
  );
  expect(swapped.every((item) => item.left.selections.length === 0)).toBe(true);
  expect(JSON.stringify(value.left.raw)).toBe(value.left.rawSnapshot);
  expect(JSON.stringify(value.right.raw)).toBe(value.right.rawSnapshot);
});

it("does not borrow a caller button name from a task mask when no admitted input anchor remains", async () => {
  const { query, plans } = capture(await sample("opposite-branches")),
    plan = inputPlan(plans, query),
    text = gameplayComparisonVerificationPlanText([
      { ...plan, left: { ...plan.left, selections: [] } },
    ]);
  expect(text).toContain("按键身份未知");
  expect(text).not.toContain("LeftAction");
  expect(plan.left.selections.length).toBeGreaterThan(0);
});

it("keeps explicit whole-read and FF task masks separate without inventing an admitted button anchor", async () => {
  const value = await sample("opposite-branches"),
    game = structuredClone(value.game),
    control = game.left.controls[0];
  if (control === undefined)
    throw new Error("Missing original control question");
  game.left.controls.push(
    { ...control, id: "whole-only", mask: null, button: "LeftWholeOnly" },
    { ...control, id: "ff-only", mask: 255, button: "LeftFFOnly" },
  );
  const { plans, query } = capture(value, game),
    rows = plans.filter(
      (plan) =>
        query.report.paired_events[plan.paired_event_index]?.ordinal === 4,
    );
  expect(rows).toHaveLength(3);
  expect(rows.map((row) => row.mask)).toEqual(
    expect.arrayContaining([1, null, 255]),
  );
  for (const row of rows) {
    expect(row.mask_known).toBe(true);
    if (row.mask === 1) expect(row.left.selections.length).toBeGreaterThan(0);
    else {
      expect(row.left.selections).toEqual([]);
      expect(row.right.selections).toEqual([]);
      const text = gameplayComparisonVerificationPlanText([row]);
      expect(text).not.toContain("LeftWholeOnly");
      expect(text).not.toContain("LeftFFOnly");
      expect(text).toContain("按键身份未知");
    }
  }
});

it("keeps late scopes independent and rejects annotations outside their own original scope", async () => {
  const value = await sample("opposite-branches"),
    late = structuredClone(value.game);
  late.right.entry_point_ids = [...value.game.right.variables[0]!.at_point_ids];
  late.right.controls = [];
  late.right.outcomes = late.right.outcomes.filter(
    (outcome) => outcome.id === "threshold-candidate",
  );
  const { plans, query, report } = capture(value, late),
    plan = inputPlan(plans, query);
  expect(plan.left.selections.length).toBeGreaterThan(0);
  expect(plan.right.selections).toEqual([]);
  expect(
    report.game_drafts?.[0]?.right.draft.rule_summaries.some(
      (rule) => rule.condition_ref === "/code_trace/instructions/10",
    ),
  ).toBe(true);
  const both = structuredClone(value.game);
  for (const side of ["left", "right"] as const) {
    const end = value[side].trace.instructions.find(
      (item) => item.address === value[side].addresses.common_end,
    );
    if (end === undefined) throw new Error("Missing actual common suffix");
    both[side].entry_point_ids = [`nes-trace:${end.index}`];
    both[side].controls = [];
    both[side].variables = [];
    both[side].outcomes = [];
  }
  const tail = capture(value, both);
  expect(tail.plans).toEqual([]);
  const invalid = structuredClone(value.game);
  invalid.right.entry_point_ids = [...late.right.entry_point_ids];
  expect(
    compareCartridgeGameplayValidated({
      left: scenario(value.left).parent,
      right: scenario(value.right).parent,
      games: [invalid],
    }),
  ).toMatchObject({ ok: false, error: { _tag: "AnalysisInputError" } });
});

it("keeps capacity refusal and cancellation inside the original comparison Result boundary", async () => {
  const value = await sample("opposite-branches"),
    input = {
      left: scenario(value.left).parent,
      right: scenario(value.right).parent,
      games: [value.game],
    },
    snapshot = JSON.stringify(input),
    cancelled = new AbortController();
  cancelled.abort();
  expect(
    compareCartridgeGameplayValidated(
      input,
      undefined,
      undefined,
      cancelled.signal,
    ),
  ).toMatchObject({ ok: false, error: { _tag: "AnalysisCancelledError" } });
  let phase: string | undefined;
  const refused = compareCartridgeGameplayValidated(input, undefined, {
    reserve(_bytes, current) {
      if (current.startsWith("comparison-verification-plan")) {
        phase = current;
        throw new AnalysisResourceConstraintError(
          "compare_cartridge_gameplay",
          "memory",
          "Authored plan capacity refusal",
          { phase: current },
        );
      }
    },
  });
  expect(phase).toBeDefined();
  expect(refused).toMatchObject({
    ok: false,
    error: {
      _tag: "AnalysisResourceConstraintError",
      reportedLimits: { phase },
    },
  });
  const during = new AbortController();
  let hit = false;
  const result = compareCartridgeGameplayValidated(
    input,
    undefined,
    {
      reserve(_bytes, current) {
        if (current.startsWith("comparison-verification-plan")) {
          hit = true;
          during.abort();
        }
      },
    },
    during.signal,
  );
  expect(hit).toBe(true);
  expect(result).toMatchObject({
    ok: false,
    error: { _tag: "AnalysisCancelledError" },
  });
  expect(JSON.stringify(input)).toBe(snapshot);
});
