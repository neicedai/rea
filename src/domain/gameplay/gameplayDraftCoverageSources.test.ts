import { expect, it } from "vitest";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { GameplayCausalIndex } from "./gameplayCausalSlice.js";
import { gameplayUpdateChainFixture } from "./gameplayUpdateChain.fixture.js";
import { nesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { snesGameplayFixtureBytes } from "./snesGameplay.fixture.js";
import { snesDraftCoverageFixture } from "./gameplayDraftCoverage.fixture.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";

const evidence = `ev_${"a".repeat(64)}`;
const game = (entry: string): GameplayGameInput => ({
  id: "selected",
  title: "Selected literal root",
  entry_point_ids: [entry],
  controls: [],
  variables: [],
  outcomes: [],
  objective: null,
});

it("recognizes a proved scoped input/store/RMW/actual-condition-read chain while keeping bit influence unknown", async () => {
  const fixture = await gameplayUpdateChainFixture("sfc-two-updates"),
    report = projectCartridgeGameplay(fixture.source, evidence),
    rule = report.conditional_rules.find(
      (candidate) =>
        candidate.admission === "followed" &&
        candidate.branch.address === fixture.terminal_branch,
    )!,
    draft = report.game_drafts[0]!,
    slice = new GameplayCausalIndex(report).slice(
      rule,
      new Set(draft.scope_point_ids),
    );
  expect(rule).toBeDefined();
  expect(rule.condition.subjects.length).toBeGreaterThan(0);
  expect(
    rule.condition.subjects.every(
      (subject) => subject.kind === "state-variable",
    ),
  ).toBe(true);
  expect(slice.has_update).toBe(true);
  expect(slice.cyclic).toBe(false);
  expect(slice.inputs).toHaveLength(1);
  expect(slice.terminal_flows).toHaveLength(1);
  expect(slice.inputs[0]!.write_ref).toBe(
    fixture.source.input_state_links![0]!.write_ref,
  );
  expect(draft.unresolved_questions.join(" ")).not.toContain(
    "尚未证明输入读取",
  );
  expect(draft.unresolved_questions.join(" ")).toContain("具体位贡献");
});

async function separateRootGap(kind: "frontier" | "pending") {
  const { bytes } = snesGameplayFixtureBytes("threshold");
  // The selected root stops normally. Only the independent root has unknown dispatch.
  bytes.set([0xdb], 512);
  bytes.set([0x6c, 0, 9], 512 + 0x100);
  return snesDraftCoverageFixture(
    bytes,
    [0x808000, 0x808100],
    kind === "pending" ? 1 : 128,
  );
}

it("keeps foreign root frontiers and pending work outside a completed independent game scope", async () => {
  for (const kind of ["frontier", "pending"] as const) {
    const { raw, source } = await separateRootGap(kind);
    if (raw.discovery.status !== "derived")
      throw new Error("Expected derived graph");
    const entry = source.entries[0]!.point_id!,
      report = projectCartridgeGameplay(source, evidence, [game(entry)]),
      draft = report.game_drafts[0]!,
      scope = new Set(draft.scope_point_ids),
      ownerIndexes =
        kind === "frontier"
          ? raw.discovery.frontiers.map((frontier) => frontier.state_index)
          : raw.discovery.states
              .filter((state) => state.status === "pending")
              .map((state) => state.index);
    expect(ownerIndexes.length).toBeGreaterThan(0);
    expect(
      ownerIndexes.every((index) => !scope.has(`snes-state:${index}`)),
    ).toBe(true);
    expect(
      source.transfers.filter(
        (edge) => scope.has(edge.from) && edge.admission === "unresolved",
      ),
    ).toEqual([]);
    expect(draft.coverage).toEqual({
      source_status: "derived",
      frontier_refs: [],
      pending_refs: [],
      unresolved_transfer_refs: [],
      unassigned_frontier_refs: [],
      unassigned_pending_refs: [],
    });
    expect(
      [...source.frontier_refs, ...source.pending_refs].length,
    ).toBeGreaterThan(0);
  }
});

it("keeps missing machine evidence explicit when the caller supplies only an objective", async () => {
  const { source } = await nesStateChangeFixture([0x02], "trace"),
    empty = projectCartridgeGameplay(source, evidence),
    selected = game(source.nodes[0]!.point.id);
  selected.objective = {
    text: "Caller supplied a candidate goal without machine rules",
    source_refs: [source.nodes[0]!.point.analysis_ref],
  };
  const described = projectCartridgeGameplay(source, evidence, [selected]),
    draft = described.game_drafts[0]!;
  expect(source.nodes.every((node) => node.point.kind !== "instruction")).toBe(
    true,
  );
  for (const report of [empty, described]) {
    expect(report.conditional_rules).toEqual([]);
    expect(report.state_changes).toEqual([]);
    expect(report.input_candidates).toEqual([]);
  }
  expect(empty.game_drafts[0]!.statements).toEqual([]);
  expect(empty.game_drafts[0]!.unresolved_questions.join(" ")).toContain(
    "独立机器线索",
  );
  expect(draft.statements).toHaveLength(1);
  expect(draft.statements[0]!.basis).toBe("caller-interpretation");
  expect(draft.statements[0]!.verification).toBe("unverified-meaning");
  expect(draft.unresolved_questions.join(" ")).toContain("独立机器线索");
  expect(draft.unresolved_questions.join(" ")).toContain(
    "验证调用者给出的目标解释",
  );
  expect(
    draft.sections.find((section) => section.topic === "objective")!
      .statement_indices,
  ).toEqual([0]);
});
