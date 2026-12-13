import { beforeAll, expect, it } from "vitest";
import { gameplayComparisonStoredResultProgram } from "./gameplayComparisonStoredResults.fixture.js";
import { gameplayComparisonStateFixture } from "./gameplayComparisonStatePredicate.fixture.js";
import { gameplayStoredResultConditionNarratives } from "./gameplayStoredResultConditionNarratives.js";
import { gameplayComparisonStoredResultNarratives as allStoredResultNarratives } from "./gameplayComparisonStoredResultNarrative.js";
import { projectCartridgeGameplayClues } from "./cartridgeGameplayProjection.js";
import { buildGameplayDrafts } from "./gameplayDrafts.js";
import { indexGameplayPlayGuideFacts } from "./gameplayPlayGuideFacts.js";
import { labelIndex } from "./gameplayDraftLabels.js";
import { gameplayValueId } from "./gameplayValueProvenanceGraph.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

// Keep the original row contract assertions; new complete recipes have their own tests.
const gameplayComparisonStoredResultNarratives = (
  ...args: Parameters<typeof allStoredResultNarratives>
) =>
  allStoredResultNarratives(...args).filter(
    (row) => !row.text.startsWith("已存结果条件："),
  );

async function context(platform: "nes" | "snes", kind: "multi-store" | "word") {
  const literal = gameplayComparisonStoredResultProgram(platform, kind),
    sample = await gameplayComparisonStateFixture(literal.program, {
      platform,
      word: literal.word,
    });
  const packet = sample.clues.comparison_stored_results![0]!,
    query = sample.queries.find((item) => {
      const rule = item.index.rules.get(item.owner.condition_ref)!,
        root = item.index.value_conditions
          ?.get(rule.branch.id)
          ?.get(rule.condition.flag);
      return (
        root !== undefined &&
        "comparison_id" in root &&
        root.comparison_id === packet.comparison_id
      );
    });
  if (query === undefined)
    throw new Error("Missing real stored-result condition context");
  return { ...sample, literal, query };
}
let nes: Awaited<ReturnType<typeof context>>,
  word: Awaited<ReturnType<typeof context>>;
beforeAll(async () => {
  [nes, word] = await Promise.all([
    context("nes", "multi-store"),
    context("snes", "word"),
  ]);
});

it("appends a missing real plain condition after every old statement and keeps both same-cell stores tied to its threshold and candidate", () => {
  const { comparison_stored_results: _omitted, ...oldClues } = nes.clues,
    packet = nes.clues.comparison_stored_results![0]!,
    rule = nes.clues.conditional_rules.find(
      (item) =>
        item.branch.id ===
          nes.query.index.rules.get(nes.query.owner.condition_ref)!.branch.id &&
        item.admission === "followed",
    )!,
    game: GameplayGameInput = {
      id: "game",
      title: "Caller stored result",
      entry_point_ids: [nes.source.entries[0]!.point_id!],
      controls: [],
      variables: [],
      outcomes: [
        {
          id: "candidate",
          edge_ref: rule.edge_ref,
          kind: "progression",
          description: "Caller exact threshold result",
        },
      ],
      objective: null,
    },
    source = structuredClone(nes.source),
    previous = buildGameplayDrafts(nes.source, oldClues, [game])[0]!,
    current = buildGameplayDrafts(nes.source, nes.clues, [game])[0]!;
  expect(
    previous.rule_summaries.some(
      (owner) =>
        owner.relation === "condition" && owner.condition_ref === rule.edge_ref,
    ),
  ).toBe(false);
  expect(current.statements.slice(0, previous.statements.length)).toEqual(
    previous.statements,
  );
  expect(
    current.rule_summaries.slice(0, previous.rule_summaries.length),
  ).toEqual(previous.rule_summaries);
  const added = current.rule_summaries.slice(previous.rule_summaries.length);
  expect(added).toHaveLength(1);
  expect(added[0]).toMatchObject({
    relation: "condition",
    qualification: null,
    condition_ref: rule.edge_ref,
    state_changes: [],
  });
  expect(added[0]!.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  expect(
    added[0]!.condition.statement_indices.every(
      (index) => index >= previous.statements.length,
    ),
  ).toBe(true);
  const lines = current.draft_text
    .split("\n")
    .filter((line) => line.startsWith("已存结果比较："));
  expect(lines).toHaveLength(2);
  for (const record of nes.clues.comparison_stored_results!) {
    expect(
      lines.some((line) => line.includes(`原写入 ${record.effect_point_id} `)),
    ).toBe(true);
  }
  expect(
    new Set(
      nes.clues.comparison_stored_results!.map(
        (record) => record.effect_point_id,
      ),
    ).size,
  ).toBe(2);
  expect(lines.join(" ")).toContain("本出口条件：比较用值（8 位）等于 2");
  expect(lines.join(" ")).toContain("非 RAM 重载，目标原前值未知");
  expect(current.draft_text).toContain(
    "调用者候选进程推进（待验证）：Caller exact threshold result",
  );
  const newCard = current.draft_text
    .split(`线索 · 见关联视图 ${previous.rule_summaries.length + 1} /`)[1]!
    .split("玩法规则速览")[0]!;
  expect(newCard).toContain("已存结果的原写入记录见上列关联");
  expect(newCard).toContain("已存结果的原数值关联见上列");
  expect(newCard).not.toContain("尚无物理 RAM 更新记录");
  expect(newCard).not.toContain("尚无原数值处理记录");
  expect(packet.effect_point_id).not.toBe(
    nes.report.points.find(
      (point) => point.address === nes.literal.addresses.seed,
    )!.id,
  );
  expect(nes.source).toEqual(source);
});

it("uses an existing plain owner without changing its members and preserves identical word bytes as separate original slots", () => {
  const owner = word.guide.owners.find(
      (item) => item.relation === "condition",
    )!,
    owners = word.guide.owners,
    statements = word.guide.statements,
    changes = owner.state_changes,
    before = structuredClone(owner),
    added = gameplayStoredResultConditionNarratives({
      ...word.guide,
      outcome_supports: new Map(),
    });
  expect(added).toEqual({ statements: [], summaries: [] });
  const query = { ...word.query, owner },
    rows = gameplayComparisonStoredResultNarratives(query);
  expect(rows).toHaveLength(2);
  expect(rows.map((row) => row.text)).toEqual(
    expect.arrayContaining([
      expect.stringContaining(
        "写入字节 0）；同一原寄存器结果字节进入 CMP 的左侧输入字节 0",
      ),
      expect.stringContaining(
        "写入字节 1）；同一原寄存器结果字节进入 CMP 的左侧输入字节 1",
      ),
    ]),
  );
  expect(rows.every((row) => row.text.includes("$02"))).toBe(true);
  expect(
    rows.every((row) =>
      row.text.includes("局部发现的数值身份；局部发现的原顺序"),
    ),
  ).toBe(true);
  expect(owner.state_changes).toBe(changes);
  expect(owner).toEqual(before);
  expect(word.guide.owners).toBe(owners);
  expect(word.guide.statements).toBe(statements);
});

it("requires the exact branch/flag root and every original path/history point and labels the actual store point only", () => {
  const owner = word.guide.owners.find(
      (item) => item.relation === "condition",
    )!,
    query = { ...word.query, owner },
    packet = word.clues.comparison_stored_results![0]!,
    rule = query.index.rules.get(owner.condition_ref)!,
    points = new Set([rule.branch.id, ...packet.history.point_ids]);
  for (const path of [packet.store_path, packet.operand_path])
    for (const source of path)
      points.add(
        query.index.values.get(gameplayValueId(source.node_id))!.point_id,
      );
  for (const point of points) {
    const scope = new Set(query.scope);
    scope.delete(point);
    expect(
      gameplayComparisonStoredResultNarratives({
        ...query,
        scope,
        index: indexGameplayPlayGuideFacts({ ...word.guide, scope }),
      }),
      point,
    ).toEqual([]);
  }
  const roots = new Map(query.index.value_conditions),
    flags = new Map(roots.get(rule.branch.id));
  flags.delete(rule.condition.flag);
  roots.set(rule.branch.id, flags);
  expect(
    gameplayComparisonStoredResultNarratives({
      ...query,
      index: { ...query.index, value_conditions: roots },
    }),
  ).toEqual([]);
  const write = query.index.accesses.get(packet.write_ref)!;
  const game: GameplayGameInput = {
    id: "labels",
    title: "Labels",
    entry_point_ids: [word.source.entries[0]!.point_id!],
    controls: [],
    outcomes: [],
    objective: null,
    variables: [
      {
        id: "write",
        space: "snes-wram",
        address: write.address!,
        at_point_ids: [write.point_id],
        label: "CallerAtOriginalStore",
        description: "Actual store",
      },
      {
        id: "wrong",
        space: "snes-wram",
        address: write.address!,
        at_point_ids: [rule.branch.id],
        label: "CallerWrongAtBranch",
        description: "Not the store point",
      },
    ],
  };
  const rows = gameplayComparisonStoredResultNarratives({
    ...query,
    labels: labelIndex(game, new Map()),
  });
  expect(rows.some((row) => row.text.includes("CallerAtOriginalStore"))).toBe(
    true,
  );
  expect(rows.every((row) => !row.text.includes("CallerWrongAtBranch"))).toBe(
    true,
  );
  expect(rows.every((row) => row.text.includes("目标原前值未知"))).toBe(true);
});

it("preflights labels-only strings and missing-owner expansion without mutating original evidence or Pending owners", () => {
  const owner = word.guide.owners.find(
      (item) => item.relation === "condition",
    )!,
    source = structuredClone(word.source),
    owners = nes.guide.owners,
    statements = nes.guide.statements,
    refused = new Error("stored result reading refused"),
    allocation: GameplayAllocation = {
      reserve() {},
      checkString(_length, phase) {
        if (phase === "draft-stored-result-text") throw refused;
      },
    };
  expect(() =>
    gameplayComparisonStoredResultNarratives({
      ...word.query,
      owner,
      allocation: undefined,
      labels: { ...word.query.labels, allocation },
    }),
  ).toThrow(refused);
  const supportPolicy: GameplayAllocation = {
    reserve(_bytes, phase) {
      if (phase === "draft-stored-result-condition-support") throw refused;
    },
  };
  expect(() =>
    gameplayStoredResultConditionNarratives({
      ...nes.guide,
      allocation: undefined,
      labels: { ...nes.guide.labels, allocation: supportPolicy },
      outcome_supports: new Map(),
    }),
  ).toThrow(refused);
  expect(nes.guide.owners).toBe(owners);
  expect(nes.guide.statements).toBe(statements);
  expect(word.source).toEqual(source);
  expect(JSON.stringify(word.raw)).toBe(word.rawSnapshot);
  expect(
    projectCartridgeGameplayClues(word.source).comparison_memory_sources,
  ).toEqual(word.clues.comparison_memory_sources);
});
