import { beforeAll, expect, it } from "vitest";
import { gameplayComparisonStateFixture } from "./gameplayComparisonStatePredicate.fixture.js";
import { gameplayDraftEffectControls } from "./gameplayDraftEffectControls.js";
import { gameplayStoredResultConditionNarratives } from "./gameplayStoredResultConditionNarratives.js";
import { gameplayComparisonStoredResultNarratives } from "./gameplayComparisonStoredResultNarrative.js";
import { gameplayPlayGuideInputs } from "./gameplayPlayGuideInputs.js";
import { gameplayPlayGuideText } from "./gameplayPlayGuide.js";
import { indexGameplayPlayGuideFacts } from "./gameplayPlayGuideFacts.js";
import { indexGameplayStoredGateOwners } from "./gameplayStoredGateOwners.js";
import { gameplayStoredGateConditionNarrative } from "./gameplayStoredGateConditionNarrative.js";
import { labelIndex } from "./gameplayDraftLabels.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import type {
  GameplayPlayGuideOwnerQuery,
  GameplayPlayGuideQuery,
} from "./gameplayPlayGuideTypes.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import {
  gameplayCallerStatements,
  gameplayCallerEvidenceIndex,
} from "./gameplayCallerStatements.js";

type Sample = Awaited<ReturnType<typeof gameplayComparisonStateFixture>>;
let sample: Sample;
beforeAll(async () => {
  // Original seed and later same-cell result are distinct events. Unknown input/mode
  // gates precede the store; store -> AND -> CMP has a single original history.
  sample = await gameplayComparisonStateFixture([
    0xd8, 0xad, 2, 9, 0x8d, 0, 9, 0xad, 0x18, 0x42, 0x29, 0x80, 0xf0, 0x17,
    0xad, 5, 9, 0x29, 1, 0xf0, 0x10, 0x18, 0xad, 0, 9, 0x69, 1, 0x8d, 0, 9,
    0x29, 15, 0xc9, 2, 0xf0, 1, 0xea, 0x80, 0xfe,
  ]);
});

function context(scope = sample.scope) {
  const packet = sample.clues.comparison_stored_dependencies![0]!,
    effect = sample.clues.state_changes.find(
      (item) => item.point.id === packet.effect_point_id,
    )!,
    rule = sample.rules.find(
      (item) =>
        item.condition.value === true &&
        sample.clues.value_provenance?.conditions?.some(
          (root) =>
            root.point_id === item.branch.id &&
            "comparison_id" in root &&
            root.comparison_id === packet.comparison_id,
        ),
    )!,
    input = sample.clues.input_candidates[0]!,
    mode = sample.clues.memory_accesses.find(
      (access) => access.kind === "read" && access.address === 0x905,
    )!,
    game: GameplayGameInput = {
      id: "gate",
      title: "Caller gate connection",
      entry_point_ids: [sample.source.entries[0]!.point_id!],
      controls: [
        {
          id: "bit",
          access_ref: input.access_ref,
          mask: 0x80,
          button: "CallerGateBit",
          description: "Unverified exact gate mask",
        },
        {
          id: "whole",
          access_ref: input.access_ref,
          mask: null,
          button: "CallerWholeOnly",
          description: "Unverified whole-byte meaning",
        },
      ],
      variables: [
        {
          id: "mode",
          space: "snes-wram",
          address: 0x905,
          label: "CallerMode",
          description: "Unverified game mode",
          at_point_ids: [mode.point_id],
        },
        {
          id: "stored",
          space: "snes-wram",
          address: 0x900,
          label: "CallerStoredResult",
          description: "Unverified stored result",
          at_point_ids: [effect.point.id],
        },
      ],
      outcomes: [
        {
          id: "candidate",
          edge_ref: rule.edge_ref,
          kind: "progression",
          description: "Caller threshold candidate",
        },
      ],
      objective: null,
    },
    labels = labelIndex(game, new Map()),
    caller = gameplayCallerStatements(
      game,
      gameplayCallerEvidenceIndex(sample.clues),
    ),
    index = indexGameplayPlayGuideFacts({ ...sample.guide, scope, labels }),
    controlled = gameplayDraftEffectControls({
      clues: sample.clues,
      summaries: sample.guide.owners.map((owner) => ({
        ...owner,
        inputs_and_guards: [...owner.inputs_and_guards],
        state_changes: [...owner.state_changes],
        candidate_results: [...owner.candidate_results],
        context_rules: [...owner.context_rules],
        input_uses: [...owner.input_uses],
        state_uses: [...owner.state_uses],
        ...(owner.effect_controls === undefined
          ? {}
          : { effect_controls: [...owner.effect_controls] }),
      })),
      scope,
      accesses: index.accesses,
      labels,
      game,
      outcome_supports: caller.outcome_supports,
    }),
    guide: GameplayPlayGuideQuery = {
      ...sample.guide,
      scope,
      labels,
      game,
      owners: controlled.summaries,
      statements: [
        ...sample.guide.statements,
        ...caller.statements,
        ...controlled.statements,
      ],
    },
    appended = gameplayStoredResultConditionNarratives({
      ...guide,
      outcome_supports: caller.outcome_supports,
    });
  guide.owners = [...guide.owners, ...appended.summaries];
  guide.statements = [...guide.statements, ...appended.statements];
  const views = guide.owners.map((owner, position) => {
      const query: GameplayPlayGuideOwnerQuery = {
        owner,
        index,
        scope,
        labels,
        control_target_frontiers: guide.clues.control_target_frontiers,
      };
      return {
        query,
        position,
        controls: gameplayPlayGuideInputs(query).scoped_controls,
      };
    }),
    gates = indexGameplayStoredGateOwners(views),
    current = views.find(
      (view) =>
        view.query.owner.relation === "condition" &&
        view.query.owner.condition_ref === rule.edge_ref,
    )!.query;
  return { guide, views, gates, current, effect, rule };
}

it("connects real independent input/mode gate views to the same stored condition without changing membership or the original row text", () => {
  const originalOwners = structuredClone(sample.guide.owners);
  const { guide, gates, current, effect } = context(),
    source = structuredClone(sample.source),
    before = guide.owners.map((owner) => structuredClone(owner.state_changes)),
    oldRows = gameplayComparisonStoredResultNarratives(current),
    rows = gameplayComparisonStoredResultNarratives(current, gates),
    newRows = rows.filter((row) => row.text.startsWith("已存结果门控关联："));
  expect(gates.get(effect)).toHaveLength(2);
  expect(
    gates
      .get(effect)!
      .some((gate) =>
        gate.views.some((view) => view.owner.state_changes.length === 0),
      ),
  ).toBe(true);
  expect(newRows).toHaveLength(1);
  expect(
    rows.filter((row) => !row.text.startsWith("已存结果门控关联：")),
  ).toEqual(oldRows);
  const text = newRows[0]!.text;
  expect(text).toContain("CallerGateBit");
  expect(text).toContain("CallerMode");
  expect(text).not.toContain("CallerWholeOnly");
  expect(text).toContain("$80");
  expect(text).toContain("仍可能受后续条件限制");
  expect(text).toContain(
    "不表示这些门控同时必要或保证执行，也不证明按键的充分或必要作用",
  );
  expect(text).toContain("AND #0 的结构性消费也不证明输入影响");
  expect(text).not.toContain("pack16");
  for (const gate of gates.get(effect)!) {
    for (const view of gate.views)
      expect(text).toContain(`见关联视图 ${view.position + 1} /`);
    for (const ref of gate.control.packet.source_refs)
      expect(newRows[0]!.source_refs).toContain(ref);
  }
  const expressionPosition = rows.findIndex((row) =>
    row.text.startsWith("已存结果条件："),
  );
  expect(rows[expressionPosition + 1]).toBe(newRows[0]);
  const full = gameplayPlayGuideText(guide);
  expect(full).toContain("已存结果门控关联：");
  expect(full).toContain("CallerStoredResult");
  expect(full).toContain("输入来源：未知：尚无原输入来源");
  expect(guide.owners.map((owner) => owner.state_changes)).toEqual(before);
  expect(sample.guide.owners).toEqual(originalOwners);
  expect(sample.source).toEqual(source);
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
});

it("does not borrow a gate from an equal-address earlier event or repeat one already shown by the current owner", () => {
  const { gates, current, effect, views } = context(),
    seed = sample.clues.state_changes.find(
      (item) =>
        item.point.id !== effect.point.id &&
        item.writes.some((write) => write.address === 0x900),
    )!;
  expect(seed).toBeDefined();
  expect(gameplayStoredGateConditionNarrative(seed, current, gates)).toBeNull();
  expect(
    gameplayStoredGateConditionNarrative({ ...effect }, current, gates),
  ).toBeNull();
  const gate = gates.get(effect)![0]!,
    own = views.find((view) => view.query.owner === gate.views[0]!.owner)!,
    justOne = new Map([[effect, [gate]]]);
  expect(
    gameplayStoredGateConditionNarrative(effect, own.query, justOne),
  ).toBeNull();
  expect(own.query.owner.effect_controls).toContain(gate.control.packet);
  expect(current.index.effects.get(gameplayEffectId(effect.point.id))).toBe(
    effect,
  );
});

it("retains the stored condition but omits the cross-view connection when original guard scope is excluded", () => {
  const { gates, current } = context(),
    scope = new Set(sample.scope);
  for (const entries of gates.values())
    for (const entry of entries) scope.delete(entry.control.guard.branch.id);
  const late = context(scope),
    rows = gameplayComparisonStoredResultNarratives(late.current, late.gates);
  expect(rows.some((row) => row.text.startsWith("已存结果条件："))).toBe(true);
  expect(rows.some((row) => row.text.startsWith("已存结果门控关联："))).toBe(
    false,
  );
  expect(late.current.owner.state_changes).toEqual(current.owner.state_changes);
  expect(
    gameplayStoredGateConditionNarrative(late.effect, late.current, late.gates),
  ).toBeNull();
});

it("preflights labels-only text and proof expansion without altering source owners or their gate certificates", () => {
  const { gates, current, effect } = context(),
    source = structuredClone(sample.source),
    members = current.owner.state_changes,
    certificates = gates.get(effect),
    refused = new Error("stored gate view refused");
  for (const phase of ["draft-stored-gate-text", "draft-stored-gate-proof"]) {
    const allocation: GameplayAllocation = {
      reserve(_bytes, at) {
        if (at === phase) throw refused;
      },
    };
    expect(() =>
      gameplayStoredGateConditionNarrative(
        effect,
        {
          ...current,
          allocation: undefined,
          labels: { ...current.labels, allocation },
        },
        gates,
      ),
    ).toThrow(refused);
  }
  expect(current.owner.state_changes).toBe(members);
  expect(gates.get(effect)).toBe(certificates);
  expect(sample.source).toEqual(source);
});
