import { beforeAll, expect, it } from "vitest";
import { gameplayStoredGateConnectionFixture } from "./gameplayStoredGateConnection.fixture.js";
import { gameplayComparisonStoredDependencyFixture } from "./gameplayComparisonStoredDependencies.fixture.js";
import { gameplayFlowDraftCardsFixture } from "./gameplayFlowDraftCards.fixture.js";
import { gameplayFlowDraftShortCondition } from "./gameplayFlowDraftShortCondition.js";
import type { GameplayStoredComparisonRecipe } from "./gameplayStoredComparisonRecipes.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

let main: GameplayStoredComparisonRecipe, chain: GameplayStoredComparisonRecipe;
function storedRecipe(
  source: Parameters<typeof gameplayFlowDraftCardsFixture>[0],
) {
  for (const card of gameplayFlowDraftCardsFixture(source).cards)
    for (const exit of card.exits)
      for (const evidence of exit.evidence)
        if (evidence.kind === "stored-register") return evidence.recipe;
  throw new Error("Missing original stored-register evidence");
}
beforeAll(async () => {
  const [a, b] = await Promise.all([
    gameplayStoredGateConnectionFixture("main"),
    gameplayComparisonStoredDependencyFixture("nes", "logical"),
  ]);
  main = storedRecipe(a.source);
  chain = storedRecipe(b.source);
});

it("shortens a complete unknown-valued historical byte and preserves all original AND masks without folding zero", () => {
  const short = gameplayFlowDraftShortCondition(main),
    masked = gameplayFlowDraftShortCondition(chain);
  expect(main.binding.write.value).toBeNull();
  expect(short).toMatchObject({
    kind: "byte-check",
    left: { kind: "historical-byte", masks: [15], write_byte_position: 0 },
    right: { kind: "literal-byte", value: 2 },
    annihilator: false,
  });
  expect(masked).toMatchObject({
    kind: "byte-check",
    left: { kind: "historical-byte", masks: [15, 0] },
    right: { kind: "literal-byte", value: 0 },
    annihilator: true,
  });
  if (short.kind === "byte-check" && short.left.kind === "historical-byte")
    expect(short.left.write).toBe(main.binding.write);
});

it("does not promote sampled known scalars or complete bit masks into comparison or AND literals", () => {
  const before = structuredClone(main);
  for (const value of [2, 15]) {
    const copy = structuredClone(main),
      index = copy.nodes.findIndex(
        (node) => node.kind === "constant" && node.value === value,
      );
    expect(index).toBeGreaterThanOrEqual(0);
    // Typed presentation-boundary variant, not a native execution.
    (copy.nodes as (typeof copy.nodes)[number][])[index] = {
      kind: "unknown",
      width_bits: 8,
      reason: "original-unknown",
      source: {
        kind: "unknown",
        width_bits: 8,
        id: "typed sampled leaf",
        point_id: copy.binding.comparison.point_id,
        source_refs: copy.binding.comparison.source_refs,
        value: { value, bits: { known_mask: 255, value } },
      },
    };
    expect(gameplayFlowDraftShortCondition(copy)).toEqual({
      kind: "original-condition",
      width_bits: 8,
    });
  }
  expect(main).toEqual(before);
});

it("preserves operand direction and a certified selected high write byte in typed short-condition variants", () => {
  const rhs = gameplayFlowDraftShortCondition({
    ...main,
    left: main.right,
    right: main.left,
  });
  expect(rhs).toMatchObject({
    kind: "byte-check",
    left: { kind: "literal-byte", value: 2 },
    right: { kind: "historical-byte", masks: [15] },
  });
  const high = structuredClone(main);
  for (const node of high.nodes)
    if (node.kind === "stored")
      for (const binding of node.bindings)
        binding.packet.write_byte_position = 1;
  expect(gameplayFlowDraftShortCondition(high)).toMatchObject({
    kind: "byte-check",
    left: { kind: "historical-byte", write_byte_position: 1 },
  });
});

it("fails closed for malformed transport cycles, selected word bytes and inconsistent historical aliases", () => {
  const byte = main.right[0]!,
    cycle = structuredClone(main),
    nodes = cycle.nodes as (typeof cycle.nodes)[number][];
  nodes[byte.node] = {
    kind: "transport",
    width_bits: 8,
    input: { ...byte },
    source: {
      id: "typed cyclic transport",
      point_id: main.binding.comparison.point_id,
      source_refs: main.binding.comparison.source_refs,
      kind: "transport",
      width_bits: 8,
      source: { node_id: "typed cyclic transport", byte_position: 0 },
    },
  };
  expect(gameplayFlowDraftShortCondition(cycle).kind).toBe(
    "original-condition",
  );
  expect(
    gameplayFlowDraftShortCondition({
      ...main,
      left: [{ ...main.left[0]!, byte_position: 1 }],
    }).kind,
  ).toBe("original-condition");
  const aliases = structuredClone(main),
    changed = aliases.nodes as (typeof aliases.nodes)[number][];
  for (const [index, node] of changed.entries())
    if (node.kind === "stored")
      changed[index] = {
        ...node,
        bindings: [
          ...node.bindings,
          { ...node.bindings[0]!, write: { ...node.bindings[0]!.write } },
        ],
      };
  expect(gameplayFlowDraftShortCondition(aliases).kind).toBe(
    "original-condition",
  );
});

it("precharges its linear byte index and mask list without mutating the original recipe", () => {
  const before = structuredClone(main),
    refused = new Error("short recipe allocation refused");
  for (const phase of [
    "draft-flow-short-condition",
    "draft-flow-short-index",
    "draft-flow-short-path",
    "draft-flow-short-mask",
  ]) {
    const allocation: GameplayAllocation = {
      reserve(_bytes, current) {
        if (current === phase) throw refused;
      },
    };
    expect(() => gameplayFlowDraftShortCondition(main, allocation)).toThrow(
      refused,
    );
  }
  expect(main).toEqual(before);
});
