import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { parseNesHeader } from "../nes.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { createEvidence, parseEvidence } from "../evidence.js";
import {
  gameplayComparisonTransitionCases,
  gameplayComparisonTransitionFixture,
} from "./gameplayComparisonStateTransition.fixture.js";
import { gameplayComparisonStoredResultFixture } from "./gameplayComparisonStoredResults.fixture.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { nesGameplaySerialInputFixture } from "./nesGameplaySerialInput.fixture.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { gameplayFlowDraftCardsFixture as cardsFor } from "./gameplayFlowDraftCards.fixture.js";
import { resolveComparisonMemorySource as resolve } from "./gameplayComparisonMemorySources.fixture.js";
import {
  gameplayMemoryFlagGame,
  nesGameplayMemoryFlagCartridge,
  snesGameplayMemoryFlagCartridge,
} from "../../../tests/fixtures/cartridgeGameplayMemoryFlagCartridges.js";
import { snesGameplayRegisterResultCartridge } from "../../../tests/fixtures/cartridgeGameplayRegisterResultCartridges.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import type { GameplaySource } from "./cartridgeGameplay.js";

function physical(source: GameplaySource, game?: GameplayGameInput) {
  const before = JSON.stringify(source),
    projected = projectCartridgeGameplay(
      source,
      `ev_${"a".repeat(64)}`,
      game === undefined ? undefined : [game],
    ),
    reportBefore = JSON.stringify(projected),
    current = cardsFor(source, game);
  expect(JSON.stringify(source)).toBe(before);
  expect(JSON.stringify(projected)).toBe(reportBefore);
  return { ...current, report: projected };
}
async function memoryFlagSample(
  platform: "nes" | "snes",
  kind: "zero" | "carry" | "word-negative",
) {
  if (platform === "snes") {
    const fixture = snesGameplayMemoryFlagCartridge(kind),
      sample = await snesStateChangeFixture(fixture.program, {
        bytes: fixture.bytes,
      });
    return { ...sample, fixture };
  }
  const fixture = nesGameplayMemoryFlagCartridge(kind),
    parsed = parseNesHeader(fixture.bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const { prgRom } = parsed.value,
    path = `/synthetic/flow-physical-${kind}.nes`,
    derived = await deriveNesFixtureTrace(
      fixture.bytes,
      fixture.bytes.subarray(prgRom.offset, prgRom.offset + prgRom.size),
      { ...fixture.request, path },
    ),
    raw = nesCodeTraceReportSchema.parse({
      artifact: {
        path,
        bytes: fixture.bytes.length,
        sha256: createHash("sha256").update(fixture.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: ["Authored conditional input, not observed gameplay."],
    });
  return { raw, source: adaptNesTraceGameplaySource(raw), fixture };
}

it.each([0, 2])(
  "retains original transition fixture %i final RAM-write bytes through the actual load and comparison",
  async (position) => {
    const entry = gameplayComparisonTransitionCases[position]!,
      sample = await gameplayComparisonTransitionFixture(entry),
      current = physical(sample.source),
      packet = current.clues.comparison_memory_sources![0]!,
      effect = current.clues.state_changes.find(
        (item) => item.point.id === packet.effect_point_id,
      )!,
      card = current.cards.find((item) => item.effect === effect)!;
    expect(card).toBeDefined();
    expect(effect.operation).toBe(position === 0 ? "increment" : "decrement");
    expect(card.comparison!.id).toBe(packet.comparison_id);
    expect(card.comparison!.width_bits).toBe(position === 0 ? 8 : 16);
    expect(card.flag).toBe(position === 0 ? "z" : "c");
    expect(card.exits).toHaveLength(1);
    const exit = card.exits[0]!,
      proof = exit.evidence.find((item) => item.kind === "comparison-memory");
    if (proof?.kind !== "comparison-memory")
      throw new Error("Missing actual-read comparison evidence");
    expect(proof.state).not.toBeNull();
    expect(proof.state!.rule).toBe(exit.rule);
    expect(proof.state!.lhs.kind).toBe(
      position === 0 ? "ram-byte" : "ram-word",
    );
    expect(proof.state!.rhs).toMatchObject({
      kind: "constant",
      value: position === 0 ? 2 : 65535,
    });
    expect(proof.bindings).toHaveLength(position === 0 ? 1 : 2);
    for (const binding of proof.bindings) {
      expect(current.clues.comparison_memory_sources).toContain(binding.packet);
      expect(effect.writes).toContain(binding.write);
      expect(binding.write.source_ref).toBe(binding.packet.write_ref);
      expect(binding.read.source_ref).toBe(binding.packet.read_ref);
      expect(binding.read.point_id).toBe(binding.packet.read_point_id);
      expect(binding.packet.effect_point_id).toBe(effect.point.id);
      expect(
        effect.write_facts.find(
          (fact) => fact.write_ref === binding.write.source_ref,
        ),
      ).toMatchObject({ phase: "rmw-result", certainty: "definite" });
      for (const ref of binding.packet.source_refs)
        expect(() => resolve(sample.raw, ref)).not.toThrow();
    }
    expect(exit.evidence.some((item) => item.kind === "stored-register")).toBe(
      false,
    );
    if (position === 0)
      expect(proof.bindings[0]!.packet.write_ref).toMatch(/\/writes\/1$/u);
    else {
      expect(effect.write_facts.map((fact) => fact.byte_position)).toEqual([
        1, 0,
      ]);
      expect(
        proof.bindings.map((binding) => binding.packet.write_byte_position),
      ).toEqual([0, 1]);
      expect(proof.bindings[0]!.write).toBe(effect.writes[1]);
      expect(proof.bindings[1]!.write).toBe(effect.writes[0]);
    }
    expect(current.report.game_drafts[0]!.draft_text).toContain("玩法流程草稿");
    const late = physical(sample.source, {
      id: "late",
      title: "Comparison entry only",
      entry_point_ids: [card.comparison!.point_id],
      controls: [],
      variables: [],
      outcomes: [],
      objective: null,
    });
    expect(
      late.cards.some((item) => item.effect.point.id === effect.point.id),
    ).toBe(false);
    expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
  },
);

it.each([
  { platform: "nes", kind: "zero", flag: "z" },
  { platform: "nes", kind: "carry", flag: "c" },
  { platform: "snes", kind: "word-negative", flag: "n" },
] as const)(
  "retains the original $platform $kind native memory flag writer across a later same-cell store",
  async ({ platform, kind, flag }) => {
    const sample = await memoryFlagSample(platform, kind),
      rawBefore = JSON.stringify(sample.raw),
      plain = projectCartridgeGameplay(sample.source, `ev_${"a".repeat(64)}`),
      game = gameplayMemoryFlagGame(plain, sample.fixture),
      current = physical(sample.source, game),
      card = current.cards.find(
        (item) =>
          item.effect.point.address === sample.fixture.addresses.update &&
          item.branch.address === sample.fixture.addresses.threshold,
      )!;
    expect(card).toBeDefined();
    expect(card.comparison).toBeNull();
    expect(card.flag).toBe(flag);
    expect(card.exits).toHaveLength(1);
    const exit = card.exits[0]!,
      proof = exit.evidence.find((item) => item.kind === "memory-result");
    if (proof?.kind !== "memory-result")
      throw new Error("Missing native result proof");
    expect(proof.root).toBe(exit.rule.condition.memory_result);
    expect(proof.root.effect_point_id).toBe(card.effect.point.id);
    expect(exit.rule.condition.subjects).toEqual([]);
    expect(proof.native.value).toBe(true);
    expect(resolve(sample.raw, proof.native.source_ref)).toBe(
      proof.native.value,
    );
    expect(exit.candidates).toEqual(game.outcomes);
    expect(exit.candidates[0]!.edge_ref).toBe(exit.rule.edge_ref);
    const later = current.clues.state_changes.find(
      (item) => item.point.address === sample.fixture.addresses.later,
    )!;
    expect(later).not.toBe(card.effect);
    expect(
      proof.root.result_write_refs.every((ref) =>
        card.effect.write_facts.some(
          (fact) => fact.write_ref === ref && fact.phase === "rmw-result",
        ),
      ),
    ).toBe(true);
    expect(
      proof.root.result_write_refs.some((ref) =>
        later.writes.some((write) => write.source_ref === ref),
      ),
    ).toBe(false);
    expect(current.report.game_drafts[0]!.meaning_verification).toBe(
      "unverified",
    );
    expect(JSON.stringify(sample.raw)).toBe(rawBefore);
  },
);

it("retains a real packed RAM read and its tested mask without inventing a numeric comparison", async () => {
  const sample = await nesGameplaySerialInputFixture("packed"),
    rawBefore = JSON.stringify(sample.raw),
    current = physical(sample.source),
    card = current.cards.find(
      (item) =>
        item.branch.address === sample.addresses.input_branch &&
        item.exits.some((exit) =>
          exit.evidence.some((proof) => proof.kind === "actual-read-condition"),
        ),
    )!;
  expect(card).toBeDefined();
  expect(card.comparison).toBeNull();
  const proof = card.exits[0]!.evidence.find(
    (item) => item.kind === "actual-read-condition",
  );
  if (proof?.kind !== "actual-read-condition")
    throw new Error("Missing actual packed read");
  expect(proof.uses).toHaveLength(1);
  const use = proof.uses[0]!;
  expect(use.used_mask).toBe(128);
  expect(use.read.cpu_address).toBe(0);
  expect(use.flow.read_ref).toBe(use.read.source_ref);
  expect(use.flow.write_ref).toBe(use.write.source_ref);
  expect(use.flow.write_point_id).toBe(card.effect.point.id);
  expect(
    use.subjects.every((subject) => subject.access_ref === use.read.source_ref),
  ).toBe(true);
  expect(
    card.effect.write_facts.find(
      (fact) => fact.write_ref === use.write.source_ref,
    ),
  ).toMatchObject({ phase: "rmw-result", certainty: "definite" });
  expect(JSON.stringify(sample.raw)).toBe(rawBefore);
});

it("shows another load's actual supplier instead of borrowing the original same-valued stored result", async () => {
  const sample = await gameplayComparisonStoredResultFixture(
      "nes",
      "other-load",
    ),
    current = physical(sample.source),
    packet = current.clues.comparison_memory_sources![0]!,
    card = current.cards.find(
      (item) => item.effect.point.id === packet.effect_point_id,
    )!;
  expect(card).toBeDefined();
  expect(card.effect.point.address).toBe(sample.literal.addresses.otherSeed);
  expect(card.effect.point.address).not.toBe(sample.literal.addresses.output);
  expect(
    card.exits[0]!.evidence.some((item) => item.kind === "comparison-memory"),
  ).toBe(true);
  expect(
    current.cards.some(
      (item) => item.effect.point.address === sample.literal.addresses.output,
    ),
  ).toBe(false);
  if (!("artifact" in sample.raw))
    throw new Error("Missing actual NES artifact");
  const parent = createEvidence(
      {
        path: sample.raw.artifact.path,
        sha256: sample.raw.artifact.sha256,
        format: "nes",
        architecture: "6502",
      },
      {
        id: "authored-native-fixture",
        name: "Authored native fixture",
        version: "1",
      },
      {
        operation: "trace_nes_code",
        parameters: { path: sample.raw.artifact.path },
        result: sample.raw,
        confidence: "derived",
      },
    ),
    before = JSON.stringify(parent),
    parsed = parseEvidence(parent);
  const report = projectCartridgeGameplay(sample.source, parsed.evidence_id);
  expect(report.source.evidence_id).toBe(parent.evidence_id);
  expect(JSON.stringify(parent)).toBe(before);
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
});

it("does not turn a RAM selector used only for a ROM lookup into the tested RAM data", async () => {
  const cartridge = snesGameplayRegisterResultCartridge("word-history"),
    sample = await snesStateChangeFixture([...cartridge.program], {
      bytes: cartridge.bytes,
    }),
    rawBefore = JSON.stringify(sample.raw),
    current = physical(sample.source),
    update = current.clues.state_changes.find(
      (effect) => effect.point.address === cartridge.addresses.update,
    )!;
  expect(update.width_bits).toBe(16);
  expect(
    current.cards.some(
      (card) =>
        card.effect === update &&
        card.branch.address === cartridge.addresses.threshold,
    ),
  ).toBe(false);
  expect(current.clues.comparison_memory_sources ?? []).toEqual([]);
  expect(
    current.clues.value_provenance!.address_selections!.length,
  ).toBeGreaterThan(0);
  expect(JSON.stringify(sample.raw)).toBe(rawBefore);
});
