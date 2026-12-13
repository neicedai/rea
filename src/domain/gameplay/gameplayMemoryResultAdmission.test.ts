import { Ajv2020 } from "ajv/dist/2020.js";
import { z } from "zod";
import { expect, it } from "vitest";
import {
  gameplayConditionSchema,
  type GameplaySource,
  type GameplayCondition,
  type GameplayStateChangeFact,
} from "./cartridgeGameplay.js";
import { gameplayMemoryFlagsSchema } from "./gameplayMemoryFlags.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import {
  nesStateChangeFixture,
  snesStateChangeFixture,
} from "./gameplayStateChanges.fixture.js";
import { gameplayStateChanges } from "./gameplayStateChanges.js";
import { admitGameplayMemoryResults } from "./gameplayMemoryResultAdmission.js";

async function sample(platform: "nes" | "snes" = "snes", word = false) {
  const stop = platform === "nes" ? 2 : 0xdb;
  const program = word
    ? [0xa9, 255, 127, 0x8d, 0, 9, 0xee, 0, 9, 0x30, 1, 0xdb, 0xdb]
    : [0xa9, 1, 0x8d, 0, 6, 0xce, 0, 6, 0xf0, 1, stop, stop];
  const fixture =
    platform === "nes"
      ? await nesStateChangeFixture(program, "trace")
      : await snesStateChangeFixture(program, { m: !word });
  const source = fixture.source,
    transfer = source.transfers.find(
      (t) =>
        t.condition?.memory_result !== undefined && t.admission === "followed",
    );
  const condition = transfer?.condition;
  if (
    condition === null ||
    condition === undefined ||
    condition.memory_result === undefined
  )
    throw new Error("Missing native memory result use");
  const binding = condition.memory_result,
    fact = source.state_change_facts!.find(
      (f) => f.point_id === binding.effect_point_id,
    )!;
  return {
    ...fixture,
    source,
    condition,
    binding,
    fact,
    conditionWith: (patch: Partial<GameplayCondition>): GameplaySource => ({
      ...source,
      transfers: source.transfers.map((t) =>
        t === transfer ? { ...t, condition: { ...condition, ...patch } } : t,
      ),
    }),
    factWith: (patch: Partial<GameplayStateChangeFact>): GameplaySource => ({
      ...source,
      state_change_facts: source.state_change_facts!.map((f) =>
        f === fact ? { ...fact, ...patch } : f,
      ),
    }),
  };
}
function project(source: GameplaySource) {
  return projectCartridgeGameplay(source, `ev_${"c".repeat(64)}`);
}
it("preserves exact ZN/CZN facts and one/two result refs through converted strict schemas", async () => {
  const fixture = await sample(),
    validateCondition = new Ajv2020({ strict: false }).compile(
      z.toJSONSchema(gameplayConditionSchema),
    ),
    validateFlags = new Ajv2020({ strict: false }).compile(
      z.toJSONSchema(gameplayMemoryFlagsSchema),
    );
  expect(
    validateCondition(fixture.condition),
    JSON.stringify(validateCondition.errors),
  ).toBe(true);
  const flags = fixture.fact.flags_after!;
  for (const valid of [flags, { ...flags, z: { ...flags.z, value: null } }])
    expect(validateFlags(valid)).toBe(true);
  for (const invalid of [
    { ...flags, v: flags.z },
    { ...flags, z: undefined },
    { ...flags, z: { value: true } },
    { ...flags, n: { ...flags.n, value: 1 } },
  ])
    expect(validateFlags(invalid)).toBe(false);
  for (const refs of [
    [],
    fixture.binding.result_write_refs.concat(
      fixture.binding.result_write_refs,
      fixture.binding.result_write_refs,
    ),
  ])
    expect(
      validateCondition({
        ...fixture.condition,
        memory_result: { ...fixture.binding, result_write_refs: refs },
      }),
    ).toBe(false);
  expect(
    validateCondition({
      ...fixture.condition,
      memory_result: { ...fixture.binding, qualification: "observed-play" },
    }),
  ).toBe(false);
  const word = await sample("snes", true);
  expect(
    validateCondition(word.condition),
    JSON.stringify(validateCondition.errors),
  ).toBe(true);
  expect(word.binding.result_write_refs).toHaveLength(2);
});
it("rejects a dummy result, wrong effect, missing proof, wrong namespace and incorrect written flag set", async () => {
  const f = await sample("nes"),
    replace = (patch: Partial<typeof f.binding>) =>
      f.conditionWith({ memory_result: { ...f.binding, ...patch } }),
    flags = f.fact.flags_after!;
  for (const source of [
    replace({ result_write_refs: [f.fact.writes[0]!.write_ref] }),
    replace({
      effect_point_id: f.source.state_change_facts!.find((x) => x !== f.fact)!
        .point_id,
    }),
    replace({ source_refs: [] }),
    replace({ qualification: "local-discovery-memory-result" }),
    f.conditionWith({ producer_refs: [] }),
    f.conditionWith({ predicate_refs: [] }),
    f.factWith({
      flags_after: { ...flags, z: { ...flags.z, source_ref: "/wrong/flag" } },
    }),
    f.factWith({ flags_after: { ...flags, c: flags.z } }),
    f.factWith({
      writes: [
        { ...f.fact.writes[0]!, phase: "rmw-result" },
        { ...f.fact.writes[1]!, phase: "rmw-dummy" },
      ],
    }),
  ])
    expect(() => project(source)).toThrow(TypeError);
  expect(
    project(f.source).state_changes.find((c) => c.point.id === f.fact.point_id)!
      .flags_after,
  ).toEqual(flags);
});
it("requires all original word results in logical order and rejects source/value predicate substitution", async () => {
  const f = await sample("snes", true),
    [low, high] = f.binding.result_write_refs;
  if (high === undefined) throw new Error("Missing word result");
  for (const source of [
    f.conditionWith({
      memory_result: { ...f.binding, result_write_refs: [low] },
    }),
    f.conditionWith({
      memory_result: { ...f.binding, result_write_refs: [high, low] },
    }),
    f.conditionWith({
      memory_result: { ...f.binding, result_write_refs: [low, low] },
    }),
    f.conditionWith({
      predicate: {
        kind: "bit-test",
        width_bits: 8,
        expression: "result",
        bit_index: 7,
        is_set: true,
      },
    }),
    f.conditionWith({ flag: "v", predicate: null }),
    f.factWith({ operand_reads: null }),
    f.factWith({
      writes: f.fact.writes.map((w) => ({
        ...w,
        certainty: "possible" as const,
      })),
    }),
  ])
    expect(() => project(source)).toThrow(TypeError);
  const report = project(f.source),
    change = report.state_changes.find((c) => c.point.id === f.fact.point_id)!;
  expect(change.width_bits).toBe(16);
  expect(
    change.write_facts
      .filter((w) => w.phase === "rmw-result")
      .map((w) => w.byte_position),
  ).toEqual([1, 0]);
});
it("keeps native unknowns distinct from selected outcomes and admits expansion before memory-result projection", async () => {
  const f = await sample(),
    flags = f.fact.flags_after!,
    unknown = f.factWith({
      flags_after: { ...flags, z: { ...flags.z, value: null } },
    }),
    snapshot = JSON.stringify(unknown);
  expect(
    project(unknown).state_changes.find((c) => c.point.id === f.fact.point_id)!
      .flags_after!.z.value,
  ).toBeNull();
  const conflicting = f.conditionWith({
    value: false,
    outcome_basis: "caller-branch-choice",
    predicate: {
      kind: "zero-test",
      width_bits: 8,
      operation_width_bits: 8,
      expression: "result",
      mask: null,
      equals_zero: false,
    },
  });
  expect(() => project(conflicting)).toThrow(/memory result outcome/u);
  for (const stage of [
    "gameplay-memory-result-admission",
    "gameplay-memory-result-admission-proof",
  ]) {
    expect(() =>
      admitGameplayMemoryResults(unknown, gameplayStateChanges(unknown), {
        reserve: (_bytes, phase) => {
          if (phase === stage) throw new Error(stage);
        },
      }),
    ).toThrow(stage);
    expect(JSON.stringify(unknown)).toBe(snapshot);
  }
});
