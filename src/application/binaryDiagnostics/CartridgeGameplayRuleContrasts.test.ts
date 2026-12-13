import { createHash } from "node:crypto";
import { beforeAll, expect, it } from "vitest";

import {
  cartridgeGameplayRuleContrastCartridge,
  cartridgeGameplayRuleContrastGame,
} from "../../../tests/fixtures/cartridgeGameplayRuleContrastCartridge.js";
import { createEvidence } from "../../domain/evidence.js";
import { cartridgeGameplayReportSchema } from "../../domain/gameplay/cartridgeGameplay.js";
import {
  cartridgeGameplayComparisonReportSchema,
  type CartridgeGameplayComparisonReport,
} from "../../domain/gameplay/gameplayComparison.js";
import type { GameplayGameInput } from "../../domain/gameplay/gameplayExplanation.js";
import { nesCodeTraceReportSchema } from "../../domain/nesCodeTrace.js";
import { deriveNesFixtureTrace } from "../../domain/nesSource.fixture.js";
import { NES_CARTRIDGE_PROVIDER } from "../InvestigationProviders.js";
import { compareCartridgeGameplayValidated } from "./CartridgeGameplayComparisonService.js";
import { analyzeCartridgeGameplayValidated } from "./CartridgeGameplayService.js";

async function source(
  buttons: number | null,
  kind: "opposite-branches" | "same-branch" = "opposite-branches",
  taken?: boolean,
) {
  const fixture = cartridgeGameplayRuleContrastCartridge(kind),
    derived = await deriveNesFixtureTrace(
      fixture.bytes,
      fixture.bytes.subarray(16, 16 + 16384),
      {
        ...fixture.request,
        path: `/literal-gameplay-rule-contrast-${kind}.nes`,
        controller_updates: fixture.request.controller_updates.map(
          (update) => ({ ...update, buttons }),
        ),
        branch_choices:
          taken === undefined
            ? []
            : [{ address: fixture.addresses.branch, taken }],
      },
    ),
    raw = nesCodeTraceReportSchema.parse({
      artifact: {
        path: derived.input.path,
        bytes: fixture.bytes.length,
        sha256: createHash("sha256").update(fixture.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: [
        "Conditional modeled input paths; caller gameplay meanings remain unverified.",
      ],
    }),
    parent = createEvidence(
      {
        path: raw.artifact.path,
        sha256: raw.artifact.sha256,
        format: "nes",
        architecture: "6502",
      },
      NES_CARTRIDGE_PROVIDER,
      {
        operation: "trace_nes_code",
        parameters: derived.input,
        result: raw,
        confidence: "derived",
        limitations: raw.limitations,
      },
    );
  return { fixture, parent, raw, trace: derived.trace };
}
type Scenario = Awaited<ReturnType<typeof source>>;
type Side = Omit<GameplayGameInput, "id" | "title">;
type Game = { id: string; title: string; left: Side; right: Side };
const point = (index: number) => `nes-trace:${index}`;
const ref = (index: number) => `/code_trace/instructions/${index}`;
function at(scenario: Scenario, address: number) {
  const instruction = scenario.trace.instructions.find(
    (item) => item.address === address,
  );
  if (instruction === undefined)
    throw new Error(`Missing literal contrast instruction ${address}`);
  return instruction;
}
function game(left: Scenario, right: Scenario): Game {
  const { id, title, ...l } = cartridgeGameplayRuleContrastGame(
      left.trace,
      left.fixture,
      "Left",
    ),
    {
      id: _id,
      title: _title,
      ...r
    } = cartridgeGameplayRuleContrastGame(right.trace, right.fixture, "Right");
  return { id, title, left: l, right: r };
}
function compare(
  left: Scenario,
  right: Scenario,
  selected = game(left, right),
) {
  const result = compareCartridgeGameplayValidated({
    left: left.parent,
    right: right.parent,
    games: [selected],
  });
  if (!result.ok) throw result.error;
  return {
    evidence: result.value,
    report: cartridgeGameplayComparisonReportSchema.parse(
      result.value.normalized_result,
    ),
  };
}
function canonical(scenario: Scenario, selected: Game, side: "left" | "right") {
  const result = analyzeCartridgeGameplayValidated({
    source: scenario.parent,
    games: [{ id: selected.id, title: selected.title, ...selected[side] }],
  });
  if (!result.ok) throw result.error;
  return cartridgeGameplayReportSchema.parse(result.value.normalized_result)
    .game_drafts[0]!;
}
function resolve(raw: unknown, reference: string): unknown {
  return reference
    .slice(1)
    .split("/")
    .reduce<unknown>((current, token) => {
      if (current === null || typeof current !== "object")
        throw new Error(`Invalid original proof ${reference}`);
      const result = Reflect.get(
        current,
        token.replaceAll("~1", "/").replaceAll("~0", "~"),
      );
      expect(result, reference).not.toBeUndefined();
      return result;
    }, raw);
}
function assertSide(
  report: CartridgeGameplayComparisonReport,
  scenario: Scenario,
  side: "left" | "right",
  held: boolean,
) {
  const row = report.game_drafts![0]!,
    draft = row[side].draft,
    contrast = row.rule_contrasts![0]![side]!,
    name = side === "left" ? "Left" : "Right",
    other = side === "left" ? "Right" : "Left",
    update = at(
      scenario,
      held
        ? scenario.fixture.addresses.held_update
        : scenario.fixture.addresses.released_update,
    ),
    threshold = at(
      scenario,
      held
        ? scenario.fixture.addresses.held_threshold
        : scenario.fixture.addresses.released_threshold,
    ),
    summaries = contrast.rule_summary_indices.map(
      (index) => draft.rule_summaries[index]!,
    );
  expect(row[side].source_evidence_id).toBe(scenario.parent.evidence_id);
  expect(contrast).toMatchObject({ condition_ref: ref(6), point_id: point(6) });
  expect(summaries.length).toBeGreaterThan(0);
  expect(summaries.every((summary) => summary.condition_ref === ref(6))).toBe(
    true,
  );
  expect(
    summaries.some((summary) =>
      summary.state_changes.some((part) =>
        part.source_refs.includes(`${ref(update.index)}/writes/1`),
      ),
    ),
  ).toBe(true);
  const changes = summaries
    .flatMap((summary) => summary.state_changes)
    .map((part) => part.text)
    .join(" ");
  expect(changes).toContain(
    held ? "实际操作前值 $02 → 写入值 $03" : "实际操作前值 $05 → 写入值 $04",
  );
  expect(changes).toContain(`${name}Counter`);
  expect(changes).not.toContain(`${other}Counter`);
  expect(
    summaries.flatMap((summary) => summary.candidate_results),
  ).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["path-candidate"],
      verification: "unverified-meaning",
    }),
  );
  expect(
    summaries
      .flatMap((summary) => summary.candidate_results)
      .flatMap((part) => part.annotation_ids),
  ).not.toContain("threshold-candidate");
  expect(
    draft.rule_summaries.some(
      (summary) =>
        summary.condition_ref === ref(threshold.index) &&
        summary.candidate_results.some((part) =>
          part.annotation_ids.includes("threshold-candidate"),
        ),
    ),
  ).toBe(true);
  const states = contrast.state_summary_indices.map(
    (index) => draft.state_summaries[index]!,
  );
  expect(states).toContainEqual(
    expect.objectContaining({
      space: "nes-ram",
      address: held ? 0x10 : 0x11,
      operation_point_ids: expect.arrayContaining([point(update.index)]),
    }),
  );
  expect(
    states.every((state) =>
      state.related_rules.some((related) =>
        contrast.rule_summary_indices.includes(related.rule_summary_index),
      ),
    ),
  ).toBe(true);
  const tasks = contrast.verification_task_indices.map(
    (index) => draft.verification_tasks[index]!,
  );
  expect(tasks).toContainEqual(
    expect.objectContaining({
      target: expect.objectContaining({
        type: "outcome-meaning",
        annotation_id: "path-candidate",
      }),
      status: "unverified",
    }),
  );
  expect(
    tasks.some(
      (task) =>
        task.target.type === "outcome-meaning" &&
        task.target.annotation_id === "threshold-candidate",
    ),
  ).toBe(false);
  expect(
    tasks.every((task) =>
      task.rule_summary_indices.some((index) =>
        contrast.rule_summary_indices.includes(index),
      ),
    ),
  ).toBe(true);
  for (const summary of summaries)
    for (const part of [
      summary.condition,
      ...summary.inputs_and_guards,
      ...summary.state_changes,
      ...summary.candidate_results,
    ])
      for (const index of part.statement_indices) {
        const statement = draft.statements[index]!;
        expect(statement.source_refs).toEqual(
          expect.arrayContaining(part.source_refs),
        );
        for (const reference of statement.source_refs)
          resolve(scenario.raw, reference);
        if (statement.basis === "caller-interpretation")
          expect(statement.verification).toBe("unverified-meaning");
      }
  expect(draft.meaning_verification).toBe("unverified");
  expect(draft.whole_game_rules_complete).toBe(false);
}
let held: Scenario, released: Scenario;
beforeAll(async () => {
  [held, released] = await Promise.all([source(1), source(0)]);
});

it("connects an original paired input branch to each side's own RAM transition, caller path candidate and verification tasks", () => {
  const selected = game(held, released),
    original = JSON.stringify([held.parent, released.parent]),
    { report, evidence } = compare(held, released, selected),
    row = report.game_drafts![0]!;
  expect(report.assumptions.basis).toBe("controller-buttons-only");
  expect(report.alignment.paired_instruction_count).toBe(7);
  expect(report.alignment.boundary.reason).toBe("continuation-divergence");
  const input = report.paired_events.find((event) => event.ordinal === 4)!;
  expect(
    input.accesses.find((access) => access.left?.cpu_address === 0x4016),
  ).toMatchObject({
    common_known_mask: 1,
    differing_known_mask: 1,
    left: { bits: { known_mask: 1, value: 1 } },
    right: { bits: { known_mask: 1, value: 0 } },
  });
  expect(row.rule_contrasts).toHaveLength(1);
  expect(
    report.paired_events[row.rule_contrasts![0]!.paired_event_index]!.ordinal,
  ).toBe(6);
  expect(row.rule_contrasts![0]!.outcome_comparison).toBe(
    "different-selected-branch",
  );
  expect(held.trace.instructions[7]).toMatchObject({
    mnemonic: "INC",
    address: held.fixture.addresses.held_update,
  });
  expect(released.trace.instructions[7]).toMatchObject({
    mnemonic: "DEC",
    address: released.fixture.addresses.released_update,
  });
  assertSide(report, held, "left", true);
  assertSide(report, released, "right", false);
  expect(row.left.draft).toEqual(canonical(held, selected, "left"));
  expect(row.right.draft).toEqual(canonical(released, selected, "right"));
  expect(evidence.subject).toBeNull();
  expect(report.physical_gameplay_observed).toBe(false);
  expect(report.whole_game_rules_complete).toBe(false);
  expect(JSON.stringify([held.parent, released.parent])).toBe(original);
});

it("retains a changed genuine D0 sample with the same selected branch and identical update instead of inventing an action difference", async () => {
  const [left, right] = await Promise.all([
      source(1, "same-branch"),
      source(0, "same-branch"),
    ]),
    { report } = compare(left, right),
    row = report.game_drafts![0]!;
  expect(report.assumptions.basis).toBe("controller-buttons-only");
  expect(report.alignment.boundary.reason).toBe("both-ended");
  expect(
    report.paired_events.find((event) => event.ordinal === 4)!.accesses[0],
  ).toMatchObject({ differing_known_mask: 1 });
  const inputContrast = row.rule_contrasts!.find(
    (contrast) =>
      report.paired_events[contrast.paired_event_index]!.ordinal === 7,
  )!;
  expect(inputContrast.outcome_comparison).toBe("same-selected-branch");
  for (const side of ["left", "right"] as const) {
    const summaries = inputContrast[side]!.rule_summary_indices.map(
      (index) => row[side].draft.rule_summaries[index]!,
    );
    expect(
      summaries
        .flatMap((summary) => summary.state_changes)
        .map((part) => part.text)
        .join(" "),
    ).toContain("实际操作前值 $02 → 写入值 $03");
  }
  expect(report.suffixes.left.effects).toEqual([]);
  expect(report.suffixes.right.effects).toEqual([]);
});

it("admits only the scoped side of a paired branch while keeping the other side's suffix threshold independent", () => {
  const selected = game(held, released);
  selected.right.entry_point_ids = [point(7)];
  selected.right.controls = [];
  selected.right.outcomes = selected.right.outcomes.filter(
    (outcome) => outcome.id === "threshold-candidate",
  );
  const { report } = compare(held, released, selected),
    row = report.game_drafts![0]!,
    contrast = row.rule_contrasts![0]!;
  expect(contrast.left).not.toBeNull();
  expect(contrast.right).toBeNull();
  expect(contrast.outcome_comparison).toBeNull();
  expect(
    report.paired_events[contrast.paired_event_index]!.branch!
      .outcome_comparison,
  ).toBe("different-selected-branch");
  expect(
    row.right.draft.rule_summaries.every(
      (summary) => summary.condition_ref !== ref(6),
    ),
  ).toBe(true);
  expect(
    row.right.draft.rule_summaries.some((summary) =>
      summary.candidate_results.some((part) =>
        part.annotation_ids.includes("threshold-candidate"),
      ),
    ),
  ).toBe(true);
  expect(row.right.draft.draft_text).not.toContain("RightAction");
});

it("omits rule contrasts for scopes entered after divergence even when both paths later execute the same ROM address", () => {
  const selected = game(held, released);
  for (const [side, scenario] of [
    ["left", held],
    ["right", released],
  ] as const) {
    selected[side].entry_point_ids = [
      point(at(scenario, scenario.fixture.addresses.common_end).index),
    ];
    selected[side].controls = [];
    selected[side].variables = [];
    selected[side].outcomes = [];
  }
  const { report } = compare(held, released, selected),
    row = report.game_drafts![0]!;
  expect(Object.hasOwn(row, "rule_contrasts")).toBe(false);
  expect(row.left.comparison.paired_event_indices).toEqual([]);
  expect(row.right.comparison.paired_event_indices).toEqual([]);
  expect(row.left.comparison.suffix_point_indices.length).toBeGreaterThan(0);
  expect(row.right.comparison.suffix_point_indices.length).toBeGreaterThan(0);
  expect(report.alignment.paired_instruction_count).toBe(7);
  expect(report.alignment.boundary.reason).toBe("continuation-divergence");
  expect(row.draft_text).toContain("不在游戏范围内重新对齐");
});

it("keeps explicit caller branch choices and unknown input separate from unverified per-side path candidates", async () => {
  const [left, right] = await Promise.all([
      source(null, "opposite-branches", false),
      source(null, "opposite-branches", true),
    ]),
    { report } = compare(left, right),
    row = report.game_drafts![0]!,
    contrast = row.rule_contrasts![0]!;
  expect(report.assumptions.basis).toBe("mixed-assumptions");
  expect(contrast.outcome_comparison).toBe("different-selected-branch");
  const branch = report.paired_events[contrast.paired_event_index]!.branch!;
  expect(branch.left!.condition!.outcome_basis).toBe("caller-branch-choice");
  expect(branch.right!.condition!.outcome_basis).toBe("caller-branch-choice");
  expect(row.draft_text).toContain("调用者分支选择");
  assertSide(report, left, "left", true);
  assertSide(report, right, "right", false);
  expect(report.physical_gameplay_observed).toBe(false);
});
