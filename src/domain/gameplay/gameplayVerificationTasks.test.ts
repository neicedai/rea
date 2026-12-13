import { expect, it } from "vitest";
import {
  cartridgeGameplayReportSchema,
  type GameplaySource,
} from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import type {
  GameplayDraft,
  GameplayGameInput,
} from "./gameplayExplanation.js";
import {
  nesStateChangeFixture,
  snesStateChangeFixture,
} from "./gameplayStateChanges.fixture.js";
import { gameplayUpdateChainFixture } from "./gameplayUpdateChain.fixture.js";
import { snesGameplayInputPairFixture } from "./snesGameplayInputPair.fixture.js";

const evidence = `ev_${"9".repeat(64)}`;
function project(source: GameplaySource, games?: readonly GameplayGameInput[]) {
  return cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(source, evidence, games),
  );
}
function game(entry: string): GameplayGameInput {
  return {
    id: "selected",
    title: "Selected game",
    entry_point_ids: [entry],
    controls: [],
    variables: [],
    outcomes: [],
    objective: null,
  };
}
function namedTask(draft: GameplayDraft, annotation: string) {
  const matches = draft.verification_tasks.filter(
    (task) =>
      "annotation_id" in task.target &&
      task.target.annotation_id === annotation,
  );
  expect(matches).toHaveLength(1);
  return matches[0]!;
}
function evidenceForTasks(draft: GameplayDraft, raw: unknown) {
  for (const task of draft.verification_tasks) {
    expect(task.status).toBe("unverified");
    expect(task.question.length).toBeGreaterThan(0);
    expect(task.suggested_check.length).toBeGreaterThan(0);
    expect(draft.draft_text).toContain(task.question);
    expect(draft.draft_text).toContain(task.suggested_check);
    expect(task.statement_indices.length).toBeGreaterThan(0);
    const support = new Set(
      task.statement_indices.flatMap((index) => {
        expect(draft.statements[index]).toBeDefined();
        return draft.statements[index]!.source_refs;
      }),
    );
    for (const ref of task.source_refs) {
      expect(support.has(ref)).toBe(true);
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
    for (const index of task.rule_summary_indices)
      expect(draft.rule_summaries[index]).toBeDefined();
    for (const index of task.state_summary_indices)
      expect(draft.state_summaries[index]).toBeDefined();
  }
  expect(draft.whole_game_rules_complete).toBe(false);
}
function exactLayoutTasks(draft: GameplayDraft) {
  const tasks = draft.verification_tasks.filter(
    (task) => task.target.type === "controller-layout",
  );
  expect(tasks.length).toBeGreaterThan(0);
  expect(tasks).toHaveLength(
    draft.statements.filter((statement) => statement.input_layout !== undefined)
      .length,
  );
  for (const task of tasks) {
    if (task.target.type !== "controller-layout")
      throw new Error("Expected layout task");
    const index = task.target.statement_index,
      canonical = draft.statements[index]!,
      identity = canonical.input_layout!;
    expect(identity).toBeDefined();
    expect(task.statement_indices).toContain(index);
    expect(canonical).toMatchObject({
      basis: "hardware-layout-hypothesis",
      verification: "unverified-meaning",
      annotation_ids: [],
    });
    for (const rule of task.rule_summary_indices.map(
      (index) => draft.rule_summaries[index]!,
    ))
      expect(
        rule.inputs_and_guards.some(
          (part) =>
            part.statement_indices.includes(index) &&
            part.input_layout?.layout === identity.layout &&
            part.input_layout.access_ref === identity.access_ref &&
            part.input_layout.mask === identity.mask,
        ),
      ).toBe(true);
  }
}

it("gives unannotated real rules exact verification targets backed by their actual numeric transition", async () => {
  const fixture = await snesStateChangeFixture([
      0xa9, 2, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0xc9, 3, 0xd0, 1, 0xdb, 0xdb,
    ]),
    original = structuredClone(fixture.source),
    report = project(fixture.source),
    draft = report.game_drafts[0]!,
    tasks = draft.verification_tasks.filter(
      (task) => task.target.type === "rule-behavior",
    );
  expect(draft.rule_summaries.length).toBeGreaterThan(0);
  expect(tasks).toHaveLength(draft.rule_summaries.length);
  let numeric = 0;
  for (const task of tasks) {
    if (task.target.type !== "rule-behavior")
      throw new Error("Expected rule task");
    expect(task.rule_summary_indices).toEqual([task.target.rule_summary_index]);
    const rule = draft.rule_summaries[task.target.rule_summary_index]!;
    expect(task.source_refs).toContain(rule.condition_ref);
    expect(rule.candidate_results).toEqual([]);
    if (rule.relation === "state-update-chain") {
      const transition = rule.state_changes.find((part) =>
        part.text.includes("实际操作前值 $02 → 写入值 $03"),
      )!;
      expect(transition).toBeDefined();
      expect(task.statement_indices).toEqual(
        expect.arrayContaining(transition.statement_indices),
      );
      expect(
        task.statement_indices
          .map((index) => draft.statements[index]!.text)
          .join("\n"),
      ).toContain("实际操作前值 $02 → 写入值 $03");
      numeric++;
    }
  }
  expect(numeric).toBeGreaterThan(0);
  expect(
    draft.verification_tasks.some((task) => "annotation_id" in task.target),
  ).toBe(false);
  evidenceForTasks(draft, fixture.raw);
  expect(fixture.source).toEqual(original);
});

it("keeps same-cell state labels on their exact points and does not reconnect an overwritten input", async () => {
  const fixture = await gameplayUpdateChainFixture("sfc-overwrite"),
    initial = project(fixture.source),
    old = initial.input_state_links[0]!,
    increment = initial.state_changes.find(
      (change) => change.operation === "increment",
    )!,
    selected = game(fixture.source.entries[0]!.point_id!);
  selected.variables.push(
    {
      id: "old-copy",
      space: "snes-wram",
      address: 0x900,
      label: "Old copy",
      description: "Before the overwrite",
      at_point_ids: [old.write_point_id],
    },
    {
      id: "actual-update",
      space: "snes-wram",
      address: 0x900,
      label: "Current update",
      description: "The actual increment",
      at_point_ids: [increment.point.id],
    },
  );
  selected.controls.push({
    id: "old-control",
    access_ref: old.input_ref,
    mask: 128,
    button: "Old input",
    description: "Overwritten before the update",
  });
  const report = project(fixture.source, [selected]),
    draft = report.game_drafts[0]!,
    oldState = namedTask(draft, "old-copy"),
    currentState = namedTask(draft, "actual-update"),
    oldControl = namedTask(draft, "old-control");
  expect(oldState.target).toMatchObject({
    type: "state-meaning",
    address: 0x900,
    at_point_ids: [old.write_point_id],
  });
  expect(currentState.target).toMatchObject({
    type: "state-meaning",
    address: 0x900,
    at_point_ids: [increment.point.id],
  });
  expect(oldState.rule_summary_indices).toEqual([]);
  expect(currentState.rule_summary_indices.length).toBeGreaterThan(0);
  expect(oldState.state_summary_indices).toEqual(
    currentState.state_summary_indices,
  );
  expect(oldState.state_summary_indices.length).toBeGreaterThan(0);
  for (const index of currentState.rule_summary_indices)
    expect(
      draft.rule_summaries[index]!.state_changes.some((part) =>
        part.mechanic_node_ids.includes(`effect:${increment.point.id}`),
      ),
    ).toBe(true);
  expect(oldControl.rule_summary_indices).toEqual([]);
  expect(oldControl.state_summary_indices).toEqual([]);
  expect(oldControl.source_refs).toContain(old.input_ref);
  expect(report.memory_accesses).toEqual(initial.memory_accesses);
  expect(report.input_candidates).toEqual(initial.input_candidates);
  evidenceForTasks(draft, fixture.raw);
});

it("keeps exact input masks, canonical layouts and a guard's proposed outcome separate from a later target", async () => {
  const fixture = await snesGameplayInputPairFixture("press"),
    initial = project(fixture.source),
    later = initial.input_candidates.find(
      (input) =>
        initial.points.find((point) => point.id === input.point_id)!.address ===
        fixture.later_input,
    )!,
    guard = initial.conditional_rules.find(
      (rule) =>
        rule.branch.address === fixture.input_branch &&
        rule.effects.some(
          (effect) => effect.point.address === fixture.increment,
        ),
    )!,
    threshold = initial.conditional_rules.find(
      (rule) =>
        rule.branch.address === fixture.threshold_branch &&
        rule.effects.some(
          (effect) => effect.point.address === fixture.outcome_write,
        ),
    )!,
    selected = game(fixture.source.entries[0]!.point_id!);
  for (const [id, mask] of [
    ["exact", 128],
    ["different", 64],
    ["whole", null],
  ] as const)
    selected.controls.push({
      id,
      access_ref: later.access_ref,
      mask,
      button: id,
      description: "A separate caller interpretation",
    });
  selected.outcomes.push({
    id: "guard-outcome",
    edge_ref: guard.edge_ref,
    kind: "progression",
    description: "A proposal for the original guard only",
  });
  const report = project(fixture.source, [selected]),
    draft = report.game_drafts[0]!,
    exact = namedTask(draft, "exact"),
    outcome = namedTask(draft, "guard-outcome");
  expect(exact.target).toMatchObject({
    type: "control-meaning",
    access_ref: later.access_ref,
    mask: 128,
  });
  expect(exact.rule_summary_indices.length).toBeGreaterThan(0);
  expect(
    exact.rule_summary_indices.some(
      (index) =>
        draft.rule_summaries[index]!.condition_ref === threshold.edge_ref,
    ),
  ).toBe(true);
  for (const [id, mask] of [
    ["different", 64],
    ["whole", null],
  ] as const) {
    const task = namedTask(draft, id);
    expect(task.target).toMatchObject({ access_ref: later.access_ref, mask });
    expect(task.rule_summary_indices).toEqual([]);
    expect(task.state_summary_indices).toEqual([]);
    expect(
      task.statement_indices.some((index) =>
        draft.statements[index]!.annotation_ids.includes(id),
      ),
    ).toBe(true);
  }
  expect(outcome.target).toMatchObject({
    type: "outcome-meaning",
    edge_ref: guard.edge_ref,
    kind: "progression",
  });
  expect(outcome.rule_summary_indices.length).toBeGreaterThan(0);
  for (const index of outcome.rule_summary_indices)
    expect(draft.rule_summaries[index]!.condition_ref).toBe(guard.edge_ref);
  expect(
    outcome.rule_summary_indices.some(
      (index) =>
        draft.rule_summaries[index]!.condition_ref === threshold.edge_ref,
    ),
  ).toBe(false);
  expect(
    draft.rule_summaries.some(
      (summary) =>
        summary.condition_ref === threshold.edge_ref &&
        summary.inputs_and_guards.some((part) =>
          part.source_refs.includes(guard.edge_ref),
        ),
    ),
  ).toBe(true);
  exactLayoutTasks(draft);
  evidenceForTasks(draft, fixture.raw);
});

it("retains a historical NES input's caller question without assigning it to a later scoped rule", async () => {
  const fixture = await nesStateChangeFixture(
      [0xad, 0x16, 0x40, 0x29, 1, 0xf0, 1, 0xea, 0x85, 2, 0x02],
      "discovery",
    ),
    initial = project(fixture.source),
    rule = initial.conditional_rules.find(
      (rule) =>
        rule.admission === "followed" &&
        rule.condition.subjects.some(
          (subject) => subject.kind === "input-read",
        ),
    )!,
    input = initial.input_candidates[0]!,
    selected = game(rule.branch.id);
  selected.controls.push({
    id: "historical-input",
    access_ref: input.access_ref,
    mask: 1,
    button: "Earlier input",
    description: "Caller label is preserved without a scoped input link",
  });
  const report = project(fixture.source, [selected]),
    draft = report.game_drafts[0]!,
    task = namedTask(draft, "historical-input"),
    cards = draft.rule_summaries.filter(
      (summary) => summary.condition_ref === rule.edge_ref,
    );
  expect(draft.scope_point_ids).toContain(rule.branch.id);
  expect(draft.scope_point_ids).not.toContain(input.point_id);
  expect(task.target).toMatchObject({
    type: "control-meaning",
    access_ref: input.access_ref,
    mask: 1,
  });
  expect(task.rule_summary_indices).toEqual([]);
  expect(task.state_summary_indices).toEqual([]);
  expect(cards.length).toBeGreaterThan(0);
  for (const card of cards) expect(card.inputs_and_guards).toEqual([]);
  expect(
    draft.verification_tasks.some(
      (task) =>
        task.target.type === "rule-behavior" &&
        task.source_refs.includes(input.access_ref),
    ),
  ).toBe(true);
  expect(
    report.conditional_rules.find(
      (candidate) => candidate.edge_ref === rule.edge_ref,
    ),
  ).toEqual(rule);
  evidenceForTasks(draft, fixture.raw);
});

it("preserves a scoped caller state question when its only actual read is historical and no local cell can support a rule link", async () => {
  const fixture = await nesStateChangeFixture(
      [0xa5, 2, 0xf0, 1, 0xea, 0xa9, 1, 0x85, 3, 0x02],
      "discovery",
    ),
    initial = project(fixture.source),
    rule = initial.conditional_rules.find(
      (rule) =>
        rule.admission === "followed" &&
        rule.condition.subjects.some(
          (subject) =>
            subject.kind === "state-variable" &&
            subject.address === 2 &&
            subject.relation === "actual-read",
        ),
    )!,
    subject = rule.condition.subjects.find(
      (subject) =>
        subject.kind === "state-variable" &&
        subject.address === 2 &&
        subject.relation === "actual-read",
    )!,
    read = initial.memory_accesses.find(
      (access) => access.source_ref === subject.access_ref,
    )!,
    selected = game(rule.branch.id);
  selected.variables.push({
    id: "historical-state",
    space: "nes-ram",
    address: 2,
    label: "Earlier state",
    description: "Caller names the condition source at this point",
    at_point_ids: [rule.branch.id],
  });
  const report = project(fixture.source, [selected]),
    draft = report.game_drafts[0]!,
    task = namedTask(draft, "historical-state");
  expect(subject.at_point_id).toBe(rule.branch.id);
  expect(draft.scope_point_ids).toContain(subject.at_point_id);
  expect(draft.scope_point_ids).not.toContain(read.point_id);
  expect(
    draft.state_summaries.some(
      (state) => state.space === "nes-ram" && state.address === 2,
    ),
  ).toBe(false);
  expect(task.target).toMatchObject({
    type: "state-meaning",
    annotation_id: "historical-state",
    space: "nes-ram",
    address: 2,
    at_point_ids: [rule.branch.id],
  });
  expect(task.rule_summary_indices).toEqual([]);
  expect(task.state_summary_indices).toEqual([]);
  expect(task.source_refs).toContain(read.source_ref);
  expect(
    task.statement_indices.some((index) => {
      const statement = draft.statements[index]!;
      return (
        statement.basis === "caller-interpretation" &&
        statement.annotation_ids.includes("historical-state") &&
        statement.mechanic_node_ids.includes("variable:nes-ram:2")
      );
    }),
  ).toBe(true);
  expect(
    report.conditional_rules.find(
      (candidate) => candidate.edge_ref === rule.edge_ref,
    ),
  ).toEqual(rule);
  evidenceForTasks(draft, fixture.raw);
});

it("keeps both caller outcomes on every exact condition, flow and update association through their standalone canonical supports", async () => {
  const fixture = await snesStateChangeFixture([
      0xa9, 2, 0x8d, 0, 9, 0xee, 0, 9, 0xa9, 3, 0x8d, 1, 9, 0xad, 0, 9, 0xcd, 1,
      9, 0xd0, 1, 0xdb, 0xdb,
    ]),
    original = structuredClone(fixture.source),
    initial = project(fixture.source),
    rule = initial.conditional_rules.find(
      (rule) => rule.admission === "followed" && rule.branch.mnemonic === "BNE",
    )!,
    selected = game(fixture.source.entries[0]!.point_id!);
  selected.outcomes.push(
    {
      id: "same-edge-win",
      edge_ref: rule.edge_ref,
      kind: "win",
      description: "Caller proposes a victory at this exact comparison",
    },
    {
      id: "same-edge-progress",
      edge_ref: rule.edge_ref,
      kind: "progression",
      description: "Caller also proposes progression at this exact comparison",
    },
  );
  const report = project(fixture.source, [selected]),
    draft = report.game_drafts[0]!,
    cards = draft.rule_summaries
      .map((summary, index) => ({ summary, index }))
      .filter(({ summary }) => summary.condition_ref === rule.edge_ref);
  expect(new Set(cards.map(({ summary }) => summary.relation))).toEqual(
    new Set(["condition", "memory-flow", "state-update-chain"]),
  );
  for (const [id, kind, topic] of [
    ["same-edge-win", "win", "win-loss"],
    ["same-edge-progress", "progression", "progression"],
  ] as const) {
    const canonical = draft.statements
      .map((statement, index) => ({ statement, index }))
      .filter(
        ({ statement }) =>
          statement.topic === topic &&
          statement.basis === "caller-interpretation" &&
          statement.annotation_ids.length === 1 &&
          statement.annotation_ids[0] === id,
      );
    expect(canonical).toHaveLength(1);
    const support = canonical[0]!;
    expect(support.statement).toMatchObject({
      verification: "unverified-meaning",
      source_refs: expect.arrayContaining([rule.edge_ref]),
    });
    for (const { summary } of cards) {
      const parts = summary.candidate_results.filter((part) =>
        part.annotation_ids.includes(id),
      );
      expect(parts).toHaveLength(1);
      expect(parts[0]).toMatchObject({
        basis: "caller-interpretation",
        verification: "unverified-meaning",
        annotation_ids: [id],
        source_refs: [rule.edge_ref],
        statement_indices: [support.index],
      });
    }
    const task = namedTask(draft, id);
    expect(task.target).toMatchObject({
      type: "outcome-meaning",
      annotation_id: id,
      edge_ref: rule.edge_ref,
      kind,
    });
    expect(task.rule_summary_indices).toEqual(cards.map(({ index }) => index));
    expect(task.statement_indices).toContain(support.index);
    expect(task.source_refs).toEqual(
      expect.arrayContaining(support.statement.source_refs),
    );
    expect(task.source_refs).toContain(rule.edge_ref);
  }
  expect(report.memory_accesses).toEqual(initial.memory_accesses);
  expect(report.conditional_rules).toEqual(initial.conditional_rules);
  expect(fixture.source).toEqual(original);
  evidenceForTasks(draft, fixture.raw);
});
