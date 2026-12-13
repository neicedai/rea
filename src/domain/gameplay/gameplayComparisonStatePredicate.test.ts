import { beforeAll, expect, it } from "vitest";
import { gameplayComparisonStateFixture } from "./gameplayComparisonStatePredicate.fixture.js";
import { gameplayComparisonStatePredicate } from "./gameplayComparisonStatePredicate.js";

let sample: Awaited<ReturnType<typeof gameplayComparisonStateFixture>>;
beforeAll(async () => {
  sample = await gameplayComparisonStateFixture([
    0xa9, 1, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0xaa, 0x8a, 0xc9, 2, 0xf0, 1,
    0xdb, 0xdb,
  ]);
});
function selected() {
  for (const query of sample.queries) {
    const result = gameplayComparisonStatePredicate(query);
    if (
      result?.lhs.kind === "ram-byte" &&
      result.predicate.kind === "comparison"
    )
      return { query, result, packet: result.lhs.byte.packet };
  }
  throw new Error("Missing original native identity-read predicate");
}

it("rejects duplicate proof for one original operand slot rather than merging by its sampled value", () => {
  const { query, result, packet } = selected(),
    before = JSON.stringify(sample.source),
    groups = new Map(query.index.comparison_memory_sources),
    effects = new Map(groups.get(result.comparison.id)),
    packets = effects.get(packet.effect_point_id)!;
  effects.set(packet.effect_point_id, [...packets, packet]);
  groups.set(result.comparison.id, effects);
  expect(
    gameplayComparisonStatePredicate({
      ...query,
      index: { ...query.index, comparison_memory_sources: groups },
    }),
  ).toBeNull();
  expect(gameplayComparisonStatePredicate(query)).not.toBeNull();
  expect(JSON.stringify(sample.source)).toBe(before);
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
});

it("requires the exact branch/flag binding and its original comparison operator", () => {
  const { query, result } = selected(),
    before = JSON.stringify(sample.source),
    conditions = new Map(query.index.value_conditions),
    flags = new Map(conditions.get(result.rule.branch.id)),
    original = flags.get(result.rule.condition.flag)!;
  flags.set(result.rule.condition.flag, {
    ...original,
    point_id: "foreign-original-branch",
  });
  conditions.set(result.rule.branch.id, flags);
  expect(
    gameplayComparisonStatePredicate({
      ...query,
      index: { ...query.index, value_conditions: conditions },
    }),
  ).toBeNull();
  if (
    result.predicate.kind !== "comparison" ||
    result.predicate.operator !== "eq"
  )
    throw new Error("Expected original Z equality branch");
  const rules = new Map(query.index.rules);
  rules.set(result.rule.edge_ref, {
    ...result.rule,
    condition: {
      ...result.rule.condition,
      predicate: { ...result.predicate, operator: "ne" },
    },
  });
  expect(
    gameplayComparisonStatePredicate({
      ...query,
      index: { ...query.index, rules },
    }),
  ).toBeNull();
  expect(gameplayComparisonStatePredicate(query)?.predicate).toBe(
    result.predicate,
  );
  expect(JSON.stringify(sample.source)).toBe(before);
});

it("refuses identity-path capacity before allocating the proof walk and leaves native evidence intact", () => {
  const { query } = selected(),
    source = JSON.stringify(sample.source),
    owner = JSON.stringify(query.owner),
    stopped = new Error("identity path capacity refused"),
    phases: string[] = [];
  expect(() =>
    gameplayComparisonStatePredicate({
      ...query,
      allocation: {
        reserve(_bytes, phase) {
          if (phase !== "comparison-state-identity-path") return;
          phases.push(phase);
          throw stopped;
        },
      },
    }),
  ).toThrow(stopped);
  expect(phases).toHaveLength(1);
  expect(JSON.stringify(query.owner)).toBe(owner);
  expect(JSON.stringify(sample.source)).toBe(source);
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
});
