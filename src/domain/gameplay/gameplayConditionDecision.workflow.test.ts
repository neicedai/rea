import { expect, it } from "vitest";
import {
  projectGameplayConditionDecision,
  type GameplayConditionDecision,
} from "./gameplayConditionDecision.js";
import { gameplayConditionDecisionText } from "./gameplayConditionDecisionNarrative.js";
import { gameplayComparisonStateFixture as fixture } from "./gameplayComparisonStatePredicate.fixture.js";
import { gameplaySymbolicRecipeFixture } from "./gameplaySymbolicRecipe.fixture.js";
import { gameplayStoredGateConnectionViews as viewsFor } from "./gameplayStoredGateConnection.fixture.js";
import { resolveComparisonMemorySource as resolve } from "./gameplayComparisonMemorySources.fixture.js";
import type { GameplaySource } from "./cartridgeGameplay.js";

function decisionFor(
  sample: { source: GameplaySource; raw: unknown },
  branch: string,
) {
  const original = JSON.stringify(sample.source),
    current = viewsFor(sample.source);
  for (const view of current.views) {
    const decision = projectGameplayConditionDecision(view.query);
    if (decision?.rule.branch.mnemonic !== branch) continue;
    for (const ref of decision.source_refs)
      expect(() => resolve(sample.raw, ref)).not.toThrow();
    expect(JSON.stringify(sample.source)).toBe(original);
    return { ...current, query: view.query, decision };
  }
  throw new Error(`Missing native ${branch} decision`);
}

function native(decision: GameplayConditionDecision) {
  if (decision.native.kind === "unavailable")
    throw new Error(`Unavailable native decision: ${decision.native.reason}`);
  return decision.native;
}

it.each([
  {
    name: "CMP Z false with BNE taken",
    kind: "comparison",
    branch: "BNE",
    flag: "z",
    value: false,
    program: [0xa9, 1, 0x85, 0x10, 0xa5, 0x10, 0xc9, 2, 0xd0, 1, 2, 2],
  },
  {
    name: "register ASL C",
    kind: "operation",
    branch: "BCS",
    flag: "c",
    value: true,
    program: [0xa9, 128, 0x0a, 0xb0, 1, 2, 2],
  },
  {
    name: "LDA Z",
    kind: "register-result",
    branch: "BEQ",
    flag: "z",
    value: true,
    program: [0xa9, 0, 0xf0, 1, 2, 2],
  },
  {
    name: "memory DEC Z",
    kind: "memory-result",
    branch: "BEQ",
    flag: "z",
    value: true,
    program: [0xa9, 1, 0x85, 0x10, 0xc6, 0x10, 0xf0, 1, 2, 2],
  },
] as const)(
  "retains the exact native $name root without treating the exit requirement as its source",
  async (entry) => {
    const sample = await fixture(entry.program, { platform: "nes" }),
      { decision } = decisionFor(sample, entry.branch),
      evidence = native(decision);
    expect(evidence.kind).toBe(entry.kind);
    expect(decision.rule.condition.flag).toBe(entry.flag);
    expect(decision.rule.condition.value).toBe(entry.value);
    expect(evidence.native.value).toBe(entry.value);
    expect(resolve(sample.raw, evidence.native.source_ref)).toBe(entry.value);
    expect(decision.source_refs).toContain(evidence.native.source_ref);
    const text = gameplayConditionDecisionText(decision);
    expect(text).toContain("原判断依据：");
    expect(text).toContain(
      `原生标志记录为 ${entry.flag.toUpperCase()}=${Number(entry.value)}`,
    );
    expect(text).toContain("调用者候选结果仍待验证");
    if (entry.branch === "BNE") {
      expect(decision.rule.outcome).toBe("branch-taken");
      expect(decision.rule.condition.value).toBe(false);
      expect(text).toContain("本出口要求 Z=0");
    }
    expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
  },
);

it("keeps CMP native Z unknown after a caller BNE choice rather than filling it from the requested false flag", async () => {
  const sample = await gameplaySymbolicRecipeFixture("unknown-carry"),
    { decision } = decisionFor(sample, "BNE"),
    evidence = native(decision);
  expect(evidence.kind).toBe("comparison");
  expect(evidence.native.value).toBeNull();
  expect(resolve(sample.raw, evidence.native.source_ref)).toBeNull();
  expect(decision.rule.condition).toMatchObject({
    flag: "z",
    value: false,
    outcome_basis: "caller-branch-choice",
  });
  expect(decision.rule.outcome).toBe("branch-taken");
  const text = gameplayConditionDecisionText(decision);
  expect(text).toContain("本出口要求 Z=0");
  expect(text).toContain("调用者显式选路假设");
  expect(text).toContain("原生标志记录为 Z=未知");
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
});

it("preserves historical X16 sign width after SEP and retires N/Z separately from an older carry writer", async () => {
  const historical = await fixture([
      0xc2, 0x10, 0xa2, 1, 128, 0xe2, 0x10, 0x30, 1, 0xdb, 0xdb,
    ]),
    word = native(decisionFor(historical, "BMI").decision);
  expect(word.kind).toBe("register-result");
  if (word.kind !== "register-result") throw new Error("Missing LDX root");
  expect(word.producer.operator).toBe("LDX");
  expect(word.producer.width_bits).toBe(16);
  expect(word.producer.result.map((fact) => fact.value)).toEqual([1, 128]);
  expect(word.native.value).toBe(true);
  const carrySample = await fixture([0xa9, 128, 0x0a, 0xa9, 0, 0xb0, 1, 2, 2], {
      platform: "nes",
    }),
    carry = native(decisionFor(carrySample, "BCS").decision),
    zeroSample = await fixture([0xa9, 128, 0x0a, 0xa9, 0, 0xf0, 1, 2, 2], {
      platform: "nes",
    }),
    zero = native(decisionFor(zeroSample, "BEQ").decision);
  expect(carry.kind).toBe("operation");
  expect(zero.kind).toBe("register-result");
  if (carry.kind !== "operation" || zero.kind !== "register-result")
    throw new Error("Wrong independent flag owners");
  expect(carry.producer.operator).toBe("ASL");
  expect(zero.producer.operator).toBe("LDA");
  expect(carry.producer.point_id).not.toBe(zero.producer.point_id);
  for (const sample of [historical, carrySample, zeroSample])
    expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
});

it("uses an explicit BIT source and keeps a condition without that admitted root explicitly unknown", async () => {
  const sample = await fixture(
      [0xa9, 1, 0x85, 0x10, 0xa9, 1, 0x24, 0x10, 0xf0, 1, 2, 2],
      { platform: "nes" },
    ),
    supplied = decisionFor(sample, "BEQ").decision;
  expect(supplied.native.kind).toBe("memory-test");
  if (supplied.native.kind !== "memory-test")
    throw new Error("Missing original BIT test");
  expect(supplied.native.producer).toMatchObject({
    operator: "BIT",
    width_bits: 8,
  });
  expect(supplied.native.native).toBe(supplied.native.producer.flags_after.z);
  const withoutRoot = structuredClone(sample.source);
  delete withoutRoot.value_provenance!.memory_tests;
  withoutRoot.value_provenance!.conditions =
    withoutRoot.value_provenance!.conditions!.filter(
      (root) => !("memory_test_id" in root),
    );
  const { decision } = decisionFor({ ...sample, source: withoutRoot }, "BEQ");
  expect(decision.rule.condition.predicate?.kind).toBe("zero-test");
  expect(decision.rule.condition.producer_refs).toContain(
    sample.report.points.find((point) => point.mnemonic === "BIT")!
      .instruction_ref,
  );
  expect(decision.native).toEqual({
    kind: "unavailable",
    reason: "missing-root",
  });
  expect(gameplayConditionDecisionText(decision)).toContain("原生判断依据未知");
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
});

it("keeps scoped, absent and ambiguous ownership unavailable without changing original roots or raw facts", async () => {
  const sample = await fixture(
      [0xa9, 1, 0x85, 0x10, 0xc6, 0x10, 0xf0, 1, 2, 2],
      { platform: "nes" },
    ),
    { query, decision } = decisionFor(sample, "BEQ"),
    evidence = native(decision),
    scope = new Set(query.scope),
    original = JSON.stringify(sample.source);
  if (evidence.kind !== "memory-result") throw new Error("Missing memory root");
  scope.delete(evidence.producer.point.id);
  expect(projectGameplayConditionDecision({ ...query, scope })?.native).toEqual(
    {
      kind: "unavailable",
      reason: "unscoped",
    },
  );
  const withoutBranch = new Set(query.scope);
  withoutBranch.delete(decision.rule.branch.id);
  expect(
    projectGameplayConditionDecision({ ...query, scope: withoutBranch }),
  ).toBeNull();
  const registerSample = await fixture([0xa9, 0, 0xf0, 1, 2, 2], {
      platform: "nes",
    }),
    foreign = native(decisionFor(registerSample, "BEQ").decision);
  if (foreign.kind !== "register-result") throw new Error("Missing real root");
  const roots = new Map(query.index.value_conditions);
  roots.set(decision.rule.branch.id, new Map([["z", foreign.root]]));
  expect(
    projectGameplayConditionDecision({
      ...query,
      index: { ...query.index, value_conditions: roots },
    })?.native,
  ).toEqual({ kind: "unavailable", reason: "ambiguous" });
  expect(JSON.stringify(sample.source)).toBe(original);
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
});
