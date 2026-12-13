import { beforeAll, expect, it } from "vitest";
import { gameplayComparisonStateFixture } from "./gameplayComparisonStatePredicate.fixture.js";
import {
  gameplayComparisonStateTransitionNarratives,
  gameplayComparisonStateTransitionNarrative,
} from "./gameplayComparisonStateTransitionNarrative.js";
import { gameplayCandidateActionText } from "./gameplayCandidateAction.js";
import { indexGameplayPlayGuideFacts } from "./gameplayPlayGuideFacts.js";
import { gameplayComparisonStateTransitions } from "./gameplayComparisonStateTransition.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

type Sample = Awaited<ReturnType<typeof gameplayComparisonStateFixture>>;
function selected(sample: Sample) {
  for (const query of sample.queries) {
    const rows = gameplayComparisonStateTransitionNarratives(query),
      effect = rows.keys().next().value;
    if (effect !== undefined)
      return { query, rows, effect, row: rows.get(effect)![0]! };
  }
  throw new Error("Missing native same-effect condition substitution");
}
let increment: Sample,
  store: Sample,
  swapped: Sample,
  unknown: Sample,
  nonComparison: Sample;
beforeAll(async () => {
  [increment, store, swapped, unknown, nonComparison] = await Promise.all([
    gameplayComparisonStateFixture([
      0xa9, 1, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0xc9, 2, 0xf0, 1, 0xdb, 0xdb,
    ]),
    gameplayComparisonStateFixture([
      0xa9, 2, 0x8d, 0, 9, 0xad, 0, 9, 0xc9, 2, 0xf0, 1, 0xdb, 0xdb,
    ]),
    gameplayComparisonStateFixture(
      [
        0xa9, 0, 0x80, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0xeb, 0xc9, 0x80, 1,
        0xf0, 1, 0xdb, 0xdb,
      ],
      { word: true },
    ),
    gameplayComparisonStateFixture([
      0xad, 0x18, 0x42, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0xc9, 2, 0xf0, 1,
      0xdb, 0xdb,
    ]),
    gameplayComparisonStateFixture([
      0xa9, 1, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0xf0, 1, 0xdb, 0xdb,
    ]),
  ]);
});

it("attaches a computed false-to-true line to its exact original INC and leaves its seed and canonical owner unchanged", () => {
  const { query, rows, effect, row } = selected(increment),
    source = structuredClone(increment.source),
    owner = query.owner.state_changes,
    index = query.index,
    seed = increment.clues.state_changes.find(
      (item) => item.operation === "store",
    )!;
  expect(effect.operation).toBe("increment");
  expect(rows.has(seed)).toBe(false);
  expect(rows.has({ ...effect })).toBe(false);
  expect(row.text).toContain("条件代入：原操作前对应字节代入不满足");
  expect(row.text).toContain("原结果字节代入满足");
  expect(row.text).toContain("按保留比较输入排列代入同一条件");
  expect(row.text).toContain("并非执行前后两次判断");
  for (const write of effect.writes)
    if (effect.write_facts.some((fact) => fact.write_ref === write.source_ref))
      expect(row.source_refs).toContain(write.source_ref);
  const action = gameplayCandidateActionText({
    ...query,
    controls: [],
    candidates: ["原调用者候选仍待验证"],
  })!;
  expect(action.match(/^条件代入：/gmu)).toHaveLength(1);
  expect(action.indexOf("条件代入：")).toBeGreaterThan(
    action.indexOf(`原更新候选 ${effect.point.id}：`),
  );
  expect(action).toContain("尚未逐项确认哪次更新决定该判断");
  expect(action).toContain("原调用者候选仍待验证");
  expect(query.owner.state_changes).toBe(owner);
  expect(query.index).toBe(index);
  expect(increment.source).toEqual(source);
  expect(JSON.stringify(increment.raw)).toBe(increment.rawSnapshot);
});

it("retains the store's missing before value and native unknown bytes without inventing a prior condition outcome", () => {
  const stored = selected(store),
    uncertain = selected(unknown);
  expect(stored.effect.operation).toBe("store");
  expect(stored.row.text).toContain(
    "原操作前对应字节代入未知（存储没有保留目标原前值）",
  );
  expect(stored.row.text).toContain("原结果字节代入满足");
  expect(uncertain.row.text).toContain(
    "原操作前对应字节代入未知（对应原生字节值未知）",
  );
  expect(uncertain.row.text).toContain(
    "原结果字节代入未知（对应原生字节值未知）",
  );
  expect(uncertain.row.text).not.toContain("代入不满足");
  expect(uncertain.row.text).not.toMatch(
    /按键次数|按[一二两三四五六七八九十\d]+次|胜利|必执行/u,
  );
  expect(JSON.stringify(store.raw)).toBe(store.rawSnapshot);
  expect(JSON.stringify(unknown.raw)).toBe(unknown.rawSnapshot);
});

it("describes an actual XBA word permutation by comparison-input bytes rather than naming its whole operation value", () => {
  const { effect, row } = selected(swapped);
  expect(effect.width_bits).toBe(16);
  expect(effect.write_facts.map((fact) => fact.byte_position)).toEqual([1, 0]);
  expect(row.text).toContain("原操作前对应字节代入不满足");
  expect(row.text).toContain("原结果字节代入满足");
  expect(row.text).toContain("按保留比较输入排列");
  expect(row.text).not.toMatch(/32768|32769|384|整字|实际判断/u);
  expect(JSON.stringify(swapped.raw)).toBe(swapped.rawSnapshot);
});

it("requires the scoped original comparison and admits labels-only output capacity before growth without mutating evidence", () => {
  const { query } = selected(increment),
    source = structuredClone(increment.source),
    owner = query.owner.state_changes,
    labels = query.labels,
    comparison = increment.clues.value_provenance!.comparisons![0]!,
    scope = new Set(query.scope);
  scope.delete(comparison.point_id);
  expect(
    gameplayComparisonStateTransitionNarratives({
      ...query,
      scope,
      index: indexGameplayPlayGuideFacts({ ...increment.guide, scope }),
    }).size,
  ).toBe(0);
  expect(nonComparison.queries.length).toBeGreaterThan(0);
  for (const other of nonComparison.queries)
    expect(gameplayComparisonStateTransitionNarratives(other).size).toBe(0);
  const refused = new Error("transition narrative output refused"),
    phases: string[] = [],
    allocation: GameplayAllocation = {
      reserve() {},
      checkString(_length, phase) {
        phases.push(phase);
        if (phase === "draft-comparison-transition-text") throw refused;
      },
    };
  expect(() =>
    gameplayComparisonStateTransitionNarratives({
      ...query,
      allocation: undefined,
      labels: { ...labels, allocation },
    }),
  ).toThrow(refused);
  expect(phases.at(-1)).toBe("draft-comparison-transition-text");
  const blockPhases: string[] = [],
    blockPolicy: GameplayAllocation = {
      reserve() {},
      checkString(_length, phase) {
        blockPhases.push(phase);
        if (phase === "draft-candidate-action-block") throw refused;
      },
    },
    blockLabels = { ...labels, allocation: blockPolicy };
  expect(() =>
    gameplayCandidateActionText({
      ...query,
      allocation: undefined,
      labels: blockLabels,
      controls: [],
      candidates: [],
    }),
  ).toThrow(refused);
  expect(blockPhases).toContain("draft-comparison-transition-text");
  expect(blockPhases.at(-1)).toBe("draft-candidate-action-block");
  expect(blockLabels.allocation).toBe(blockPolicy);
  expect(query.labels).toBe(labels);
  expect(query.owner.state_changes).toBe(owner);
  expect(increment.source).toEqual(source);
});

it("reuses retained substitutions exactly and honors explicit empty preparation without another factory walk", () => {
  const { query, row, effect } = selected(increment),
    retained = gameplayComparisonStateTransitions(query),
    snapshot = JSON.stringify(retained),
    refused = new Error("substitution factory must not run again"),
    policy: GameplayAllocation = {
      reserve(_bytes, phase) {
        if (phase === "comparison-state-transitions") throw refused;
      },
    },
    prepared = {
      ...query,
      allocation: policy,
      labels: { ...query.labels, allocation: policy },
    };
  expect(retained).toHaveLength(1);
  expect(() => gameplayComparisonStateTransitionNarratives(prepared)).toThrow(
    refused,
  );
  expect(gameplayComparisonStateTransitionNarratives(prepared, []).size).toBe(
    0,
  );
  const rows = gameplayComparisonStateTransitionNarratives(prepared, retained);
  expect(rows.get(effect)).toEqual([row]);
  expect(rows.get(effect)![0]!.source_refs).toBe(retained[0]!.source_refs);
  const pure = gameplayComparisonStateTransitionNarrative(retained[0]!, {
    labels: prepared.labels,
    allocation: undefined,
  });
  expect(pure).toEqual(row);
  expect(pure.source_refs).toBe(retained[0]!.source_refs);
  const outputRefused = new Error("retained substitution text refused"),
    textPolicy: GameplayAllocation = {
      reserve() {},
      checkString(_length, phase) {
        if (phase === "draft-comparison-transition-text") throw outputRefused;
      },
    };
  expect(() =>
    gameplayComparisonStateTransitionNarrative(retained[0]!, {
      allocation: undefined,
      labels: { ...query.labels, allocation: textPolicy },
    }),
  ).toThrow(outputRefused);
  expect(
    gameplayComparisonStateTransitionNarrative(retained[0]!, {
      allocation: { reserve() {} },
      labels: { ...query.labels, allocation: textPolicy },
    }),
  ).toEqual(row);
  const action = gameplayCandidateActionText({
      ...prepared,
      controls: [],
      candidates: [],
      substitutions: retained,
    })!,
    empty = gameplayCandidateActionText({
      ...prepared,
      controls: [],
      candidates: [],
      substitutions: [],
    })!;
  expect(action).toContain(row.text);
  expect(empty).not.toContain("条件代入：");
  expect(action.replace(`${row.text}\n`, "")).toBe(empty);
  expect(JSON.stringify(retained)).toBe(snapshot);
  expect(JSON.stringify(increment.raw)).toBe(increment.rawSnapshot);
});
