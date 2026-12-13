import { expect, it } from "vitest";
import { gameplayFlowDraftCardsFixture as cardsFor } from "./gameplayFlowDraftCards.fixture.js";
import { gameplayStoredGateConnectionFixture as gated } from "./gameplayStoredGateConnection.fixture.js";
import { gameplaySymbolicRecipeFixture } from "./gameplaySymbolicRecipe.fixture.js";
import { gameplayComparisonStoredDependencyFixture } from "./gameplayComparisonStoredDependencies.fixture.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";
import {
  gameplayStoredGateConnectionGames,
  snesGameplayStoredGateConnectionCartridge,
} from "../../../tests/fixtures/cartridgeGameplayStoredGateConnectionCartridges.js";
import type { GameplaySource } from "./cartridgeGameplay.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import type {
  GameplayFlowDraftCard,
  GameplayFlowDraftExit,
} from "./gameplayFlowDraftCards.js";

function storedCards(cards: readonly GameplayFlowDraftCard[]) {
  return cards.filter((card) =>
    card.exits.some((exit) =>
      exit.evidence.some((item) => item.kind === "stored-register"),
    ),
  );
}
function storedEvidence(exit: GameplayFlowDraftExit) {
  const item = exit.evidence.find(
    (evidence) => evidence.kind === "stored-register",
  );
  if (item?.kind !== "stored-register")
    throw new Error("Missing original stored evidence");
  return item;
}
function onlyStored(cards: readonly GameplayFlowDraftCard[]) {
  const selected = storedCards(cards);
  expect(selected).toHaveLength(1);
  const card = selected[0];
  if (card === undefined) throw new Error("Missing original stored card");
  return card;
}

const heading = "玩法流程草稿\n",
  footer = "以上为玩法线索草稿；原始导读与证据如下。";
function section(text: string) {
  const start = text.indexOf(heading),
    end = text.indexOf(footer, start);
  if (start < 0 || end < 0)
    throw new Error("Missing complete flow draft section");
  return text.slice(start, end + footer.length);
}
function inspect(source: GameplaySource, game?: GameplayGameInput) {
  const before = JSON.stringify(source),
    projected = projectCartridgeGameplay(
      source,
      `ev_${"a".repeat(64)}`,
      game === undefined ? undefined : [game],
    ),
    reportBefore = JSON.stringify(projected),
    result = cardsFor(source, game);
  expect(JSON.stringify(source)).toBe(before);
  expect(JSON.stringify(projected)).toBe(reportBefore);
  return { ...result, report: projected, draft: projected.game_drafts[0]! };
}

it.each(["main", "and0"] as const)(
  "groups only the original %s store, CMP and branch flag while retaining actual exits and caller meanings",
  async (kind) => {
    const sample = await gated(kind),
      games = gameplayStoredGateConnectionGames(
        sample.report,
        snesGameplayStoredGateConnectionCartridge(kind),
      ),
      current = inspect(sample.source, games[0]),
      old = JSON.stringify(current.owners),
      effect = current.clues.state_changes.find(
        (item) => item.point.address === sample.literal.addresses.output,
      )!,
      rules = current.clues.conditional_rules.filter(
        (rule) =>
          rule.branch.address === sample.literal.addresses.threshold &&
          rule.admission === "followed",
      ),
      text = section(current.draft.draft_text);
    const card = onlyStored(current.cards);
    expect(current.cards.filter((item) => item.effect === effect)).toHaveLength(
      1,
    );
    if (card.comparison === null) throw new Error("Missing original CMP");
    expect(card.effect).toBe(effect);
    const originalComparison = card.comparison;
    expect(originalComparison).toBe(
      current.clues.value_provenance!.comparisons!.find(
        (comparison) => comparison.point_id === originalComparison.point_id,
      ),
    );
    expect(card.branch.address).toBe(sample.literal.addresses.threshold);
    expect(card.flag).toBe("z");
    expect(card.exits.map((exit) => exit.rule)).toEqual(rules);
    expect(card.gates).toBe(current.gates.get(effect));
    expect(card.writes).toHaveLength(1);
    expect(card.writes[0]!.write).toBe(effect.writes[0]);
    for (const exit of card.exits) {
      expect(exit.rule).toBe(
        current.clues.conditional_rules.find(
          (rule) => rule.edge_ref === exit.rule.edge_ref,
        ),
      );
      expect(storedEvidence(exit).recipe.binding.effect).toBe(effect);
      expect(storedEvidence(exit).short).toMatchObject({
        kind: "byte-check",
        left: {
          kind: "historical-byte",
          write: effect.writes[0],
          write_byte_position: 0,
          masks: [kind === "and0" ? 0 : 15],
        },
        right: { kind: "literal-byte", value: kind === "and0" ? 0 : 2 },
        annihilator: kind === "and0",
      });
      expect(exit.candidates).toEqual(
        exit.rule.condition.value ? games[0]!.outcomes : [],
      );
      for (const candidate of exit.candidates)
        expect(games[0]!.outcomes).toContain(candidate);
      for (const view of exit.views)
        expect(current.views[view.position]!.query.owner).toBe(view.owner);
    }
    expect(rules.map((rule) => rule.condition.value).sort()).toEqual(
      kind === "and0" ? [true] : [false, true],
    );
    if (kind === "main") {
      const supplier = current.clues.comparison_memory_sources?.find(
        (packet) =>
          packet.comparison_id === originalComparison.id &&
          packet.effect_point_id !== effect.point.id,
      );
      if (supplier === undefined)
        throw new Error("Missing actual earlier RAM supplier");
      const supplierEffect = current.clues.state_changes.find(
          (item) => item.point.id === supplier.effect_point_id,
        ),
        supplierCards = current.cards.filter(
          (item) => item.effect === supplierEffect,
        );
      expect(supplierEffect).not.toBe(effect);
      expect(supplierCards).toHaveLength(1);
      expect(
        supplierCards[0]!.exits.some((exit) =>
          exit.evidence.some(
            (evidence) =>
              evidence.kind === "comparison-memory" &&
              evidence.bindings.some((binding) => binding.packet === supplier),
          ),
        ),
      ).toBe(true);
      expect(
        current.clues.memory_accesses.some(
          (read) =>
            read.source_ref === supplier.read_ref &&
            read.point_id === supplier.read_point_id,
        ),
      ).toBe(true);
    }
    expect(effect.writes[0]!.value).toBeNull();
    expect(effect.write_facts[0]!.certainty).toBe("definite");
    expect(current.gates.get(effect)).toHaveLength(2);
    expect(text).toContain("CallerGateBit");
    expect(text).toContain("CallerMode");
    expect(text).toContain("CallerStoredResult");
    expect(text).not.toContain("CallerWholeOnly");
    expect(current.draft.meaning_verification).toBe("unverified");
    expect(current.draft.draft_text.split(heading)).toHaveLength(2);
    expect(current.draft.draft_text).toContain(`${footer}\n\n玩法导读`);
    expect(
      current.draft.statements.some((statement) =>
        statement.text.startsWith("玩法流程草稿"),
      ),
    ).toBe(false);
    expect(JSON.stringify(current.owners)).toBe(old);
    const late = inspect(sample.source, games[1]);
    expect(late.cards).toEqual([]);
    const lateFlow = section(late.draft.draft_text);
    expect(lateFlow).not.toMatch(/^线索卡 \d+$/gmu);
    expect(lateFlow).not.toContain("历史保存记录：");
    expect(lateFlow).not.toContain(`原指令 ${effect.point.id}）`);
    expect(lateFlow).toContain("原出口动作 1：");
    expect(lateFlow).toContain("原区域记录：本次局部发现路径");
    expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
  },
);

it("keeps separate same-cell stores and later independent comparisons in separate cards", async () => {
  const sample = await gated("samecell"),
    current = inspect(sample.source),
    events = new Set(
      current.clues.comparison_stored_dependencies!.map(
        (packet) => packet.effect_point_id,
      ),
    );
  expect(events.size).toBe(4);
  const originalCards = storedCards(current.cards);
  expect(originalCards).toHaveLength(events.size);
  expect(new Set(originalCards.map((card) => card.effect.point.id))).toEqual(
    events,
  );
  for (const card of originalCards)
    expect(
      card.gates.some(
        (gate) =>
          gate.control.guard.branch.address ===
          sample.literal.addresses.modeGuard,
      ),
    ).toBe(card.effect.point.address === sample.literal.addresses.output);
  const point = sample.report.points.find(
      (point) => point.address === sample.literal.addresses.compare,
    )!,
    late = inspect(sample.source, {
      id: "late",
      title: "Later distinct stores",
      entry_point_ids: [point.id],
      controls: [],
      variables: [],
      outcomes: [],
      objective: null,
    });
  expect(storedCards(late.cards)).toHaveLength(2);
  expect(late.gates.size).toBe(0);
  expect(late.cards.every((card) => card.gates.length === 0)).toBe(true);
  expect(section(late.draft.draft_text)).not.toContain("CallerMode");
});

it("preserves a whole-byte input gate without borrowing an exact-bit caller label", async () => {
  const sample = await gated("whole"),
    game = gameplayStoredGateConnectionGames(sample.report, {
      ...snesGameplayStoredGateConnectionCartridge("main"),
      addresses: sample.literal.addresses,
    })[0]!,
    current = inspect(sample.source, game),
    text = section(current.draft.draft_text);
  const card = onlyStored(current.cards);
  expect(
    card.gates.some((gate) =>
      gate.control.guard.condition.subjects.some(
        (subject) => subject.kind === "input-read" && subject.mask === null,
      ),
    ),
  ).toBe(true);
  expect(text).toContain("CallerWholeOnly");
  expect(text).not.toContain("CallerGateBit");
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
});

it("retains the numeric card but not earlier gates after an original qualification frontier", async () => {
  const sample = await gated();
  if (!("discovery" in sample.raw) || sample.raw.discovery.status !== "derived")
    throw new Error("Missing native graph");
  const raw = structuredClone(sample.raw),
    graph = raw.discovery;
  if (graph.status !== "derived") throw new Error("Missing cloned graph");
  const at = graph.states.find(
    (point) => point.address === sample.literal.addresses.modeGuard,
  )!;
  if (at.status !== "decoded") throw new Error("Missing original branch");
  graph.frontiers.push({
    state_index: at.index,
    address: at.address,
    reason: "dma-context",
    message: "Original qualification boundary",
    source_bytes: at.instruction.source_bytes,
  });
  const current = inspect(adaptSnesGameplaySource(raw));
  const card = onlyStored(current.cards);
  expect(current.gates.size).toBe(0);
  expect(card.gates).toEqual([]);
  expect(current.clues.comparison_stored_dependencies).toHaveLength(1);
  expect(section(current.draft.draft_text)).toContain("原");
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
});

it("does not turn a conditional NES trace into a structural discovery gate", async () => {
  const sample = await gated("main", "nes"),
    current = inspect(sample.source);
  const card = onlyStored(current.cards);
  expect(current.gates.size).toBe(0);
  expect(card.gates).toEqual([]);
  expect(current.clues.guard_effect_controls ?? []).toEqual([]);
  expect(
    storedEvidence(card.exits[0]!).recipe.binding.packet.qualification,
  ).toBe("conditional-trace-register-value");
  expect(section(current.draft.draft_text)).toContain("局部门控线索：未知");
  expect(current.draft.draft_text).toContain("条件化");
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
});

it("keeps the original 16-bit carry/borrow recipe instead of fabricating a byte threshold", async () => {
  const sample = await gameplayComparisonStoredDependencyFixture(
      "snes",
      "word-carry-borrow",
    ),
    current = inspect(sample.source),
    text = section(current.draft.draft_text);
  const card = onlyStored(current.cards);
  if (card.comparison === null) throw new Error("Missing original word CMP");
  expect(card.comparison.width_bits).toBe(16);
  expect(storedEvidence(card.exits[0]!).short).toEqual({
    kind: "original-condition",
    width_bits: 16,
  });
  expect(new Set(card.writes.map((item) => item.write_byte_position))).toEqual(
    new Set([0, 1]),
  );
  expect(text).toContain("原 16 位数值处理未简写");
  expect(current.draft.draft_text).toContain("ADC");
  expect(current.draft.draft_text).toContain("SBC");
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
});

it.each(["unknown-carry", "decimal-true", "opaque-high-sibling"] as const)(
  "preserves original %s facts and actual retained exit count",
  async (kind) => {
    const sample = await gameplaySymbolicRecipeFixture(kind),
      current = inspect(sample.source),
      before = JSON.stringify(sample.source.value_provenance),
      text = section(current.draft.draft_text);
    const card = onlyStored(current.cards);
    expect(
      card.exits.every(
        (exit) => storedEvidence(exit).short.kind === "original-condition",
      ),
    ).toBe(true);
    expect(text).toContain("数值处理未简写");
    expect(current.draft.draft_text).toContain(
      kind === "unknown-carry" ? "ROL" : "ADC",
    );
    expect(card.exits).toHaveLength(kind === "opaque-high-sibling" ? 2 : 1);
    if (kind === "unknown-carry") {
      expect(current.draft.draft_text).toContain("C=未知");
      expect(
        current.clues.value_provenance!.comparisons![0]!.flags_after.z.value,
      ).toBeNull();
    }
    if (kind === "decimal-true")
      expect(current.draft.draft_text).toContain("D=开启");
    if (kind === "opaque-high-sibling")
      expect(current.draft.draft_text).toContain("未知");
    expect(JSON.stringify(sample.source.value_provenance)).toBe(before);
    expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
  },
);
