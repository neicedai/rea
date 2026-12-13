import { expect, it, vi } from "vitest";
import * as entriesModule from "./gameplayExplanationEntries.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import {
  gameplayExplanationEntryFixture,
  gameplayExplanationEntryGame,
  type GameplayExplanationEntryKind,
} from "./gameplayExplanationEntries.fixture.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import { snesGameplayEffectControlCartridge } from "../../../tests/fixtures/cartridgeGameplayEffectControlCartridges.js";
import { snesGameplayInputResultFixture } from "./snesGameplayInputResult.fixture.js";
import { resolveComparisonMemorySource as resolve } from "./gameplayComparisonMemorySources.fixture.js";

const actual = entriesModule.projectGameplayExplanationEntries,
  evidence = `ev_${"a".repeat(64)}`;
type Sample = Awaited<ReturnType<typeof gameplayExplanationEntryFixture>>;
type Entry = ReturnType<typeof actual>[number];
const samples = new Map<GameplayExplanationEntryKind, Promise<Sample>>();
function sample(kind: GameplayExplanationEntryKind) {
  let result = samples.get(kind);
  if (result === undefined) {
    result = gameplayExplanationEntryFixture(kind);
    samples.set(kind, result);
  }
  return result;
}
function capture(value: Sample) {
  const plain = projectCartridgeGameplay(value.source, evidence),
    game = gameplayExplanationEntryGame(plain, value.profile),
    spy = vi.spyOn(entriesModule, "projectGameplayExplanationEntries");
  try {
    const report = projectCartridgeGameplay(value.source, evidence, [game]);
    expect(spy).toHaveBeenCalledTimes(1);
    const result = spy.mock.results[0];
    if (result?.type !== "return")
      throw new Error("Original explanation projector did not return");
    return {
      report,
      game,
      query: spy.mock.calls[0]![0],
      entries: result.value,
    };
  } finally {
    spy.mockRestore();
  }
}
function unchanged(value: Sample) {
  expect(JSON.stringify(value.raw)).toBe(value.rawSnapshot);
  expect(JSON.stringify(value.source)).toBe(value.sourceSnapshot);
}
function proof(
  value: Sample,
  entry: Entry,
  query: Parameters<typeof actual>[0],
) {
  expect(query.behaviors.events).toContain(entry.event);
  expect(
    query.index.effects.get(gameplayEffectId(entry.event.effect.point.id)),
  ).toBe(entry.event.effect);
  expect(entry.context).toEqual({
    index: query.index,
    scope: query.scope,
    labels: query.labels,
  });
  expect(entry.change.before).toBe(entry.event.before);
  expect(entry.change.update).toBe(entry.event.update);
  expect(entry.change.relations).toBe(entry.event.relations);
  for (const condition of entry.conditions) {
    expect(query.index.rules.get(condition.rule.edge_ref)).toBe(condition.rule);
    expect(condition.rule.admission).toBe("followed");
    if (condition.kind === "data-path") {
      expect(query.input_data_routes).toContain(condition.route);
      expect(condition.write.analysis.effect).toBe(entry.event.effect);
      expect(condition.route.writes).toContain(condition.write);
    } else if (condition.kind === "exit-region") {
      expect(condition.direction).toBe("condition-to-update");
      expect(condition.route.item.effect).toBe(entry.event.effect);
    } else {
      expect(condition.route.card.effect).toBe(entry.event.effect);
      expect(condition.route.exit.evidence).toContain(condition.evidence);
    }
  }
  for (const meaning of entry.meanings) {
    expect(entry.conditions).toContain(meaning.condition);
    expect(meaning.condition.candidates).toContain(meaning.outcome);
    expect(meaning.outcome.edge_ref).toBe(meaning.condition.rule.edge_ref);
  }
  for (const ref of entry.source_refs)
    expect(() => resolve(value.raw, ref)).not.toThrow();
  unchanged(value);
}

it("connects the original mode-gated update to its exact reload, CMP and caller outlet without turning independent gates into an action guarantee", async () => {
  const value = await sample("sfc-game-mode"),
    current = capture(value),
    entry = current.entries.find(
      (entry) => entry.event.effect.point.id === "snes-state:11",
    );
  expect(entry).toBeDefined();
  expect(entry!.event.effect.point.address).toBe(
    snesGameplayEffectControlCartridge("sfc-game-mode").addresses.increment,
  );
  expect(
    entry!.inputs.some(
      (input) =>
        input.kind === "gate" &&
        input.clue.read.point_id === "snes-state:3" &&
        input.clue.mask === 128,
    ),
  ).toBe(true);
  const following = entry!.conditions.filter(
    (condition) => condition.direction === "write-to-condition",
  );
  expect(
    following.some(
      (condition) => condition.rule.edge_ref === "/discovery/edges/19",
    ),
  ).toBe(true);
  expect(
    following.some((condition) =>
      condition.rule.condition.producer_refs.includes(
        "/discovery/states/15/instruction",
      ),
    ),
  ).toBe(true);
  expect(
    following.some((condition) =>
      condition.reads.some((read) => read.point_id === "snes-state:13"),
    ),
  ).toBe(true);
  expect(
    current.query.clues.memory_flows?.some(
      (flow) =>
        flow.write_point_id === entry!.event.effect.point.id &&
        flow.read_point_id === "snes-state:13",
    ),
  ).toBe(true);
  expect(
    entry!.conditions.some(
      (condition) => condition.direction === "condition-to-update",
    ),
  ).toBe(true);
  expect(
    entry!.meanings
      .filter(
        (meaning) => meaning.condition.rule.edge_ref === "/discovery/edges/19",
      )
      .map((meaning) => meaning.outcome.kind),
  ).toEqual(expect.arrayContaining(["win", "progression"]));
  expect(
    entry!.meanings.every(
      (meaning) => meaning.outcome.edge_ref === meaning.condition.rule.edge_ref,
    ),
  ).toBe(true);
  proof(value, entry!, current.query);
  const text = current.report.game_drafts[0]!.draft_text;
  expect(text).toContain("玩法说明条目");
  expect(text).toContain("玩法说明条目结束。");
  expect(text).toContain("玩法导读");
  expect(current.report.game_drafts[0]!.meaning_verification).toBe(
    "unverified",
  );
});

it("keeps two same-PC native update events separate from their independent incoming gates", async () => {
  const value = await sample("sfc-rejoin-clones"),
    current = capture(value),
    address =
      snesGameplayEffectControlCartridge("sfc-rejoin-clones").addresses.joined,
    entries = current.entries.filter(
      (entry) => entry.event.effect.point.address === address,
    );
  expect(entries).toHaveLength(2);
  expect(new Set(entries.map((entry) => entry.event.effect)).size).toBe(2);
  expect(
    new Set(entries.map((entry) => entry.event.effect.point.id)).size,
  ).toBe(2);
  for (const entry of entries) {
    expect(entry.event.effect.point.mnemonic).toBe("INC");
    expect(entry.inputs.filter((input) => input.kind === "gate")).toEqual([]);
    expect(
      entry.conditions.filter(
        (condition) => condition.direction === "write-to-condition",
      ),
    ).toEqual([]);
    expect(entry.meanings).toEqual([]);
    proof(value, entry, current.query);
  }
});

it("keeps another-cell copy source distinct from the target's unknown old value and a retained register comparison", async () => {
  const value = await sample("nes-copy-other"),
    current = capture(value),
    entries = current.entries.filter(
      (entry) =>
        entry.event.effect.point.mnemonic === "STA" &&
        entry.event.writes.some((item) => item.write.address === 16),
    );
  expect(entries).toHaveLength(1);
  const entry = entries[0]!;
  expect(
    entry.change.before.every((before) => before.proof.kind === "unknown"),
  ).toBe(true);
  expect(entry.change.relations).toEqual([]);
  expect(
    entry.event.sources.some(
      (source) =>
        source.role === "saved-value" &&
        source.read.address !== entry.event.writes[0]!.write.address,
    ),
  ).toBe(true);
  expect(entry.gaps).toContain("target-before-unknown");
  const comparisons = entry.conditions.filter(
    (condition) => condition.direction === "register-to-condition",
  );
  expect(comparisons.length).toBeGreaterThan(0);
  for (const condition of comparisons) expect(condition.reads).toEqual([]);
  proof(value, entry, current.query);
});

it("retains a changing saved value alongside an input-insensitive AND-zero condition", async () => {
  const value = await sample("sfc-chain-and0"),
    current = capture(value),
    entry = current.entries.find(
      (entry) =>
        entry.event.effect.point.mnemonic === "INC" &&
        entry.event.writes.some((item) => item.write.address === 0x901),
    );
  expect(entry).toBeDefined();
  const paths = entry!.conditions.filter(
    (condition) => condition.kind === "data-path",
  );
  expect(paths.length).toBeGreaterThan(0);
  for (const condition of paths) {
    if (condition.kind !== "data-path")
      throw new Error("Missing exact data route");
    const source = condition.route.read,
      saved = condition.write.analysis.bytes.find(
        (byte) => byte.read === source,
      ),
      tested = condition.route.analysis!.bytes.find(
        (byte) => byte.read === source,
      );
    expect(saved).toMatchObject({
      sensitive_mask: 255,
      insensitive_mask: 0,
      unknown_mask: 0,
    });
    expect(tested?.sensitivity).toMatchObject({
      sensitive_mask: 0,
      insensitive_mask: 255,
      unknown_mask: 0,
    });
    expect(condition.reads.length).toBeGreaterThan(0);
  }
  expect(
    entry!.change.relations.some((relation) => relation.modular_delta === 1),
  ).toBe(true);
  proof(value, entry!, current.query);
});

it("does not borrow binary checkpoint input paths or candidates for the merged decimal event", async () => {
  const value = await sample("sfc-unknown-both"),
    current = capture(value),
    entries = current.entries.filter(
      (entry) => entry.event.effect.point.mnemonic === "STA",
    );
  expect(entries).toHaveLength(3);
  expect(
    new Set(entries.map((entry) => entry.event.effect.point.address)).size,
  ).toBe(1);
  const binary = entries.filter((entry) =>
      entry.inputs.some((input) => input.kind === "data-path"),
    ),
    merged = entries.filter((entry) => !binary.includes(entry));
  expect(binary).toHaveLength(2);
  expect(merged).toHaveLength(1);
  expect(merged[0]!.inputs).toEqual([]);
  expect(merged[0]!.meanings).toEqual([]);
  expect(merged[0]!.gaps).toContain("input-unlinked");
  for (const entry of binary) {
    const data = entry.inputs.find((input) => input.kind === "data-path");
    if (data?.kind !== "data-path")
      throw new Error("Missing original binary write");
    expect(data.write.analysis.functions.assumptions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ parameter: "decimal_mode", value: false }),
        expect.objectContaining({
          parameter: "carry_in",
          value: expect.any(Boolean),
        }),
      ]),
    );
  }
  expect(
    new Set(
      current.entries.flatMap((entry) =>
        entry.meanings.map((meaning) => meaning.outcome.edge_ref),
      ),
    ),
  ).toEqual(new Set(["/discovery/edges/20"]));
  for (const entry of entries) proof(value, entry, current.query);
});

it("uses a formal FC input mask and the original actual reload without filling its partial native sample", async () => {
  const value = await sample("fc-direct-copy"),
    current = capture(value),
    entries = current.entries.filter(
      (entry) => entry.event.effect.point.mnemonic === "STA",
    );
  expect(entries).toHaveLength(1);
  const entry = entries[0]!,
    paths = entry.conditions.filter(
      (condition) => condition.kind === "data-path",
    );
  expect(paths.length).toBeGreaterThan(0);
  expect(entry.event.writes[0]!.write).toMatchObject({
    value: null,
    bits: { known_mask: 241, value: 1 },
  });
  for (const condition of paths) {
    if (condition.kind !== "data-path")
      throw new Error("Missing FC actual read path");
    expect(condition.route.read.value).toBeNull();
    expect(
      condition.route.analysis!.bytes.find(
        (byte) => byte.read === condition.route.read,
      )?.sensitivity,
    ).toMatchObject({
      sensitive_mask: 15,
      insensitive_mask: 240,
      unknown_mask: 0,
    });
    expect(
      condition.reads.some(
        (read) =>
          read.address === 16 && read.point_id !== entry.event.effect.point.id,
      ),
    ).toBe(true);
    expect(condition.rule.condition.outcome_basis).toBe("source-condition");
  }
  expect(entry.meanings.map((meaning) => meaning.outcome)).toContain(
    current.game.outcomes[0],
  );
  proof(value, entry, current.query);
});

it("does not turn a shared input into a reload from an earlier unrelated store for an ASL carry condition", async () => {
  const value = await sample("fc-register-flag"),
    current = capture(value),
    entry = current.entries.find(
      (entry) => entry.event.effect.point.mnemonic === "STA",
    );
  expect(entry).toBeDefined();
  expect(
    current.query.input_data_routes.some(
      (route) =>
        route.target.kind === "condition" &&
        route.target.analysis.formula.decision.native.kind === "operation",
    ),
  ).toBe(true);
  expect(
    entry!.conditions.filter(
      (condition) => condition.direction !== "condition-to-update",
    ),
  ).toEqual([]);
  expect(entry!.meanings).toEqual([]);
  expect(entry!.gaps).toContain("following-condition-unlinked");
  proof(value, entry!, current.query);
});

it("rejects foreign prepared contexts, detached events and copied data-route wrappers, and charges chosen allocation first", async () => {
  const value = await sample("fc-direct-copy"),
    current = capture(value),
    query = current.query;
  expect(actual({ ...query, scope: new Set(query.scope) })).toEqual([]);
  expect(actual({ ...query, index: { ...query.index } })).toEqual([]);
  expect(actual({ ...query, labels: { ...query.labels } })).toEqual([]);
  const source = query.clues.source;
  if (source === undefined)
    throw new Error("Missing original source authority");
  expect(
    actual({ ...query, clues: { ...query.clues, source: { ...source } } }),
  ).toEqual([]);
  const event = query.behaviors.events[0]!,
    foreign = { ...event, effect: { ...event.effect } };
  expect(
    actual({ ...query, behaviors: { ...query.behaviors, events: [foreign] } }),
  ).toEqual([]);
  const copied = actual({
    ...query,
    input_data_routes: query.input_data_routes.map((route) => ({ ...route })),
  });
  expect(
    copied.flatMap((entry) =>
      entry.conditions.filter((condition) => condition.kind === "data-path"),
    ),
  ).toEqual([]);
  expect(
    copied.flatMap((entry) =>
      entry.inputs.filter((input) => input.kind === "data-path"),
    ),
  ).toEqual([]);
  const nestedValue = await sample("sfc-unknown-both"),
    nested = capture(nestedValue),
    linked = nested.query.input_data_routes.find(
      (route) => route.target.kind === "condition",
    ),
    otherRule = [...nested.query.index.rules.values()].find(
      (rule) =>
        linked?.target.kind === "condition" &&
        rule !== linked.target.analysis.formula.decision.rule,
    );
  if (linked?.target.kind !== "condition" || otherRule === undefined)
    throw new Error("Missing distinct original native decision");
  const formula = linked.target.analysis.formula,
    originalRule = formula.decision.rule,
    originalTrace = formula.trace,
    otherTrace = linked.writes[0]!.analysis.trace,
    selected = { ...nested.query, input_data_routes: [linked] };
  expect(otherTrace).not.toBe(originalTrace);
  const dataConditions = () =>
    actual(selected).flatMap((entry) =>
      entry.conditions.filter((condition) => condition.kind === "data-path"),
    );
  try {
    formula.decision.rule = otherRule;
    expect(dataConditions()).toEqual([]);
    formula.decision.rule = originalRule;
    formula.trace = otherTrace;
    expect(dataConditions()).toEqual([]);
  } finally {
    formula.decision.rule = originalRule;
    formula.trace = originalTrace;
  }
  expect(dataConditions().some((condition) => condition.route === linked)).toBe(
    true,
  );
  unchanged(nestedValue);
  const marker = new Error("explanation-entry-capacity"),
    allocation = {
      reserve() {
        throw marker;
      },
    };
  expect(() => actual({ ...query, allocation })).toThrow(marker);
  expect(() =>
    actual({ ...query, labels: { ...query.labels, allocation } }),
  ).toThrow(marker);
  unchanged(value);
});

it("does not describe the WRAM-port operand as the different destination's old byte", async () => {
  const value = await snesGameplayInputResultFixture("port"),
    raw = JSON.stringify(value.raw),
    source = JSON.stringify(value.source),
    spy = vi.spyOn(entriesModule, "projectGameplayExplanationEntries");
  try {
    projectCartridgeGameplay(value.source, evidence);
    expect(spy).toHaveBeenCalledTimes(1);
    const result = spy.mock.results[0];
    if (result?.type !== "return")
      throw new Error("Original port explanation missing");
    const entries = result.value,
      entry = entries.find(
        (entry) => entry.event.effect.point.mnemonic === "TSB",
      );
    expect(entry).toBeDefined();
    expect(entry!.event.writes[0]!.write.address).toBe(0x901);
    expect(entry!.change.update!.writes[0]!.before).toMatchObject({
      kind: "operand",
      read: { address: 0x900 },
    });
    expect(
      entry!.change.before.every((part) => part.proof.kind === "unknown"),
    ).toBe(true);
    expect(entry!.change.relations).toEqual([]);
    expect(entry!.gaps).toContain("target-before-unknown");
    expect(JSON.stringify(value.raw)).toBe(raw);
    expect(JSON.stringify(value.source)).toBe(source);
  } finally {
    spy.mockRestore();
  }
});
