import { beforeAll, expect, it } from "vitest";
import { gameplayComparisonStateFixture } from "./gameplayComparisonStatePredicate.fixture.js";
import { gameplayComparisonStoredDependencyProgram } from "./gameplayComparisonStoredDependencies.fixture.js";
import { gameplayComparisonStoredResultProgram } from "./gameplayComparisonStoredResults.fixture.js";
import { gameplayStoredResultConditionNarratives } from "./gameplayStoredResultConditionNarratives.js";
import { gameplayComparisonStoredResultNarratives } from "./gameplayComparisonStoredResultNarrative.js";
import { gameplayScopedStoredComparisonBindings } from "./gameplayStoredComparisonBindings.js";
import { gameplayStoredComparisonConditionNarratives } from "./gameplayStoredComparisonConditionNarrative.js";
import { indexGameplayPlayGuideFacts } from "./gameplayPlayGuideFacts.js";
import { labelIndex } from "./gameplayDraftLabels.js";
import { buildGameplayDrafts } from "./gameplayDrafts.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

type Sample = Awaited<ReturnType<typeof gameplayComparisonStateFixture>>;
function context(sample: Sample) {
  const extra = gameplayStoredResultConditionNarratives({
      ...sample.guide,
      outcome_supports: new Map(),
    }),
    owner = [...sample.guide.owners, ...extra.summaries].find(
      (item) => item.relation === "condition",
    );
  if (owner === undefined)
    throw new Error("Missing original condition context");
  const query = {
      owner,
      scope: sample.scope,
      labels: sample.guide.labels,
      index: indexGameplayPlayGuideFacts(sample.guide),
    },
    rule = query.index.rules.get(owner.condition_ref)!;
  return {
    query,
    rule,
    bindings: gameplayScopedStoredComparisonBindings(rule, query),
  };
}
async function dependency(
  kind: "logical" | "word-xba-mix" | "word-carry-borrow" | "new-arithmetic",
  branch?: number,
) {
  const platform = kind.startsWith("word") ? "snes" : "nes",
    literal = gameplayComparisonStoredDependencyProgram(platform, kind),
    program = [...literal.program];
  if (branch !== undefined)
    program[literal.addresses.branch! - literal.root] = branch;
  return gameplayComparisonStateFixture(program, {
    platform,
    word: literal.word,
  });
}
let logical: Sample,
  word: Sample,
  carry: Sample,
  wrapped: Sample,
  multiple: Sample;
beforeAll(async () => {
  const literal = gameplayComparisonStoredResultProgram("nes", "multi-store");
  [logical, word, carry, wrapped, multiple] = await Promise.all([
    dependency("logical"),
    dependency("word-xba-mix"),
    dependency("word-carry-borrow", 0xb0),
    dependency("new-arithmetic", 0x10),
    gameplayComparisonStateFixture(literal.program, { platform: "nes" }),
  ]);
});

it("appends one complete symbolic condition without simplifying AND0 or altering the original recipe row", () => {
  const { query, bindings } = context(logical),
    source = structuredClone(logical.source),
    members = query.owner.state_changes,
    rows = gameplayComparisonStoredResultNarratives(query),
    old = rows.filter((row) => row.text.startsWith("已存结果参与运算：")),
    added = rows.filter((row) => row.text.startsWith("已存结果条件："));
  expect(old).toHaveLength(1);
  expect(old[0]!.text).toContain("比较输入回溯运算：8 位 AND 结果字节 0");
  expect(added).toHaveLength(1);
  expect(rows.slice(0, old.length)).toEqual(old);
  const text = added[0]!.text,
    definitions = [...text.matchAll(/式(\d+) :=/gu)].map((item) => item[1]);
  expect(new Set(definitions).size).toBe(definitions.length);
  expect(text.match(/AND\[8 位\]/gu)).toHaveLength(2);
  expect(text).toContain("原字面常量 15");
  expect(text).toContain("原字面常量 0");
  expect(text).toContain(" & ");
  expect(text).toContain("历史原已存字节");
  expect(text).toContain("（8 位）等于");
  expect(text).toContain("不是 RAM 当前值");
  expect(text).toContain("不化简或重算，也不证明输入影响");
  for (const ref of bindings[0]!.packet.source_refs)
    expect(added[0]!.source_refs).toContain(ref);
  expect(query.owner.state_changes).toBe(members);
  expect(logical.source).toEqual(source);
  expect(JSON.stringify(logical.raw)).toBe(logical.rawSnapshot);
});

it("combines certified word bytes once per event and keeps a missing same-event atom as its original numeric source", () => {
  const { query, bindings } = context(word),
    first = bindings[0]!,
    game: GameplayGameInput = {
      id: "word",
      title: "Caller word",
      entry_point_ids: [],
      controls: [],
      variables: [0, 1].map((position) => ({
        id: `byte${position}`,
        label: position === 0 ? "CallerStoredLow" : "CallerStoredHigh",
        space: first.write.space,
        address:
          first.write.address - first.packet.write_byte_position + position,
        at_point_ids: [first.effect.point.id],
        description: "Caller byte meaning remains unverified",
      })),
      outcomes: [],
      objective: null,
    },
    labeled = { ...query, labels: labelIndex(game, new Map()) },
    rows = gameplayStoredComparisonConditionNarratives(bindings, labeled);
  expect(bindings).toHaveLength(3);
  expect(rows).toHaveLength(1);
  const text = rows[0]!.text;
  expect(text).toContain("pack16(低：");
  expect(text).toContain("低字节(式");
  expect(text).toContain("高字节(式");
  expect(text.match(/ASL\[16 位/gu)).toHaveLength(1);
  expect(text.match(/CallerStoredLow/gu)).toHaveLength(1);
  expect(text.match(/CallerStoredHigh/gu)).toHaveLength(1);
  const highOnly = bindings.filter(
      (item) => item.packet.write_byte_position === 1,
    ),
    partial = gameplayStoredComparisonConditionNarratives(highOnly, labeled)[0]!
      .text;
  expect(partial).toContain("CallerStoredHigh");
  expect(partial).not.toContain("CallerStoredLow");
  expect(partial).toContain("ADC[16 位");
  expect(partial).toContain("pack16(低：");
  expect(partial).not.toContain("同次 RAM 读取值");
});

it("preserves separate same-cell events and original unsigned or wrapped predicate direction beside unverified candidates", () => {
  const { query, rule, bindings } = context(multiple),
    game: GameplayGameInput = {
      id: "multi",
      title: "Caller result",
      entry_point_ids: [multiple.source.entries[0]!.point_id!],
      controls: [],
      variables: [],
      outcomes: [
        {
          id: "outcome",
          edge_ref: rule.edge_ref,
          kind: "win",
          description: "Caller candidate only",
        },
      ],
      objective: null,
    },
    rows = gameplayStoredComparisonConditionNarratives(bindings, query),
    draft = buildGameplayDrafts(multiple.source, multiple.clues, [game])[0]!;
  expect(rows).toHaveLength(2);
  expect(new Set(bindings.map((item) => item.effect)).size).toBe(2);
  for (const row of rows) {
    const matching = bindings.filter((item) =>
      row.text.includes(`原写入 ${item.effect.point.id}；`),
    );
    expect(matching).toHaveLength(1);
  }
  expect(draft.draft_text).toContain(
    "调用者候选胜利（待验证）：Caller candidate only",
  );
  const wide = context(carry),
    signedBit = context(wrapped),
    carryText = gameplayStoredComparisonConditionNarratives(
      wide.bindings,
      wide.query,
    )[0]!.text,
    signText = gameplayStoredComparisonConditionNarratives(
      signedBit.bindings,
      signedBit.query,
    )[0]!.text;
  expect(carryText).toContain("（16 位，无符号）大于或等于");
  expect(carryText).toContain(
    "SBC[16 位，snes-65c816，C=1，借位约定为 1−C，D=关闭",
  );
  expect(carryText).toContain("按原 D 模式执行");
  expect(signText).toContain("按 8 位回绕后的第 7 位为 0");
  expect(signText).toContain("nes-2a03");
  expect(signText).toContain("NES 2A03 按二进制执行");
  expect(signText).not.toContain("有符号小于");
});

it("applies labels-only allocation at the public renderer and dispatcher while preserving original sources and scope", () => {
  const { query, bindings } = context(logical),
    source = structuredClone(logical.source),
    owner = query.owner.state_changes,
    refused = new Error("symbolic condition refused"),
    allocation: GameplayAllocation = {
      reserve() {},
      checkString(_length, phase) {
        if (phase === "draft-stored-recipe-text") throw refused;
      },
    },
    constrained = {
      ...query,
      allocation: undefined,
      labels: { ...query.labels, allocation },
    };
  expect(() =>
    gameplayStoredComparisonConditionNarratives(bindings, constrained),
  ).toThrow(refused);
  expect(() => gameplayComparisonStoredResultNarratives(constrained)).toThrow(
    refused,
  );
  const scope = new Set(query.scope);
  scope.delete(bindings[0]!.packet.effect_point_id);
  expect(
    gameplayComparisonStoredResultNarratives({
      ...query,
      scope,
      index: indexGameplayPlayGuideFacts({ ...logical.guide, scope }),
    }),
  ).toEqual([]);
  expect(query.owner.state_changes).toBe(owner);
  expect(logical.source).toEqual(source);
});

it("renders typed unknown D and ignored NES D without claiming these metadata variants were executed", () => {
  for (const [sample, mode, expected] of [
    [carry, null, "D=未知；SFC 65C816 按原 D 模式执行"],
    [wrapped, true, "D=开启；NES 2A03 按二进制执行，D 不启用十进制"],
  ] as const) {
    const { query, bindings } = context(sample),
      before = structuredClone(sample.source),
      values = new Map(query.index.values);
    // A renderer-contract variant only: native source facts and execution remain unchanged.
    for (const [key, node] of values)
      if (node.kind === "arithmetic")
        values.set(key, { ...node, decimal_mode: mode });
    const rows = gameplayStoredComparisonConditionNarratives(bindings, {
      ...query,
      index: { ...query.index, values },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.text).toContain(expected);
    expect(rows[0]!.text).toContain("不化简或重算");
    expect(sample.source).toEqual(before);
    expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
  }
});
