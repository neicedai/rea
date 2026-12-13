import { expect, it } from "vitest";
import { gameplayComparisonStoredResultFixture as fixture } from "./gameplayComparisonStoredResults.fixture.js";
import { resolveComparisonMemorySource as resolve } from "./gameplayComparisonMemorySources.fixture.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";

type Sample = Awaited<ReturnType<typeof fixture>>;
function packets(sample: Sample) {
  const values = sample.report.value_provenance!,
    records = sample.report.comparison_stored_results ?? [];
  for (const record of records) {
    for (const ref of record.source_refs)
      expect(resolve(sample.raw, ref)).toBeDefined();
    expect(record.store_path[0]).toEqual(record.stored_source);
    expect(record.operand_path[0]).toEqual(record.operand_source);
    expect(record.store_path.at(-1)).toEqual(record.shared_source);
    expect(record.operand_path.at(-1)).toEqual(record.shared_source);
    expect(record.history.point_ids[0]).toBe(record.effect_point_id);
    expect(record.history.point_ids.at(-1)).toBe(record.comparison_point_id);
    expect(record.history.transfer_refs).toHaveLength(
      record.history.point_ids.length - 1,
    );
    for (const [index, ref] of record.history.transfer_refs.entries()) {
      const edge = sample.source.transfers.find(
        (edge) => edge.source_ref === ref,
      )!;
      expect(edge).toMatchObject({
        from: record.history.point_ids[index],
        to: record.history.point_ids[index + 1],
        kind: "sequential",
        admission: "followed",
      });
    }
    const leaf = values.nodes.find(
      (node) => node.id === record.shared_source.node_id,
    )!;
    expect(leaf.kind).not.toBe("unknown");
    for (const path of [record.store_path, record.operand_path])
      for (const [index, value] of path.entries()) {
        const node = values.nodes.find((node) => node.id === value.node_id)!;
        if (index < path.length - 1)
          expect(node).toMatchObject({
            kind: "transport",
            source: path[index + 1],
          });
      }
  }
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
  return records;
}
const point = (sample: Sample, label: string) =>
  sample.report.points.find(
    (point) => point.address === sample.literal.addresses[label],
  )!;

it.each(["nes", "snes"] as const)(
  "retains the original %s ADC result stored and directly compared without inventing a RAM reload",
  async (platform) => {
    const sample = await fixture(platform, "arithmetic"),
      records = packets(sample),
      comparison = sample.report.value_provenance!.comparisons![0]!;
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      comparison_id: comparison.id,
      comparison_point_id: point(sample, "compare").id,
      operand_byte_position: 0,
      operand_source: comparison.left[0],
      effect_point_id: point(sample, "output").id,
      write_byte_position: 0,
      role: "lhs",
      qualification:
        platform === "nes"
          ? "conditional-trace-register-value"
          : "local-discovery-register-value",
      order_qualification:
        platform === "nes"
          ? "conditional-trace-path-order"
          : "local-discovery-path-order",
    });
    const node = sample.report.value_provenance!.nodes.find(
      (node) => node.id === records[0]!.shared_source.node_id,
    )!;
    expect(node).toMatchObject({
      kind: "arithmetic",
      operator: "ADC",
      point_id: point(sample, "add").id,
    });
    expect(
      sample.report.state_changes.find(
        (effect) => effect.point.id === records[0]!.effect_point_id,
      )!.operation,
    ).toBe("store");
    expect(
      sample.report.memory_accesses.filter(
        (access) =>
          access.point_id === point(sample, "compare").id &&
          access.space === (platform === "nes" ? "nes-ram" : "snes-wram"),
      ),
    ).toEqual([]);
    expect(records[0]!.effect_point_id).not.toBe(point(sample, "seed").id);
  },
);

it("matches identical word byte values by their original separate source slots", async () => {
  const sample = await fixture("snes", "word"),
    records = packets(sample),
    comparison = sample.report.value_provenance!.comparisons![0]!;
  expect(comparison.before.map((fact) => fact.value)).toEqual([2, 2]);
  expect(records).toHaveLength(2);
  expect(
    records.map((record) => [
      record.operand_byte_position,
      record.write_byte_position,
      record.shared_source.byte_position,
    ]),
  ).toEqual([
    [0, 0, 0],
    [1, 1, 1],
  ]);
  expect(records[0]!.shared_source.node_id).toBe(
    records[1]!.shared_source.node_id,
  );
  expect(records[0]!.write_ref).not.toBe(records[1]!.write_ref);
});

it("keeps both same-cell store events instead of selecting a latest writer", async () => {
  for (const platform of ["nes", "snes"] as const) {
    const sample = await fixture(platform, "multi-store"),
      records = packets(sample);
    expect(records).toHaveLength(2);
    expect(records.map((record) => record.effect_point_id)).toEqual([
      point(sample, "output").id,
      point(sample, "secondOutput").id,
    ]);
    expect(records[0]!.shared_source).toEqual(records[1]!.shared_source);
    expect(records[0]!.write_ref).not.toBe(records[1]!.write_ref);
    expect(records[0]!.history.point_ids).toContain(
      point(sample, "secondOutput").id,
    );
  }
});

it("retains native XBA permutation while matching the original stored word byte identities", async () => {
  const sample = await fixture("snes", "word-xba"),
    records = packets(sample);
  expect(
    sample.report.value_provenance!.comparisons![0]!.before.map(
      (fact) => fact.value,
    ),
  ).toEqual([1, 2]);
  expect(records).toHaveLength(2);
  expect(
    records.map((record) => [
      record.operand_byte_position,
      record.write_byte_position,
      record.shared_source.byte_position,
    ]),
  ).toEqual([
    [0, 1, 1],
    [1, 0, 0],
  ]);
  expect(records[0]!.history.point_ids).toContain(point(sample, "exchange").id);
  expect(
    sample.report.state_changes
      .find((effect) => effect.point.id === records[0]!.effect_point_id)!
      .writes.map((write) => write.value),
  ).toEqual([2, 1]);
});

it.each(["other-load", "new-arithmetic", "changed-register"] as const)(
  "does not match %s merely because a scalar or an upstream calculation agrees",
  async (kind) => {
    for (const platform of ["nes", "snes"] as const) {
      const sample = await fixture(platform, kind);
      expect(sample.report.value_provenance!.comparisons).toHaveLength(1);
      expect(packets(sample)).toEqual([]);
      if (kind !== "changed-register")
        expect(
          sample.report.value_provenance!.comparisons![0]!.before[0].value,
        ).toBe(2);
    }
  },
);

it("keeps a real later RAM reload as its separate memory-flow relation", async () => {
  for (const platform of ["nes", "snes"] as const) {
    const sample = await fixture(platform, "reload");
    expect(packets(sample)).toEqual([]);
    const links = sample.report.comparison_memory_sources!;
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      effect_point_id: point(sample, "output").id,
      read_point_id: point(sample, "reload").id,
    });
  }
});

it("does not borrow a store from an alternate native branch or a newly declared value/root boundary", async () => {
  for (const platform of ["nes", "snes"] as const)
    expect(packets(await fixture(platform, "other-branch"))).toEqual([]);
  const sample = await fixture("snes", "arithmetic");
  if (!("discovery" in sample.raw) || sample.raw.discovery.status !== "derived")
    throw new Error("Missing native graph");
  for (const kind of ["frontier", "root"] as const) {
    const raw = structuredClone(sample.raw),
      graph = raw.discovery;
    if (graph.status !== "derived") throw new Error("Missing cloned graph");
    const comparison = graph.states.find(
      (state) => state.address === sample.literal.addresses.compare,
    )!;
    if (kind === "frontier")
      graph.frontiers.push({
        state_index: comparison.index,
        address: comparison.address,
        reason: "dma-context",
        message: "Original value boundary",
        source_bytes: [],
      });
    else
      graph.roots.push({
        ...graph.roots[0]!,
        state_index: comparison.index,
      });
    const report = projectCartridgeGameplay(
      adaptSnesGameplaySource(raw),
      `ev_${"a".repeat(64)}`,
    );
    expect(report.comparison_stored_results).toBeUndefined();
  }
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
});
