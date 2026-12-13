import { beforeAll, expect, it } from "vitest";
import { gameplayComparisonStateFixture } from "./gameplayComparisonStatePredicate.fixture.js";
import { gameplayComparisonStoredDependencyProgram } from "./gameplayComparisonStoredDependencies.fixture.js";
import { gameplayStoredResultConditionNarratives } from "./gameplayStoredResultConditionNarratives.js";
import { indexGameplayPlayGuideFacts } from "./gameplayPlayGuideFacts.js";
import { gameplayScopedStoredComparisonBindings } from "./gameplayStoredComparisonBindings.js";
import { gameplayStoredComparisonRecipes } from "./gameplayStoredComparisonRecipes.js";
import { gameplayValueId } from "./gameplayValueProvenanceGraph.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayValueNode } from "./gameplayValueProvenance.js";

type Sample = Awaited<ReturnType<typeof gameplayComparisonStateFixture>>;
async function fixture(kind: "logical" | "word-carry-borrow") {
  const literal = gameplayComparisonStoredDependencyProgram("snes", kind);
  return gameplayComparisonStateFixture(literal.program, {
    word: literal.word,
  });
}
function context(sample: Sample) {
  const added = gameplayStoredResultConditionNarratives({
      ...sample.guide,
      outcome_supports: new Map(),
    }),
    owner = [...sample.guide.owners, ...added.summaries].find(
      (item) => item.relation === "condition",
    )!,
    query = {
      scope: sample.scope,
      labels: sample.guide.labels,
      index: indexGameplayPlayGuideFacts(sample.guide),
    },
    rule = query.index.rules.get(owner.condition_ref)!;
  return {
    query,
    bindings: gameplayScopedStoredComparisonBindings(rule, query),
  };
}
let logical: Sample, word: Sample;
beforeAll(async () => {
  [logical, word] = await Promise.all([
    fixture("logical"),
    fixture("word-carry-borrow"),
  ]);
});

it("reconstructs the whole original comparison and both literal siblings without simplifying AND0", () => {
  const { query, bindings } = context(logical),
    before = structuredClone(logical.clues),
    recipes = gameplayStoredComparisonRecipes(bindings, query),
    recipe = recipes[0]!;
  expect(recipes).toHaveLength(1);
  expect(recipe.left).toHaveLength(1);
  expect(recipe.right).toHaveLength(1);
  expect(
    recipe.nodes
      .filter((node) => node.kind === "operation")
      .map((node) => node.source.operator),
  ).toEqual(["AND", "AND"]);
  expect(
    recipe.nodes
      .filter((node) => node.kind === "constant")
      .map((node) => node.value)
      .sort((a, b) => a - b),
  ).toEqual([0, 0, 15]);
  expect(recipe.nodes.filter((node) => node.kind === "stored")).toHaveLength(1);
  expect(recipe.source_refs).toEqual(
    expect.arrayContaining(bindings[0]!.packet.source_refs),
  );
  expect(logical.clues).toEqual(before);
});

it("preserves one complete word operation with all low/high inputs and byte extraction", () => {
  const { query, bindings } = context(word),
    recipe = gameplayStoredComparisonRecipes(bindings, query)[0]!,
    operations = recipe.nodes.filter((node) => node.kind === "operation");
  expect(operations).toHaveLength(2);
  for (const node of operations) {
    expect(node.width_bits).toBe(16);
    expect(node.left).toHaveLength(2);
    expect(node.right).toHaveLength(2);
  }
  const originalOutput = recipe.left.map((byte) => {
    let result = byte;
    while (recipe.nodes[result.node]!.kind === "transport") {
      const node = recipe.nodes[result.node]!;
      if (node.kind === "transport") result = node.input;
    }
    return result;
  });
  expect(originalOutput[0]!.node).toBe(originalOutput[1]!.node);
  expect(originalOutput.map((byte) => byte.byte_position)).toEqual([0, 1]);
  expect(recipe.nodes.filter((node) => node.kind === "stored")).toHaveLength(2);
  const lowOnly = gameplayStoredComparisonRecipes(
    bindings.filter(
      (binding) => binding.packet.shared_source.byte_position === 0,
    ),
    query,
  )[0]!;
  expect(lowOnly.nodes.filter((node) => node.kind === "stored")).toHaveLength(
    1,
  );
  expect(
    lowOnly.nodes.some(
      (node) =>
        node.kind === "operation" &&
        node.source.id === bindings[0]!.packet.shared_source.node_id,
    ),
  ).toBe(true);
  expect(lowOnly.nodes.length).toBeGreaterThan(recipe.nodes.length);
});

it("does not turn an out-of-scope, missing or opaque sampled sibling into a literal", () => {
  const { query, bindings } = context(logical),
    comparison = bindings[0]!.comparison,
    values = new Map(query.index.values),
    original = values.get(gameplayValueId(comparison.right[0].node_id))!;
  for (const kind of ["scope", "missing", "opaque"] as const) {
    const selected = new Map(values),
      scope = new Set(query.scope);
    if (kind === "scope") scope.delete(original.point_id);
    if (kind === "missing") selected.delete(gameplayValueId(original.id));
    if (kind === "opaque")
      selected.set(gameplayValueId(original.id), {
        ...original,
        kind: "unknown",
        width_bits: 8,
        value: { value: 0, bits: { known_mask: 255, value: 0 } },
      });
    const recipe = gameplayStoredComparisonRecipes(bindings, {
        ...query,
        scope,
        index: { ...query.index, values: selected },
      })[0]!,
      node = recipe.nodes[recipe.right[0]!.node]!;
    expect(node.kind).toBe("unknown");
    if (node.kind === "unknown")
      expect(node.reason).toBe(
        kind === "opaque" ? "original-unknown" : "missing-or-unscoped",
      );
  }
});

it("cuts malformed cycles to explicit unknowns using flat iterative topology", () => {
  const { query, bindings } = context(logical),
    comparison = bindings[0]!.comparison,
    values = new Map(query.index.values),
    original = values.get(gameplayValueId(comparison.right[0].node_id))!,
    cyclic: GameplayValueNode = {
      id: original.id,
      point_id: original.point_id,
      source_refs: original.source_refs,
      kind: "transport",
      width_bits: 8,
      source: { node_id: original.id, byte_position: 0 },
    };
  values.set(gameplayValueId(original.id), cyclic);
  const recipe = gameplayStoredComparisonRecipes(bindings, {
      ...query,
      index: { ...query.index, values },
    })[0]!,
    node = recipe.nodes[recipe.right[0]!.node]!;
  expect(node).toMatchObject({ kind: "unknown", reason: "cyclic" });
});

it("requires the original predicate kind, width, flag and outcome rather than replacing an unrelated condition", () => {
  const { query, bindings } = context(logical),
    original = bindings[0]!;
  for (const condition of [
    {
      ...original.rule.condition,
      predicate: {
        kind: "comparison" as const,
        width_bits: 16 as const,
        operator: "eq" as const,
        operand: null,
      },
    },
    { ...original.rule.condition, flag: "c" as const },
    { ...original.rule.condition, value: !original.rule.condition.value },
    {
      ...original.rule.condition,
      predicate: {
        kind: "zero-test" as const,
        width_bits: 8 as const,
        operation_width_bits: 8 as const,
        expression: "result" as const,
        equals_zero: true,
        mask: null,
      },
    },
  ])
    expect(
      gameplayStoredComparisonRecipes(
        [{ ...original, rule: { ...original.rule, condition } }],
        query,
      ),
    ).toEqual([]);
});

it("preflights graph expansion and proof collection through the labels-only allocation context", () => {
  const { query, bindings } = context(logical),
    before = structuredClone(logical.clues),
    refused = new Error("recipe allocation refused");
  for (const phase of [
    "draft-recipe-node",
    "draft-recipe-byte",
    "draft-recipe-topology",
    "draft-recipe-proof",
  ]) {
    const allocation: GameplayAllocation = {
      reserve(_bytes, current) {
        if (current === phase) throw refused;
      },
    };
    expect(() =>
      gameplayStoredComparisonRecipes(bindings, {
        ...query,
        labels: { ...query.labels, allocation },
      }),
    ).toThrow(refused);
  }
  expect(logical.clues).toEqual(before);
});
