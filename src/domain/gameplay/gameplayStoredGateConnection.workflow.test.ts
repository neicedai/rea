import { expect, it } from "vitest";
import {
  gameplayStoredGateConnectionFixture as fixture,
  gameplayStoredGateConnectionViews as context,
} from "./gameplayStoredGateConnection.fixture.js";
import {
  gameplayStoredGateConnectionGames,
  snesGameplayStoredGateConnectionCartridge,
} from "../../../tests/fixtures/cartridgeGameplayStoredGateConnectionCartridges.js";
import { gameplayScopedStoredComparisonBindings } from "./gameplayStoredComparisonBindings.js";
import { gameplayComparisonStoredResultNarratives } from "./gameplayComparisonStoredResultNarrative.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";
import { resolveComparisonMemorySource as resolve } from "./gameplayComparisonMemorySources.fixture.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";

type Sample = Awaited<ReturnType<typeof fixture>>;
function bound(sample: Sample, game?: GameplayGameInput) {
  const result = context(sample.source, game),
    matches = result.clues.conditional_rules.flatMap((rule) =>
      gameplayScopedStoredComparisonBindings(rule, result.query),
    );
  return { ...result, matches };
}

it.each(["main", "and0"] as const)(
  "connects the exact unknown %s store to independently admitted input/mode views without a RAM reload or membership promotion",
  async (kind) => {
    const sample = await fixture(kind),
      before = JSON.stringify(sample.source),
      current = bound(sample),
      packet = current.clues.comparison_stored_dependencies![0]!,
      effect = current.clues.state_changes.find(
        (item) => item.point.id === packet.effect_point_id,
      )!,
      seed = current.clues.state_changes.find(
        (item) => item.point.address === sample.literal.addresses.seed,
      )!,
      gates = current.gates.get(effect)!;
    expect(effect.point.address).toBe(sample.literal.addresses.output);
    expect(effect.operation).toBe("store");
    expect(effect.writes[0]!.value).toBeNull();
    expect(effect.write_facts[0]!.certainty).toBe("definite");
    expect(gates).toHaveLength(2);
    expect(new Set(gates.map((gate) => gate.control.packet)).size).toBe(2);
    expect(
      gates.map((gate) => gate.control.guard.branch.address).sort(),
    ).toEqual(
      [
        sample.literal.addresses.outer,
        sample.literal.addresses.modeGuard,
      ].sort(),
    );
    expect(gates.some((gate) => gate.views.length > 1)).toBe(true);
    expect(
      gates.some((gate) =>
        gate.views.some((view) => view.owner.state_changes.length === 0),
      ),
    ).toBe(true);
    expect(
      gates.some((gate) =>
        gate.views.some((view) =>
          view.owner.state_changes.some((part) =>
            part.mechanic_node_ids.includes(gameplayEffectId(effect.point.id)),
          ),
        ),
      ),
    ).toBe(true);
    for (const gate of gates) {
      expect(gate.control.effect).toBe(effect);
      expect(gate.control.effect).not.toBe(seed);
      expect(current.clues.guard_effect_controls).toContain(
        gate.control.packet,
      );
      for (const view of gate.views)
        expect(current.views[view.position]!.query.owner).toBe(view.owner);
      for (const ref of gate.control.packet.source_refs)
        expect(() => resolve(sample.raw, ref)).not.toThrow();
    }
    expect(current.matches.every((binding) => binding.effect === effect)).toBe(
      true,
    );
    expect(
      current.owners.map((owner) => [owner.condition_ref, owner.relation]),
    ).toEqual(
      sample.report.game_drafts[0]!.rule_summaries.map((owner) => [
        owner.condition_ref,
        owner.relation,
      ]),
    );
    const mainRules = current.clues.conditional_rules.filter(
      (rule) =>
        rule.branch.address === sample.literal.addresses.threshold &&
        rule.admission === "followed",
    );
    expect(mainRules.map((rule) => rule.condition.value).sort()).toEqual(
      kind === "and0" ? [true] : [false, true],
    );
    expect(
      current.clues.memory_accesses.filter(
        (access) =>
          access.kind === "read" &&
          access.point_id === packet.comparison_point_id,
      ),
    ).toEqual([]);
    const cartridge = snesGameplayStoredGateConnectionCartridge(kind),
      games = gameplayStoredGateConnectionGames(sample.report, cartridge),
      annotated = projectCartridgeGameplay(
        sample.source,
        `ev_${"a".repeat(64)}`,
        games,
      ),
      main = annotated.game_drafts[0]!,
      late = bound(sample, games[1]);
    expect(main.meaning_verification).toBe("unverified");
    expect(main.draft_text).toContain("已存结果门控关联：");
    expect(main.draft_text).toContain("CallerGateBit");
    expect(main.draft_text).toContain("CallerMode");
    expect(main.draft_text).toContain("CallerStoredResult");
    expect(main.draft_text).toContain("AND #0 的结构性消费也不证明输入影响");
    expect(
      main.draft_text
        .split("\n")
        .filter((line) => line.startsWith("已存结果门控关联："))
        .some((line) => line.includes("CallerWholeOnly")),
    ).toBe(false);
    expect(late.matches).toEqual([]);
    expect(annotated.game_drafts[1]!.draft_text).not.toContain(
      "已存结果门控关联：",
    );
    expect(JSON.stringify(sample.source)).toBe(before);
    expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
  },
);

it("keeps whole-byte guard identity distinct from an exact-bit caller name", async () => {
  const sample = await fixture("whole"),
    current = bound(sample),
    packet = current.clues.comparison_stored_dependencies![0]!,
    effect = current.clues.state_changes.find(
      (item) => item.point.id === packet.effect_point_id,
    )!,
    outer = current.gates
      .get(effect)!
      .find(
        (gate) =>
          gate.control.guard.branch.address === sample.literal.addresses.outer,
      )!;
  expect(
    outer.control.guard.condition.subjects.some(
      (subject) => subject.kind === "input-read" && subject.mask === null,
    ),
  ).toBe(true);
  const main = gameplayStoredGateConnectionGames(sample.report, {
      ...snesGameplayStoredGateConnectionCartridge("main"),
      addresses: sample.literal.addresses,
    })[0]!,
    labeled = bound(sample, main),
    rows = labeled.views
      .flatMap((view) =>
        gameplayComparisonStoredResultNarratives(view.query, labeled.gates),
      )
      .filter((row) => row.text.startsWith("已存结果门控关联："));
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.some((row) => row.text.includes("CallerWholeOnly"))).toBe(true);
  expect(rows.some((row) => row.text.includes("CallerGateBit"))).toBe(false);
});

it("does not borrow the mode gate between separate same-cell store events or a later scope", async () => {
  const sample = await fixture("samecell"),
    current = bound(sample),
    effects = new Set(current.matches.map((binding) => binding.effect));
  expect(effects.size).toBeGreaterThan(1);
  for (const effect of effects) {
    const gates = current.gates.get(effect) ?? [],
      hasMode = gates.some(
        (gate) =>
          gate.control.guard.branch.address ===
          sample.literal.addresses.modeGuard,
      );
    expect(hasMode).toBe(
      effect.point.address === sample.literal.addresses.output,
    );
    for (const gate of gates) expect(gate.control.effect).toBe(effect);
  }
  const compare = sample.report.points.find(
      (point) => point.address === sample.literal.addresses.compare,
    )!,
    late = bound(sample, {
      id: "late",
      title: "Later independent stores",
      entry_point_ids: [compare.id],
      controls: [],
      variables: [],
      outcomes: [],
      objective: null,
    });
  expect(late.matches.length).toBeGreaterThan(0);
  for (const binding of late.matches)
    expect(late.gates.get(binding.effect)).toBeUndefined();
});

it("preserves stored numeric facts while an original frontier vetoes earlier guard qualification", async () => {
  const sample = await fixture();
  if (!("discovery" in sample.raw) || sample.raw.discovery.status !== "derived")
    throw new Error("Missing authored SFC graph");
  const raw = structuredClone(sample.raw),
    graph = raw.discovery;
  if (graph.status !== "derived") throw new Error("Missing cloned graph");
  const cut = graph.states.find(
    (state) => state.address === sample.literal.addresses.modeGuard,
  )!;
  graph.frontiers.push({
    state_index: cut.index,
    address: cut.address,
    reason: "dma-context",
    message: "Original value-path boundary",
    source_bytes: [],
  });
  const source = adaptSnesGameplaySource(raw),
    current = context(source),
    packet = current.clues.comparison_stored_dependencies![0]!,
    effect = current.clues.state_changes.find(
      (item) => item.point.id === packet.effect_point_id,
    )!;
  expect(packet.effect_point_id).toBe(
    sample.report.comparison_stored_dependencies![0]!.effect_point_id,
  );
  expect(current.gates.get(effect)).toBeUndefined();
  expect(current.clues.memory_accesses).toEqual(sample.report.memory_accesses);
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
});

it("keeps real NES trace stored consumption without inventing a discovery-only structural gate", async () => {
  const sample = await fixture("main", "nes"),
    current = bound(sample);
  expect(current.clues.comparison_stored_dependencies).toHaveLength(1);
  expect(current.matches.length).toBeGreaterThan(0);
  expect(current.gates.size).toBe(0);
  expect(current.clues.guard_effect_controls ?? []).toEqual([]);
  expect(sample.report.game_drafts[0]!.draft_text).toContain("已存结果条件：");
  expect(sample.report.game_drafts[0]!.draft_text).not.toContain(
    "已存结果门控关联：",
  );
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
});
