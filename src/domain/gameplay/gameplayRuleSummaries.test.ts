import { expect, it } from "vitest";
import {
  cartridgeGameplayReportSchema,
  type GameplaySource,
} from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import type {
  GameplayDraft,
  GameplayGameInput,
  GameplayRuleSummary,
} from "./gameplayExplanation.js";
import { gameplayUpdateChainFixture } from "./gameplayUpdateChain.fixture.js";
import { snesGameplayInputPairFixture } from "./snesGameplayInputPair.fixture.js";

const evidence = `ev_${"d".repeat(64)}`;
function project(source: GameplaySource, games?: GameplayGameInput[]) {
  return cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(source, evidence, games),
  );
}
function game(entry: string, id = "selected"): GameplayGameInput {
  return {
    id,
    title: `Caller ${id}`,
    entry_point_ids: [entry],
    objective: null,
    controls: [],
    variables: [],
    outcomes: [],
  };
}
function summary(
  draft: GameplayDraft,
  condition: string,
  relation: GameplayRuleSummary["relation"],
) {
  const matches = draft.rule_summaries.filter(
    (summary) =>
      summary.condition_ref === condition && summary.relation === relation,
  );
  expect(matches).toHaveLength(1);
  return matches[0]!;
}
function references(raw: unknown, refs: readonly string[]) {
  for (const ref of refs) {
    const value = ref
      .slice(1)
      .split("/")
      .reduce<unknown>((parent, part) => {
        const key = part.replace(/~1/gu, "/").replace(/~0/gu, "~");
        return parent !== null &&
          typeof parent === "object" &&
          Object.hasOwn(parent, key)
          ? (parent as Record<string, unknown>)[key]
          : undefined;
      }, raw);
    expect(value, ref).not.toBeUndefined();
  }
}
function parts(summary: GameplayRuleSummary) {
  return [
    ...summary.inputs_and_guards,
    ...summary.state_changes,
    summary.condition,
    ...summary.candidate_results,
  ];
}

it("connects actual SFC two-read inputs, the guarded INC and a threshold into separately qualified rule parts", async () => {
  const fixture = await snesGameplayInputPairFixture("press"),
    initial = project(fixture.source),
    guard = initial.conditional_rules.find(
      (rule) =>
        rule.branch.address === fixture.input_branch &&
        rule.admission === "followed" &&
        rule.effects.some(
          (effect) => effect.point.address === fixture.increment,
        ),
    )!,
    threshold = initial.conditional_rules.find(
      (rule) =>
        rule.branch.address === fixture.threshold_branch &&
        rule.admission === "followed" &&
        rule.effects.some(
          (effect) => effect.point.address === fixture.outcome_write,
        ),
    )!,
    increment = initial.state_changes.find(
      (change) => change.point.address === fixture.increment,
    )!,
    resultWrite = initial.memory_accesses.find(
      (access) =>
        access.kind === "write" &&
        initial.points.find((point) => point.id === access.point_id)
          ?.address === fixture.result_write,
    )!,
    inputRefs = initial.input_pair_links
      .filter((link) => link.write_ref === resultWrite.source_ref)
      .flatMap((link) => [link.earlier_input_ref, link.later_input_ref]),
    plain = summary(
      initial.game_drafts[0]!,
      threshold.edge_ref,
      "state-update-chain",
    );
  expect(threshold.condition.predicate).toMatchObject({
    kind: "comparison",
    operator: "eq",
    operand: { value: 1 },
  });
  expect(plain.qualification).toBe("local-path-last-writer");
  expect(plain.inputs_and_guards.flatMap((part) => part.source_refs)).toEqual(
    expect.arrayContaining([...inputRefs, guard.edge_ref]),
  );
  expect(plain.inputs_and_guards.map((part) => part.text).join(" ")).toContain(
    "0→1",
  );
  expect(plain.state_changes.flatMap((part) => part.source_refs)).toEqual(
    expect.arrayContaining(increment.writes.map((write) => write.source_ref)),
  );
  expect(plain.state_changes.map((part) => part.text).join(" ")).toContain(
    "递增",
  );
  expect(plain.condition.source_refs).toContain(threshold.edge_ref);
  expect(plain.candidate_results).toEqual([]);
  expect(
    initial.game_drafts[0]!.rule_summaries.flatMap(
      (summary) => summary.candidate_results,
    ),
  ).toEqual([]);
  const direct = summary(
    initial.game_drafts[0]!,
    guard.edge_ref,
    "memory-flow",
  );
  expect(direct.qualification).toBe("local-path-last-writer");
  expect(direct.state_changes.flatMap((part) => part.source_refs)).toContain(
    resultWrite.source_ref,
  );
  expect(direct.inputs_and_guards.flatMap((part) => part.source_refs)).toEqual(
    expect.arrayContaining(inputRefs),
  );
  expect(direct.inputs_and_guards.map((part) => part.text).join(" ")).toContain(
    "0→1",
  );
  const selected = game(fixture.source.entries[0]!.point_id!);
  selected.outcomes.push({
    id: "candidate-win",
    kind: "win",
    edge_ref: threshold.edge_ref,
    description: "Caller proposes victory at the counter threshold",
  });
  const report = project(fixture.source, [selected]),
    draft = report.game_drafts[0]!,
    described = summary(draft, threshold.edge_ref, "state-update-chain"),
    machineInputs = described.inputs_and_guards.filter(
      (part) => part.basis !== "hardware-layout-hypothesis",
    ),
    layoutInputs = described.inputs_and_guards.filter(
      (part) => part.basis === "hardware-layout-hypothesis",
    );
  expect(machineInputs.length).toBeGreaterThan(0);
  expect(layoutInputs.length).toBeGreaterThan(0);
  expect(
    machineInputs.every((part) => part.basis === "static-derivation"),
  ).toBe(true);
  expect(
    layoutInputs.every(
      (part) =>
        part.verification === "unverified-meaning" &&
        part.annotation_ids.length === 0,
    ),
  ).toBe(true);
  expect(
    described.state_changes.every((part) => part.basis === "static-derivation"),
  ).toBe(true);
  expect(described.condition.basis).toBe("static-derivation");
  expect(described.candidate_results).toEqual([
    expect.objectContaining({
      basis: "caller-interpretation",
      verification: "unverified-meaning",
      annotation_ids: ["candidate-win"],
    }),
  ]);
  expect(described.candidate_results[0]!.text).toContain("候选胜利");
  const condition = summary(draft, threshold.edge_ref, "condition");
  expect(condition.qualification).toBeNull();
  expect(
    condition.state_changes.flatMap((part) => part.source_refs),
  ).not.toEqual(
    expect.arrayContaining(increment.writes.map((write) => write.source_ref)),
  );
  for (const card of draft.rule_summaries) {
    references(
      fixture.raw,
      parts(card).flatMap((part) => part.source_refs),
    );
    for (const part of parts(card))
      for (const index of part.statement_indices)
        expect(draft.statements[index]).toBeDefined();
    if (card.condition_ref !== threshold.edge_ref)
      expect(card.candidate_results).toEqual([]);
  }
  expect(draft.whole_game_rules_complete).toBe(false);
  expect(draft.meaning_verification).toBe("unverified");
});

it("keeps the NES conditional trace's two actual updates and input lineage without claiming copied or influential result bits", async () => {
  const fixture = await gameplayUpdateChainFixture("nes-two-updates"),
    report = project(fixture.source),
    draft = report.game_drafts[0]!,
    terminal = report.conditional_rules.find(
      (rule) =>
        rule.admission === "followed" &&
        rule.branch.address === fixture.terminal_branch,
    )!,
    card = summary(draft, terminal.edge_ref, "state-update-chain"),
    updates = report.state_changes.filter(
      (change) =>
        change.operation === "increment" || change.operation === "decrement",
    ),
    input = report.input_state_links[0]!;
  expect(updates).toHaveLength(2);
  expect(card.qualification).toBe("conditional-trace-last-writer");
  expect(card.inputs_and_guards.flatMap((part) => part.source_refs)).toContain(
    input.input_ref,
  );
  expect(card.state_changes.flatMap((part) => part.source_refs)).toEqual(
    expect.arrayContaining(
      updates.flatMap((change) =>
        change.writes.map((write) => write.source_ref),
      ),
    ),
  );
  expect(card.state_changes.map((part) => part.text).join(" ")).toContain(
    "递增",
  );
  expect(card.state_changes.map((part) => part.text).join(" ")).toContain(
    "递减",
  );
  expect(card.boundaries.join(" ")).toMatch(/贡献|影响/u);
  expect(card.candidate_results).toEqual([]);
  for (const part of parts(card)) references(fixture.raw, part.source_refs);
  expect(draft.draft_text).toContain("关联记录");
  expect(draft.draft_text).toContain("不代表完整执行顺序");
});

it("does not borrow cards, controls or candidate wins from independent real SFC roots", async () => {
  const fixture = await snesGameplayInputPairFixture("public"),
    initial = project(fixture.source),
    games = fixture.profiles.map((profile, index) => {
      const entry = fixture.source.nodes.find(
          (node) => node.point.address === profile.root,
        )!,
        selected = game(entry.point.id, `game-${index}`),
        outcome = initial.conditional_rules.find(
          (rule) =>
            rule.branch.address === profile.threshold_branch &&
            rule.admission === "followed" &&
            rule.effects.some(
              (effect) => effect.point.address === profile.outcome_write,
            ),
        )!;
      if (index === 0)
        selected.outcomes.push({
          id: "first-game-win",
          kind: "win",
          edge_ref: outcome.edge_ref,
          description: "Caller proposes a win only for the first root",
        });
      return selected;
    }),
    report = project(fixture.source, games);
  expect(report.game_drafts).toHaveLength(3);
  for (const [index, draft] of report.game_drafts.entries()) {
    const profile = fixture.profiles[index]!,
      candidateResults = draft.rule_summaries.flatMap(
        (summary) => summary.candidate_results,
      ),
      foreignInputRefs = report.input_candidates
        .filter((input) => !draft.scope_point_ids.includes(input.point_id))
        .map((input) => input.access_ref);
    expect(draft.game_id).toBe(games[index]!.id);
    expect(draft.rule_summaries.length).toBeGreaterThan(0);
    expect(draft.scope_point_ids).toContain(games[index]!.entry_point_ids[0]);
    for (const card of draft.rule_summaries) {
      const condition = report.conditional_rules.find(
        (rule) => rule.edge_ref === card.condition_ref,
      )!;
      expect(draft.scope_point_ids).toContain(condition.branch.id);
      expect(condition.branch.address).toBeGreaterThanOrEqual(profile.root);
      expect(condition.branch.address).toBeLessThan(profile.root + 0x100);
      for (const part of parts(card)) {
        references(fixture.raw, part.source_refs);
        expect(
          part.source_refs.some((ref) => foreignInputRefs.includes(ref)),
        ).toBe(false);
      }
    }
    if (index === 0) {
      expect(candidateResults.length).toBeGreaterThan(0);
      expect(
        candidateResults.every((part) =>
          part.annotation_ids.includes("first-game-win"),
        ),
      ).toBe(true);
    } else {
      expect(candidateResults).toEqual([]);
      expect(
        parts(draft.rule_summaries[0]!).flatMap((part) => part.annotation_ids),
      ).not.toContain("first-game-win");
    }
  }
});

it("retains a disjoint stack transit's actual input and update in the threshold card without inventing a result", async () => {
  const fixture = await gameplayUpdateChainFixture("sfc-stack-transit"),
    report = project(fixture.source),
    input = report.input_state_links[0]!;
  for (const rule of report.conditional_rules.filter(
    (rule) =>
      rule.branch.address === fixture.terminal_branch &&
      rule.admission === "followed",
  )) {
    const card = summary(
      report.game_drafts[0]!,
      rule.edge_ref,
      "state-update-chain",
    );
    expect(card.inputs_and_guards.flatMap((part) => part.source_refs)).toEqual(
      expect.arrayContaining([input.input_ref, input.write_ref]),
    );
    expect(card.state_changes.map((part) => part.text).join(" ")).toContain(
      "递增",
    );
    expect(card.candidate_results).toEqual([]);
    references(
      fixture.raw,
      parts(card).flatMap((part) => part.source_refs),
    );
  }
});

it("retains latest-writer and join boundaries in real SFC summaries instead of reconnecting stale input provenance", async () => {
  for (const kind of ["sfc-overwrite", "sfc-conflicting-join"] as const) {
    const fixture = await gameplayUpdateChainFixture(kind),
      report = project(fixture.source),
      terminal = report.conditional_rules.filter(
        (rule) =>
          rule.admission === "followed" &&
          rule.branch.address === fixture.terminal_branch,
      ),
      input = report.input_state_links[0]!,
      draft = report.game_drafts[0]!;
    expect(terminal.length).toBeGreaterThan(0);
    for (const rule of terminal) {
      const card = summary(draft, rule.edge_ref, "state-update-chain");
      expect(
        card.inputs_and_guards.flatMap((part) => part.source_refs),
      ).not.toContain(input.input_ref);
      expect(
        card.inputs_and_guards.flatMap((part) => part.source_refs),
      ).not.toContain(input.write_ref);
      expect(card.candidate_results).toEqual([]);
      expect(card.qualification).toBe("local-path-last-writer");
      if (kind === "sfc-overwrite")
        expect(
          card.state_changes.flatMap((part) => part.source_refs),
        ).toContain("/discovery/ram_writes/2");
      else
        expect(card.boundaries.join(" ")).toContain("缺少实际写入到读取的证明");
      references(
        fixture.raw,
        parts(card).flatMap((part) => part.source_refs),
      );
    }
  }
});
