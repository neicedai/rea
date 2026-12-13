import { beforeAll, expect, it } from "vitest";
import { gameplayFlowDraftText } from "./gameplayFlowDraftNarrative.js";
import { gameplayFlowDraftCardsFixture as cardsFor } from "./gameplayFlowDraftCards.fixture.js";
import { gameplayStoredGateConnectionFixture as gated } from "./gameplayStoredGateConnection.fixture.js";
import {
  gameplayComparisonStoredDependencyProgram,
  gameplayComparisonStoredDependencyFixture,
} from "./gameplayComparisonStoredDependencies.fixture.js";
import { gameplayComparisonMemoryFixture } from "./gameplayComparisonMemorySources.fixture.js";
import {
  gameplayStoredGateConnectionGames,
  snesGameplayStoredGateConnectionCartridge,
} from "../../../tests/fixtures/cartridgeGameplayStoredGateConnectionCartridges.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type {
  GameplayFlowDraftCard,
  GameplayFlowDraftExit,
} from "./gameplayFlowDraftCards.js";

function storedCard(cards: readonly GameplayFlowDraftCard[]) {
  const selected = cards.filter((card) =>
    card.exits.some((exit) =>
      exit.evidence.some((evidence) => evidence.kind === "stored-register"),
    ),
  );
  expect(selected).toHaveLength(1);
  const card = selected[0];
  if (card === undefined) throw new Error("Missing original stored event");
  return card;
}
function storedEvidence(exit: GameplayFlowDraftExit) {
  const evidence = exit.evidence.find(
    (item) => item.kind === "stored-register",
  );
  if (evidence?.kind !== "stored-register")
    throw new Error("Missing stored-register evidence");
  return evidence;
}

let main: Awaited<ReturnType<typeof gated>>,
  nes: Awaited<ReturnType<typeof gated>>,
  word: Awaited<ReturnType<typeof gameplayComparisonStoredDependencyFixture>>,
  high: Awaited<ReturnType<typeof gameplayComparisonMemoryFixture>>;
beforeAll(async () => {
  const literal = gameplayComparisonStoredDependencyProgram(
      "snes",
      "high-selection",
    ),
    program = [...literal.program];
  // An actual8-bit AND of the original saved high byte, after SEP/XBA.
  program.splice(literal.addresses.asl! - literal.root, 1, 0x29, 15);
  [main, nes, word, high] = await Promise.all([
    gated("main"),
    gated("main", "nes"),
    gameplayComparisonStoredDependencyFixture("snes", "word-carry-borrow"),
    gameplayComparisonMemoryFixture(program, { word: true }),
  ]);
});

function annotated() {
  const game = gameplayStoredGateConnectionGames(
      main.report,
      snesGameplayStoredGateConnectionCartridge("main"),
    )[0]!,
    result = cardsFor(main.source, game);
  return { ...result, game };
}

it("reads one historical event with independent local clues and separately qualified original exits without debug identifiers", () => {
  const current = annotated(),
    before = JSON.stringify(main.source),
    cardsBefore = JSON.stringify(current.cards),
    card = storedCard(current.cards),
    text = gameplayFlowDraftText({ ...current, cards: [card] })!;
  expect(
    current.cards.filter((item) => item.effect === card.effect),
  ).toHaveLength(1);
  if (card.comparison === null)
    throw new Error("Missing original stored comparison");
  expect(card.exits).toHaveLength(2);
  expect(text.startsWith("玩法流程草稿\n")).toBe(true);
  expect(text.endsWith("以上为玩法线索草稿；原始导读与证据如下。")).toBe(true);
  expect(text.match(/^线索卡 \d+$/gmu)).toHaveLength(1);
  expect(text.match(/^局部门控线索 \d+：/gmu)).toHaveLength(2);
  expect(text.match(/^原出口 \d+：/gmu)).toHaveLength(2);
  expect(text).toContain("依次按掩码 $0F 取位后的值");
  expect(text).toContain("CallerGateBit");
  expect(text).toContain("CallerMode");
  expect(text).toContain("CallerStoredResult");
  expect(text).not.toContain("CallerWholeOnly");
  expect(text).not.toContain(card.effect.point.id);
  expect(text).not.toContain(card.comparison.id);
  expect(text).not.toContain("式1 :=");
  expect(text).toContain("各局部门控独立，不合并成同时必要条件");
  for (const [index, exit] of card.exits.entries()) {
    const block = text
      .split(`原出口 ${index + 1}：`)[1]!
      .split(/原出口 \d+：/u)[0]!;
    expect(block).toContain(exit.rule.condition.value ? "等于 2" : "不等于 2");
    expect(block).toContain("本次局部发现的数值关系；局部发现的原顺序");
    if (exit.candidates.length === 0)
      expect(block).toContain("未知；尚无调用者候选结果");
    else
      for (const candidate of exit.candidates)
        expect(block).toContain(`（待验证）：${candidate.description}`);
  }
  expect(JSON.stringify(current.cards)).toBe(cardsBefore);
  expect(JSON.stringify(main.source)).toBe(before);
  expect(JSON.stringify(main.raw)).toBe(main.rawSnapshot);
});

it("names the certified historical high byte at its original write point without borrowing the seed label or naming a whole word", () => {
  const unlabelled = cardsFor(high.source),
    original = storedCard(unlabelled.cards),
    write = original.writes[0]!,
    originalWrite = storedEvidence(original.exits[0]!).recipe.binding.write,
    seed = unlabelled.clues.state_changes.find(
      (effect) =>
        effect !== original.effect &&
        effect.writes.some((item) => item.address === write.write.address),
    )!,
    game: GameplayGameInput = {
      id: "high",
      title: "Caller high byte",
      entry_point_ids: [high.source.entries[0]!.point_id!],
      controls: [],
      outcomes: [],
      objective: null,
      variables: [
        {
          id: "stored",
          label: "CallerStoredHigh",
          description: "Unverified historical byte",
          space: originalWrite.space,
          address: originalWrite.address,
          at_point_ids: [original.effect.point.id],
        },
        {
          id: "seed",
          label: "CallerSeedHigh",
          description: "Independent earlier byte",
          space: originalWrite.space,
          address: originalWrite.address,
          at_point_ids: [seed.point.id],
        },
      ],
    },
    current = cardsFor(high.source, game),
    card = storedCard(current.cards),
    text = gameplayFlowDraftText({ ...current, game, cards: [card] })!;
  expect(write.write).toBe(originalWrite);
  expect(write.write_byte_position).toBe(1);
  expect(
    current.cards.filter((item) => item.effect === card.effect),
  ).toHaveLength(1);
  expect(
    card.exits.every(
      (exit) => storedEvidence(exit).short.kind === "byte-check",
    ),
  ).toBe(true);
  expect(text).toContain("CallerStoredHigh");
  expect(text).toContain("原写入字节 1");
  expect(text).toContain("（8 位）");
  expect(text).not.toContain("CallerSeedHigh");
  expect(text).not.toContain("原 16 位数值处理未简写");
  expect(text).toContain("历史保存值不是 RAM 当前值");
});

it("keeps full-width arithmetic as an original condition without pretending it is a short byte threshold or unknown native data", () => {
  const current = cardsFor(word.source),
    card = storedCard(current.cards),
    text = gameplayFlowDraftText({
      ...current,
      game: undefined,
      cards: [card],
    })!;
  expect(
    current.cards.filter((item) => item.effect === card.effect),
  ).toHaveLength(1);
  expect(
    card.exits.every(
      (exit) => storedEvidence(exit).short.kind === "original-condition",
    ),
  ).toBe(true);
  expect(text).toContain("原 16 位数值处理未简写，完整原配方见下方导读");
  expect(text).toContain("（16 位）");
  expect(text).not.toContain("依次按掩码");
  expect(text).not.toContain("数值未知");
  expect(text).toContain("目标：未知");
  expect(text).toContain("实际次数或胜负");
  for (const exit of card.exits)
    for (const view of exit.views)
      expect(text).toContain(`见关联视图 ${view.position + 1} /`);
  const conditional = cardsFor(nes.source),
    conditionalCard = storedCard(conditional.cards),
    conditionalText = gameplayFlowDraftText({
      ...conditional,
      game: undefined,
      cards: [conditionalCard],
    })!;
  expect(conditional.cards.length).toBeGreaterThan(0);
  expect(conditionalText).toContain(
    "本次条件化追踪的数值关系；条件化追踪的原顺序",
  );
});

it("preflights labels-only final section growth, honors explicit policy precedence and leaves original cards and labels immutable", () => {
  const current = annotated(),
    before = JSON.stringify(current.cards),
    labels = current.labels,
    refused = new Error("flow draft section refused"),
    allocation: GameplayAllocation = {
      reserve() {},
      checkString(_length, phase) {
        if (phase === "flow-draft-section") throw refused;
      },
    },
    guarded = {
      ...current,
      allocation: undefined,
      labels: { ...labels, allocation },
    };
  expect(() => gameplayFlowDraftText(guarded)).toThrow(refused);
  expect(
    gameplayFlowDraftText({ ...guarded, allocation: { reserve() {} } }),
  ).not.toBeNull();
  expect(gameplayFlowDraftText({ ...guarded, cards: [] })).toBeNull();
  expect(current.labels).toBe(labels);
  expect(JSON.stringify(current.cards)).toBe(before);
});

it.each([
  {
    kind: "comparison-memory",
    tail: [0xee, 0, 9, 0xad, 0, 9, 0xc9, 2, 0xf0, 1],
    unknown: false,
  },
  {
    kind: "actual-read-condition",
    tail: [0xee, 0, 9, 0xad, 0, 9, 0xd0, 1],
    unknown: false,
  },
  { kind: "memory-result", tail: [0xce, 0, 9, 0xf0, 1], unknown: true },
] as const)(
  "reads the original $kind route without inventing a store, comparison or known native flag",
  async ({ kind, tail, unknown }) => {
    const program = [
        ...(unknown ? [] : [0xa9, 1, 0x8d, 0, 9]),
        ...tail,
        0xdb,
        0xdb,
      ],
      sample = await snesStateChangeFixture(program),
      before = JSON.stringify(sample.source),
      current = cardsFor(sample.source),
      effect = current.clues.state_changes.find(
        (item) => item.operation === (unknown ? "decrement" : "increment"),
      );
    if (effect === undefined)
      throw new Error("Missing actual RAM modification");
    const selected = current.cards.filter((card) => card.effect === effect);
    expect(selected).toHaveLength(1);
    const card = selected[0]!;
    expect(
      card.exits.every((exit) =>
        exit.evidence.some((item) => item.kind === kind),
      ),
    ).toBe(true);
    expect(
      card.exits.every(
        (exit) =>
          !exit.evidence.some((item) => item.kind === "stored-register"),
      ),
    ).toBe(true);
    const text = gameplayFlowDraftText({
      ...current,
      cards: selected,
      game: undefined,
    })!;
    expect(text.match(/^原出口 \d+：/gmu)).toHaveLength(card.exits.length);
    expect(text.match(/^原RAM更新记录：/gmu)).toHaveLength(1);
    expect(text).not.toContain("历史保存记录：");
    expect(text).toContain("各局部门控独立，不合并成同时必要条件");
    if (kind === "comparison-memory") {
      expect(text).toContain("RAM 比较来源：");
      expect(text).toContain("进入原比较左侧输入字节 0");
      expect(text).toContain("仅该侧该字节得到此绑定");
      expect(text).toContain("等于 2");
    } else if (kind === "actual-read-condition") {
      expect(text).toContain("实际读取关联：");
      expect(card.comparison).toBeNull();
    } else {
      expect(card.comparison).toBeNull();
      expect(effect.flags_after?.z.value).toBeNull();
      expect(text).toContain("读改写结果：原生标志记录为 Z=未知");
      expect(text).toContain("分支选路不补齐未知记录");
      expect(text).not.toContain("RAM 比较来源：");
      expect(card.writes.map((item) => item.write.source_ref)).toEqual(
        effect.write_facts
          .filter((fact) => fact.phase === "rmw-result")
          .map((fact) => fact.write_ref),
      );
    }
    expect(JSON.stringify(sample.source)).toBe(before);
  },
);
