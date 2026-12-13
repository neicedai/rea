import { beforeAll, expect, it } from "vitest";
import type { GameplayAccess, GameplayEffect } from "./cartridgeGameplay.js";
import type { GameplayPlayGuideOwnerQuery } from "./gameplayPlayGuideTypes.js";
import { gameplayComparisonStateFixture } from "./gameplayComparisonStatePredicate.fixture.js";
import {
  gameplayComparisonStateTransitions as transitions,
  gameplayComparisonStateTransitionTruth as truth,
} from "./gameplayComparisonStateTransition.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";

let sample: Awaited<ReturnType<typeof gameplayComparisonStateFixture>>;
beforeAll(async () => {
  sample = await gameplayComparisonStateFixture([
    0xa9, 1, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0xc9, 2, 0xf0, 1, 0xdb, 0xdb,
  ]);
});
function selected() {
  for (const query of sample.queries) {
    const result = transitions(query)[0];
    if (result?.effect.operation === "increment") return { query, result };
  }
  throw new Error("Missing original native RAM increment substitution");
}
function effectQuery(
  query: GameplayPlayGuideOwnerQuery,
  effect: GameplayEffect,
) {
  const effects = new Map(query.index.effects);
  effects.set(gameplayEffectId(effect.point.id), effect);
  return { ...query, index: { ...query.index, effects } };
}
function accessQuery(
  query: GameplayPlayGuideOwnerQuery,
  access: GameplayAccess,
) {
  const accesses = new Map(query.index.accesses);
  accesses.set(access.source_ref, access);
  return { ...query, index: { ...query.index, accesses } };
}

it("evaluates the original comparison direction and modular subtraction sign without replaying an update", () => {
  const comparison = (operator: "eq" | "ne" | "unsigned-ge" | "unsigned-lt") =>
    ({ kind: "comparison", width_bits: 8, operator, operand: null }) as const;
  expect(truth(comparison("eq"), 1, 2)).toBe(false);
  expect(truth(comparison("eq"), 2, 2)).toBe(true);
  expect(truth(comparison("ne"), 2, 2)).toBe(false);
  expect(truth(comparison("unsigned-ge"), 255, 2)).toBe(true);
  expect(truth(comparison("unsigned-lt"), 2, 1)).toBe(false);
  expect(truth(comparison("unsigned-lt"), 2, 3)).toBe(true);
  expect(truth(comparison("unsigned-ge"), 0, 255)).toBe(false);
  for (const width_bits of [8, 16] as const) {
    const negative = {
      kind: "wrapped-subtraction-sign",
      width_bits,
      operand: null,
      is_set: true,
    } as const;
    expect(truth(negative, 0, 2 ** width_bits - 1)).toBe(false);
    expect(truth(negative, 0, 1)).toBe(true);
    expect(truth(negative, 2 ** (width_bits - 1), 1)).toBe(false);
    expect(truth({ ...negative, is_set: false }, 0, 1)).toBe(false);
  }
  for (const unknown of [null, -1, 256, 1.5, Number.NaN])
    expect(truth(comparison("eq"), unknown, 2)).toBeNull();
});

it("keeps before and after scalar knowledge independent, including null scalars with complete retained bits", () => {
  const { query, result } = selected(),
    source = JSON.stringify(sample.source),
    before = result.before_reads?.[0];
  if (before === undefined) throw new Error("Missing original RMW operand");
  expect(result).toMatchObject({
    before_input_value: 1,
    after_input_value: 2,
    before_satisfies: false,
    after_satisfies: true,
  });
  const unknownBefore = transitions(
    accessQuery(query, {
      ...before,
      value: null,
      bits: { known_mask: 255, value: 1 },
    }),
  )[0];
  expect(unknownBefore).toMatchObject({
    before_input_value: null,
    before_satisfies: null,
    before_reason: "unknown-value",
    after_input_value: 2,
    after_satisfies: true,
  });
  const write = result.result_writes[0]!,
    unknown = { ...write, value: null, bits: { known_mask: 255, value: 2 } },
    effect = {
      ...result.effect,
      writes: result.effect.writes.map((entry) =>
        entry === write ? unknown : entry,
      ),
    },
    unknownAfter = transitions(
      accessQuery(effectQuery(query, effect), unknown),
    )[0];
  expect(unknownAfter).toMatchObject({
    before_input_value: 1,
    before_satisfies: false,
    after_input_value: null,
    after_satisfies: null,
    after_reason: "unknown-value",
  });
  expect(unknownAfter?.result_writes[0]).toBe(unknown);
  expect(JSON.stringify(sample.source)).toBe(source);
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
});

it("does not borrow a missing, duplicate-position or different-cell RMW operand for the before value", () => {
  const { query, result } = selected(),
    operand = result.effect.operand_reads?.[0],
    read = result.before_reads?.[0];
  if (operand === undefined || read === undefined)
    throw new Error("Missing original byte-coordinate operand");
  for (const operand_reads of [null, [operand, operand]]) {
    const projected = transitions(
      effectQuery(query, { ...result.effect, operand_reads }),
    )[0];
    expect(projected).toMatchObject({
      before_reads: null,
      before_input_value: null,
      before_satisfies: null,
      before_reason: "unmatched-operand",
      after_input_value: 2,
      after_satisfies: true,
    });
  }
  const different = transitions(
    accessQuery(query, { ...read, address: read.address! + 1 }),
  )[0];
  expect(different?.before_reason).toBe("unmatched-operand");
  expect(different?.before_input_value).toBeNull();
  expect(different?.after_input_value).toBe(2);
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
});

it("resolves stable write identities across object copies but rejects duplicate facts and contradictory physical metadata", () => {
  const { query, result } = selected(),
    fact = result.effect.write_facts.find(
      (entry) => entry.write_ref === result.result_writes[0]!.source_ref,
    );
  if (fact === undefined) throw new Error("Missing original final-write fact");
  expect(
    transitions(
      effectQuery(query, {
        ...result.effect,
        write_facts: [...result.effect.write_facts, fact],
      }),
    ),
  ).toEqual([]);
  const copied = {
      ...result.effect,
      writes: result.effect.writes.map((write) => ({ ...write })),
    },
    copy = transitions(effectQuery(query, copied))[0];
  expect(copy?.after_input_value).toBe(2);
  expect(copy?.result_writes[0]).toBe(copied.writes[0]);
  for (const contradiction of [{ address: 0x901 }, { value: 3 }])
    expect(
      transitions(
        effectQuery(query, {
          ...result.effect,
          writes: result.effect.writes.map((write) => ({
            ...write,
            ...contradiction,
          })),
        }),
      ),
    ).toEqual([]);
  expect(transitions(query)[0]?.effect).toBe(result.effect);
});

it("uses the labels-only allocation policy before constructing substitution arrays and preserves all original evidence", () => {
  const { query } = selected(),
    source = JSON.stringify(sample.source),
    owner = JSON.stringify(query.owner),
    stopped = new Error("substitution capacity refused"),
    phases: string[] = [],
    allocation = {
      reserve(_bytes: number, phase: string) {
        phases.push(phase);
        if (phase === "comparison-transition-result") throw stopped;
      },
    };
  expect(() =>
    transitions({
      ...query,
      allocation: undefined,
      labels: { ...query.labels, allocation },
    }),
  ).toThrow(stopped);
  expect(phases[0]).toBe("comparison-state-transitions");
  expect(phases).toContain("comparison-state-identity-path");
  expect(JSON.stringify(query.owner)).toBe(owner);
  expect(JSON.stringify(sample.source)).toBe(source);
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
});
