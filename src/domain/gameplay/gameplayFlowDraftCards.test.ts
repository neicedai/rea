import { beforeAll, expect, it } from "vitest";
import { gameplayStoredGateConnectionFixture } from "./gameplayStoredGateConnection.fixture.js";
import { gameplayFlowDraftCardsFixture } from "./gameplayFlowDraftCards.fixture.js";
import {
  projectGameplayFlowDraftCards,
  type GameplayFlowDraftView,
} from "./gameplayFlowDraftCards.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { GameplayExitConsequenceViews } from "./gameplayExitConsequenceViews.js";

let frame: ReturnType<typeof gameplayFlowDraftCardsFixture>,
  view: GameplayFlowDraftView;
beforeAll(async () => {
  const sample = await gameplayStoredGateConnectionFixture("main");
  frame = gameplayFlowDraftCardsFixture(sample.source);
  view = frame.views.find((candidate) =>
    candidate.stored.some((row) => row.recipe !== undefined),
  )!;
});

it("deduplicates the original event/exit while retaining all original owner positions and no private grouping state", () => {
  const original = JSON.stringify(frame.owners),
    repeated = { ...view, position: 100 },
    all = projectGameplayFlowDraftCards(
      [...frame.views, view, repeated, repeated],
      frame.gates,
      undefined,
    ),
    effect = view.stored.find((row) => row.recipe !== undefined)!.recipe!
      .binding.effect,
    cards = all.filter((card) => card.effect === effect);
  expect(cards).toHaveLength(1);
  const card = cards[0]!;
  expect(card.exits).toHaveLength(2);
  expect(card.writes).toHaveLength(1);
  expect(
    card.exits
      .find(
        (exit) =>
          exit.rule ===
          view.stored.find((row) => row.recipe !== undefined)!.recipe!.binding
            .rule,
      )!
      .views.map((item) => item.position),
  ).toEqual([view.position, 100]);
  expect(Object.keys(card).sort()).toEqual([
    "branch",
    "comparison",
    "effect",
    "exits",
    "flag",
    "gates",
    "update",
    "writes",
  ]);
  for (const exit of card.exits)
    expect(Object.keys(exit).sort()).toEqual([
      "candidates",
      "consequences",
      "decisions",
      "evidence",
      "rule",
      "substitutions",
      "views",
    ]);
  expect(JSON.stringify(frame.owners)).toBe(original);
});

it("rejects borrowed event/comparison/rule identities and unscoped or invalid source navigation", () => {
  const row = view.stored.find((item) => item.recipe !== undefined)!,
    recipe = row.recipe!;
  for (const binding of [
    { ...recipe.binding, effect: { ...recipe.binding.effect } },
    { ...recipe.binding, comparison: { ...recipe.binding.comparison } },
    { ...recipe.binding, rule: { ...recipe.binding.rule } },
  ])
    expect(
      projectGameplayFlowDraftCards(
        [{ ...view, stored: [{ ...row, recipe: { ...recipe, binding } }] }],
        frame.gates,
        undefined,
      ),
    ).toEqual([]);
  for (const point of [
    recipe.binding.effect.point.id,
    recipe.binding.comparison.point_id,
    recipe.binding.rule.branch.id,
  ]) {
    const scope = new Set(view.query.scope);
    scope.delete(point);
    expect(
      projectGameplayFlowDraftCards(
        [{ ...view, query: { ...view.query, scope } }],
        frame.gates,
        undefined,
      ),
    ).toEqual([]);
  }
  for (const position of [-1, 0.5])
    expect(
      projectGameplayFlowDraftCards(
        [{ ...view, position }],
        frame.gates,
        undefined,
      ),
    ).toEqual([]);
});

it("does not infer an exit or promote a same-named caller outcome without its original candidate support", () => {
  const row = view.stored.find((item) => item.recipe !== undefined)!,
    recipe = row.recipe!,
    game = {
      id: "typed",
      title: "Typed annotation contract",
      entry_point_ids: [],
      controls: [],
      variables: [],
      objective: null,
      outcomes: [
        {
          id: "unowned",
          kind: "win" as const,
          edge_ref: recipe.binding.rule.edge_ref,
          description: "No original support",
        },
      ],
    },
    cards = projectGameplayFlowDraftCards(
      [{ ...view, stored: [row] }],
      frame.gates,
      game,
    );
  expect(cards).toHaveLength(1);
  expect(cards[0]!.exits).toHaveLength(1);
  expect(cards[0]!.exits[0]!.candidates).toEqual([]);
  expect(cards[0]!.exits[0]!.rule).toBe(recipe.binding.rule);
});

it("keeps different tested flags independent at the admitted presentation boundary", () => {
  const row = view.stored.find((item) => item.recipe !== undefined)!,
    recipe = row.recipe!,
    rule = {
      ...recipe.binding.rule,
      edge_ref: `${recipe.binding.rule.edge_ref}/typed-c`,
      condition: {
        ...recipe.binding.rule.condition,
        flag: "c" as const,
        predicate: {
          kind: "comparison" as const,
          width_bits: 8 as const,
          operator: "unsigned-ge" as const,
          operand: null,
        },
      },
    },
    rules = new Map(view.query.index.rules);
  rules.set(rule.edge_ref, rule);
  // A typed grouping variant only; no native branch is claimed to test two flags.
  const other = {
      ...view,
      query: {
        ...view.query,
        owner: { ...view.query.owner, condition_ref: rule.edge_ref },
        index: { ...view.query.index, rules },
      },
      stored: [
        { ...row, recipe: { ...recipe, binding: { ...recipe.binding, rule } } },
      ],
    },
    cards = projectGameplayFlowDraftCards(
      [view, other],
      frame.gates,
      undefined,
    );
  expect(cards.map((card) => card.flag)).toEqual(["z", "c"]);
  expect(cards.every((card) => card.effect === recipe.binding.effect)).toBe(
    true,
  );
  expect(cards.every((card) => card.branch.id === rule.branch.id)).toBe(true);
});

it("precharges group, view, write, candidate and final representation growth under either policy entry", () => {
  const refused = new Error("flow-card expansion refused"),
    before = JSON.stringify(frame.owners);
  for (const phase of [
    "draft-flow-groups",
    "draft-flow-event",
    "draft-flow-comparison",
    "draft-flow-branch",
    "draft-flow-card",
    "draft-flow-write",
    "draft-flow-exit",
    "draft-flow-owner",
    "draft-flow-view",
    "gameplay-outcome-index",
    "draft-flow-final-card",
    "draft-flow-card-list",
    "draft-flow-context",
    "flow-update",
    "flow-update-saves",
    "draft-value-recipe",
    "draft-flow-decision-views",
    "draft-flow-decision-view",
    "condition-decision",
    "comparison-state-transitions",
    "draft-flow-decision",
    "exit-consequence-contexts",
    "exit-consequence-context",
    "exit-consequence-index",
    "exit-consequence-context-owner",
    "exit-consequence-frontiers",
    "exit-consequence-projection",
    "exit-consequence-region-index",
    "exit-consequence-items",
  ]) {
    const allocation: GameplayAllocation = {
      reserve(_bytes, current) {
        if (current === phase) throw refused;
      },
    };
    expect(() =>
      projectGameplayFlowDraftCards(
        frame.views,
        frame.gates,
        undefined,
        allocation,
      ),
    ).toThrow(refused);
    const labeled = frame.views.map((item) => ({
      ...item,
      query: {
        ...item.query,
        allocation: undefined,
        labels: { ...item.query.labels, allocation },
      },
    }));
    expect(() =>
      projectGameplayFlowDraftCards(labeled, frame.gates, undefined),
    ).toThrow(refused);
  }
  expect(JSON.stringify(frame.owners)).toBe(before);
});

it("uses the explicit request policy for physical evidence and update-source expansion without mutating source contexts", () => {
  const rejected = new Error("superseded source policy"),
    sourcePolicy: GameplayAllocation = {
      reserve() {
        throw rejected;
      },
    },
    explicit: GameplayAllocation = { reserve() {} },
    views = frame.views.map((item) => ({
      ...item,
      query: {
        ...item.query,
        allocation: sourcePolicy,
        labels: { ...item.query.labels, allocation: sourcePolicy },
      },
    }));
  expect(() =>
    projectGameplayFlowDraftCards(views, frame.gates, undefined, explicit),
  ).not.toThrow();
  for (const item of views) {
    expect(item.query.allocation).toBe(sourcePolicy);
    expect(item.query.labels.allocation).toBe(sourcePolicy);
  }
});

it("keeps exit-consequence caches within their effective resource policy and honors an explicit policy", () => {
  const refused = new Error("new policy refused consequence expansion"),
    first: GameplayAllocation = { reserve() {} },
    second: GameplayAllocation = {
      reserve(_bytes, phase) {
        if (phase === "exit-consequence-context") throw refused;
      },
    },
    inherited: GameplayAllocation = {
      reserve() {
        throw refused;
      },
    },
    cache = new GameplayExitConsequenceViews(frame.gates),
    original = view.query;
  expect(cache.get({ ...original, allocation: first })).not.toBeNull();
  expect(() => cache.get({ ...original, allocation: second })).toThrow(refused);
  const explicit = new GameplayExitConsequenceViews(frame.gates, first),
    caller = {
      ...original,
      allocation: inherited,
      labels: { ...original.labels, allocation: inherited },
    };
  expect(() => explicit.get(caller)).not.toThrow();
  expect(caller.allocation).toBe(inherited);
  expect(caller.labels.allocation).toBe(inherited);
});
