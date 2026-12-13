import { beforeAll, expect, it } from "vitest";
import { gameplayComparisonStoredDependencyProgram } from "./gameplayComparisonStoredDependencies.fixture.js";
import { gameplayComparisonStateFixture } from "./gameplayComparisonStatePredicate.fixture.js";
import { gameplayComparisonStoredResultNarratives as allStoredResultNarratives } from "./gameplayComparisonStoredResultNarrative.js";
import { gameplayStoredResultConditionNarratives } from "./gameplayStoredResultConditionNarratives.js";
import { indexGameplayPlayGuideFacts } from "./gameplayPlayGuideFacts.js";
import { buildGameplayDrafts } from "./gameplayDrafts.js";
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

type Sample = Awaited<ReturnType<typeof gameplayComparisonStateFixture>>;
async function fixture(kind: "logical" | "identity") {
  const literal = gameplayComparisonStoredDependencyProgram("nes", kind);
  return gameplayComparisonStateFixture(literal.program, { platform: "nes" });
}
function plain(sample: Sample) {
  const added = gameplayStoredResultConditionNarratives({
      ...sample.guide,
      outcome_supports: new Map(),
    }),
    owner = [...sample.guide.owners, ...added.summaries].find(
      (item) => item.relation === "condition",
    );
  if (owner === undefined)
    throw new Error("Missing actual stored comparison owner");
  return {
    owner,
    scope: sample.scope,
    labels: sample.guide.labels,
    index: indexGameplayPlayGuideFacts(sample.guide),
  };
}
let logical: Sample, identity: Sample, mixed: Sample;
beforeAll(async () => {
  [logical, identity, mixed] = await Promise.all([
    fixture("logical"),
    fixture("identity"),
    // Native word write: low byte is transformed after SEP, high byte retains identity.
    gameplayComparisonStateFixture(
      [
        0xd8, 0xa9, 1, 1, 0x8d, 0, 9, 0x18, 0xad, 0, 9, 0x69, 1, 0, 0x8d, 0, 9,
        0xe2, 0x20, 0x29, 15, 0xc2, 0x20, 0xc9, 2, 1, 0xf0, 1, 0xdb, 0xdb,
      ],
      { word: true },
    ),
  ]);
});

it("adds an independent AND0 recipe line with the real threshold and candidate while preserving every original owner and index", () => {
  const { comparison_stored_dependencies: _omitted, ...oldClues } =
      logical.clues,
    query = plain(logical),
    rule = query.index.rules.get(query.owner.condition_ref)!,
    game: GameplayGameInput = {
      id: "logical",
      title: "Caller recipe",
      entry_point_ids: [logical.source.entries[0]!.point_id!],
      controls: [],
      variables: [],
      objective: null,
      outcomes: [
        {
          id: "candidate",
          edge_ref: rule.edge_ref,
          kind: "progression",
          description: "Caller recipe outcome",
        },
      ],
    },
    source = structuredClone(logical.source),
    previous = buildGameplayDrafts(logical.source, oldClues, [game])[0]!,
    current = buildGameplayDrafts(logical.source, logical.clues, [game])[0]!,
    rows = gameplayComparisonStoredResultNarratives(query);
  expect(logical.clues.comparison_stored_results).toBeUndefined();
  expect(logical.clues.comparison_stored_dependencies).toHaveLength(1);
  expect(rows).toHaveLength(1);
  expect(rows[0]!.text).toContain("已存结果参与运算：");
  expect(rows[0]!.text).toContain("8 位 AND 结果字节 0（回溯路径槽");
  expect(rows[0]!.text).toContain("AND #0 的常量输出亦可消费输入");
  expect(rows[0]!.text).toContain(
    "不表示比较输入仍等于 RAM 写值，也不证明输出受输入影响",
  );
  expect(rows[0]!.text).toContain("非 RAM 重载，目标原前值未知");
  expect(rows[0]!.text).not.toContain("同一原寄存器结果字节进入");
  expect(current.statements.slice(0, previous.statements.length)).toEqual(
    previous.statements,
  );
  expect(
    current.rule_summaries.slice(0, previous.rule_summaries.length),
  ).toEqual(previous.rule_summaries);
  expect(
    current.rule_summaries.filter(
      (owner) =>
        owner.relation === "condition" && owner.condition_ref === rule.edge_ref,
    ),
  ).toHaveLength(1);
  expect(current.draft_text).toContain("本出口条件：比较用值（8 位）等于 0");
  expect(current.draft_text).toContain(
    "调用者候选进程推进（待验证）：Caller recipe outcome",
  );
  expect(logical.source).toEqual(source);
  expect(JSON.stringify(logical.raw)).toBe(logical.rawSnapshot);
});

it("preserves the identity row byte-for-byte and uses only one fallback owner for a real mixed identity/dependency word", () => {
  const oldQuery = plain(identity),
    packet = identity.clues.comparison_stored_results![0]!,
    oldRow = gameplayComparisonStoredResultNarratives(oldQuery);
  expect(identity.clues.comparison_stored_dependencies).toBeUndefined();
  expect(oldRow).toHaveLength(1);
  expect(oldRow[0]!.text).toBe(
    `已存结果比较：原写入 ${packet.effect_point_id} 将 $02 保存到 RAM[$10]（写入字节 0）；同一原寄存器结果字节进入 CMP 的左侧输入字节 0。本出口条件：比较用值（8 位）等于 2（条件化追踪的数值身份；条件化追踪的原顺序；非 RAM 重载，目标原前值未知）。`,
  );
  expect(mixed.clues.comparison_stored_results).toHaveLength(1);
  expect(mixed.clues.comparison_stored_dependencies).toHaveLength(1);
  const added = gameplayStoredResultConditionNarratives({
      ...mixed.guide,
      outcome_supports: new Map(),
    }),
    owners = [...mixed.guide.owners, ...added.summaries],
    owner = owners.find((item) => item.relation === "condition")!,
    rows = gameplayComparisonStoredResultNarratives({
      ...mixed.queries[0]!,
      owner,
      index: indexGameplayPlayGuideFacts(mixed.guide),
    });
  expect(
    owners.filter(
      (item) =>
        item.relation === "condition" &&
        item.condition_ref === owner.condition_ref,
    ),
  ).toHaveLength(1);
  expect(rows.map((row) => row.text.startsWith("已存结果比较："))).toEqual([
    true,
    false,
  ]);
  expect(rows[0]!.text).toContain("写入字节 1");
  expect(rows[1]!.text).toContain("写入字节 0");
  expect(rows[1]!.text).toContain("8 位 AND 结果字节 0");
  const guide =
    mixed.report.game_drafts[0]!.draft_text.split("玩法规则速览")[0]!;
  expect(guide.match(/^已存结果比较：/gmu)).toHaveLength(1);
  expect(guide.match(/^已存结果参与运算：/gmu)).toHaveLength(1);
});

it("requires the original branch/flag and every retained operation, path and history point for structural consumption", () => {
  const query = plain(logical),
    record = logical.clues.comparison_stored_dependencies![0]!,
    rule = query.index.rules.get(query.owner.condition_ref)!,
    points = new Set([rule.branch.id, ...record.history.point_ids]);
  for (const path of [record.store_path, record.operand_path])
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
        index: indexGameplayPlayGuideFacts({ ...logical.guide, scope }),
      }),
      point,
    ).toEqual([]);
  }
  const conditions = new Map(query.index.value_conditions),
    flags = new Map(conditions.get(rule.branch.id));
  flags.delete(rule.condition.flag);
  conditions.set(rule.branch.id, flags);
  expect(
    gameplayComparisonStoredResultNarratives({
      ...query,
      index: { ...query.index, value_conditions: conditions },
    }),
  ).toEqual([]);
  expect(JSON.stringify(logical.raw)).toBe(logical.rawSnapshot);
});

it("preflights labels-only dependency text and the common index without mutating original canonical packets or Pending members", () => {
  const query = plain(logical),
    source = structuredClone(logical.source),
    owner = query.owner.state_changes,
    refused = new Error("stored dependency view refused"),
    allocation: GameplayAllocation = {
      reserve() {},
      checkString(_length, phase) {
        if (phase === "draft-stored-dependency-text") throw refused;
      },
    };
  expect(() =>
    gameplayComparisonStoredResultNarratives({
      ...query,
      allocation: undefined,
      labels: { ...query.labels, allocation },
    }),
  ).toThrow(refused);
  const indexPolicy: GameplayAllocation = {
    reserve(_bytes, phase) {
      if (phase === "draft-play-guide-stored-result-index") throw refused;
    },
  };
  expect(() =>
    indexGameplayPlayGuideFacts({
      ...logical.guide,
      allocation: undefined,
      labels: { ...logical.guide.labels, allocation: indexPolicy },
    }),
  ).toThrow(refused);
  expect(query.owner.state_changes).toBe(owner);
  expect(logical.source).toEqual(source);
});
