import { beforeAll, expect, it } from "vitest";
import { gameplayComparisonStoredDependencyFixture as fixture } from "./gameplayComparisonStoredDependencies.fixture.js";
import { gameplayComparisonStoredDependencySchema } from "./gameplayComparisonStoredDependency.js";
import { gameplayComparisonStoredDependencies } from "./gameplayComparisonStoredDependencies.js";
import { createGameplayStoredResultIndex } from "./gameplayStoredResultIndex.js";
import { cartridgeGameplayReportSchema } from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayValueNode } from "./gameplayValueProvenance.js";
import { gameplayComparisonMemoryFixture } from "./gameplayComparisonMemorySources.fixture.js";

type Sample = Awaited<ReturnType<typeof fixture>>;
let arithmetic: Sample, logical: Sample;
beforeAll(async () => {
  [arithmetic, logical] = await Promise.all([
    fixture("snes", "new-arithmetic"),
    fixture("snes", "logical"),
  ]);
});
function derive(
  sample = arithmetic,
  clues = sample.report,
  allocation?: GameplayAllocation,
) {
  const index = createGameplayStoredResultIndex(
    sample.source,
    clues,
    allocation,
  );
  if (index === null) throw new Error("Missing real stored-result index");
  return gameplayComparisonStoredDependencies(index);
}

it("requires at least one distinct interior transformation index while preserving the inherited original coordinate/history checks", () => {
  const original = arithmetic.report.comparison_stored_dependencies![0]!;
  expect(gameplayComparisonStoredDependencySchema.parse(original)).toEqual(
    original,
  );
  for (const indices of [
    [],
    [-1],
    [original.operand_path.length - 1],
    [1, 1],
    [2, 1],
  ]) {
    const packet = { ...original, transformation_path_indices: indices };
    expect(
      gameplayComparisonStoredDependencySchema.safeParse(packet).success,
    ).toBe(false);
  }
  const wrong = {
    ...original,
    shared_source: {
      ...original.shared_source,
      node_id: "another original result",
    },
  };
  expect(
    gameplayComparisonStoredDependencySchema.safeParse(wrong).success,
  ).toBe(false);
  const absent = { ...arithmetic.report };
  delete absent.comparison_stored_dependencies;
  expect(cartridgeGameplayReportSchema.safeParse(absent).success).toBe(true);
  for (const comparison_stored_dependencies of [[], undefined])
    expect(
      cartridgeGameplayReportSchema.safeParse({
        ...absent,
        comparison_stored_dependencies,
      }).success,
    ).toBe(false);
});

it("refuses pre-store, same-store, same-comparison and foreign transformation points despite an otherwise shared numeric ancestor", () => {
  const packet = arithmetic.report.comparison_stored_dependencies![0]!,
    source = packet.operand_path[packet.transformation_path_indices[0]!]!,
    prior = arithmetic.report.points.find(
      (point) => point.address === arithmetic.literal.addresses.beforeAdd,
    )!;
  for (const point of [
    packet.effect_point_id,
    packet.comparison_point_id,
    prior.id,
    "unqualified point",
  ]) {
    const clues = structuredClone(arithmetic.report),
      node = clues.value_provenance!.nodes.find(
        (node) => node.id === source.node_id,
      )!;
    node.point_id = point;
    expect(derive(arithmetic, clues), point).toEqual([]);
  }
});

it("keeps different path bounds when a rejected route and a valid route converge on the same original operation", () => {
  const clues = structuredClone(logical.report),
    comparison = clues.value_provenance!.comparisons![0]!,
    at = (label: string) =>
      logical.report.points.find(
        (point) => point.address === logical.literal.addresses[label],
      )!.id,
    first = clues.value_provenance!.nodes.find(
      (node) => node.point_id === at("mask") && node.kind === "logical",
    )!,
    last = clues.value_provenance!.nodes.find(
      (node) => node.point_id === at("annihilator") && node.kind === "logical",
    )!;
  if (last.kind !== "logical" || last.width_bits !== 8)
    throw new Error("Missing actual byte AND");
  const phantom: GameplayValueNode = {
    id: "typed noncausal transport boundary",
    kind: "transport",
    width_bits: 8,
    point_id: at("output"),
    source_refs: comparison.source_refs,
    source: { node_id: first.id, byte_position: 0 },
  };
  clues.value_provenance!.nodes.push(phantom);
  last.right[0] = { node_id: phantom.id, byte_position: 0 };
  const result = derive(logical, clues);
  expect(result).toHaveLength(1);
  expect(
    result[0]!.operand_path.some((source) => source.node_id === phantom.id),
  ).toBe(false);
  expect(
    result[0]!.operand_path.some((source) => source.node_id === first.id),
  ).toBe(true);
  expect(result[0]!.shared_source).toEqual(
    logical.report.comparison_stored_dependencies![0]!.shared_source,
  );
});

it.each(["head", "inside"] as const)(
  "rejects a future transport at the %s of a newly joined identity tail",
  (kind) => {
    const clues = structuredClone(arithmetic.report),
      packet = clues.comparison_stored_dependencies![0]!,
      post = clues.value_provenance!.nodes.find(
        (node) =>
          node.id ===
          packet.operand_path[packet.transformation_path_indices[0]!]!.node_id,
      )!;
    if (post.kind !== "arithmetic")
      throw new Error("Missing native post-store ADC");
    const head = clues.value_provenance!.nodes.find(
      (node) => node.id === post.left[0].node_id,
    )!;
    if (head.kind !== "transport")
      throw new Error("Missing actual ADC input transport");
    const future: GameplayValueNode = {
      id: `typed future tail ${kind}`,
      point_id: packet.comparison_point_id,
      source_refs: head.source_refs,
      kind: "transport",
      width_bits: 8,
      source: kind === "head" ? post.left[0] : head.source,
    };
    clues.value_provenance!.nodes.push(future);
    const source = { node_id: future.id, byte_position: 0 as const };
    if (kind === "head") post.left[0] = source;
    else head.source = source;
    expect(derive(arithmetic, clues)).toEqual([]);
  },
);

it("preserves an actual pre-store A transport before it joins the X source stored by STX", async () => {
  const sample = await gameplayComparisonMemoryFixture([
      0xd8, 0xa9, 1, 0x18, 0x69, 1, 0xaa, 0x8e, 0, 9, 0x18, 0x69, 0, 0xc9, 2,
      0xf0, 1, 0xdb, 0xdb,
    ]),
    records = sample.report.comparison_stored_dependencies!;
  expect(records).toHaveLength(1);
  const store = sample.report.value_provenance!.stores.find(
    (store) => store.point_id === records[0]!.effect_point_id,
  )!;
  if ("source_kind" in store)
    throw new Error("Expected the original X register store");
  expect(store.register).toBe("x");
  const tax = sample.report.points.find((point) => point.mnemonic === "TAX")!,
    edge = sample.source.transfers.find(
      (edge) => edge.from === tax.id && edge.to === store.point_id,
    )!;
  expect(records[0]!.source_refs).toContain(edge.source_ref);
  expect(records[0]!.operand_path.at(-1)).toEqual(records[0]!.shared_source);
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
});

it("rejects duplicate original comparisons at the shared index owner before either relation family is selected", () => {
  const clues = structuredClone(arithmetic.report);
  clues.value_provenance!.comparisons!.push(
    clues.value_provenance!.comparisons![0]!,
  );
  expect(() =>
    createGameplayStoredResultIndex(arithmetic.source, clues),
  ).toThrow(/Duplicate stored-result comparison/u);
});

it("keeps a missing stored-result identity unknown instead of filling it from the unchanged native numeric value", () => {
  const clues = structuredClone(arithmetic.report),
    packet = clues.comparison_stored_dependencies![0]!,
    at = clues.value_provenance!.nodes.findIndex(
      (node) => node.id === packet.shared_source.node_id,
    ),
    original = clues.value_provenance!.nodes[at]!;
  clues.value_provenance!.nodes[at] = {
    id: original.id,
    point_id: original.point_id,
    source_refs: original.source_refs,
    kind: "unknown",
    width_bits: 8,
    value: { value: 2, bits: { known_mask: 255, value: 2 } },
  };
  expect(derive(arithmetic, clues)).toEqual([]);
});

it("charges traversal, temporal maps, recipes and final evidence before expansion and propagates quota or cancellation unchanged", () => {
  const before = JSON.stringify(arithmetic);
  for (const phase of [
    "stored-dependency-results",
    "stored-dependency-anchor-index",
    "stored-dependency-anchor-entry",
    "stored-dependency-tail-order",
    "stored-dependency-history-ranks",
    "stored-dependency-work",
    "stored-dependency-visited",
    "stored-dependency-path-step",
    "stored-dependency-recipe",
    "stored-dependency-certificate",
    "stored-dependency-proof",
  ])
    for (const error of [
      new Error("dependency capacity refused"),
      Object.assign(new Error("cancelled dependency"), { name: "AbortError" }),
    ]) {
      let hits = 0;
      expect(() =>
        derive(arithmetic, arithmetic.report, {
          reserve(_bytes, actual) {
            if (actual !== phase) return;
            hits++;
            throw error;
          },
        }),
      ).toThrow(error);
      expect(hits, phase).toBe(1);
    }
  expect(JSON.stringify(arithmetic)).toBe(before);
});

it("handles long typed transport prefixes iteratively without changing the original operation or stored-result tail", () => {
  const clues = structuredClone(arithmetic.report),
    comparison = clues.value_provenance!.comparisons![0]!,
    previous = clues.comparison_stored_dependencies![0]!;
  let source = comparison.left[0];
  for (let index = 0; index < 12000; index++) {
    const node: GameplayValueNode = {
      id: `typed dependency transport ${index}`,
      point_id: comparison.point_id,
      source_refs: comparison.source_refs,
      kind: "transport",
      width_bits: 8,
      source,
    };
    clues.value_provenance!.nodes.push(node);
    source = { node_id: node.id, byte_position: 0 };
  }
  comparison.left[0] = source;
  const result = derive(arithmetic, clues);
  expect(result).toHaveLength(1);
  expect(result[0]!.operand_source).toEqual(source);
  expect(result[0]!.operand_path).toHaveLength(
    previous.operand_path.length + 12000,
  );
  expect(result[0]!.transformation_path_indices).toEqual(
    previous.transformation_path_indices.map((index) => index + 12000),
  );
  expect(result[0]!.shared_source).toEqual(previous.shared_source);
  expect(result[0]!.store_path).toEqual(previous.store_path);
});
