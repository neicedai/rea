import { beforeAll, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { parseNesHeader } from "../nes.js";
import { discoverNesCode } from "../nesCodeDiscoveryDerivation.js";
import {
  discoverNesCodeInputSchema,
  nesCodeDiscoveryReportSchema,
} from "../nesCodeDiscovery.js";
import { adaptNesGameplaySource } from "./nesGameplaySource.js";
import type { GameplaySource } from "./cartridgeGameplay.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import {
  nesStateChangeFixture,
  snesStateChangeFixture,
} from "./gameplayStateChanges.fixture.js";
import { gameplayFlowDraftCardsFixture as originalViews } from "./gameplayFlowDraftCards.fixture.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { GameplayExitConsequenceIndex } from "./gameplayExitConsequences.js";
import { gameplayPlayGuideInputs } from "./gameplayPlayGuideInputs.js";
import { projectGameplayConditionDecision } from "./gameplayConditionDecision.js";
import { projectGameplayFlowDraftCards } from "./gameplayFlowDraftCards.js";
import { gameplayFlowDraftText } from "./gameplayFlowDraftNarrative.js";
import {
  projectGameplayExitActionCards,
  type GameplayExitActionView,
} from "./gameplayExitActionCards.js";
import { gameplayExitActionCardLines } from "./gameplayExitActionNarrative.js";
import {
  gameplayEffectControlGame,
  nesGameplayEffectControlCartridge,
  snesGameplayEffectControlCartridge,
} from "../../../tests/fixtures/cartridgeGameplayEffectControlCartridges.js";

type Sample = { source: GameplaySource; raw: unknown };
const evidence = `ev_${"a".repeat(64)}`;
let clones: Sample, nes: Sample;
const cloneLiteral = snesGameplayEffectControlCartridge("sfc-rejoin-clones");

async function nesDiscovery(): Promise<Sample> {
  const literal = nesGameplayEffectControlCartridge(),
    parsed = parseNesHeader(literal.bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const path = "/synthetic/exit-action-discovery.nes",
    raw = nesCodeDiscoveryReportSchema.parse({
      artifact: {
        path,
        bytes: literal.bytes.length,
        sha256: createHash("sha256").update(literal.bytes).digest("hex"),
      },
      header: parsed.value,
      code_discovery: await discoverNesCode(
        parsed.value,
        literal.bytes.subarray(16, 16 + 16384),
        discoverNesCodeInputSchema.parse({ path, ...literal.request }),
      ),
      limitations: ["Authored conditional source, not observed gameplay."],
    });
  return { raw, source: adaptNesGameplaySource(raw) };
}

beforeAll(async () => {
  [clones, nes] = await Promise.all([
    snesStateChangeFixture([...cloneLiteral.program], {
      bytes: cloneLiteral.bytes,
    }),
    nesDiscovery(),
  ]);
});

function prepare(sample: Sample, game?: GameplayGameInput) {
  const sourceBefore = JSON.stringify(sample.source),
    rawBefore = JSON.stringify(sample.raw),
    current = originalViews(sample.source, game),
    index = new GameplayExitConsequenceIndex(current.query, current.gates),
    views: GameplayExitActionView[] = current.views.map((view) => {
      const rule = view.query.index.rules.get(view.query.owner.condition_ref);
      return {
        query: view.query,
        position: view.position,
        consequences: rule === undefined ? null : index.get(rule),
        decision: projectGameplayConditionDecision(view.query),
        input: gameplayPlayGuideInputs(view.query),
      };
    }),
    cards = projectGameplayExitActionCards({ views, covered: [], game });
  expect(JSON.stringify(sample.source)).toBe(sourceBefore);
  expect(JSON.stringify(sample.raw)).toBe(rawBefore);
  return {
    ...current,
    original_views: current.views,
    old_cards: current.cards,
    views,
    cards,
    game,
  };
}
function text(current: ReturnType<typeof prepare>) {
  return gameplayFlowDraftText({
    cards: [],
    actions: current.cards,
    game: current.game,
    labels: current.labels,
  })!;
}
function gameFor(sample: Sample): GameplayGameInput {
  const report = projectCartridgeGameplay(sample.source, evidence),
    input = report.input_candidates[0]!;
  return {
    id: "original-input",
    title: "Caller reading scope",
    entry_point_ids: [sample.source.entries[0]!.point_id!],
    objective: null,
    controls: [
      {
        id: "bit",
        access_ref: input.access_ref,
        mask: 128,
        button: "CallerMask",
        description: "Exact mask meaning remains unverified",
      },
      {
        id: "whole",
        access_ref: input.access_ref,
        mask: null,
        button: "WholeInput",
        description: "Independent whole-byte label",
      },
    ],
    variables: [],
    outcomes: [],
  };
}

it("creates a leading flow from untouched SFC same-cell arms without a post-write comparison or merged events", () => {
  const report = projectCartridgeGameplay(clones.source, evidence),
    game = gameplayEffectControlGame(report, cloneLiteral),
    stores = report.state_changes.filter(
      (effect) =>
        effect.point.address === cloneLiteral.addresses.leftWrite ||
        effect.point.address === cloneLiteral.addresses.rightWrite,
    );
  for (const [index, effect] of stores.entries())
    game.variables.push({
      id: `arm-${index}`,
      space: "snes-wram",
      address: 0x900,
      at_point_ids: [effect.point.id],
      label: `CallerArm${index}`,
      description: "Meaning only at this original store",
    });
  const current = prepare(clones, game),
    full = text(current);
  expect(current.clues.value_provenance?.comparisons ?? []).toEqual([]);
  expect(current.cards.length).toBeGreaterThan(0);
  expect(current.old_cards).toEqual([]);
  expect(
    current.cards.filter((card) =>
      card.projection.items.some((item) =>
        stores.some((effect) => effect.point === item.effect.point),
      ),
    ).length,
  ).toBeGreaterThan(0);
  const actualStores = current.clues.state_changes.filter((effect) =>
    stores.some((entry) => entry.point === effect.point),
  );
  expect(actualStores).toHaveLength(2);
  expect(actualStores[0]).not.toBe(actualStores[1]);
  expect(actualStores.map((effect) => effect.writes[0]!.address)).toEqual([
    0x900, 0x900,
  ]);
  for (const [index, effect] of actualStores.entries()) {
    const linked = current.cards.filter((card) =>
      card.projection.items.some((item) => item.effect === effect),
    );
    expect(linked.length).toBeGreaterThan(0);
    for (const card of linked) {
      const item = card.projection.items.find(
        (entry) => entry.effect === effect,
      )!;
      expect(item.description.text).toContain(`CallerArm${index}`);
      expect(item.description.text).not.toContain(`CallerArm${1 - index}`);
      expect(
        item.relations.some((relation) => relation.kind === "local-gate"),
      ).toBe(true);
    }
  }
  for (const card of current.cards)
    for (const item of card.projection.items)
      if (item.effect.operation === "increment")
        expect(
          item.relations.every((relation) => relation.kind === "region"),
        ).toBe(true);
  expect(full).toContain("玩法流程草稿\n");
  expect(full).toContain("原出口动作 1：");
  expect(full).toContain("不是已确认的玩家动作");
  expect(full).toContain("不推定按键的充分作用、更新次数或胜负");
  const projected = projectCartridgeGameplay(clones.source, evidence, [game]);
  expect(projected.game_drafts[0]!.draft_text).toContain("原出口动作 1：");
  expect(
    current.cards.every(
      (card) => card.projection.source?.operation === "discover_snes_code",
    ),
  ).toBe(true);
});

it("keeps native NES discovery updates readable with unknown values and original source qualification", () => {
  const report = projectCartridgeGameplay(nes.source, evidence),
    game = gameplayEffectControlGame(
      report,
      nesGameplayEffectControlCartridge(),
    ),
    current = prepare(nes, game),
    full = text(current),
    effects = current.cards
      .flatMap((card) => card.projection.items)
      .filter((item) => item.effect.operation === "increment");
  expect(current.clues.value_provenance?.comparisons ?? []).toEqual([]);
  expect(current.old_cards).toEqual([]);
  expect(effects.length).toBeGreaterThan(0);
  for (const item of effects) {
    expect(item.effect.writes.every((write) => write.value === null)).toBe(
      true,
    );
    expect(item.description.text).toContain("未知");
  }
  expect(full).toContain("本次局部发现路径");
  expect(full).toContain("CallerCounter");
  expect(full).not.toContain("$00 → 写入值 $01");
  expect(full).toContain("原出口动作 1：");
});

it.each([false, true])(
  "retains an input-annihilating %s-width condition's real subsequent store without restoring input labels",
  async (word) => {
    const sample = await snesStateChangeFixture(
        word
          ? [
              0xc2, 0x20, 0xad, 0x18, 0x42, 0x29, 0, 0, 0xf0, 1, 0xea, 0xa9,
              0x34, 0x12, 0x8d, 0, 9, 0xdb,
            ]
          : [
              0xad, 0x18, 0x42, 0x29, 0, 0xf0, 1, 0xea, 0xa9, 1, 0x8d, 0, 9,
              0xdb,
            ],
      ),
      current = prepare(sample, gameFor(sample)),
      full = text(current);
    expect(current.cards.length).toBeGreaterThan(0);
    for (const card of current.cards) {
      expect(
        card.projection.rule.condition.subjects.filter(
          (subject) => subject.kind === "input-read",
        ),
      ).toEqual([]);
      expect(card.views.every((view) => view.input.inputs.length === 0)).toBe(
        true,
      );
      expect(
        card.projection.items.some((item) => item.effect.operation === "store"),
      ).toBe(true);
    }
    expect(full).not.toMatch(/CallerMask|WholeInput/u);
    expect(full).toContain("尚无此原视图保留的输入来源");
    expect(full).toContain("原出口动作 1：");
  },
);

it("preserves a native partial word's possible byte and certainty without declaring a complete word result", async () => {
  const sample = await snesStateChangeFixture([
      0xad, 0x18, 0x42, 0x29, 0x80, 0xf0, 9, 0xc2, 0x20, 0xa9, 0x34, 0x12, 0x8d,
      0xff, 0x1f, 0xdb, 0xdb,
    ]),
    current = prepare(sample),
    item = current.cards
      .flatMap((card) => card.projection.items)
      .find((entry) => entry.effect.width_bits === 16)!;
  expect(item).toBeDefined();
  expect(item.effect.write_facts).toContainEqual(
    expect.objectContaining({
      phase: "store",
      certainty: "definite",
      byte_position: 0,
    }),
  );
  expect(item.effect.write_facts).toContainEqual(
    expect.objectContaining({
      phase: "unclassified",
      certainty: "possible",
      byte_position: null,
    }),
  );
  expect(item.description.text).toContain("可能写入");
  expect(item.description.text).not.toContain("写入结果为 $1234");
  expect(item.description.text).not.toContain("实际操作前值");
});

it("retains a conditional NES trace's dummy/result as one original post-condition event", async () => {
  const sample = await nesStateChangeFixture(
      [0xa9, 0, 0xf0, 1, 0xea, 0xe6, 2, 2],
      "trace",
    ),
    current = prepare(sample),
    entries = current.cards
      .flatMap((card) => card.projection.items)
      .filter((item) => item.effect.operation === "increment");
  expect(entries).toHaveLength(1);
  expect(entries[0]!.effect.write_facts.map((fact) => fact.phase)).toEqual([
    "rmw-dummy",
    "rmw-result",
  ]);
  expect(entries[0]!.relations.map((relation) => relation.kind)).toEqual([
    "region",
  ]);
  const full = text(current);
  expect(full).toContain("本次条件化追踪");
  expect(full).toContain("总线中间写入");
  expect(full).toContain("原出口动作 1：");
});

it("suppresses only old cards holding the same original rule and projection, never an equal-looking replacement", async () => {
  const literal = snesGameplayEffectControlCartridge("sfc-game-mode"),
    sample = await snesStateChangeFixture([...literal.program], {
      bytes: literal.bytes,
    }),
    current = prepare(sample),
    old = projectGameplayFlowDraftCards(
      current.original_views.map((view) => ({
        ...view,
        consequences: current.views.find(
          (entry) =>
            entry.query.owner === view.query.owner &&
            entry.position === view.position,
        )!.consequences,
      })),
      current.gates,
      undefined,
    ),
    projection = old
      .flatMap((card) => card.exits.flatMap((exit) => exit.consequences))
      .find((entry) => entry.items.length > 0)!;
  expect(projection).toBeDefined();
  const views = current.views.filter(
    (view) => view.consequences === projection,
  );
  expect(views.length).toBeGreaterThan(0);
  expect(
    projectGameplayExitActionCards({ views, covered: old, game: undefined }),
  ).toEqual([]);
  const independent = { ...projection },
    remaining = projectGameplayExitActionCards({
      views: views.map((view) => ({ ...view, consequences: independent })),
      covered: old,
      game: undefined,
    });
  expect(remaining).toHaveLength(1);
  expect(remaining[0]!.projection).toBe(independent);
});

it("deduplicates original owner navigation and rejects borrowed rule/projection or out-of-scope views", () => {
  const current = prepare(clones),
    view = current.views.find((entry) => entry.consequences?.items.length)!;
  expect(view).toBeDefined();
  const once = projectGameplayExitActionCards({
      views: [view],
      covered: [],
      game: undefined,
    }),
    duplicate = projectGameplayExitActionCards({
      views: [view, view],
      covered: [],
      game: undefined,
    });
  expect(duplicate).toEqual(once);
  expect(duplicate[0]!.views).toHaveLength(1);
  const projection = view.consequences!,
    narrow = new Set(view.query.scope),
    interior = projection.region.point_ids.find(
      (point) =>
        point !== projection.rule.branch.id &&
        projection.items.every((item) => item.effect.point.id !== point),
    )!;
  expect(interior).toBeDefined();
  narrow.delete(interior);
  expect(narrow.has(projection.rule.branch.id)).toBe(true);
  expect(
    projection.items.every((item) => narrow.has(item.effect.point.id)),
  ).toBe(true);
  for (const invalid of [
    { ...view, position: -1 },
    { ...view, position: Number.NaN },
    { ...view, query: { ...view.query, scope: new Set<string>() } },
    { ...view, query: { ...view.query, scope: narrow } },
    { ...view, query: { ...view.query, scope: new Set(view.query.scope) } },
    { ...view, query: { ...view.query, labels: { ...view.query.labels } } },
    { ...view, consequences: { ...projection, rule: { ...projection.rule } } },
    {
      ...view,
      query: {
        ...view.query,
        owner: { ...view.query.owner, condition_ref: "/missing/original-rule" },
      },
    },
  ])
    expect(
      projectGameplayExitActionCards({
        views: [invalid],
        covered: [],
        game: undefined,
      }),
    ).toEqual([]);
  expect(
    projectGameplayExitActionCards({ views: [], covered: [], game: undefined }),
  ).toEqual([]);
});

it("admits producer, renderer and action-block strings under the effective policy before mutation", () => {
  const current = prepare(clones),
    snapshot = JSON.stringify({
      source: clones.source,
      owners: current.owners,
      cards: current.cards,
    }),
    error = new Error("action capacity");
  expect(() =>
    projectGameplayExitActionCards({
      views: current.views,
      covered: [],
      game: undefined,
      allocation: {
        reserve() {
          throw error;
        },
      },
    }),
  ).toThrow(error);
  const policy = {
      reserve() {},
      checkString() {
        throw error;
      },
    },
    labels = { ...current.labels, allocation: policy };
  expect(() =>
    gameplayExitActionCardLines(current.cards[0]!, 0, { labels }),
  ).toThrow(error);
  expect(() =>
    gameplayFlowDraftText({
      cards: [],
      actions: current.cards,
      game: undefined,
      labels: current.labels,
      allocation: {
        reserve() {},
        checkString(_length, phase) {
          if (phase === "flow-draft-action-block") throw error;
        },
      },
    }),
  ).toThrow(error);
  expect(
    JSON.stringify({
      source: clones.source,
      owners: current.owners,
      cards: current.cards,
    }),
  ).toBe(snapshot);
});
