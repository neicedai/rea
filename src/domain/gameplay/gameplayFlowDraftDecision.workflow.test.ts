import { expect, it } from "vitest";
import {
  gameplayComparisonTransitionCases,
  gameplayComparisonTransitionFixture,
} from "./gameplayComparisonStateTransition.fixture.js";
import { gameplayComparisonStateFixture as fixture } from "./gameplayComparisonStatePredicate.fixture.js";
import { gameplayFlowDraftCardsFixture as cardsFor } from "./gameplayFlowDraftCards.fixture.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { gameplayStoredGateConnectionFixture } from "./gameplayStoredGateConnection.fixture.js";
import { resolveComparisonMemorySource as resolve } from "./gameplayComparisonMemorySources.fixture.js";
import type { GameplaySource } from "./cartridgeGameplay.js";
import type { GameplayFlowDraftCard } from "./gameplayFlowDraftCards.js";

function current(sample: { source: GameplaySource; raw: unknown }) {
  const before = JSON.stringify(sample.source),
    original = JSON.stringify(sample.raw),
    prepared = cardsFor(sample.source),
    report = projectCartridgeGameplay(sample.source, `ev_${"a".repeat(64)}`);
  for (const card of prepared.cards) {
    for (const exit of card.exits) {
      for (const decision of exit.decisions) {
        expect(decision.rule).toBe(exit.rule);
        for (const ref of decision.source_refs)
          expect(() => resolve(sample.raw, ref)).not.toThrow();
      }
      for (const substitution of exit.substitutions) {
        expect(substitution.effect).toBe(card.effect);
        expect(substitution.state.comparison).toBe(card.comparison);
        expect(substitution.state.rule).toBe(exit.rule);
        for (const ref of substitution.source_refs)
          expect(() => resolve(sample.raw, ref)).not.toThrow();
      }
    }
  }
  expect(JSON.stringify(sample.source)).toBe(before);
  expect(JSON.stringify(sample.raw)).toBe(original);
  return { ...prepared, report };
}

function flow(text: string) {
  const end = text.indexOf("以上为玩法线索草稿；原始导读与证据如下。");
  return end < 0 ? "" : text.slice(0, end);
}

function substitutions(card: GameplayFlowDraftCard) {
  return card.exits.flatMap((exit) => exit.substitutions);
}
function decisions(card: GameplayFlowDraftCard) {
  return card.exits.flatMap((exit) => exit.decisions);
}
function selected(cards: readonly GameplayFlowDraftCard[]) {
  const card = cards.find((item) => substitutions(item).length > 0);
  if (card === undefined)
    throw new Error("Missing original comparison substitution");
  return { card, transition: substitutions(card)[0]! };
}

it.each(gameplayComparisonTransitionCases)(
  "puts the actual $name comparison decision and exact-effect substitution in the leading card",
  async (entry) => {
    const sample = await gameplayComparisonTransitionFixture(entry),
      result = current(sample),
      { card, transition } = selected(result.cards);
    expect(transition).toMatchObject({
      before_input_value: entry.before,
      after_input_value: entry.after,
      before_satisfies: entry.before_satisfies,
      after_satisfies: true,
      before_reason: "complete",
      after_reason: "complete",
    });
    expect(decisions(card)).toHaveLength(1);
    const decision = decisions(card)[0]!;
    expect(decision.native.kind).toBe("comparison");
    if (decision.native.kind !== "comparison")
      throw new Error("Missing CMP root");
    expect(decision.native.producer).toBe(card.comparison);
    expect(decision.native.native.value).toBe(decision.rule.condition.value);
    expect(decision.rule.condition.predicate).toMatchObject({
      kind: "comparison",
      operator: entry.operator,
    });
    const leading = flow(result.report.game_drafts[0]!.draft_text);
    expect(leading).toContain("原判断依据：");
    expect(leading).toContain("条件代入：");
    expect(leading).toContain("仅计算代入，并非执行前后两次判断");
    expect(leading).not.toMatch(/实际执行过两次|胜利已验证/u);
    for (const other of result.cards)
      for (const substitution of substitutions(other))
        expect(substitution.effect).toBe(other.effect);
    const comparisonOnly = cardsFor(sample.source, {
      id: "late",
      title: "Comparison only",
      entry_point_ids: [card.comparison!.point_id],
      controls: [],
      variables: [],
      outcomes: [],
      objective: null,
    });
    expect(
      comparisonOnly.cards.some(
        (item) => item.effect.point.id === card.effect.point.id,
      ),
    ).toBe(false);
  },
);

it("retains constant-left/RAM-right direction and wrapped N rather than turning either into a signed threshold", async () => {
  const rhs = await fixture([
      0xa9, 2, 0x8d, 0, 9, 0xee, 0, 9, 0xa9, 2, 0xcd, 0, 9, 0x90, 1, 0xdb, 0xdb,
    ]),
    right = selected(current(rhs).cards).transition;
  expect(right.role).toBe("rhs");
  expect(right.state.lhs).toMatchObject({ kind: "constant", value: 2 });
  expect(right).toMatchObject({
    before_input_value: 2,
    after_input_value: 3,
    before_satisfies: false,
    after_satisfies: true,
  });
  const sample = await fixture([
      0xa9, 0x7e, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0xc9, 255, 0x30, 1, 0xdb,
      0xdb,
    ]),
    result = current(sample),
    { card, transition } = selected(result.cards);
  expect(card.flag).toBe("n");
  expect(transition.state.predicate.kind).toBe("wrapped-subtraction-sign");
  expect(transition).toMatchObject({
    before_satisfies: false,
    after_satisfies: true,
  });
  const leading = flow(result.report.game_drafts[0]!.draft_text);
  expect(leading).toContain("按 8 位回绕后的第 7 位");
  expect(leading).not.toMatch(/有符号.*小于/u);
});

it("keeps selected-high and constant-extension comparison inputs separate from the update's original width", async () => {
  const highSample = await fixture(
      [
        0xa9, 255, 0, 0x8d, 0, 9, 0xee, 0, 9, 0xe2, 0x20, 0xad, 1, 9, 0xc9, 1,
        0xf0, 1, 0xdb, 0xdb,
      ],
      { word: true },
    ),
    high = selected(current(highSample).cards).transition;
  expect(high).toMatchObject({
    input_width_bits: 8,
    operation_width_bits: 16,
    before_input_value: 0,
    after_input_value: 1,
  });
  expect(
    high.byte_mapping.map((slot) => [
      slot.operand_slot,
      slot.write_byte_position,
    ]),
  ).toEqual([[0, 1]]);
  const extensionSample = await fixture([
      0xa9, 1, 0x8d, 0, 9, 0xee, 0, 9, 0xc2, 0x20, 0xa9, 0, 0, 0xe2, 0x20, 0xad,
      0, 9, 0xc2, 0x20, 0xc9, 2, 0, 0xf0, 1, 0xdb, 0xdb,
    ]),
    extension = selected(current(extensionSample).cards).transition;
  expect(extension).toMatchObject({
    input_width_bits: 16,
    operation_width_bits: 8,
    before_input_value: 1,
    after_input_value: 2,
    before_satisfies: false,
    after_satisfies: true,
  });
  expect(extension.byte_mapping).toHaveLength(1);
});

it("keeps store-before and partial native values unknown instead of deriving facts from a calculated after result", async () => {
  const stored = await fixture([
      0xa9, 2, 0x8d, 0, 9, 0xad, 0, 9, 0xc9, 2, 0xf0, 1, 0xdb, 0xdb,
    ]),
    store = selected(current(stored).cards).transition;
  expect(store).toMatchObject({
    before_input_value: null,
    before_satisfies: null,
    before_reason: "store-has-no-before",
    after_input_value: 2,
    after_satisfies: true,
  });
  const partialSample = await fixture([
      0xad, 0x18, 0x42, 0x29, 1, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0xc9, 1,
      0xf0, 1, 0xdb, 0xdb,
    ]),
    result = current(partialSample),
    { card, transition } = selected(result.cards);
  expect(transition).toMatchObject({
    before_input_value: null,
    after_input_value: null,
    before_satisfies: null,
    after_satisfies: null,
  });
  for (const decision of decisions(card)) {
    expect(decision.native.kind).toBe("comparison");
    if (decision.native.kind !== "comparison")
      throw new Error("Missing partial CMP");
    expect(decision.native.native.value).toBeNull();
  }
  expect(flow(result.report.game_drafts[0]!.draft_text)).toContain(
    "原生标志记录为 Z=未知",
  );
});

it("does not borrow a complete same-event substitution from mixed writers, dynamic operands or an AND0 dependency", async () => {
  const mixed = await fixture(
      [
        0xa9, 1, 0, 0x8d, 0, 9, 0xe2, 0x20, 0xee, 0, 9, 0xa9, 1, 0x8d, 1, 9,
        0xc2, 0x20, 0xad, 0, 9, 0xc9, 2, 1, 0xf0, 1, 0xdb, 0xdb,
      ],
      { word: true },
    ),
    dynamic = await fixture([
      0xa9, 1, 0x8d, 0, 9, 0xa9, 2, 0x8d, 1, 9, 0xee, 0, 9, 0xee, 1, 9, 0xad, 0,
      9, 0xcd, 1, 9, 0x90, 1, 0xdb, 0xdb,
    ]),
    annihilator = await gameplayStoredGateConnectionFixture("and0");
  for (const sample of [mixed, dynamic, annihilator]) {
    const result = current(sample);
    expect(result.cards.length).toBeGreaterThan(0);
    expect(result.cards.flatMap(substitutions)).toEqual([]);
    expect(flow(result.report.game_drafts[0]!.draft_text)).not.toContain(
      "条件代入：",
    );
  }
  expect(current(annihilator).report.game_drafts[0]!.draft_text).toContain(
    "常量输出也不证明输入影响",
  );
});

it.each([
  { name: "RAM load", program: [0xad, 0, 9, 0xd0, 1, 0xdb, 0xdb] },
  {
    name: "input AND",
    program: [0xad, 0x18, 0x42, 0x29, 128, 0xd0, 1, 0xdb, 0xdb],
  },
])(
  "shows a pure $name decision in the original guide without manufacturing an effect card",
  async ({ program }) => {
    const sample = await fixture(program),
      result = current(sample);
    expect(result.clues.state_changes).toEqual([]);
    expect(result.cards).toEqual([]);
    expect(result.report.game_drafts[0]!.draft_text).toContain("原判断依据：");
    const draft = result.report.game_drafts[0]!.draft_text;
    if (result.report.input_candidates.length > 0) {
      expect(draft).toContain("玩法流程草稿");
      expect(draft.match(/^按输入查看玩法线索$/gmu)).toHaveLength(1);
      expect(draft.match(/^按输入查看玩法线索结束。$/gmu)).toHaveLength(1);
      expect(flow(draft)).toContain("当前判断的结构来源");
      expect(flow(draft)).not.toMatch(/^线索卡 \d+$/gmu);
      expect(flow(draft)).not.toMatch(/^原出口动作 \d+：$/gmu);
    } else {
      const leading = flow(draft),
        read = result.report.memory_accesses.find(
          (access) => access.kind === "read" && access.space === "snes-wram",
        ),
        rules = result.report.conditional_rules.filter(
          (rule) => rule.admission === "followed",
        ),
        original = draft.slice(
          draft.indexOf("以上为玩法线索草稿；原始导读与证据如下。") +
            "以上为玩法线索草稿；原始导读与证据如下。".length,
        );
      expect(read).toBeDefined();
      expect(read!.address).toBe(0x900);
      expect(read!.value).toBeNull();
      expect(rules.length).toBeGreaterThan(0);
      expect(draft.match(/^玩法流程草稿$/gmu)).toHaveLength(1);
      expect(leading.match(/^状态行为路线$/gmu)).toHaveLength(1);
      expect(leading.match(/^状态行为路线结束。$/gmu)).toHaveLength(1);
      expect(leading.match(/^条件端点 \d+：/gmu)).toHaveLength(rules.length);
      for (const rule of rules)
        expect(leading).toContain(`原出口 ${rule.edge_ref}；`);
      expect(leading).toContain(
        `条件读取：WRAM[$900] 的原读取 ${read!.source_ref}，记录值 未知。`,
      );
      expect(leading).toContain("先前供值：未知");
      expect(leading).toContain("原生标志记录为 Z=未知");
      expect(leading).toContain("不另造内存更新事件");
      expect(leading).not.toMatch(/^更新事件 \d+：/gmu);
      expect(leading).not.toMatch(/^线索卡 \d+$/gmu);
      expect(leading).not.toMatch(/^原出口动作 \d+：$/gmu);
      expect(leading).not.toContain("目标前值补证：");
      expect(leading).not.toContain("按输入查看玩法线索");
      expect(original).not.toContain("玩法流程草稿");
      expect(original).not.toContain("状态行为路线");
      expect(original).toContain("原判断依据：");
    }
    expect(result.report.game_drafts[0]!.draft_text).not.toContain(
      "条件代入：",
    );
  },
);
