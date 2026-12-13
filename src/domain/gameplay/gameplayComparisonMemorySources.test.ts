import { expect, it } from "vitest";
import { z } from "zod";
import {
  gameplayComparisonMemoryFixture as fixture,
  gameplayComparisonMemoryPoint as point,
  resolveComparisonMemorySource as resolve,
} from "./gameplayComparisonMemorySources.fixture.js";
import { gameplayComparisonMemorySources } from "./gameplayComparisonMemorySources.js";
import { gameplayComparisonMemorySourceSchema } from "./gameplayComparisonMemorySource.js";
import { snesGameplayFixtureBytes } from "./snesGameplay.fixture.js";

type Sample = Awaited<ReturnType<typeof fixture>>;
function comparison(sample: Sample) {
  expect(sample.report.value_provenance?.comparisons).toHaveLength(1);
  return sample.report.value_provenance!.comparisons![0]!;
}
function verify(sample: Sample) {
  const links = sample.report.comparison_memory_sources ?? [];
  for (const link of links) {
    for (const ref of link.source_refs)
      expect(resolve(sample.raw, ref)).toBeDefined();
    expect(resolve(sample.raw, link.read_ref)).toBeDefined();
    expect(resolve(sample.raw, link.write_ref)).toBeDefined();
    expect(link.value_path[0]).toEqual(link.operand_source);
    const leaf = sample.report.value_provenance!.nodes.find(
      (node) => node.id === link.value_path.at(-1)!.node_id,
    );
    expect(leaf).toMatchObject({ kind: "read", read_ref: link.read_ref });
  }
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
  return links;
}

it.each(["nes", "snes"] as const)(
  "joins the actual %s final INC write to the original CMP lhs without claiming its seed or dummy write",
  async (platform) => {
    const sample = await fixture(
        platform === "nes"
          ? [
              0xa9, 1, 0x85, 0x10, 0xe6, 0x10, 0xa5, 0x10, 0xc9, 2, 0xd0, 1, 2,
              2,
            ]
          : [
              0xa9, 1, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0xc9, 2, 0xd0, 1,
              0xdb, 0xdb,
            ],
        { platform },
      ),
      record = comparison(sample),
      update = sample.report.state_changes.find(
        (effect) => effect.operation === "increment",
      )!,
      result = update.write_facts.find((fact) => fact.phase === "rmw-result")!,
      links = verify(sample);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      comparison_id: record.id,
      role: "lhs",
      operand_byte_position: 0,
      operand_source: record.left[0],
      effect_point_id: update.point.id,
      write_ref: result.write_ref,
      write_byte_position: 0,
    });
    expect(links[0]!.read_point_id).toBe(point(sample.report, "LDA", 1).id);
    expect(links[0]!.memory_qualification).toBe(
      platform === "nes"
        ? "conditional-trace-last-writer"
        : "local-path-last-writer",
    );
    expect(links.some((link) => link.role === "rhs")).toBe(false);
    expect(
      links.some(
        (link) => link.effect_point_id === point(sample.report, "STA").id,
      ),
    ).toBe(false);
    if (platform === "nes") {
      expect(update.write_facts.map((fact) => fact.phase)).toEqual([
        "rmw-dummy",
        "rmw-result",
      ]);
      expect(links[0]!.write_ref).not.toBe(update.write_facts[0]!.write_ref);
    }
  },
);

it("retains distinct actual word writers on both comparison sides and logical byte positions despite high-first RMW bus order", async () => {
  const sample = await fixture(
      [
        0xa9, 0xff, 0, 0x8d, 0, 9, 0xa9, 0, 1, 0x8d, 2, 9, 0xee, 0, 9, 0xee, 2,
        9, 0xad, 0, 9, 0xcd, 2, 9, 0xd0, 1, 0xdb, 0xdb,
      ],
      { word: true },
    ),
    record = comparison(sample),
    updates = sample.report.state_changes.filter(
      (effect) => effect.operation === "increment",
    ),
    links = verify(sample);
  expect(record.before.map((fact) => fact.value)).toEqual([0, 1]);
  expect(record.operand.map((fact) => fact.value)).toEqual([1, 1]);
  expect(links).toHaveLength(4);
  for (const [index, role] of ["lhs", "rhs"].entries()) {
    const update = updates[index]!;
    expect(update.write_facts.map((fact) => fact.byte_position)).toEqual([
      1, 0,
    ]);
    for (const position of [0, 1]) {
      const link = links.find(
        (link) => link.role === role && link.operand_byte_position === position,
      )!;
      expect(link.effect_point_id).toBe(update.point.id);
      expect(link.write_byte_position).toBe(position);
      expect(link.write_ref).toBe(
        update.write_facts.find((fact) => fact.byte_position === position)!
          .write_ref,
      );
    }
  }
});

it("keeps the earlier actual loaded value after a same-cell replacement and does not use the current writer", async () => {
  const sample = await fixture(
      [
        0xa9, 1, 0x85, 0x10, 0xe6, 0x10, 0xa5, 0x10, 0xa2, 2, 0x86, 0x10, 0xc9,
        2, 0xd0, 1, 2, 2,
      ],
      { platform: "nes" },
    ),
    links = verify(sample);
  expect(links).toHaveLength(1);
  expect(links[0]!.effect_point_id).toBe(point(sample.report, "INC").id);
  expect(links[0]!.read_point_id).toBe(point(sample.report, "LDA", 1).id);
  expect(links[0]!.effect_point_id).not.toBe(point(sample.report, "STX").id);
});

it("does not revive the older update through a same-value immediate reload or a RAM read lacking a writer", async () => {
  const reloaded = await fixture([
      0xa9, 1, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0xa9, 2, 0xc9, 2, 0xd0, 1,
      0xdb, 0xdb,
    ]),
    missing = await fixture([0xad, 0, 9, 0xc9, 2, 0xd0, 1, 0xdb, 0xdb]);
  expect(comparison(reloaded).before[0]!.value).toBe(2);
  expect(verify(reloaded)).toEqual([]);
  expect(verify(missing)).toEqual([]);
});

it("uses the new same-value store when the actual comparison read follows replacement instead of recovering the old INC", async () => {
  const sample = await fixture([
      0xa9, 1, 0x8d, 0, 9, 0xee, 0, 9, 0xa9, 2, 0x8d, 0, 9, 0xad, 0, 9, 0xc9, 2,
      0xd0, 1, 0xdb, 0xdb,
    ]),
    links = verify(sample);
  expect(links).toHaveLength(1);
  expect(links[0]!.effect_point_id).toBe(point(sample.report, "STA", 1).id);
  expect(links[0]!.effect_point_id).not.toBe(point(sample.report, "INC").id);
  expect(links[0]!.read_point_id).toBe(point(sample.report, "LDA", 2).id);
});

it("stops at selected ROM data instead of traversing an indexed counter into comparison data", async () => {
  const bytes = snesGameplayFixtureBytes("threshold").bytes;
  bytes[512 + 0x102] = 0x80;
  const sample = await fixture(
    [
      0xa9, 1, 0x8d, 0, 9, 0xee, 0, 9, 0xae, 0, 9, 0xbd, 0, 0x81, 0xc9, 0x80,
      0xf0, 1, 0xdb, 0xdb,
    ],
    { bytes },
  );
  expect(comparison(sample).before[0]!.value).toBe(0x80);
  expect(sample.report.value_provenance?.address_selections).toHaveLength(1);
  expect(
    sample.report.memory_flows.some(
      (flow) => flow.write_point_id === point(sample.report, "INC").id,
    ),
  ).toBe(true);
  expect(verify(sample)).toEqual([]);
});

it("keeps same-ROM comparison events separate when opposite arms supply different actual last writers", async () => {
  const sample = await fixture([
      0xad, 0x18, 0x42, 0x29, 0x80, 0xf0, 8, 0xa9, 1, 0x8d, 0, 9, 0x4c, 0x14,
      0x80, 0xa9, 2, 0x8d, 0, 9, 0xad, 0, 9, 0xc9, 2, 0xf0, 1, 0xdb, 0xdb,
    ]),
    comparisons = sample.report.value_provenance!.comparisons!,
    links = verify(sample);
  expect(comparisons).toHaveLength(2);
  expect(links).toHaveLength(2);
  const points = comparisons.map((record) =>
    sample.report.points.find((item) => item.id === record.point_id)!,
  );
  expect(points[0]!.address).toBe(points[1]!.address);
  expect(points[0]!.file_offsets).toEqual(points[1]!.file_offsets);
  expect(new Set(links.map((link) => link.read_ref)).size).toBe(2);
  expect(new Set(links.map((link) => link.write_ref)).size).toBe(2);
  for (const record of comparisons) {
    const selected = links.filter((link) => link.comparison_id === record.id);
    expect(selected).toHaveLength(1);
    expect(selected[0]!.operand_source).toEqual(record.left[0]);
    const write = sample.report.memory_accesses.find(
      (access) => access.source_ref === selected[0]!.write_ref,
    )!;
    expect(write.value).toBe(record.before[0]!.value);
  }
});

it("retains qualified decimal-mode data ancestry without promoting an arithmetic comparison input to RAM identity", async () => {
  const sample = await fixture(
    [
      0xa9, 255, 0, 0x8d, 0, 9, 0xad, 0, 9, 0x18, 0x69, 1, 0, 0xc9, 0, 1, 0xf0,
      1, 0xdb, 0xdb,
    ],
    { word: true },
  );
  if (!("discovery" in sample.raw) || sample.raw.discovery.status !== "derived")
    throw new Error("Missing actual native mode partition");
  expect(sample.raw.discovery.states).toContainEqual(
    expect.objectContaining({ status: "mode-condition", flag: "d" }),
  );
  const values = sample.report.value_provenance!,
    nodes = new Map(values.nodes.map((node) => [node.id, node])),
    records = values.comparisons!,
    seed = sample.report.state_changes.find(
      (effect) => effect.operation === "store",
    )!,
    links = verify(sample);
  expect(records).toHaveLength(2);
  expect(links).toHaveLength(6);
  expect(seed.writes.map((write) => write.value)).toEqual([255, 0]);
  for (const record of records) {
    const packets = links.filter(
        (packet) => packet.comparison_id === record.id,
      ),
      owner = sample.report.points.find(
        (point) => point.id === record.point_id,
      )!,
      decimal = z
        .object({ facts: z.object({ decimal_mode: z.boolean() }) })
        .parse(resolve(sample.raw, owner.analysis_ref)).facts.decimal_mode;
    expect(packets).toHaveLength(3);
    expect(
      packets
        .map((packet) => [
          packet.operand_byte_position,
          packet.write_byte_position,
        ])
        .sort(),
    ).toEqual([
      [0, 0],
      [1, 0],
      [1, 1],
    ]);
    for (const packet of packets) {
      const flow = sample.report.memory_flows.find(
          (flow) =>
            flow.read_ref === packet.read_ref &&
            flow.write_ref === packet.write_ref,
        ),
        read = sample.report.memory_accesses.find(
          (access) => access.source_ref === packet.read_ref,
        )!,
        fact = seed.write_facts.find(
          (fact) => fact.byte_position === packet.write_byte_position,
        )!,
        path = packet.value_path.map((byte) => nodes.get(byte.node_id)!),
        arithmetic = path.find((node) => node.kind === "arithmetic");
      expect(flow).toBeDefined();
      expect(packet.memory_qualification).toBe(flow!.qualification);
      expect(packet).toMatchObject({
        role: "lhs",
        effect_point_id: seed.point.id,
        read_point_id: point(sample.report, "LDA", 1).id,
        write_ref: fact.write_ref,
        operand_source: record.left[packet.operand_byte_position],
      });
      expect(read.address).toBe(0x900 + packet.write_byte_position!);
      expect(arithmetic).toMatchObject({
        kind: "arithmetic",
        operator: "ADC",
        width_bits: 16,
        carry_in: false,
        decimal_mode: decimal,
      });
      expect(read.value).not.toBe(
        record.before[packet.operand_byte_position]!.value,
      );
    }
  }
  // Structural consumption through ADC is not a transport/read identity proof.
  expect(
    links.filter((packet) =>
      packet.value_path.every((byte) => {
        const kind = nodes.get(byte.node_id)!.kind;
        return kind === "transport" || kind === "read";
      }),
    ),
  ).toEqual([]);
});

it("refuses possible or dummy writers and reserves relation expansion before creating packets", async () => {
  const sample = await fixture([
      0xa9, 1, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0xc9, 2, 0xd0, 1, 0xdb, 0xdb,
    ]),
    report = structuredClone(sample.report),
    update = report.state_changes.find(
      (effect) => effect.operation === "increment",
    )!;
  expect(verify(sample)).toHaveLength(1);
  update.write_facts[0]!.certainty = "possible";
  expect(gameplayComparisonMemorySources(report)).toEqual([]);
  update.write_facts[0]!.certainty = "definite";
  update.write_facts[0]!.phase = "rmw-dummy";
  expect(gameplayComparisonMemorySources(report)).toEqual([]);
  const phases: string[] = [];
  gameplayComparisonMemorySources(sample.report, {
    reserve(_bytes, phase) {
      phases.push(phase);
    },
  });
  expect(phases.length).toBeGreaterThan(0);
  const failure = new Error("refuse before comparison-memory allocation");
  expect(() =>
    gameplayComparisonMemorySources(sample.report, {
      reserve() {
        throw failure;
      },
    }),
  ).toThrow(failure);
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
});

it("rejects malformed positive-witness output without throwing on an empty path or losing actual native proof identities", async () => {
  const sample = await fixture([
      0xa9, 1, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0xc9, 2, 0xd0, 1, 0xdb, 0xdb,
    ]),
    packet = verify(sample)[0]!;
  expect(gameplayComparisonMemorySourceSchema.parse(packet)).toEqual(packet);
  for (const malformed of [
    { ...packet, value_path: [] },
    { ...packet, qualification: "conditional-trace-register-value" },
    { ...packet, memory_qualification: "conditional-trace-last-writer" },
    {
      ...packet,
      source_refs: packet.source_refs.filter((ref) => ref !== packet.read_ref),
    },
    {
      ...packet,
      source_refs: packet.source_refs.filter((ref) => ref !== packet.write_ref),
    },
    { ...packet, value_path: [...packet.value_path, packet.value_path[0]] },
  ]) {
    expect(() =>
      gameplayComparisonMemorySourceSchema.safeParse(malformed),
    ).not.toThrow();
    expect(
      gameplayComparisonMemorySourceSchema.safeParse(malformed).success,
    ).toBe(false);
  }
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
});
