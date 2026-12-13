import { beforeAll, expect, it } from "vitest";
import { cartridgeGameplayReportSchema } from "./cartridgeGameplay.js";
import { gameplayComparisonStoredResultSchema } from "./gameplayComparisonStoredResult.js";
import { gameplayComparisonStoredResults } from "./gameplayComparisonStoredResults.js";
import { createGameplayStoredResultIndex } from "./gameplayStoredResultIndex.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayComparisonStoredResultFixture } from "./gameplayComparisonStoredResults.fixture.js";
import { gameplayComparisonMemoryFixture } from "./gameplayComparisonMemorySources.fixture.js";
import type { GameplayValueNode } from "./gameplayValueProvenance.js";

type Sample = Awaited<ReturnType<typeof gameplayComparisonStoredResultFixture>>;
let sample: Sample;
beforeAll(async () => {
  sample = await gameplayComparisonStoredResultFixture("snes", "arithmetic");
});
const derive = (clues = sample.report, allocation?: GameplayAllocation) => {
  const index = createGameplayStoredResultIndex(
    sample.source,
    clues,
    allocation,
  );
  return index === null ? [] : gameplayComparisonStoredResults(index);
};

it("retains positive packet shape while rejecting empty, missing or contradictory certificate coordinates", () => {
  const original = sample.report.comparison_stored_results![0]!;
  expect(gameplayComparisonStoredResultSchema.parse(original)).toEqual(
    original,
  );
  for (const mutate of [
    (packet: typeof original) => {
      packet.history.transfer_refs = [];
    },
    (packet: typeof original) => {
      packet.history.point_ids[0] = packet.comparison_point_id;
    },
    (packet: typeof original) => {
      packet.shared_source = {
        ...packet.shared_source,
        node_id: "another original result",
      };
    },
    (packet: typeof original) => {
      packet.operand_path.push(packet.operand_path[0]!);
    },
    (packet: typeof original) => {
      packet.order_qualification = "conditional-trace-path-order";
    },
    (packet: typeof original) => {
      packet.source_refs = packet.source_refs.filter(
        (ref) => ref !== packet.write_ref,
      );
    },
  ]) {
    const packet = structuredClone(original);
    mutate(packet);
    expect(gameplayComparisonStoredResultSchema.safeParse(packet).success).toBe(
      false,
    );
  }
  const absent = { ...sample.report };
  delete absent.comparison_stored_results;
  expect(cartridgeGameplayReportSchema.safeParse(absent).success).toBe(true);
  expect(
    cartridgeGameplayReportSchema.safeParse({
      ...absent,
      comparison_stored_results: [],
    }).success,
  ).toBe(false);
  expect(
    cartridgeGameplayReportSchema.safeParse({
      ...absent,
      comparison_stored_results: undefined,
    }).success,
  ).toBe(false);
});

it("does not promote a known scalar behind an unknown source into shared result identity", () => {
  const clues = structuredClone(sample.report),
    shared = clues.comparison_stored_results![0]!.shared_source,
    index = clues.value_provenance!.nodes.findIndex(
      (node) => node.id === shared.node_id,
    ),
    original = clues.value_provenance!.nodes[index]!;
  clues.value_provenance!.nodes[index] = {
    id: original.id,
    point_id: original.point_id,
    source_refs: original.source_refs,
    kind: "unknown",
    width_bits: 8,
    value: { value: 2, bits: { known_mask: 255, value: 2 } },
  };
  expect(derive(clues)).toEqual([]);
});

it("retains an actual shared arithmetic result with unknown operand values without filling its native facts", async () => {
  const unknown = await gameplayComparisonMemoryFixture([
      0xd8, 0xad, 0x18, 0x42, 0x18, 0x69, 1, 0x8d, 0, 9, 0xc9, 2, 0xf0, 1, 0xdb,
      0xdb,
    ]),
    records = unknown.report.comparison_stored_results!;
  expect(records).toHaveLength(1);
  const comparison = unknown.report.value_provenance!.comparisons![0]!,
    shared = unknown.report.value_provenance!.nodes.find(
      (node) => node.id === records[0]!.shared_source.node_id,
    )!;
  expect(shared).toMatchObject({
    kind: "arithmetic",
    operator: "ADC",
    result: [{ value: null }],
  });
  expect(comparison.before[0].value).toBeNull();
  expect(JSON.stringify(unknown.raw)).toBe(unknown.rawSnapshot);
});

it("requires consistent actual final definite store facts and physical write coordinates", () => {
  const packet = sample.report.comparison_stored_results![0]!;
  for (const kind of [
    "value",
    "dummy",
    "possible",
    "coordinate",
    "missing",
  ] as const) {
    const clues = structuredClone(sample.report),
      effect = clues.state_changes.find(
        (effect) => effect.point.id === packet.effect_point_id,
      )!,
      fact = effect.write_facts.find(
        (fact) => fact.write_ref === packet.write_ref,
      )!;
    if (kind === "value") effect.writes[0] = { ...effect.writes[0]!, value: 3 };
    else if (kind === "dummy") fact.phase = "rmw-dummy";
    else if (kind === "possible") fact.certainty = "possible";
    else if (kind === "coordinate") fact.byte_position = 1;
    else
      clues.memory_accesses = clues.memory_accesses.filter(
        (access) => access.source_ref !== packet.write_ref,
      );
    expect(derive(clues), kind).toEqual([]);
  }
  expect(derive(structuredClone(sample.report))).toEqual(derive());
});

it("rejects duplicate original nodes, effects, accesses and stored write bindings instead of selecting by catalog order", () => {
  for (const kind of ["node", "effect", "access", "write"] as const) {
    const clues = structuredClone(sample.report);
    if (kind === "node")
      clues.value_provenance!.nodes.push(clues.value_provenance!.nodes[0]!);
    else if (kind === "effect")
      clues.state_changes.push(clues.state_changes[0]!);
    else if (kind === "access")
      clues.memory_accesses.push(clues.memory_accesses[0]!);
    else
      clues.value_provenance!.stores.push(clues.value_provenance!.stores[0]!);
    expect(() => derive(clues)).toThrow(/Duplicate stored-result/u);
  }
});

it("charges numeric paths and final certificates before expansion and propagates capacity or cancellation without mutation", () => {
  const snapshot = JSON.stringify(sample);
  for (const phase of [
    "stored-result-indices",
    "stored-result-value-step",
    "stored-result-store-binding",
    "stored-result-certificate",
    "stored-result-value-path",
    "stored-result-proof",
  ])
    for (const error of [
      new Error("capacity refused"),
      Object.assign(new Error("cancelled"), { name: "AbortError" }),
    ]) {
      let hits = 0;
      expect(() =>
        derive(sample.report, {
          reserve(_bytes, actual) {
            if (actual !== phase) return;
            hits++;
            throw error;
          },
        }),
      ).toThrow(error);
      expect(hits, phase).toBe(1);
    }
  expect(JSON.stringify(sample)).toBe(snapshot);
});

it("resolves long identity-only transport paths iteratively and retains their exact shared result endpoint", () => {
  const clues = structuredClone(sample.report),
    comparison = clues.value_provenance!.comparisons![0]!,
    original = comparison.left[0];
  let source = original;
  for (let index = 0; index < 12000; index++) {
    const node: GameplayValueNode = {
      id: `typed-transport-${index}`,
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
  const result = derive(clues);
  expect(result).toHaveLength(1);
  expect(result[0]!.operand_source).toEqual(source);
  expect(result[0]!.operand_path).toHaveLength(
    12000 + sample.report.comparison_stored_results![0]!.operand_path.length,
  );
  expect(result[0]!.shared_source).toEqual(
    sample.report.comparison_stored_results![0]!.shared_source,
  );
});
