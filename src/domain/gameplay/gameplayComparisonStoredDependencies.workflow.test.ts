import { expect, it } from "vitest";
import {
  gameplayComparisonStoredDependencyFixture as fixture,
  type GameplayStoredDependencyKind,
} from "./gameplayComparisonStoredDependencies.fixture.js";
import { gameplayValueByteInputs } from "./gameplayValueByteInputs.js";
import { resolveComparisonMemorySource as resolve } from "./gameplayComparisonMemorySources.fixture.js";

const profiles: readonly (readonly [
  "nes" | "snes",
  GameplayStoredDependencyKind,
  number,
])[] = [
  ["nes", "new-arithmetic", 1],
  ["snes", "new-arithmetic", 1],
  ["nes", "logical", 1],
  ["snes", "logical", 1],
  ["nes", "shifts", 1],
  ["snes", "shifts", 1],
  ["snes", "word-carry-borrow", 3],
  ["snes", "word-shifts", 4],
  ["snes", "word-xba-mix", 3],
  ["snes", "high-selection", 1],
  ["nes", "reload", 0],
  ["nes", "identity", 0],
  ["nes", "independent", 0],
  ["nes", "branch", 0],
  ["nes", "call", 0],
  ["nes", "phase", 0],
];
type Sample = Awaited<ReturnType<typeof fixture>>;
function verify(sample: Sample) {
  const records = sample.report.comparison_stored_dependencies ?? [],
    values = sample.report.value_provenance!,
    nodes = new Map(values.nodes.map((node) => [node.id, node]));
  for (const record of records) {
    expect(record.operand_path[0]).toEqual(record.operand_source);
    expect(record.store_path[0]).toEqual(record.stored_source);
    expect(record.operand_path.at(-1)).toEqual(record.shared_source);
    expect(record.store_path.at(-1)).toEqual(record.shared_source);
    const expectedIndices: number[] = [];
    for (const [index, source] of record.operand_path.entries()) {
      const node = nodes.get(source.node_id)!;
      expect(node.kind).not.toBe("unknown");
      if (index === record.operand_path.length - 1) continue;
      expect([
        ...gameplayValueByteInputs(node, source.byte_position),
      ]).toContainEqual(record.operand_path[index + 1]);
      if (node.kind !== "transport") {
        expect(["arithmetic", "logical", "unary"]).toContain(node.kind);
        expectedIndices.push(index);
        expect(record.history.point_ids.indexOf(node.point_id)).toBeGreaterThan(
          0,
        );
        expect(record.history.point_ids.indexOf(node.point_id)).toBeLessThan(
          record.history.point_ids.length - 1,
        );
      }
    }
    expect(record.transformation_path_indices).toEqual(expectedIndices);
    expect(expectedIndices.length).toBeGreaterThan(0);
    for (const [index, source] of record.store_path.entries())
      if (index < record.store_path.length - 1)
        expect(nodes.get(source.node_id)).toMatchObject({
          kind: "transport",
          source: record.store_path[index + 1],
        });
    expect(record.history.point_ids[0]).toBe(record.effect_point_id);
    expect(record.history.point_ids.at(-1)).toBe(record.comparison_point_id);
    for (const [index, ref] of record.history.transfer_refs.entries())
      expect(
        sample.source.transfers.find((edge) => edge.source_ref === ref),
      ).toMatchObject({
        from: record.history.point_ids[index],
        to: record.history.point_ids[index + 1],
        kind: "sequential",
        admission: "followed",
      });
    for (const ref of record.source_refs)
      expect(resolve(sample.raw, ref)).toBeDefined();
  }
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
  return records;
}

function nativeDirection(sample: Sample) {
  const values = sample.report.value_provenance!,
    records = sample.report.comparison_stored_dependencies ?? [],
    kind = sample.literal.kind,
    pairs = records
      .map(
        (record) =>
          `${record.operand_byte_position}:${record.write_byte_position}`,
      )
      .sort();
  if (kind === "word-carry-borrow") {
    expect(pairs).toEqual(["0:0", "1:0", "1:1"]);
    const subtract = values.nodes.find(
      (node) => node.kind === "arithmetic" && node.operator === "SBC",
    )!;
    expect(subtract).toMatchObject({
      width_bits: 16,
      carry_in: true,
      before: [{ value: 0 }, { value: 2 }],
      result: [{ value: 255 }, { value: 1 }],
    });
  }
  if (kind === "word-shifts") {
    expect(pairs).toEqual(["0:0", "0:1", "1:0", "1:1"]);
    for (const [operator, result] of [
      ["ASL", [2, 3]],
      ["LSR", [129, 1]],
      ["ROL", [2, 3]],
      ["ROR", [129, 1]],
    ] as const) {
      const node = values.nodes.find(
        (node) => node.kind === "unary" && node.operator === operator,
      )!;
      expect(node).toMatchObject({
        width_bits: 16,
        result: result.map((value) => ({ value })),
      });
    }
  }
  if (kind === "word-xba-mix") {
    expect(pairs).toEqual(["0:1", "1:0", "1:1"]);
    expect(values.comparisons![0]!.before.map((fact) => fact.value)).toEqual([
      2, 4,
    ]);
  }
  if (kind === "high-selection") {
    expect(pairs).toEqual(["0:1"]);
    expect(values.comparisons![0]!.width_bits).toBe(8);
    expect(
      sample.report.state_changes.find(
        (effect) => effect.point.id === records[0]!.effect_point_id,
      )!.width_bits,
    ).toBe(16);
  }
  if (kind === "logical") {
    expect(values.comparisons![0]!.before[0].value).toBe(0);
    const operations = records[0]!.transformation_path_indices.map((index) =>
      values.nodes.find(
        (node) => node.id === records[0]!.operand_path[index]!.node_id,
      )!,
    );
    expect(operations).toHaveLength(2);
    expect(operations[0]).toMatchObject({
      kind: "logical",
      operator: "AND",
      operand: [{ value: 0 }],
      result: [{ value: 0 }],
    });
    expect(operations[1]).toMatchObject({
      kind: "logical",
      operator: "AND",
      operand: [{ value: 15 }],
      result: [{ value: 2 }],
    });
  }
}

it.each(profiles)(
  "retains only qualified structural consumption for %s %s",
  async (platform, kind, count) => {
    const sample = await fixture(platform, kind),
      records = verify(sample);
    expect(records).toHaveLength(count);
    expect(sample.report.comparison_stored_results ?? []).toHaveLength(
      kind === "identity" ? 1 : 0,
    );
    nativeDirection(sample);
    if (kind === "reload")
      expect(sample.report.comparison_memory_sources).toHaveLength(1);
    if (kind === "new-arithmetic")
      expect(
        sample.report.value_provenance!.comparisons![0]!.before[0].value,
      ).toBe(2);
    if (kind === "call" || kind === "phase") {
      if (
        !("code_trace" in sample.raw) ||
        sample.raw.code_trace.status !== "derived"
      )
        throw new Error("Missing original conditional trace");
      if (kind === "call")
        expect(
          sample.raw.code_trace.instructions.map(
            (instruction) => instruction.mnemonic,
          ),
        ).toEqual(expect.arrayContaining(["JSR", "RTS"]));
      else {
        const phase = sample.raw.code_trace.instructions.find(
          (instruction) => "oam_dma_reads" in instruction,
        )!;
        if (!("oam_dma_reads" in phase))
          throw new Error("Missing actual OAM reads");
        expect(phase.oam_dma_reads).toHaveLength(256);
      }
    }
  },
);
