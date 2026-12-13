import { expect, it } from "vitest";
import {
  candidateActionEvidence,
  gameplayCandidateActionFixture,
} from "./gameplayCandidateAction.fixture.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import type { GameplayDraft } from "./gameplayExplanation.js";
import type {
  CartridgeGameplayReport,
  GameplayEffect,
} from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { gameplayConditionText } from "./gameplayConditionText.js";
import { GameplayCausalIndex } from "./gameplayCausalSlice.js";

type Sample = Awaited<ReturnType<typeof gameplayCandidateActionFixture>>;
function action(draft: GameplayDraft, position: number): string | null {
  const heading = `线索 · 见关联视图 ${position + 1} /`,
    start = draft.draft_text.indexOf(heading),
    end = draft.draft_text.indexOf("\n输入来源：", start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  const text = draft.draft_text.slice(start, end);
  return text.includes("\n候选动作摘要\n") ? text : null;
}
function event(text: string, effect: GameplayEffect) {
  const marker = `原更新候选 ${effect.point.id}：`,
    start = text.indexOf(marker);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(text.split(marker)).toHaveLength(2);
  const ends = [
    text.indexOf("\n原更新候选 ", start + marker.length),
    text.indexOf("\n同视图判断：", start),
  ].filter((offset) => offset >= 0);
  return text.slice(start, Math.min(...ends));
}
function effectAt(sample: Sample, key: string) {
  const effect = sample.report.state_changes.find(
    (effect) => effect.point.address === sample.addresses[key],
  );
  if (effect === undefined) throw new Error(`Missing original effect ${key}`);
  return effect;
}
function ownedEffects(report: CartridgeGameplayReport, position: number) {
  const effects = new Map(
      report.state_changes.map((effect) => [
        gameplayEffectId(effect.point.id),
        effect,
      ]),
    ),
    result = new Set<GameplayEffect>();
  for (const part of report.game_drafts[0]!.rule_summaries[position]!
    .state_changes)
    for (const id of part.mechanic_node_ids) {
      const effect = effects.get(id);
      if (effect !== undefined) result.add(effect);
    }
  return result;
}
function unchanged(sample: Sample) {
  expect(sample.raw).toEqual(sample.raw_before);
  expect(sample.source).toEqual(sample.source_before);
  const { game_drafts: _plain, ...plain } = sample.plain,
    { game_drafts: _annotated, ...annotated } = sample.report;
  expect(annotated).toEqual(plain);
}

it("reads the actual SFC update/threshold owner without borrowing the INC gate for its seed", async () => {
  const sample = await gameplayCandidateActionFixture(),
    draft = sample.report.game_drafts[0]!,
    update = effectAt(sample, "increment"),
    seed = effectAt(sample, "seed"),
    threshold = sample.report.conditional_rules.find(
      (rule) =>
        rule.branch.address === sample.addresses.threshold &&
        rule.outcome === "branch-not-taken",
    )!,
    position = draft.rule_summaries.findIndex(
      (owner) =>
        owner.condition_ref === threshold.edge_ref &&
        owner.relation === "state-update-chain",
    );
  expect(position).toBeGreaterThanOrEqual(0);
  const owner = draft.rule_summaries[position]!;
  expect(
    owner.state_changes.some((part) =>
      part.mechanic_node_ids.includes(gameplayEffectId(update.point.id)),
    ),
  ).toBe(true);
  expect(ownedEffects(sample.report, position).has(seed)).toBe(true);
  const text = action(draft, position)!;
  expect(text).toContain("候选动作摘要");
  expect(text).toContain(`原更新候选 ${update.point.id}：`);
  expect(text).toContain("同视图判断");
  expect(text).toContain("CallerAction");
  expect(text).not.toContain("CallerWholeByte");
  expect(text).toContain("Caller candidate victory");
  expect(text).toContain("待验证");
  expect(text).toContain(gameplayConditionText(threshold.condition));
  const updateText = event(text, update),
    seedText = event(text, seed);
  expect(updateText).toContain("8 位递增");
  expect(updateText).toContain("$01 → $02");
  expect(updateText).toContain("CallerMode");
  expect(seedText).toContain("局部条件：未知");
  expect(seedText).not.toContain("CallerAction");
  expect(seedText).not.toContain("CallerMode");
  expect(seedText).not.toContain("→");
  unchanged(sample);
});

it("keeps cloned same-code writers distinct in their original views", async () => {
  const sample = await gameplayCandidateActionFixture("clones"),
    draft = sample.report.game_drafts[0]!,
    copies = sample.report.state_changes.filter(
      (effect) => effect.point.address === sample.addresses.joined,
    ),
    represented = new Set<string>();
  expect(copies).toHaveLength(2);
  expect(copies[0]!.point.id).not.toBe(copies[1]!.point.id);
  expect(copies[0]!.point.file_offsets).toEqual(copies[1]!.point.file_offsets);
  for (const [position] of draft.rule_summaries.entries()) {
    const owned = ownedEffects(sample.report, position),
      text = action(draft, position);
    for (const copy of copies) {
      if (!owned.has(copy)) {
        expect(text ?? "").not.toContain(`原更新候选 ${copy.point.id}：`);
        continue;
      }
      expect(text).not.toBeNull();
      represented.add(copy.point.id);
      const entry = event(text!, copy);
      expect(entry).toContain("局部条件：未知");
      expect(entry).not.toContain("CallerAction");
    }
  }
  expect(represented).toEqual(new Set(copies.map((effect) => effect.point.id)));
  unchanged(sample);
});

it.each(["unknown", "nes-unknown"] as const)(
  "retains original %s write knowledge in real native summaries",
  async (kind) => {
    const sample = await gameplayCandidateActionFixture(kind),
      draft = sample.report.game_drafts[0]!,
      entries: string[] = [];
    for (const [position] of draft.rule_summaries.entries()) {
      const text = action(draft, position);
      if (text === null) continue;
      for (const effect of ownedEffects(sample.report, position)) {
        if (effect.writes.some((write) => write.value === null))
          entries.push(event(text, effect));
      }
    }
    expect(entries.length).toBeGreaterThan(0);
    for (const text of entries) {
      const update = text.split("\n")[0]!;
      expect(update).toContain("未知 → 未知");
      expect(update).toContain("操作结果写入");
      expect(
        update.match(/操作结果写入|存储写入|物理写入阶段未知/gu),
      ).toHaveLength(1);
    }
    if (kind === "nes-unknown") {
      const rmw = sample.report.state_changes.find((effect) =>
        effect.write_facts.some((fact) => fact.phase === "rmw-dummy"),
      )!;
      expect(rmw.write_facts.map((fact) => fact.phase)).toEqual([
        "rmw-dummy",
        "rmw-result",
      ]);
      expect(
        entries.some((text) => text.startsWith(`原更新候选 ${rmw.point.id}：`)),
      ).toBe(true);
    }
    unchanged(sample);
  },
);

it.each(["pointer", "index"] as const)(
  "keeps %s address selection separate from the terminal data value",
  async (kind) => {
    const sample = await gameplayCandidateActionFixture(kind),
      draft = sample.report.game_drafts[0]!,
      rule = sample.report.conditional_rules.find(
        (rule) =>
          rule.branch.address === sample.addresses.threshold &&
          rule.admission === "followed",
      )!,
      position = draft.rule_summaries.findIndex(
        (owner) =>
          owner.condition_ref === rule.edge_ref &&
          owner.relation === "state-update-chain",
      ),
      slice = new GameplayCausalIndex(sample.report).slice(
        rule,
        new Set(draft.scope_point_ids),
      );
    expect(position).toBeGreaterThanOrEqual(0);
    expect(slice.address_selections.length).toBeGreaterThan(0);
    expect(
      slice.changes.some(
        (effect) => effect.point.address === sample.addresses.update,
      ),
    ).toBe(true);
    const text = action(draft, position)!;
    expect(text).not.toBeNull();
    expect(text).toContain(gameplayConditionText(rule.condition));
    const terminal = text
      .split("\n")
      .find((line) => line.startsWith("同视图判断："))!;
    expect(terminal).not.toContain(
      kind === "pointer" ? "CallerPointerUpdate" : "CallerCounter",
    );
    expect(text).not.toMatch(
      /(?:CallerPointerUpdate|CallerCounter)[^\n]*(?:达到|等于)[^\n]*(?:32769|8001|7)/u,
    );
    if (kind === "pointer") {
      const data = sample.report.memory_accesses.filter(
        (read) =>
          read.point_id === slice.address_selections[0]!.point_id &&
          read.kind === "read" &&
          read.purpose === "data",
      );
      expect(
        data.filter((read) => read.space === "other").map((read) => read.value),
      ).toEqual([1, 128]);
    } else
      expect(rule.condition.predicate).toMatchObject({
        kind: "comparison",
        operand: { value: 7 },
      });
    unchanged(sample);
  },
);

it("does not promote a real load and comparison with no RAM final write into an action", async () => {
  const sample = await gameplayCandidateActionFixture("passive"),
    draft = sample.report.game_drafts[0]!;
  expect(sample.report.state_changes).toEqual([]);
  expect(sample.report.conditional_rules.length).toBeGreaterThan(0);
  expect(draft.draft_text).not.toContain("候选动作摘要");
  expect(draft.draft_text).toContain("选路条件");
  unchanged(sample);
});

it("drops earlier actual-input labels in a late scope without losing the original update", async () => {
  const sample = await gameplayCandidateActionFixture(),
    outer = sample.report.conditional_rules.find(
      (rule) =>
        rule.branch.address === sample.addresses.outer &&
        rule.outcome === "branch-not-taken",
    )!;
  if (sample.game === undefined)
    throw new Error("Missing authored annotations");
  const game = {
      ...sample.game,
      id: "late",
      entry_point_ids: [outer.branch.id],
    },
    report = projectCartridgeGameplay(sample.source, candidateActionEvidence, [
      game,
    ]),
    draft = report.game_drafts[0]!,
    blocks = draft.rule_summaries.flatMap(
      (_owner, position) => action(draft, position) ?? [],
    );
  expect(blocks.length).toBeGreaterThan(0);
  for (const text of blocks) {
    expect(text).not.toContain("CallerAction");
    expect(text).not.toContain("CallerWholeByte");
  }
  expect(blocks.join("\n")).toContain(
    `原更新候选 ${effectAt(sample, "increment").point.id}：`,
  );
  unchanged(sample);
});

it("refuses candidate-action allocation during real projection without mutating source evidence", async () => {
  const sample = await gameplayCandidateActionFixture(),
    stopped = new Error("candidate action capacity refused"),
    phases: string[] = [];
  expect(() =>
    projectCartridgeGameplay(
      sample.source,
      candidateActionEvidence,
      sample.game === undefined ? undefined : [sample.game],
      {
        reserve(_bytes, phase) {
          if (phase !== "draft-candidate-action") return;
          phases.push(phase);
          throw stopped;
        },
      },
    ),
  ).toThrow(stopped);
  expect(phases).toHaveLength(1);
  unchanged(sample);
});
