import { expect, it } from "vitest";
import { GameplayExitConsequenceIndex } from "./gameplayExitConsequences.js";
import { gameplayExitConsequencesLines } from "./gameplayExitConsequencesNarrative.js";
import { gameplayStoredGateConnectionViews as viewsFor } from "./gameplayStoredGateConnection.fixture.js";
import { gameplayEffectControlsNativeFixture } from "./gameplayEffectControlsNative.fixture.js";
import {
  nesStateChangeFixture,
  snesStateChangeFixture,
} from "./gameplayStateChanges.fixture.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import { resolveComparisonMemorySource as resolve } from "./gameplayComparisonMemorySources.fixture.js";
import { snesGameplayGuardCallCartridge } from "../../../tests/fixtures/snesGameplayGuardCallCartridge.js";
import { snesGameplayEffectControlCartridge } from "../../../tests/fixtures/cartridgeGameplayEffectControlCartridges.js";
import { snesGameplayFixtureBytes } from "./snesGameplay.fixture.js";
import type { GameplaySource } from "./cartridgeGameplay.js";

function inspect(sample: { source: GameplaySource; raw: unknown }) {
  const original = JSON.stringify(sample.source),
    raw = JSON.stringify(sample.raw),
    current = viewsFor(sample.source),
    report = projectCartridgeGameplay(sample.source, `ev_${"a".repeat(64)}`),
    query = {
      ...current.query,
      index: { ...current.query.index, source: report.source },
    },
    index = new GameplayExitConsequenceIndex(query, current.gates);
  for (const rule of current.clues.conditional_rules) {
    const result = index.get(rule);
    if (rule.admission !== "followed") {
      expect(result).toBeNull();
      continue;
    }
    expect(result!.rule).toBe(rule);
    expect(result!.region).toBe(rule.region);
    expect(result!.source).toBe(report.source);
    expect(index.get(rule)).toBe(result);
    for (const item of result!.items) {
      expect(
        query.index.effects.get(gameplayEffectId(item.effect.point.id)),
      ).toBe(item.effect);
      for (const relation of item.relations)
        if (relation.kind === "local-gate") {
          expect(relation.gate.control.packet.guard_edge_ref).toBe(
            rule.edge_ref,
          );
          expect(relation.gate.control.effect).toBe(item.effect);
        }
      for (const ref of item.source_refs)
        expect(() => resolve(sample.raw, ref)).not.toThrow();
    }
  }
  expect(JSON.stringify(sample.source)).toBe(original);
  expect(JSON.stringify(sample.raw)).toBe(raw);
  return { ...current, report, query, index };
}

it("merges the exact nested INC event's regional and local-gate proofs without borrowing another guard", async () => {
  const sample = await gameplayEffectControlsNativeFixture("snes", "mode"),
    current = inspect(sample),
    rule = current.clues.conditional_rules.find(
      (item) =>
        item.branch.address === sample.addresses.inner &&
        item.outcome === "branch-not-taken",
    )!,
    result = current.index.get(rule)!,
    item = result.items.find(
      (entry) => entry.effect.point.address === sample.addresses.increment,
    )!;
  expect(item).toBeDefined();
  expect(item.relations.map((relation) => relation.kind)).toEqual([
    "region",
    "local-gate",
  ]);
  expect(
    result.items.filter((entry) => entry.effect === item.effect),
  ).toHaveLength(1);
  const outer = current.clues.conditional_rules.find(
      (entry) =>
        entry.branch.address === sample.addresses.outer &&
        entry.outcome === "branch-not-taken",
    )!,
    outerResult = current.index.get(outer)!;
  expect(outer.region.stop_reason).toBe("branch");
  expect(outer.effects).not.toContain(item.effect);
  const independent = outerResult.items.find(
    (entry) => entry.effect === item.effect,
  )!;
  expect(independent.relations.map((relation) => relation.kind)).toEqual([
    "local-gate",
  ]);
  expect(
    result.next.every((next) => next.packet.from_edge_ref === rule.edge_ref),
  ).toBe(true);
  expect(current.owners.flatMap((owner) => owner.state_changes)).toEqual(
    viewsFor(sample.source).owners.flatMap((owner) => owner.state_changes),
  );
});

it("keeps both same-cell stores distinct and refuses to call their shared ROM-site increment outcome-gated", async () => {
  const sample = await gameplayEffectControlsNativeFixture("snes", "clones"),
    current = inspect(sample),
    first = current.clues.conditional_rules.find(
      (rule) => rule.branch.address === sample.addresses.outer,
    )!,
    rules = current.clues.conditional_rules.filter(
      (rule) => rule.branch === first.branch,
    ),
    stores = rules
      .flatMap((rule) => current.index.get(rule)!.items)
      .filter(
        (item) =>
          item.effect.point.address === sample.addresses.leftStore ||
          item.effect.point.address === sample.addresses.rightStore,
      );
  expect(stores).toHaveLength(2);
  expect(stores[0]!.effect).not.toBe(stores[1]!.effect);
  expect(stores.map((item) => item.effect.writes[0]!.address)).toEqual([
    0x900, 0x900,
  ]);
  expect(new Set(stores.map((item) => item.effect.writes[0]!.value))).toEqual(
    new Set([1, 2]),
  );
  for (const rule of rules) {
    const result = current.index.get(rule)!;
    for (const item of result.items.filter(
      (entry) => entry.effect.point.address === sample.addresses.joined,
    )) {
      expect(item.effect.operation).toBe("increment");
      expect(item.relations.map((relation) => relation.kind)).toEqual([
        "region",
      ]);
    }
  }
});

it("shows the authentic threshold's later byte assignment and shared join as region records rather than borrowing an earlier mode gate", async () => {
  const literal = snesGameplayEffectControlCartridge("sfc-game-mode"),
    sample = await snesStateChangeFixture([...literal.program], {
      bytes: literal.bytes,
    }),
    current = inspect(sample),
    rule = current.clues.conditional_rules.find(
      (item) =>
        item.branch.address === literal.addresses.threshold &&
        item.outcome === "branch-not-taken",
    )!,
    result = current.index.get(rule)!,
    candidate = result.items.find(
      (item) => item.effect.point.address === literal.addresses.candidate,
    )!,
    joined = result.items.find(
      (item) => item.effect.point.address === literal.addresses.joined,
    )!;
  expect(candidate.effect.writes[0]).toMatchObject({
    address: literal.cells.result,
    value: 1,
  });
  expect(joined.effect.writes[0]).toMatchObject({
    address: literal.cells.joined,
    value: 0,
  });
  expect(candidate.relations.map((relation) => relation.kind)).toEqual([
    "region",
  ]);
  expect(joined.relations.map((relation) => relation.kind)).toEqual(["region"]);
  expect(
    current.clues.guard_effect_controls!.some(
      (packet) =>
        packet.effect_point_id === candidate.effect.point.id &&
        packet.guard_edge_ref !== rule.edge_ref,
    ),
  ).toBe(true);
  const text = gameplayExitConsequencesLines(
    result,
    current.query,
    "后续线索",
  ).join("\n");
  expect(text).toContain(candidate.effect.point.id);
  expect(text).toContain(joined.effect.point.id);
  expect(text).toContain("不表示其他出口不能到达");
  expect(text).not.toContain("独立局部 ROM 门控：");
});

it("retains a real NES trace's post-exit writes without inventing an else arm or a structural gate", async () => {
  const sample = await nesStateChangeFixture(
      [0xa9, 1, 0xd0, 1, 0xea, 0xa9, 2, 0x85, 0x10, 0xa9, 1, 0x85, 0x11, 2],
      "trace",
    ),
    current = inspect(sample),
    rule = current.clues.conditional_rules[0]!,
    result = current.index.get(rule)!;
  expect(rule.outcome).toBe("branch-taken");
  expect(rule.condition.value).toBe(false);
  expect(current.clues.conditional_rules).toHaveLength(1);
  expect(result.items.map((item) => item.effect.writes[0]!.value)).toEqual([
    2, 1,
  ]);
  expect(
    result.items.every((item) =>
      item.relations.every((relation) => relation.kind === "region"),
    ),
  ).toBe(true);
  expect(result.next).toEqual([]);
  expect(result.source!.operation).toBe("trace_nes_code");
});

it("preserves NES discovery's independent code-frontier gates and keeps absent source metadata unknown", async () => {
  const sample = await gameplayEffectControlsNativeFixture(
      "nes",
      "nes-frontier",
    ),
    current = inspect(sample),
    first = current.clues.conditional_rules.find(
      (rule) => rule.branch.address === sample.addresses.outer,
    )!,
    rules = current.clues.conditional_rules.filter(
      (rule) => rule.branch === first.branch,
    );
  expect(rules).toHaveLength(2);
  for (const rule of rules) {
    const result = current.index.get(rule)!;
    expect(result.source!.operation).toBe("discover_nes_code");
    expect(
      result.items.some((item) =>
        item.relations.some((relation) => relation.kind === "local-gate"),
      ),
    ).toBe(true);
    for (const item of result.items.filter(
      (entry) => entry.effect.point.address === sample.addresses.outside,
    ))
      expect(
        item.relations.every((relation) => relation.kind === "region"),
      ).toBe(true);
    const { source: _source, ...index } = current.query.index,
      missing = new GameplayExitConsequenceIndex(
        { ...current.query, index },
        current.gates,
      ).get(rule)!;
    expect(missing.source).toBeNull();
    expect(missing.items.map((item) => item.effect)).toEqual(
      result.items.map((item) => item.effect),
    );
    expect(
      gameplayExitConsequencesLines(missing, current.query, "后续线索").join(
        "\n",
      ),
    ).toContain("源分析类型未保留");
  }
});

it("stops at a missing intermediate scope point while retaining the already proved write prefix and original stop metadata", async () => {
  const sample = await nesStateChangeFixture(
      [
        0xa9, 1, 0xd0, 1, 0xea, 0xa9, 2, 0x85, 0x10, 0xea, 0xa9, 3, 0x85, 0x11,
        2,
      ],
      "trace",
    ),
    current = inspect(sample),
    rule = current.clues.conditional_rules[0]!,
    first = rule.effects[0]!,
    second = rule.effects[1]!,
    middle = rule.region.point_ids.find((id) => {
      const point = current.report.points.find((p) => p.id === id)!;
      return (
        point.mnemonic === "NOP" &&
        rule.region.point_ids.indexOf(id) >
          rule.region.point_ids.indexOf(first.point.id)
      );
    })!,
    scope = new Set(current.query.scope);
  expect(middle).toBeDefined();
  scope.delete(middle);
  const cut = new GameplayExitConsequenceIndex(
    { ...current.query, scope },
    new Map(),
  ).get(rule)!;
  expect(cut.region).toBe(rule.region);
  expect(cut.view_stop).toEqual({ reason: "unscoped", point_id: middle });
  expect(cut.items.map((item) => item.effect)).toContain(first);
  expect(cut.items.map((item) => item.effect)).not.toContain(second);
  const unresolved = {
      ...rule,
      region: { ...rule.region, stop_reason: "unresolved" as const },
    },
    rules = new Map(current.query.index.rules);
  rules.set(rule.edge_ref, unresolved);
  const partial = new GameplayExitConsequenceIndex(
    { ...current.query, index: { ...current.query.index, rules } },
    new Map(),
  ).get(unresolved)!;
  expect(partial.region.stop_reason).toBe("unresolved");
  expect(partial.items.length).toBeGreaterThan(0);
});

it("preserves possible/unclassified facts and omits native IO writes instead of promoting them into definite RAM state", async () => {
  const sample = await nesStateChangeFixture(
      [0xa9, 1, 0xd0, 1, 0xea, 0xa9, 2, 0x8d, 0x16, 0x40, 0x85, 0x10, 2],
      "trace",
    ),
    current = inspect(sample),
    rule = current.clues.conditional_rules[0]!,
    effect = rule.effects[0]!;
  expect(rule.effects).toHaveLength(1);
  expect(effect.writes[0]!.space).toBe("nes-ram");
  expect(effect.writes[0]!.address).toBe(0x10);
  const uncertain = {
      ...effect,
      write_facts: effect.write_facts.map((fact) => ({
        ...fact,
        phase: "unclassified" as const,
        certainty: "possible" as const,
      })),
    },
    changed = { ...rule, effects: [uncertain] },
    rules = new Map(current.query.index.rules),
    effects = new Map(current.query.index.effects);
  rules.set(changed.edge_ref, changed);
  effects.set(gameplayEffectId(uncertain.point.id), uncertain);
  const result = new GameplayExitConsequenceIndex(
    { ...current.query, index: { ...current.query.index, rules, effects } },
    new Map(),
  ).get(changed)!;
  expect(result.items[0]!.effect).toBe(uncertain);
  expect(result.items[0]!.description.text).toContain("可能");
  expect(result.items[0]!.description.text).toContain("阶段未分类");
  expect(result.items[0]!.effect.write_facts[0]!.certainty).toBe("possible");
});

it.each(["jsr", "same-value-return-overwrite"] as const)(
  "keeps actual SFC %s call-prefix qualification without borrowing a later or failed return",
  async (kind) => {
    const literal = snesGameplayGuardCallCartridge(kind),
      sample = await snesStateChangeFixture(literal.main, {
        bytes: literal.bytes,
      }),
      current = inspect(sample),
      rule = current.clues.conditional_rules.find(
        (item) =>
          item.branch.address === literal.addresses.branch &&
          item.outcome === "branch-not-taken",
      )!,
      result = current.index.get(rule)!;
    const helper = result.items.find(
      (item) => item.effect.point.address === literal.updates[0]!.address,
    );
    if (kind === "same-value-return-overwrite") {
      expect(helper).toBeUndefined();
      expect(rule.region.stop_reason).toBe("control-transfer");
    } else {
      expect(helper).toBeDefined();
      const relation = helper!.relations.find(
        (item) => item.kind === "region",
      )!;
      if (relation.kind !== "region")
        throw new Error("Missing original helper prefix");
      const call = rule.region.call_contexts![0]!;
      expect(call.qualification).toBe("local-discovery-call-return");
      expect(relation.source_refs).toEqual(
        expect.arrayContaining(call.source_refs),
      );
      if (call.qualification !== "local-discovery-call-return")
        throw new Error("Wrong model");
      // Original return witnesses qualify call entry; their refs are not path visitation.
      const effectPosition = rule.region.point_ids.indexOf(
        helper!.effect.point.id,
      );
      for (const exit of call.returns)
        if (rule.region.point_ids.includes(exit.return_point_id))
          expect(
            rule.region.point_ids.indexOf(exit.return_point_id),
          ).toBeGreaterThan(effectPosition);
      expect(
        result.items.some(
          (item) => item.effect.point.address === literal.addresses.candidate,
        ),
      ).toBe(false);
    }
  },
);

it("does not add a future second call or its return proof to the first helper effect", async () => {
  const bytes = snesGameplayFixtureBytes("threshold").bytes;
  bytes.set([0xee, 0, 9, 0x60], 512 + 0x40);
  bytes.set([0xce, 1, 9, 0x60], 512 + 0x60);
  const sample = await snesStateChangeFixture(
      [0xa9, 1, 0xd0, 1, 0xea, 0x20, 0x40, 0x80, 0x20, 0x60, 0x80, 0xdb],
      { bytes },
    ),
    current = inspect(sample),
    rule = current.clues.conditional_rules[0]!,
    result = current.index.get(rule)!,
    first = result.items.find(
      (item) => item.effect.point.address === 0x808040,
    )!,
    second = result.items.find(
      (item) => item.effect.point.address === 0x808060,
    )!;
  expect(first).toBeDefined();
  expect(second).toBeDefined();
  expect(rule.region.call_contexts).toHaveLength(2);
  const earlier = rule.region.call_contexts![0]!,
    future = rule.region.call_contexts![1]!,
    relation = first.relations.find((item) => item.kind === "region")!;
  if (relation.kind !== "region") throw new Error("Missing first prefix");
  expect(relation.source_refs).toContain(earlier.call_ref);
  expect(relation.source_refs).not.toContain(future.call_ref);
  expect(rule.region.point_ids.indexOf(first.effect.point.id)).toBeLessThan(
    rule.region.point_ids.indexOf(future.call_point_id),
  );
  if (future.qualification !== "local-discovery-call-return")
    throw new Error("Wrong call model");
  for (const exit of future.returns)
    for (const pair of exit.stack_pairs)
      expect(relation.source_refs).not.toContain(pair.read_ref);
});
