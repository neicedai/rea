import {
  gameplayValueRecipe,
  type GameplayValueRecipeNode,
} from "./gameplayValueRecipes.js";
import { expect, it } from "vitest";
import {
  gameplaySymbolicRecipeFixture as fixture,
  gameplaySymbolicRecipeQuery,
  type GameplaySymbolicRecipeKind,
} from "./gameplaySymbolicRecipe.fixture.js";
import {
  gameplayComparisonStoredDependencyFixture,
  type GameplayStoredDependencyKind,
} from "./gameplayComparisonStoredDependencies.fixture.js";
import { gameplayComparisonMemoryFixture } from "./gameplayComparisonMemorySources.fixture.js";
import { resolveComparisonMemorySource as resolve } from "./gameplayComparisonMemorySources.fixture.js";
import { gameplayScopedStoredComparisonBindings } from "./gameplayStoredComparisonBindings.js";
import {
  gameplayStoredComparisonRecipes,
  type GameplayStoredComparisonRecipe,
} from "./gameplayStoredComparisonRecipes.js";
import { gameplayStoredComparisonConditionNarratives } from "./gameplayStoredComparisonConditionNarrative.js";

type Sample =
  | Awaited<ReturnType<typeof fixture>>
  | Awaited<ReturnType<typeof gameplayComparisonStoredDependencyFixture>>
  | Awaited<ReturnType<typeof gameplayComparisonMemoryFixture>>;
function inputs(node: GameplayValueRecipeNode) {
  return node.kind === "transport"
    ? [node.input]
    : node.kind === "operation"
      ? node.source.kind === "unary"
        ? node.inputs
        : [...node.left, ...node.right]
      : [];
}
function inspectNode(
  node: GameplayValueRecipeNode,
  index: number,
  context: {
    recipe: GameplayStoredComparisonRecipe;
    line: string;
    operations: Set<string>;
    sample: Sample;
  },
) {
  const { recipe, line, operations, sample } = context;
  expect(line.split(`式${index + 1} := `)).toHaveLength(2);
  for (const input of inputs(node)) {
    expect(input.node).toBeLessThan(index);
    expect(input.node).toBeGreaterThanOrEqual(0);
    expect(input.byte_position).toBeLessThan(
      recipe.nodes[input.node]!.width_bits / 8,
    );
  }
  if (node.kind === "operation") {
    expect(operations.has(node.source.id)).toBe(false);
    operations.add(node.source.id);
    expect(
      sample.report.value_provenance!.nodes.find(
        (original) => original.id === node.source.id,
      ),
    ).toBe(node.source);
    if (node.source.kind === "unary")
      expect(node.inputs).toHaveLength(node.source.sources.length);
    else {
      expect(node.left).toHaveLength(node.source.left.length);
      expect(node.right).toHaveLength(node.source.right.length);
    }
  }
}
function inspect(sample: Sample) {
  const query = gameplaySymbolicRecipeQuery(sample),
    recipes: GameplayStoredComparisonRecipe[] = [],
    lines: string[] = [];
  for (const rule of sample.report.conditional_rules) {
    const bindings = gameplayScopedStoredComparisonBindings(rule, query),
      current = gameplayStoredComparisonRecipes(bindings, query),
      rendered = gameplayStoredComparisonConditionNarratives(bindings, query);
    expect(rendered).toHaveLength(current.length);
    recipes.push(...current);
    lines.push(...rendered.map((line) => line.text));
    for (const [recipeIndex, recipe] of current.entries()) {
      const line = rendered[recipeIndex]!.text,
        operations = new Set<string>();
      expect(recipe.left).toHaveLength(
        recipe.binding.comparison.width_bits / 8,
      );
      expect(recipe.right).toHaveLength(
        recipe.binding.comparison.width_bits / 8,
      );
      for (const [index, node] of recipe.nodes.entries())
        inspectNode(node, index, { recipe, line, operations, sample });
      for (const ref of recipe.source_refs)
        expect(resolve(sample.raw, ref)).toBeDefined();
      expect(line).toContain("历史原已存字节不是 RAM 当前值");
      expect(line).toContain("不化简或重算，也不证明输入影响");
    }
  }
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
  return { recipes, lines };
}
const existing: readonly (readonly [
  "nes" | "snes",
  GameplayStoredDependencyKind,
])[] = [
  ["nes", "new-arithmetic"],
  ["snes", "new-arithmetic"],
  ["nes", "logical"],
  ["snes", "logical"],
  ["nes", "shifts"],
  ["snes", "shifts"],
  ["snes", "word-carry-borrow"],
  ["snes", "word-shifts"],
  ["snes", "word-xba-mix"],
  ["snes", "high-selection"],
  ["nes", "reload"],
  ["nes", "identity"],
  ["nes", "independent"],
  ["nes", "branch"],
  ["nes", "call"],
  ["nes", "phase"],
];
it.each(existing)(
  "renders closed original siblings once and before use for %s %s",
  async (platform, kind) => {
    const sample = await gameplayComparisonStoredDependencyFixture(
        platform,
        kind,
      ),
      { recipes, lines } = inspect(sample);
    if (["reload", "independent", "branch", "call", "phase"].includes(kind))
      expect(recipes).toEqual([]);
    else expect(recipes.length).toBeGreaterThan(0);
    for (const recipe of recipes) {
      const operations = recipe.nodes.filter(
        (node) => node.kind === "operation",
      );
      if (kind === "logical") {
        expect(
          operations.filter((node) => node.source.operator === "AND"),
        ).toHaveLength(2);
        expect(
          recipe.nodes
            .filter((node) => node.kind === "constant")
            .map((node) => node.value),
        ).toEqual(expect.arrayContaining([15, 0]));
      }
      if (kind === "word-carry-borrow") {
        const subtract = operations.find(
          (node) => node.source.operator === "SBC",
        )!;
        expect(subtract.source).toMatchObject({
          width_bits: 16,
          carry_in: true,
          decimal_mode: false,
        });
        expect(subtract.left).toHaveLength(2);
        expect(subtract.right).toHaveLength(2);
      }
      if (kind === "word-shifts")
        expect(
          operations.filter((node) => node.source.kind === "unary"),
        ).toHaveLength(4);
    }
    if (kind === "word-carry-borrow")
      expect(lines.join(" ")).toContain("借位约定为 1−C");
    if (kind.startsWith("word"))
      expect(lines.join(" ")).toContain("pack16(低：");
    if (kind === "word-shifts" || kind === "word-xba-mix")
      expect(lines.join(" ")).toMatch(/低字节\(式\d+\)|高字节\(式\d+\)/u);
  },
);

const added: readonly GameplaySymbolicRecipeKind[] = [
  "unknown-carry",
  "decimal-true",
  "unknown-decimal-checkpoint",
  "opaque-high-sibling",
  "partial-read-sibling",
];
it.each(added)(
  "keeps the actual native input distinctions for %s",
  async (kind) => {
    const sample = await fixture(kind),
      { recipes, lines } = inspect(sample),
      values = sample.report.value_provenance!,
      text = lines.join(" ");
    if (kind === "unknown-carry") {
      const rotate = values.nodes.find(
        (node) => node.kind === "unary" && node.operator === "ROL",
      )!;
      expect(rotate).toMatchObject({
        carry_in: null,
        result: [{ value: null, bits: { known_mask: 254, value: 128 } }],
      });
      expect(text).toContain("进位输入 C=未知");
      expect(text).toContain("ROL[8 位");
      expect(recipes[0]!.binding.rule.condition.outcome_basis).toBe(
        "caller-branch-choice",
      );
      expect(recipes[0]!.binding.comparison.flags_after.z.value).toBeNull();
    } else if (kind === "decimal-true") {
      expect(
        values.nodes.find((node) => node.kind === "arithmetic"),
      ).toMatchObject({
        decimal_mode: true,
        carry_in: false,
        result: [{ value: 16 }],
      });
      expect(text).toContain("D=开启");
      expect(text).toContain("SFC 65C816 按原 D 模式执行");
      expect(
        recipes[0]!.nodes.some(
          (node) => node.kind === "operation" && node.source.operator === "ADC",
        ),
      ).toBe(true);
    } else if (kind === "unknown-decimal-checkpoint") {
      const operations = values.nodes.filter(
        (node) => node.kind === "arithmetic",
      );
      expect(operations.map((node) => node.decimal_mode).sort()).toEqual([
        false,
        true,
      ]);
      expect(
        operations.map((node) => node.result[0].value).sort((a, b) => a! - b!),
      ).toEqual([10, 16]);
      expect(
        values.nodes.some(
          (node) => node.kind === "unknown" && node.value.value === 9,
        ),
      ).toBe(false);
      const query = gameplaySymbolicRecipeQuery(sample),
        literal = values.nodes.find(
          (node) => node.kind === "constant" && node.value === 9,
        );
      expect(literal).toMatchObject({
        kind: "constant",
        width_bits: 8,
        point_id: "snes-state:0",
        source_refs: ["/discovery/states/0/instruction/source_bytes/1"],
      });
      expect(resolve(sample.raw, literal!.source_refs[0]!)).toMatchObject({
        value: 9,
        cpu_address: 0x808001,
      });
      for (const operation of operations) {
        expect(operation.carry_in).toBe(false);
        const graph = gameplayValueRecipe(
          [{ node_id: operation.id, byte_position: 0 }],
          query,
        );
        expect(graph.nodes.some((node) => node.kind === "unknown")).toBe(false);
        expect(
          graph.nodes
            .filter((node) => node.kind === "constant")
            .map((node) => node.value)
            .sort((a, b) => a - b),
        ).toEqual([1, 9]);
        expect(
          graph.nodes.find((node) => node.kind === "operation"),
        ).toMatchObject({ source: operation });
        expect(graph.source_refs).toContain(literal!.source_refs[0]);
        for (const ref of graph.source_refs)
          expect(resolve(sample.raw, ref)).toBeDefined();
      }
      // Numeric checkpoint provenance does not create a store-to-CMP order certificate.
      expect(recipes).toEqual([]);
      expect(sample.report.game_drafts[0]!.draft_text).not.toContain(
        "已存结果条件：",
      );
    } else if (kind === "opaque-high-sibling") {
      expect(
        values.nodes.find((node) => node.kind === "arithmetic"),
      ).toMatchObject({
        width_bits: 16,
        before: [{ value: 18 }, { value: null }],
        result: [{ value: 19 }, { value: null }],
      });
      expect(recipes.length).toBeGreaterThan(0);
      for (const recipe of recipes)
        expect(
          recipe.nodes.some(
            (node) =>
              node.kind === "unknown" &&
              node.reason === "original-unknown" &&
              node.source?.kind === "unknown" &&
              node.source.value.value === null,
          ),
        ).toBe(true);
      expect(text).toContain("未知 8 位来源");
      expect(text).toContain("pack16(低：");
    } else {
      const arithmetic = values.nodes.find(
        (node) => node.kind === "arithmetic",
      )!;
      expect(arithmetic).toMatchObject({
        operand: [{ value: null, bits: { known_mask: 240, value: 0 } }],
      });
      for (const recipe of recipes)
        expect(
          recipe.nodes.some(
            (node) =>
              node.kind === "read" &&
              node.access?.value === null &&
              node.access.bits?.known_mask === 240,
          ),
        ).toBe(true);
      expect(text).toContain("原读取");
    }
  },
);

it("keeps native wrapped subtraction sign rather than turning it into signed less-than", async () => {
  const sample = await gameplayComparisonMemoryFixture([
      0xa9, 0x7f, 0x8d, 0, 9, 0xc9, 0xff, 0x30, 1, 0xdb, 0xdb,
    ]),
    { recipes, lines } = inspect(sample);
  expect(recipes).toHaveLength(1);
  expect(recipes[0]!.binding.rule.condition.predicate).toMatchObject({
    kind: "wrapped-subtraction-sign",
    width_bits: 8,
    is_set: true,
  });
  expect(lines[0]).toContain("按 8 位回绕后的第 7 位为 1");
  expect(lines[0]).not.toMatch(/有符号.*小于/u);
});
