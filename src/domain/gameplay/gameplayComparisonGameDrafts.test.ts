import { beforeAll, expect, it } from "vitest";
import { createEvidence } from "../evidence.js";
import { traceNesCodeInputSchema } from "../nesCodeTrace.js";
import { projectCartridgeGameplayClues } from "./cartridgeGameplayProjection.js";
import { buildGameplayDrafts } from "./gameplayDrafts.js";
import {
  cartridgeGameplayComparisonReportSchema,
  type CartridgeGameplayComparisonReport,
  type GameplayComparisonScenario,
} from "./gameplayComparison.js";
import {
  gameplayComparisonGameInputSchema,
  gameplayComparisonSideGames,
  type GameplayComparisonGameInput,
} from "./gameplayComparisonGames.js";
import { projectCartridgeGameplayComparison } from "./gameplayComparisonProjection.js";
import { nesGameplayInputPairFixture } from "./nesGameplayInputPair.fixture.js";

let left: GameplayComparisonScenario,
  right: GameplayComparisonScenario,
  original: CartridgeGameplayComparisonReport;

async function scenario(later: 0 | 1): Promise<GameplayComparisonScenario> {
  const fixture = await nesGameplayInputPairFixture("press", {
      earlier: 0,
      later,
    }),
    report = fixture.raw,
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
function game(): GameplayComparisonGameInput {
  return {
    id: "caller-pair",
    title: "调用者指定的玩法范围",
    left: {
      entry_point_ids: [left.source.nodes[0]!.point.id],
      controls: [],
      variables: [],
      outcomes: [],
      objective: null,
    },
    right: {
      entry_point_ids: [right.source.nodes[0]!.point.id],
      controls: [],
      variables: [],
      outcomes: [],
      objective: null,
    },
  };
}
beforeAll(async () => {
  [left, right] = await Promise.all([scenario(1), scenario(0)]);
  original = projectCartridgeGameplayComparison({
    left,
    right,
    games: [game()],
  });
  cartridgeGameplayComparisonReportSchema.parse(original);
});

it("keeps pair identity outside strict side inputs and preserves each side's original annotations", () => {
  const selected = game();
  selected.left.objective = {
    text: "左侧调用者目标",
    source_refs: ["/code_trace/stop"],
  };
  selected.right.objective = {
    text: "右侧调用者目标",
    source_refs: ["/code_trace/stop"],
  };
  expect(gameplayComparisonGameInputSchema.parse(selected)).toEqual(selected);
  for (const side of ["left", "right"] as const) {
    const mapped = gameplayComparisonSideGames([selected], side)[0]!;
    expect(mapped).toEqual({
      ...selected[side],
      id: selected.id,
      title: selected.title,
    });
    expect(mapped.objective).toBe(selected[side].objective);
  }
  for (const extra of [
    { ...selected, left: { ...selected.left, id: "hidden-side-id" } },
    { ...selected, right: { ...selected.right, title: "hidden title" } },
    { ...selected, execute: { tool: "trace_nes_code" } },
  ])
    expect(gameplayComparisonGameInputSchema.safeParse(extra).success).toBe(
      false,
    );
});

it("rejects swapped source ownership, duplicate or foreign navigation and mismatched canonical identity", () => {
  const mutations: ((report: CartridgeGameplayComparisonReport) => void)[] = [
    (report) => {
      report.game_drafts![0]!.left.source_evidence_id =
        right.parent.evidence_id;
    },
    (report) => {
      report.game_drafts![0]!.left.comparison.paired_event_indices.push(0);
    },
    (report) => {
      report.game_drafts![0]!.right.comparison.paired_event_indices.push(
        report.paired_events.length,
      );
    },
    (report) => {
      report.game_drafts![0]!.right.comparison.suffix_effect_indices.push(0);
    },
    (report) => {
      report.game_drafts![0]!.left.comparison.suffix_effect_indices = [];
    },
    (report) => {
      report.game_drafts![0]!.left.draft.title = "another caller title";
    },
    (report) => {
      report.game_drafts!.push(structuredClone(report.game_drafts![0]!));
    },
  ];
  expect(
    original.game_drafts![0]!.left.comparison.paired_event_indices,
  ).toContain(0);
  expect(
    original.game_drafts![0]!.left.comparison.suffix_effect_indices.length,
  ).toBeGreaterThan(0);
  expect(original.suffixes.right.effects).toEqual([]);
  for (const mutate of mutations) {
    const invalid = structuredClone(original);
    mutate(invalid);
    expect(
      cartridgeGameplayComparisonReportSchema.safeParse(invalid).success,
    ).toBe(false);
  }
});

it("admits each canonical native draft index before growth for every original draft caller", () => {
  const clues = projectCartridgeGameplayClues(left.source),
    reached: string[] = [],
    failure = new Error("native draft capacity");
  expect(() =>
    buildGameplayDrafts(left.source, clues, undefined, {
      reserve(_bytes, phase) {
        reached.push(phase);
        throw failure;
      },
    }),
  ).toThrow(failure);
  expect(reached).toEqual(["draft-native-indices"]);
});

it("skips extra clue projection when games are absent or empty and projects each selected side only once", () => {
  const counts = new Map<string, number>(),
    allocation = {
      reserve(_bytes: number, phase: string) {
        counts.set(phase, (counts.get(phase) ?? 0) + 1);
      },
    };
  for (const games of [undefined, []]) {
    const report = projectCartridgeGameplayComparison({
      left,
      right,
      games,
      allocation,
    });
    expect(Object.hasOwn(report, "game_drafts")).toBe(games !== undefined);
  }
  expect(counts.has("gameplay-clue-collections")).toBe(false);
  const first = game(),
    second = { ...game(), id: "overlapping-caller-scope" };
  const report = projectCartridgeGameplayComparison({
    left,
    right,
    games: [first, second],
    allocation,
  });
  expect(report.game_drafts).toHaveLength(2);
  expect(counts.get("gameplay-clue-collections")).toBe(2);
  expect(counts.get("draft-native-indices")).toBe(2);
  expect(counts.get("draft-native-scope")).toBe(4);
});

it("cancels at original clue admission before projection growth or a second side", () => {
  let cancelled = false;
  const phases: string[] = [],
    before = structuredClone(left.source),
    failure = new Error("cancelled at clue admission");
  expect(() =>
    projectCartridgeGameplayComparison({
      left,
      right,
      games: [game()],
      allocation: {
        reserve(_bytes, phase) {
          phases.push(phase);
          if (phase === "gameplay-clue-collections") cancelled = true;
        },
      },
      checkCancelled() {
        if (cancelled) throw failure;
      },
    }),
  ).toThrow(failure);
  expect(phases.at(-1)).toBe("gameplay-clue-collections");
  expect(left.source).toEqual(before);
});

it("admits the complete combined explanation before joining both original side drafts", () => {
  const failure = new Error("combined explanation capacity"),
    sizes: number[] = [];
  expect(() =>
    projectCartridgeGameplayComparison({
      left,
      right,
      games: [game()],
      allocation: {
        reserve() {},
        checkString(length, phase) {
          if (phase !== "gameplay-comparison-game-draft-text") return;
          sizes.push(length);
          throw failure;
        },
      },
    }),
  ).toThrow(failure);
  const row = original.game_drafts![0]!;
  expect(sizes).toHaveLength(1);
  expect(sizes[0]).toBeGreaterThan(
    row.left.draft.draft_text.length + row.right.draft.draft_text.length,
  );
});
