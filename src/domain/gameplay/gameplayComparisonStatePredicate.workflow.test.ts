import { expect, it } from "vitest";
import { gameplayComparisonStateFixture as fixture } from "./gameplayComparisonStatePredicate.fixture.js";
import { gameplayComparisonStatePredicate } from "./gameplayComparisonStatePredicate.js";
import { resolveComparisonMemorySource as resolve } from "./gameplayComparisonMemorySources.fixture.js";
import { indexGameplayPlayGuideFacts } from "./gameplayPlayGuideFacts.js";

type Sample = Awaited<ReturnType<typeof fixture>>;
function predicates(sample: Sample) {
  return sample.queries.flatMap((query) => {
    const predicate = gameplayComparisonStatePredicate(query);
    return predicate === null ? [] : [{ query, ...predicate }];
  });
}
function verify(sample: Sample) {
  const results = predicates(sample);
  for (const result of results)
    for (const ref of result.source_refs)
      expect(resolve(sample.raw, ref)).toBeDefined();
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
  return results;
}
function first(sample: Sample) {
  const results = verify(sample);
  expect(results.length).toBeGreaterThan(0);
  return results[0]!;
}

it.each([
  { platform: "nes", operator: "eq", threshold: 2, branch: 0xf0 },
  { platform: "nes", operator: "ne", threshold: 3, branch: 0xd0 },
  { platform: "snes", operator: "unsigned-ge", threshold: 2, branch: 0xb0 },
  { platform: "snes", operator: "unsigned-lt", threshold: 3, branch: 0x90 },
] as const)(
  "binds the original $platform $operator branch to the complete actual RAM read, not the sampled current cell",
  async (test) => {
    const snes = test.platform === "snes",
      sample = await fixture(
        snes
          ? [
              0xa9,
              1,
              0,
              0x8d,
              0,
              9,
              0xee,
              0,
              9,
              0xad,
              0,
              9,
              0xc9,
              test.threshold,
              0,
              test.branch,
              1,
              0xdb,
              0xdb,
            ]
          : [
              0xa9,
              1,
              0x85,
              0x10,
              0xe6,
              0x10,
              0xa5,
              0x10,
              0xc9,
              test.threshold,
              test.branch,
              1,
              2,
              2,
            ],
        { platform: test.platform, word: snes },
      ),
      result = first(sample);
    expect(result.predicate).toMatchObject({
      kind: "comparison",
      operator: test.operator,
      width_bits: snes ? 16 : 8,
    });
    expect(result.lhs.kind).toBe(snes ? "ram-word" : "ram-byte");
    expect(result.rhs).toMatchObject({
      kind: "constant",
      value: test.threshold,
    });
    expect(result.rule.condition.producer_refs).toContain(
      sample.report.points.find(
        (point) => point.id === result.comparison.point_id,
      )!.instruction_ref,
    );
    expect(sample.report.game_drafts[0]!.draft_text).toContain("变量条件：");
  },
);

it("keeps a fully known dynamic RAM RHS and both sides of a word comparison in their original direction and byte order", async () => {
  const rhs = await fixture([
      0xa9, 4, 0x8d, 0, 9, 0xee, 0, 9, 0xa9, 2, 0xcd, 0, 9, 0x90, 1, 0xdb, 0xdb,
    ]),
    selected = first(rhs);
  expect(selected.comparison.operand[0]!.value).toBe(5);
  expect(selected.predicate).toMatchObject({
    kind: "comparison",
    operator: "unsigned-lt",
    operand: { origin: "evaluated-operand", known_mask: 255, value: 5 },
  });
  expect(selected.lhs).toMatchObject({ kind: "constant", value: 2 });
  expect(selected.rhs.kind).toBe("ram-byte");
  const word = await fixture(
      [
        0xa9, 0xff, 0, 0x8d, 0, 9, 0xa9, 0, 1, 0x8d, 2, 9, 0xee, 0, 9, 0xee, 2,
        9, 0xad, 0, 9, 0xcd, 2, 9, 0x90, 1, 0xdb, 0xdb,
      ],
      { word: true },
    ),
    both = first(word);
  expect(both.lhs.kind).toBe("ram-word");
  expect(both.rhs.kind).toBe("ram-word");
  if (both.lhs.kind !== "ram-word" || both.rhs.kind !== "ram-word")
    throw new Error("Missing full native RAM operands");
  expect(both.lhs.bytes.map((byte) => byte.read.address)).toEqual([
    0x900, 0x901,
  ]);
  expect(both.rhs.bytes.map((byte) => byte.read.address)).toEqual([
    0x902, 0x903,
  ]);
  for (const effect of word.report.state_changes.filter(
    (effect) => effect.operation === "increment",
  ))
    expect(effect.write_facts.map((fact) => fact.byte_position)).toEqual([
      1, 0,
    ]);
});

it("distinguishes complete unknown-valued RAM identity from a partial word and an XBA-reversed byte tuple", async () => {
  const unknown = await fixture(
      [
        0xad, 0x18, 0x42, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0xc9, 2, 0, 0xf0,
        1, 0xdb, 0xdb,
      ],
      { word: true },
    ),
    knownIdentity = first(unknown);
  expect(
    knownIdentity.comparison.before.every((fact) => fact.value === null),
  ).toBe(true);
  expect(knownIdentity.lhs.kind).toBe("ram-word");
  expect(knownIdentity.comparison.flags_after.z.value).toBeNull();
  const partial = await fixture(
    [
      0xe2, 0x20, 0xa9, 1, 0x8d, 0, 9, 0xee, 0, 9, 0xc2, 0x20, 0xad, 0, 9, 0xc9,
      2, 0, 0xf0, 1, 0xdb, 0xdb,
    ],
    { word: true },
  );
  expect(partial.report.comparison_memory_sources).toHaveLength(1);
  expect(verify(partial)).toEqual([]);
  const swapped = await fixture(
      [
        0xa9, 0, 0x80, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0xeb, 0xc9, 0x80, 1,
        0xf0, 1, 0xdb, 0xdb,
      ],
      { word: true },
    ),
    reversed = first(swapped);
  expect(reversed.comparison.before.map((fact) => fact.value)).toEqual([
    0x80, 1,
  ]);
  expect(reversed.lhs.kind).toBe("byte-tuple");
  if (reversed.lhs.kind !== "byte-tuple")
    throw new Error("Missing reordered byte identities");
  expect(
    reversed.lhs.bytes.map((byte) =>
      byte.kind === "ram" ? byte.read.address : null,
    ),
  ).toEqual([0x901, 0x900]);
});

it("does not mistake numerically unchanged arithmetic/logical paths or wrapped subtraction N for an identity RAM threshold", async () => {
  for (const middle of [
    [0xd8, 0x18, 0x69, 0],
    [0x29, 255],
  ]) {
    const sample = await fixture([
      0xa9,
      1,
      0x8d,
      0,
      9,
      0xee,
      0,
      9,
      0xad,
      0,
      9,
      ...middle,
      0xc9,
      2,
      0xf0,
      1,
      0xdb,
      0xdb,
    ]);
    expect(sample.report.comparison_memory_sources?.length).toBeGreaterThan(0);
    expect(
      sample.report.value_provenance!.comparisons![0]!.before[0]!.value,
    ).toBe(2);
    expect(verify(sample)).toEqual([]);
  }
  const wrapped = await fixture([
      0xa9, 0x7e, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0xc9, 255, 0x30, 1, 0xdb,
      0xdb,
    ]),
    result = first(wrapped);
  expect(result.predicate).toMatchObject({
    kind: "wrapped-subtraction-sign",
    width_bits: 8,
    is_set: true,
  });
  expect(result.comparison.before[0]!.value).toBe(127);
  expect(result.comparison.operand[0]!.value).toBe(255);
  expect(result.comparison.flags_after.n.value).toBe(true);
  const lines = wrapped.report.game_drafts[0]!.draft_text.split("\n").filter(
    (line) => line.startsWith("变量条件："),
  );
  expect(lines.length).toBeGreaterThan(0);
  expect(lines.join(" ")).not.toMatch(/有符号.*小于/u);
});

it("keeps the original loaded read through a late same-value write and requires every source point to remain scoped", async () => {
  const sample = await fixture(
      [
        0xa9, 1, 0x85, 0x10, 0xe6, 0x10, 0xa5, 0x10, 0xa2, 2, 0x86, 0x10, 0xc9,
        2, 0xf0, 1, 2, 2,
      ],
      { platform: "nes" },
    ),
    selected = first(sample);
  expect(selected.lhs.kind).toBe("ram-byte");
  if (selected.lhs.kind !== "ram-byte")
    throw new Error("Missing original loaded byte");
  const byte = selected.lhs.byte,
    scope = new Set(sample.scope);
  expect(byte.packet.effect_point_id).toBe(
    sample.report.points.find((point) => point.mnemonic === "INC")!.id,
  );
  expect(byte.read.point_id).toBe(
    sample.report.points.filter((point) => point.mnemonic === "LDA")[1]!.id,
  );
  scope.delete(byte.read.point_id);
  expect(
    gameplayComparisonStatePredicate({
      ...selected.query,
      scope,
      index: indexGameplayPlayGuideFacts({ ...sample.guide, scope }),
    }),
  ).toBeNull();
  const reloaded = await fixture([
    0xa9, 1, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0xa9, 2, 0xc9, 2, 0xf0, 1,
    0xdb, 0xdb,
  ]);
  expect(verify(reloaded)).toEqual([]);
});

it("keeps cloned comparison point identities and their actual readers/writers distinct rather than grouping by PC or cell", async () => {
  const sample = await fixture([
      0xad, 0x18, 0x42, 0x29, 0x80, 0xf0, 8, 0xa9, 1, 0x8d, 0, 9, 0x4c, 0x14,
      0x80, 0xa9, 2, 0x8d, 0, 9, 0xad, 0, 9, 0xc9, 2, 0xf0, 1, 0xdb, 0xdb,
    ]),
    results = verify(sample);
  expect(sample.report.value_provenance!.comparisons).toHaveLength(2);
  for (const result of results) {
    expect(result.lhs.kind).toBe("ram-byte");
    if (result.lhs.kind !== "ram-byte")
      throw new Error("Missing clone-specific read");
    expect(result.lhs.byte.packet.comparison_id).toBe(result.comparison.id);
    expect(result.lhs.byte.read.point_id).toBe(
      result.lhs.byte.packet.read_point_id,
    );
  }
  expect(
    new Set(results.map((result) => result.comparison.point_id)).size,
  ).toBe(2);
});
