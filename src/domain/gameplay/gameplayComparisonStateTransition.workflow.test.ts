import { expect, it } from "vitest";
import {
  gameplayComparisonTransitionCases,
  gameplayComparisonTransitionFixture,
} from "./gameplayComparisonStateTransition.fixture.js";
import { gameplayComparisonStateFixture as fixture } from "./gameplayComparisonStatePredicate.fixture.js";
import { gameplayComparisonStateTransitions } from "./gameplayComparisonStateTransition.js";
import { resolveComparisonMemorySource as resolve } from "./gameplayComparisonMemorySources.fixture.js";

type Sample = Awaited<ReturnType<typeof fixture>>;
function transitions(sample: Sample) {
  const results = sample.queries.flatMap((query) =>
    gameplayComparisonStateTransitions(query),
  );
  for (const result of results) {
    for (const ref of result.source_refs)
      expect(resolve(sample.raw, ref)).toBeDefined();
    for (const write of result.result_writes)
      expect(
        sample.clues.memory_accesses.find(
          (access) => access.source_ref === write.source_ref,
        ),
      ).toBe(write);
    for (const read of result.before_reads ?? []) {
      expect(read.point_id).toBe(result.effect.point.id);
      expect(
        sample.clues.memory_accesses.find(
          (access) => access.source_ref === read.source_ref,
        ),
      ).toBe(read);
    }
  }
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
  return results;
}
function first(sample: Sample) {
  const values = transitions(sample);
  expect(values.length).toBeGreaterThan(0);
  return values[0]!;
}

it.each(gameplayComparisonTransitionCases)(
  "substitutes actual before/result facts for $name without claiming an earlier comparison occurred",
  async (entry) => {
    const sample = await gameplayComparisonTransitionFixture(entry),
      result = first(sample);
    expect(result).toMatchObject({
      role: "lhs",
      input_width_bits: entry.word ? 16 : 8,
      operation_width_bits: entry.word ? 16 : 8,
      before_input_value: entry.before,
      after_input_value: entry.after,
      before_satisfies: entry.before_satisfies,
      after_satisfies: true,
      before_reason: "complete",
      after_reason: "complete",
    });
    expect(result.state.predicate).toMatchObject({
      kind: "comparison",
      operator: entry.operator,
    });
    expect(result.before_reads).toHaveLength(entry.word ? 2 : 1);
    expect(result.result_writes).toHaveLength(entry.word ? 2 : 1);
    expect(sample.report.game_drafts[0]!.draft_text).toContain("条件代入：");
  },
);

it("preserves constant-left versus RAM-right order and wrapped subtraction N instead of inventing a signed threshold", async () => {
  const rhs = await fixture([
      0xa9, 2, 0x8d, 0, 9, 0xee, 0, 9, 0xa9, 2, 0xcd, 0, 9, 0x90, 1, 0xdb, 0xdb,
    ]),
    right = first(rhs);
  expect(right).toMatchObject({
    role: "rhs",
    before_input_value: 2,
    after_input_value: 3,
    before_satisfies: false,
    after_satisfies: true,
  });
  expect(right.state.predicate).toMatchObject({
    kind: "comparison",
    operator: "unsigned-lt",
  });
  expect(right.state.lhs).toMatchObject({ kind: "constant", value: 2 });
  const wrapped = await fixture([
      0xa9, 0x7e, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0xc9, 255, 0x30, 1, 0xdb,
      0xdb,
    ]),
    sign = first(wrapped);
  expect(sign).toMatchObject({
    before_input_value: 0x7e,
    after_input_value: 0x7f,
    before_satisfies: false,
    after_satisfies: true,
  });
  expect(sign.state.predicate).toMatchObject({
    kind: "wrapped-subtraction-sign",
    is_set: true,
  });
  expect(wrapped.report.game_drafts[0]!.draft_text).not.toMatch(
    /有符号.*小于/u,
  );
});

it("uses the original write-byte mapping for XBA, selected high-byte and constant-extended inputs", async () => {
  const swapped = await fixture(
      [
        0xa9, 255, 0x7f, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0xeb, 0xc9, 0x80,
        0, 0xf0, 1, 0xdb, 0xdb,
      ],
      { word: true },
    ),
    xba = first(swapped);
  expect(xba.state.lhs.kind).toBe("byte-tuple");
  expect(xba).toMatchObject({
    before_input_value: 0xff7f,
    after_input_value: 0x0080,
    before_satisfies: false,
    after_satisfies: true,
  });
  expect(
    xba.byte_mapping.map((slot) => [
      slot.operand_slot,
      slot.write_byte_position,
    ]),
  ).toEqual([
    [0, 1],
    [1, 0],
  ]);
  const selected = await fixture(
      [
        0xa9, 255, 0, 0x8d, 0, 9, 0xee, 0, 9, 0xe2, 0x20, 0xad, 1, 9, 0xc9, 1,
        0xf0, 1, 0xdb, 0xdb,
      ],
      { word: true },
    ),
    high = first(selected);
  expect(high).toMatchObject({
    input_width_bits: 8,
    operation_width_bits: 16,
    before_input_value: 0,
    after_input_value: 1,
    before_satisfies: false,
    after_satisfies: true,
  });
  expect(
    high.byte_mapping.map((slot) => [
      slot.operand_slot,
      slot.write_byte_position,
    ]),
  ).toEqual([[0, 1]]);
  const extended = await fixture([
    0xa9, 1, 0x8d, 0, 9, 0xee, 0, 9, 0xc2, 0x20, 0xa9, 0, 0, 0xe2, 0x20, 0xad,
    0, 9, 0xc2, 0x20, 0xc9, 2, 0, 0xf0, 1, 0xdb, 0xdb,
  ]);
  expect(
    extended.report.value_provenance!.comparisons![0]!.before.map(
      (fact) => fact.value,
    ),
  ).toEqual([2, 0]);
  expect(extended.report.comparison_memory_sources).toHaveLength(1);
  const extension = first(extended);
  expect(extension.state.lhs.kind).toBe("byte-tuple");
  expect(extension).toMatchObject({
    input_width_bits: 16,
    operation_width_bits: 8,
    before_input_value: 1,
    after_input_value: 2,
    before_satisfies: false,
    after_satisfies: true,
  });
  expect(
    extension.byte_mapping.map((slot) => [
      slot.operand_slot,
      slot.write_byte_position,
    ]),
  ).toEqual([[0, 0]]);
});

it("retains scalar unknowns and store/WRAM-port missing-before reasons instead of filling them from bits or another cell", async () => {
  const partial = await fixture([
      0xad, 0x18, 0x42, 0x29, 1, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0xc9, 1,
      0xf0, 1, 0xdb, 0xdb,
    ]),
    unknown = first(partial);
  expect(unknown.before_reads![0]!.value).toBeNull();
  expect(unknown.before_reads![0]!.bits).not.toBeNull();
  expect(unknown.result_writes[0]!.value).toBeNull();
  expect(unknown).toMatchObject({
    before_input_value: null,
    after_input_value: null,
    before_satisfies: null,
    after_satisfies: null,
    before_reason: "unknown-value",
    after_reason: "unknown-value",
  });
  const stored = await fixture([
      0xa9, 2, 0x8d, 0, 9, 0xad, 0, 9, 0xc9, 2, 0xf0, 1, 0xdb, 0xdb,
    ]),
    store = first(stored);
  expect(store).toMatchObject({
    before_reads: null,
    before_input_value: null,
    after_input_value: 2,
    before_satisfies: null,
    after_satisfies: true,
    before_reason: "store-has-no-before",
  });
  const port = await fixture([
      0x9c, 0, 9, 0xa9, 255, 0x8d, 1, 9, 0xa9, 0, 0x8d, 0x81, 0x21, 0xa9, 9,
      0x8d, 0x82, 0x21, 0xa9, 0, 0x8d, 0x83, 0x21, 0xee, 0x80, 0x21, 0xad, 1, 9,
      0xc9, 1, 0xf0, 1, 0xdb, 0xdb,
    ]),
    moved = first(port);
  expect(moved.result_writes[0]!.address).toBe(0x901);
  expect(moved).toMatchObject({
    before_reads: null,
    before_input_value: null,
    before_satisfies: null,
    before_reason: "unmatched-operand",
    after_input_value: 1,
    after_satisfies: true,
  });
});

it("refuses to invent one complete update from mixed writers, dynamic opposite operands or transformed value paths", async () => {
  const mixed = await fixture(
    [
      0xa9, 1, 0, 0x8d, 0, 9, 0xe2, 0x20, 0xee, 0, 9, 0xa9, 1, 0x8d, 1, 9, 0xc2,
      0x20, 0xad, 0, 9, 0xc9, 2, 1, 0xf0, 1, 0xdb, 0xdb,
    ],
    { word: true },
  );
  expect(mixed.report.comparison_memory_sources).toHaveLength(2);
  expect(transitions(mixed)).toEqual([]);
  const dynamic = await fixture([
    0xa9, 1, 0x8d, 0, 9, 0xa9, 2, 0x8d, 1, 9, 0xee, 0, 9, 0xee, 1, 9, 0xad, 0,
    9, 0xcd, 1, 9, 0x90, 1, 0xdb, 0xdb,
  ]);
  expect(dynamic.report.comparison_memory_sources).toHaveLength(2);
  expect(transitions(dynamic)).toEqual([]);
  for (const middle of [
    [0xd8, 0x18, 0x69, 0],
    [0x29, 255],
  ]) {
    const changed = await fixture([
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
    expect(changed.report.comparison_memory_sources?.length).toBeGreaterThan(0);
    expect(transitions(changed)).toEqual([]);
  }
});
