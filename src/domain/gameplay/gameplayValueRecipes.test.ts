import { beforeAll, expect, it } from "vitest";
import {
  gameplayValueRecipe,
  type GameplayValueRecipeNode,
} from "./gameplayValueRecipes.js";
import {
  gameplayValueRecipeDefinitions,
  gameplayValueRecipeTupleText,
} from "./gameplayValueRecipeNarrative.js";
import { gameplayComparisonStoredDependencyFixture } from "./gameplayComparisonStoredDependencies.fixture.js";
import { gameplayComparisonStoredResultFixture } from "./gameplayComparisonStoredResults.fixture.js";
import {
  gameplaySymbolicRecipeFixture,
  gameplaySymbolicRecipeQuery,
} from "./gameplaySymbolicRecipe.fixture.js";
import { gameplayValueId } from "./gameplayValueProvenanceGraph.js";
import { resolveComparisonMemorySource as resolve } from "./gameplayComparisonMemorySources.fixture.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

type Sample = Awaited<ReturnType<typeof gameplayComparisonStoredResultFixture>>;
let knownRead: Sample;
beforeAll(async () => {
  knownRead = await gameplayComparisonStoredResultFixture("nes", "arithmetic");
});
function inputs(node: GameplayValueRecipeNode) {
  return node.kind === "transport"
    ? [node.input]
    : node.kind === "operation"
      ? node.source.kind === "unary"
        ? node.inputs
        : [...node.left, ...node.right]
      : [];
}

it.each(["logical", "word-carry-borrow", "word-shifts"] as const)(
  "preserves complete original %s source tuples with definitions before consumers",
  async (kind) => {
    const sample = await gameplayComparisonStoredDependencyFixture(
        "snes",
        kind,
      ),
      query = gameplaySymbolicRecipeQuery(sample),
      comparison = sample.report.value_provenance!.comparisons![0]!,
      sources = [...comparison.left, ...comparison.right],
      before = JSON.stringify(sample.source),
      graph = gameplayValueRecipe(sources, query),
      definitions = gameplayValueRecipeDefinitions(graph, query, "来源"),
      operations = new Set<string>();
    expect(graph.outputs).toHaveLength(sources.length);
    expect(graph.nodes.some((node) => node.kind === "stored")).toBe(false);
    expect(definitions).toHaveLength(graph.nodes.length);
    for (const [index, node] of graph.nodes.entries()) {
      expect(definitions[index]).toMatch(
        new RegExp(`^来源${index + 1} := `, "u"),
      );
      for (const input of inputs(node)) {
        expect(input.node).toBeLessThan(index);
        expect(input.byte_position).toBeLessThan(
          graph.nodes[input.node]!.width_bits / 8,
        );
      }
      if (node.kind !== "operation") continue;
      expect(operations.has(node.source.id)).toBe(false);
      operations.add(node.source.id);
      expect(sample.report.value_provenance!.nodes).toContain(node.source);
      if (node.source.kind === "unary")
        expect(node.inputs).toHaveLength(node.source.sources.length);
      else {
        expect(node.left).toHaveLength(node.source.left.length);
        expect(node.right).toHaveLength(node.source.right.length);
      }
    }
    const text = definitions.join("\n");
    if (kind === "logical") {
      expect(text).toContain("原字面常量 15");
      expect(text).toContain("原字面常量 0");
      expect(
        graph.nodes.filter(
          (node) => node.kind === "operation" && node.source.operator === "AND",
        ),
      ).toHaveLength(2);
    }
    if (kind === "word-carry-borrow") {
      expect(text).toContain("ADC[16 位");
      expect(text).toContain("SBC[16 位");
      expect(text).toContain("借位约定为 1−C");
    }
    if (kind === "word-shifts")
      for (const operation of ["ASL", "LSR", "ROL", "ROR"])
        expect(text).toContain(`${operation}[16 位`);
    for (const ref of graph.source_refs)
      expect(() => resolve(sample.raw, ref)).not.toThrow();
    expect(JSON.stringify(sample.source)).toBe(before);
    expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
  },
);

it.each(["unknown-carry", "decimal-true", "opaque-high-sibling"] as const)(
  "retains native %s modes and incomplete siblings without evaluating a result",
  async (kind) => {
    const sample = await gameplaySymbolicRecipeFixture(kind),
      query = gameplaySymbolicRecipeQuery(sample),
      comparison = sample.source.value_provenance!.comparisons![0]!,
      graph = gameplayValueRecipe(comparison.left, query),
      text = gameplayValueRecipeDefinitions(graph, query, "来源").join("\n"),
      tuple = gameplayValueRecipeTupleText(graph.outputs, graph, query, "来源");
    expect(graph.outputs).toHaveLength(comparison.width_bits / 8);
    if (kind === "unknown-carry") expect(text).toContain("进位输入 C=未知");
    if (kind === "decimal-true") expect(text).toContain("D=开启");
    if (kind === "opaque-high-sibling") {
      expect(graph.nodes.some((node) => node.kind === "unknown")).toBe(true);
      expect(text).toContain("未知");
      expect(tuple).toContain("pack16(低：");
      expect(tuple).toContain("高：");
    }
    expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
  },
);

it("keeps a fully known actual RAM read distinct from a literal in a pre-store recipe", () => {
  const query = gameplaySymbolicRecipeQuery(knownRead),
    store = knownRead.source.value_provenance!.stores.find(
      (store) =>
        store.point_id ===
        knownRead.report.points.find(
          (point) => point.address === knownRead.literal.addresses.output,
        )!.id,
    )!,
    graph = gameplayValueRecipe(
      store.writes.map((write) => write.source),
      query,
    ),
    read = graph.nodes.find((node) => node.kind === "read");
  expect(read?.kind).toBe("read");
  if (read?.kind !== "read") throw new Error("Missing native RAM source");
  expect(read.access!.value).toBe(1);
  expect(read.access!.space).toBe("nes-ram");
  expect(
    graph.nodes.some(
      (node) => node.kind === "operation" && node.source.operator === "ADC",
    ),
  ).toBe(true);
  expect(graph.nodes.some((node) => node.kind === "stored")).toBe(false);
  expect(
    gameplayValueRecipeDefinitions(graph, query, "来源").join("\n"),
  ).toContain("原读取 RAM[$10] 的字节");
});

it("marks scope, invalid-byte and malformed typed cycle boundaries unknown without changing original native nodes", () => {
  const query = gameplaySymbolicRecipeQuery(knownRead),
    original = knownRead.source.value_provenance!.nodes,
    before = JSON.stringify(original),
    transport = original.find((node) => node.kind === "transport")!,
    source = { node_id: transport.id, byte_position: 0 as const },
    cut = new Set(query.scope);
  cut.delete(transport.point_id);
  expect(
    gameplayValueRecipe([source], { ...query, scope: cut }).nodes,
  ).toContainEqual(
    expect.objectContaining({ kind: "unknown", reason: "missing-or-unscoped" }),
  );
  const values = new Map(query.index.values);
  values.set(gameplayValueId(transport.id), { ...transport, source });
  const cycle = gameplayValueRecipe([source], {
    ...query,
    index: { ...query.index, values },
  });
  expect(cycle.nodes).toContainEqual(
    expect.objectContaining({ kind: "unknown", reason: "cyclic" }),
  );
  expect(
    gameplayValueRecipe([{ ...source, byte_position: 1 }], query).nodes,
  ).toContainEqual(
    expect.objectContaining({ kind: "unknown", reason: "invalid-byte" }),
  );
  expect(JSON.stringify(original)).toBe(before);
});

it("reserves graph, topology and proof expansion before allocation and keeps arbitrary output arity explicit", () => {
  const query = gameplaySymbolicRecipeQuery(knownRead),
    sources = knownRead.source.value_provenance!.comparisons![0]!.left,
    before = JSON.stringify(knownRead.source),
    refused = new Error("Recipe capacity refused");
  for (const phase of [
    "draft-value-recipe",
    "draft-recipe-node",
    "draft-recipe-topology",
    "draft-recipe-proof",
  ]) {
    const allocation: GameplayAllocation = {
      reserve(_bytes, current) {
        if (current === phase) throw refused;
      },
    };
    expect(() =>
      gameplayValueRecipe(sources, { ...query, allocation }),
    ).toThrow(refused);
    expect(() =>
      gameplayValueRecipe(sources, {
        ...query,
        labels: { ...query.labels, allocation },
      }),
    ).toThrow(refused);
  }
  for (const count of [0, 1, 2, 3]) {
    const graph = gameplayValueRecipe(
        Array.from({ length: count }, () => sources[0]!),
        query,
      ),
      text = gameplayValueRecipeTupleText(graph.outputs, graph, query, "来源");
    expect(graph.outputs).toHaveLength(count);
    expect(text.includes("pack16")).toBe(count === 2);
  }
  expect(JSON.stringify(knownRead.source)).toBe(before);
});
