import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { gameplayExitContinuations } from "./gameplayExitContinuations.js";
import {
  gameplayStoredGateConnectionFixture,
  gameplayStoredGateConnectionViews as viewsFor,
} from "./gameplayStoredGateConnection.fixture.js";
import { gameplayEffectControlsNativeFixture } from "./gameplayEffectControlsNative.fixture.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { resolveComparisonMemorySource as resolve } from "./gameplayComparisonMemorySources.fixture.js";
import { snesGameplayGuardCallCartridge } from "../../../tests/fixtures/snesGameplayGuardCallCartridge.js";
import { nesPpuFixture } from "../nesPpu.fixture.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import type { GameplaySource } from "./cartridgeGameplay.js";

function inspect(sample: { raw: unknown; source: GameplaySource }) {
  const raw = JSON.stringify(sample.raw),
    source = JSON.stringify(sample.source),
    current = viewsFor(sample.source);
  for (const rule of current.clues.conditional_rules) {
    const next = gameplayExitContinuations(rule, current.query);
    for (const entry of next) {
      expect(entry.packet.from_edge_ref).toBe(rule.edge_ref);
      expect(current.clues.guard_continuations).toContain(entry.packet);
      expect(current.query.index.rules.get(entry.packet.to_edge_ref)).toBe(
        entry.to_rule,
      );
      expect(Object.keys(entry).sort()).toEqual(["packet", "to_rule"]);
      expect(entry.to_rule.admission).toBe("followed");
      for (const ref of entry.packet.source_refs)
        expect(() => resolve(sample.raw, ref)).not.toThrow();
    }
  }
  expect(JSON.stringify(sample.raw)).toBe(raw);
  expect(JSON.stringify(sample.source)).toBe(source);
  return current;
}

it("navigates only the original outer-to-mode hop, preserving both next choices without importing mode effects", async () => {
  const sample = await gameplayStoredGateConnectionFixture("main"),
    current = inspect(sample),
    rule = current.clues.conditional_rules.find(
      (item) =>
        item.branch.address === sample.literal.addresses.outer &&
        item.outcome === "branch-not-taken",
    )!,
    next = gameplayExitContinuations(rule, current.query);
  expect(next).toHaveLength(2);
  expect(new Set(next.map((entry) => entry.to_rule.outcome))).toEqual(
    new Set(["branch-taken", "branch-not-taken"]),
  );
  expect(
    next.every(
      (entry) =>
        entry.to_rule.branch.address === sample.literal.addresses.modeGuard,
    ),
  ).toBe(true);
  expect(
    next.some(
      (entry) =>
        entry.to_rule.branch.address === sample.literal.addresses.threshold,
    ),
  ).toBe(false);
  expect(rule.effects).toEqual([]);
  expect(next.some((entry) => entry.to_rule.effects.length > 0)).toBe(true);
  const opposite = current.clues.conditional_rules.find(
    (item) => item.branch === rule.branch && item !== rule,
  )!;
  expect(gameplayExitContinuations(opposite, current.query)).toEqual([]);
  expect(
    next.every((entry) => entry.packet.from_edge_ref !== opposite.edge_ref),
  ).toBe(true);
});

it("does not invent the excluded opposite of a native known AND0 comparison", async () => {
  const sample = await gameplayStoredGateConnectionFixture("and0"),
    current = inspect(sample),
    rule = current.clues.conditional_rules.find(
      (item) =>
        item.branch.address === sample.literal.addresses.modeGuard &&
        item.outcome === "branch-not-taken",
    )!,
    next = gameplayExitContinuations(rule, current.query);
  expect(next).toHaveLength(1);
  expect(next[0]!.to_rule.branch.address).toBe(
    sample.literal.addresses.threshold,
  );
  expect(next[0]!.to_rule.condition.predicate).toMatchObject({
    kind: "comparison",
    operator: "eq",
  });
  expect(
    current.clues.conditional_rules.some(
      (item) =>
        item.branch === next[0]!.to_rule.branch &&
        item.admission === "excluded",
    ),
  ).toBe(true);
});

it("requires the exact source rule, next branch and every original corridor point to stay in scope", async () => {
  const sample = await gameplayStoredGateConnectionFixture("main"),
    current = inspect(sample),
    rule = current.clues.conditional_rules.find(
      (item) =>
        item.branch.address === sample.literal.addresses.outer &&
        item.outcome === "branch-not-taken",
    )!,
    next = gameplayExitContinuations(rule, current.query),
    packet = next[0]!.packet;
  expect(packet.corridor_point_ids.length).toBeGreaterThan(0);
  for (const missing of [
    packet.corridor_point_ids[0]!,
    next[0]!.to_rule.branch.id,
    rule.branch.id,
  ]) {
    const scope = new Set(current.query.scope);
    scope.delete(missing);
    expect(
      gameplayExitContinuations(rule, { ...current.query, scope }),
    ).toEqual([]);
  }
  expect(gameplayExitContinuations({ ...rule }, current.query)).toEqual([]);
  expect(
    gameplayExitContinuations(rule, {
      ...current.query,
      index: { ...current.query.index, guard_continuations: new Map() },
    }),
  ).toEqual([]);
});

it("retains qualified SFC call-entry prefix evidence without choosing a later return or copying callee effects", async () => {
  const literal = snesGameplayGuardCallCartridge("multiple-returns"),
    sample = await snesStateChangeFixture(literal.main, {
      bytes: literal.bytes,
    }),
    current = inspect(sample),
    rule = current.clues.conditional_rules.find(
      (item) =>
        item.branch.address === literal.addresses.branch &&
        item.outcome === "branch-not-taken",
    )!,
    next = gameplayExitContinuations(rule, current.query);
  expect(next).toHaveLength(2);
  expect(
    next.every(
      (entry) => entry.to_rule.branch.address === literal.addresses.entry + 5,
    ),
  ).toBe(true);
  expect(rule.effects).toEqual([]);
  for (const { packet } of next) {
    expect(packet.call_contexts).toHaveLength(1);
    const call = packet.call_contexts![0]!;
    expect(call.qualification).toBe("local-discovery-call-return");
    if (call.qualification !== "local-discovery-call-return")
      throw new Error("Wrong source model");
    expect(call.returns).toHaveLength(2);
    expect(call.traversed_return_edge_ref).toBeUndefined();
    expect(packet.source_refs).toEqual(
      expect.arrayContaining(call.source_refs),
    );
    for (const exit of call.returns)
      expect(packet.corridor_point_ids).not.toContain(exit.return_point_id);
  }
});

async function choiceFixture() {
  const literal = nesPpuFixture([
      0xad, 0x16, 0x40, 0x29, 1, 0xf0, 6, 0xa5, 0x10, 0xc9, 1, 0xd0, 1, 2, 2,
    ]),
    path = "/synthetic/exit-next-caller-choice.nes",
    derived = await deriveNesFixtureTrace(
      literal.bytes,
      literal.bytes.subarray(literal.prgOffset, literal.chrOffset),
      {
        path,
        initial: { mapper: 0 },
        cpu: { sp: 255 },
        max_instructions: 32,
        initial_ram: [{ address: 0x10, value: 1 }],
        initial_controllers: {
          model: "standard-controllers",
          strobe: true,
          buttons: [null, null],
          dma_reads: "absent",
          oam_dma_pending: { status: "none" },
        },
        branch_choices: [{ address: literal.entry + 5, taken: false }],
      },
    ),
    raw = nesCodeTraceReportSchema.parse({
      artifact: {
        path,
        bytes: literal.bytes.length,
        sha256: createHash("sha256").update(literal.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: [
        "Authored conditional choice, not observed controller input.",
      ],
    });
  return { raw, source: adaptNesTraceGameplaySource(raw) };
}

it("preserves a real NES caller-selected first condition and only the actual next exit without filling the unknown source flag", async () => {
  const sample = await choiceFixture(),
    current = inspect(sample),
    rule = current.clues.conditional_rules[0]!,
    next = gameplayExitContinuations(rule, current.query);
  expect(rule.condition.outcome_basis).toBe("caller-branch-choice");
  expect(rule.outcome).toBe("branch-not-taken");
  expect(rule.condition.value).toBe(false);
  expect(next).toHaveLength(1);
  expect(next[0]!.to_rule.branch.mnemonic).toBe("BNE");
  expect(next[0]!.to_rule.outcome).toBe("branch-not-taken");
  expect(next[0]!.packet.qualification).toBe("conditional-trace-path-order");
  expect(next[0]!.packet.source_refs).toContain(
    "/code_trace/instructions/2/branch_assumption",
  );
  expect(sample.raw.code_trace.status).toBe("derived");
  if (sample.raw.code_trace.status !== "derived")
    throw new Error("Missing trace");
  expect(sample.raw.code_trace.instructions[1]!.cpu_after.z).toBeNull();
});

it("does not traverse a native loop or stopped branch again when the source has retained no continuation packet", async () => {
  const sample = await gameplayEffectControlsNativeFixture(
      "snes",
      "prefix-cycle",
    ),
    current = inspect(sample);
  for (const rule of current.clues.conditional_rules) {
    const next = gameplayExitContinuations(rule, current.query);
    for (const entry of next) {
      expect(entry.packet.from_edge_ref).not.toBe(entry.packet.to_edge_ref);
      expect(current.clues.guard_continuations).toContain(entry.packet);
    }
    const none = gameplayExitContinuations(rule, {
      ...current.query,
      index: { ...current.query.index, guard_continuations: new Map() },
    });
    expect(none).toEqual([]);
  }
});
