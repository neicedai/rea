import { beforeAll, expect, it } from "vitest";
import { createEvidence } from "../evidence.js";
import { traceNesCodeInputSchema } from "../nesCodeTrace.js";
import {
  cartridgeGameplayComparisonReportSchema,
  type CartridgeGameplayComparisonReport,
  type GameplayComparisonScenario,
} from "./gameplayComparison.js";
import type {
  GameplayComparisonGameDraft,
  GameplayComparisonGameInput,
} from "./gameplayComparisonGames.js";
import {
  buildGameplayComparisonRuleContrasts,
  gameplayComparisonRuleContrastSchema,
} from "./gameplayComparisonRuleContrasts.js";
import { projectCartridgeGameplayComparison } from "./gameplayComparisonProjection.js";
import { nesGameplayInputPairFixture } from "./nesGameplayInputPair.fixture.js";

type Fixture = Awaited<ReturnType<typeof nesGameplayInputPairFixture>>;
let left: GameplayComparisonScenario,
  right: GameplayComparisonScenario,
  original: CartridgeGameplayComparisonReport,
  fixtures: { left: Fixture; right: Fixture };

function scenario(fixture: Fixture): GameplayComparisonScenario {
  const report = fixture.raw,
    parent = createEvidence(
      {
        path: report.artifact.path,
        sha256: report.artifact.sha256,
        format: "nes",
        architecture: "6502",
      },
      { id: "fixture", name: "NES source fixture", version: "1" },
      {
        operation: "trace_nes_code",
        parameters: traceNesCodeInputSchema.parse({
          ...fixture.request,
          path: report.artifact.path,
        }),
        result: report,
        confidence: "derived",
      },
    );
  return { parent, report, source: fixture.source };
}
function reference(fixture: Fixture, address: number) {
  if (fixture.raw.code_trace.status !== "derived")
    throw new Error("Expected a derived literal NES trace");
  const instruction = fixture.raw.code_trace.instructions.find(
    (item) => item.address === address,
  );
  if (instruction === undefined) throw new Error("Missing fixture instruction");
  return `/code_trace/instructions/${instruction.index}`;
}
function game(): GameplayComparisonGameInput {
  const side = (name: "left" | "right") => ({
    entry_point_ids: [fixtures[name].source.nodes[0]!.point.id],
    controls: [],
    variables: [],
    outcomes: [
      {
        id: `${name}-future-result`,
        edge_ref: reference(
          fixtures[name],
          fixtures[name].addresses.threshold_branch,
        ),
        kind: "win" as const,
        description: `${name} caller candidate result`,
      },
    ],
    objective: null,
  });
  return {
    id: "paired-game",
    title: "Explicit conditional game comparison",
    left: side("left"),
    right: side("right"),
  };
}
function selected() {
  const draft = original.game_drafts![0]!;
  return {
    paired_events: original.paired_events,
    left: draft.left,
    right: draft.right,
  };
}

beforeAll(async () => {
  const [l, r] = await Promise.all([
    nesGameplayInputPairFixture("press", { earlier: 0, later: 1 }),
    nesGameplayInputPairFixture("press", { earlier: 0, later: 0 }),
  ]);
  fixtures = { left: l, right: r };
  left = scenario(l);
  right = scenario(r);
  original = projectCartridgeGameplayComparison({
    left,
    right,
    games: [game()],
  });
  cartridgeGameplayComparisonReportSchema.parse(original);
});

it("connects the real divergent input branch to every exact side rule and its existing state and verification navigation", () => {
  const game = original.game_drafts![0]!,
    [contrast] = game.rule_contrasts!;
  expect(game.rule_contrasts).toHaveLength(1);
  expect(contrast!.outcome_comparison).toBe("different-selected-branch");
  for (const side of ["left", "right"] as const) {
    const selection = contrast![side]!,
      draft = game[side].draft,
      branch =
        original.paired_events[contrast!.paired_event_index]!.branch![side]!;
    expect(branch.condition!.outcome_basis).toBe("source-condition");
    expect(selection.condition_ref).toBe(
      reference(fixtures[side], fixtures[side].addresses.input_branch),
    );
    expect(selection.point_id).toBe(branch.from);
    expect(selection.rule_summary_indices.length).toBeGreaterThan(0);
    expect(selection.rule_summary_indices).toEqual(
      draft.rule_summaries.flatMap((rule, index) =>
        rule.condition_ref === branch.source_ref ? [index] : [],
      ),
    );
    expect(selection.state_summary_indices).toEqual(
      draft.state_summaries.flatMap((state, index) =>
        state.related_rules.some((rule) =>
          selection.rule_summary_indices.includes(rule.rule_summary_index),
        )
          ? [index]
          : [],
      ),
    );
    expect(selection.verification_task_indices).toEqual(
      draft.verification_tasks.flatMap((task, index) =>
        task.rule_summary_indices.some((rule) =>
          selection.rule_summary_indices.includes(rule),
        )
          ? [index]
          : [],
      ),
    );
    expect(selection.verification_task_indices.length).toBeGreaterThan(0);
  }
});

it("keeps a later outcome and its rules out of the earlier branch contrast even when its guards retain the earlier condition", () => {
  const game = original.game_drafts![0]!,
    contrast = game.rule_contrasts![0]!;
  for (const side of ["left", "right"] as const) {
    const draft = game[side].draft,
      selection = contrast[side]!,
      future = reference(
        fixtures[side],
        fixtures[side].addresses.threshold_branch,
      ),
      task = draft.verification_tasks.findIndex(
        (task) =>
          task.target.type === "outcome-meaning" &&
          task.target.edge_ref === future,
      );
    expect(task).toBeGreaterThanOrEqual(0);
    expect(selection.verification_task_indices).not.toContain(task);
    expect(
      selection.rule_summary_indices.every(
        (index) => draft.rule_summaries[index]!.condition_ref !== future,
      ),
    ).toBe(true);
    expect(
      original.suffixes[side].branches.some(
        (branch) => branch.source_ref === future,
      ),
    ).toBe(true);
  }
  const futureRules = game.left.draft.rule_summaries.filter(
    (rule) =>
      rule.condition_ref ===
      reference(fixtures.left, fixtures.left.addresses.threshold_branch),
  );
  expect(
    futureRules.some((rule) =>
      rule.inputs_and_guards.some(
        (part) =>
          part.guard_path?.from_edge_ref === contrast.left!.condition_ref,
      ),
    ),
  ).toBe(true);
});

it("requires each side's original event selector and branch point scope independently", () => {
  const query = selected(),
    baseline = buildGameplayComparisonRuleContrasts(query)![0]!,
    withoutEvent = buildGameplayComparisonRuleContrasts({
      ...query,
      right: { ...query.right, comparison: { paired_event_indices: [] } },
    })![0]!,
    withoutPoint = buildGameplayComparisonRuleContrasts({
      ...query,
      right: {
        ...query.right,
        draft: {
          ...query.right.draft,
          scope_point_ids: query.right.draft.scope_point_ids.filter(
            (id) => id !== baseline.right!.point_id,
          ),
        },
      },
    })![0]!;
  for (const contrast of [withoutEvent, withoutPoint]) {
    expect(contrast.left).toEqual(baseline.left);
    expect(contrast.right).toBeNull();
    expect(contrast.outcome_comparison).toBeNull();
  }
  expect(
    buildGameplayComparisonRuleContrasts({
      ...query,
      left: { ...query.left, comparison: { paired_event_indices: [] } },
      right: { ...query.right, comparison: { paired_event_indices: [] } },
    }),
  ).toBeUndefined();
});

it("does not manufacture a contrast from matching tail addresses, absent branch data, excluded outcomes or unresolved transfers", () => {
  const query = selected();
  expect(original.suffixes.left.branches.length).toBeGreaterThan(0);
  expect(original.suffixes.right.branches.length).toBeGreaterThan(0);
  expect(
    buildGameplayComparisonRuleContrasts({
      ...query,
      paired_events: query.paired_events.map((event) => ({
        ...event,
        branch: null,
      })),
    }),
  ).toBeUndefined();
  for (const admission of ["excluded", "unresolved"] as const) {
    const events = structuredClone(query.paired_events);
    for (const event of events)
      if (event.branch !== null) {
        event.branch.left!.admission = admission;
        event.branch.right!.admission = admission;
      }
    expect(
      buildGameplayComparisonRuleContrasts({ ...query, paired_events: events }),
    ).toBeUndefined();
  }
});

it("rejects an actual suffix branch substituted into an earlier paired instruction and cannot validate its borrowed rules", () => {
  const report = structuredClone(original),
    game = report.game_drafts![0]!,
    contrast = game.rule_contrasts![0]!,
    event = report.paired_events[contrast.paired_event_index]!,
    future = report.suffixes.left.branches[0]!;
  expect(future.source_ref).not.toBe(event.left_ref);
  event.branch!.left = future;
  const selection = buildGameplayComparisonRuleContrasts({
    paired_events: report.paired_events,
    left: game.left,
    right: game.right,
  })![0]!;
  expect(selection.left).toBeNull();
  expect(selection.right).toEqual(contrast.right);
  expect(selection.outcome_comparison).toBeNull();
  const borrowed = buildGameplayComparisonRuleContrasts({
    paired_events: [{ ...event, left_ref: future.source_ref }],
    left: { ...game.left, comparison: { paired_event_indices: [0] } },
    right: { ...game.right, comparison: { paired_event_indices: [0] } },
  })![0]!.left!;
  expect(borrowed.condition_ref).toBe(future.source_ref);
  expect(borrowed.rule_summary_indices.length).toBeGreaterThan(0);
  contrast.left = borrowed;
  expect(
    cartridgeGameplayComparisonReportSchema.safeParse(report).success,
  ).toBe(false);
  report.game_drafts![0]!.rule_contrasts = [selection];
  expect(
    cartridgeGameplayComparisonReportSchema.safeParse(report).success,
  ).toBe(true);
});

it("retains all rule kinds and original ordered navigation when both complete scenarios take the same selected branches", () => {
  const report = projectCartridgeGameplayComparison({
      left,
      right: left,
      games: [{ ...game(), right: game().left }],
    }),
    gameDraft = report.game_drafts![0]!;
  cartridgeGameplayComparisonReportSchema.parse(report);
  expect(gameDraft.rule_contrasts!.length).toBeGreaterThan(1);
  const threshold = gameDraft.rule_contrasts!.find(
    (row) =>
      row.left!.condition_ref ===
      reference(fixtures.left, fixtures.left.addresses.threshold_branch),
  )!;
  expect(threshold.outcome_comparison).toBe("same-selected-branch");
  expect(threshold.left).toEqual(threshold.right);
  expect(
    new Set(
      threshold.left!.rule_summary_indices.map(
        (index) => gameDraft.left.draft.rule_summaries[index]!.relation,
      ),
    ).size,
  ).toBeGreaterThan(1);
});

it("rejects incomplete, foreign, reordered or borrowed contrast navigation through the full comparison contract", () => {
  const mutations: ((game: GameplayComparisonGameDraft) => void)[] = [
    (game) => {
      delete game.rule_contrasts;
    },
    (game) => {
      game.rule_contrasts = [];
    },
    (game) => {
      game.rule_contrasts![0]!.paired_event_index =
        original.paired_events.length;
    },
    (game) => {
      game.rule_contrasts![0]!.outcome_comparison = null;
    },
    (game) => {
      game.rule_contrasts![0]!.left = null;
    },
    (game) => {
      game.rule_contrasts![0]!.left!.condition_ref = "/foreign/condition";
    },
    (game) => {
      game.rule_contrasts![0]!.left!.point_id = "foreign-point";
    },
    (game) => {
      game.rule_contrasts![0]!.left!.rule_summary_indices = [];
    },
    (game) => {
      game.rule_contrasts![0]!.left!.state_summary_indices.push(
        game.left.draft.state_summaries.length,
      );
    },
    (game) => {
      game.rule_contrasts![0]!.left!.verification_task_indices.push(
        game.left.draft.verification_tasks.length,
      );
    },
  ];
  for (const mutate of mutations) {
    const report = structuredClone(original);
    mutate(report.game_drafts![0]!);
    expect(
      cartridgeGameplayComparisonReportSchema.safeParse(report).success,
    ).toBe(false);
  }
  const row = original.game_drafts![0]!.rule_contrasts![0]!;
  for (const invalid of [
    { ...row, left: null, right: null, outcome_comparison: null },
    { ...row, right: null },
    { ...row, observed_victory: true },
    { ...row, paired_event_index: Number.MAX_SAFE_INTEGER + 1 },
    { ...row, left: { ...row.left!, rule_summary_indices: [0, 0] } },
  ])
    expect(
      gameplayComparisonRuleContrastSchema.safeParse(invalid).success,
    ).toBe(false);
});

it("admits contrast indices and every expanded selector before growth and preserves cancellation", () => {
  const query = selected(),
    phases = new Set<string>();
  buildGameplayComparisonRuleContrasts(query, {
    allocation: {
      reserve(_bytes, phase) {
        phases.add(phase);
      },
    },
  });
  for (const rejected of phases) {
    const failure = new Error(rejected),
      reached: string[] = [];
    expect(() =>
      buildGameplayComparisonRuleContrasts(query, {
        allocation: {
          reserve(_bytes, phase) {
            reached.push(phase);
            if (phase === rejected) throw failure;
          },
        },
      }),
    ).toThrow(failure);
    expect(reached.at(-1)).toBe(rejected);
  }
  const before = structuredClone(query),
    failure = new Error("cancelled before contrast scan");
  let cancelled = false;
  expect(() =>
    buildGameplayComparisonRuleContrasts(query, {
      allocation: {
        reserve(_bytes, phase) {
          if (phase === "gameplay-comparison-rule-contrast-index")
            cancelled = true;
        },
      },
      checkCancelled() {
        if (cancelled) throw failure;
      },
    }),
  ).toThrow(failure);
  expect(query).toEqual(before);
});
