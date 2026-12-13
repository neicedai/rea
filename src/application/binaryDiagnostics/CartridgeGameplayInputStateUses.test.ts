import { expect, it, vi } from "vitest";
import { projectCartridgeGameplay } from "../../domain/gameplay/cartridgeGameplayProjection.js";
import * as usesModule from "../../domain/gameplay/gameplayInputStateUses.js";
import {
  gameplayInputStateUsesFixture,
  gameplayInputStateUseGame,
  type GameplayInputStateUseKind,
} from "../../domain/gameplay/gameplayInputStateUses.fixture.js";
import { resolveComparisonMemorySource as resolve } from "../../domain/gameplay/gameplayComparisonMemorySources.fixture.js";

type Sample = Awaited<ReturnType<typeof gameplayInputStateUsesFixture>>;
type Effect = ReturnType<
  typeof usesModule.projectGameplayInputStateUses
>[number];
type Data = Extract<Effect, { kind: "data-effect" }>;
const actual = usesModule.projectGameplayInputStateUses,
  evidence = `ev_${"d".repeat(64)}`,
  samples = new Map<GameplayInputStateUseKind, Promise<Sample>>();
function sample(kind: GameplayInputStateUseKind) {
  let value = samples.get(kind);
  if (value === undefined) {
    value = gameplayInputStateUsesFixture(kind);
    samples.set(kind, value);
  }
  return value;
}
function capture(value: Sample) {
  const snapshot = JSON.stringify({ raw: value.raw, source: value.source }),
    plain = projectCartridgeGameplay(value.source, evidence, []),
    game = gameplayInputStateUseGame(plain, value.kind),
    spy = vi.spyOn(usesModule, "projectGameplayInputStateUses");
  try {
    const report = projectCartridgeGameplay(value.source, evidence, [game]),
      call = spy.mock.calls[0],
      result = spy.mock.results[0];
    expect(spy).toHaveBeenCalledTimes(1);
    if (call === undefined || result?.type !== "return")
      throw new Error("Missing original input/use preparation");
    expect(JSON.stringify({ raw: value.raw, source: value.source })).toBe(
      snapshot,
    );
    expect({ ...report, game_drafts: [] }).toEqual({
      ...plain,
      game_drafts: [],
    });
    expect(game.controls).toEqual([]);
    expect(game.variables).toEqual([]);
    expect(game.outcomes).toEqual([]);
    expect(report.game_drafts[0]?.meaning_verification).toBe("unverified");
    expect(
      report.game_drafts[0]?.state_summaries.every(
        (row) => row.semantic_role === null,
      ),
    ).toBe(true);
    return { report, query: call[0], effects: result.value };
  } finally {
    spy.mockRestore();
  }
}
function data(current: ReturnType<typeof capture>) {
  return current.effects.filter(
    (effect): effect is Data => effect.kind === "data-effect",
  );
}
function proof(
  value: Sample,
  effect: Data,
  query: ReturnType<typeof capture>["query"],
) {
  expect(query.state_use_clues).toContain(effect.use);
  expect(effect.use.outputs).toContain(effect.write);
  expect(effect.context).toEqual(effect.use.context);
  expect(query.index.accesses.get(effect.read.source_ref)).toBe(effect.read);
  expect(query.clues.input_candidates).toContain(effect.input);
  expect(effect.input.access_ref).toBe(effect.read.source_ref);
  expect(effect.analysis.effect).toBe(effect.use.entry.event.effect);
  expect(effect.output.write.source_ref).toBe(effect.write.write.source_ref);
  expect(effect.output.write_byte_position).toBe(effect.write.slot);
  expect(effect.analysis.outputs).toContain(effect.output);
  expect(
    effect.analysis.bytes.find((row) => row.read === effect.read)?.outputs,
  ).toContain(effect.cell);
  expect(effect.assumptions).toBe(effect.analysis.functions.assumptions);
  expect(
    effect.analysis.functions.parameters.some(
      (parameter) => parameter.key === effect.read,
    ),
  ).toBe(true);
  let mask = 0,
    sensitive = 0,
    insensitive = 255;
  for (const bit of effect.bits) {
    expect(effect.cell.bits).toContain(bit);
    mask |= 1 << bit.bit;
    sensitive |= bit.sensitivity.sensitive_mask;
    insensitive &= bit.sensitivity.insensitive_mask;
    for (const witness of bit.sensitivity.witnesses) {
      expect(witness.zero.value ^ witness.one.value).toBe(1 << witness.bit);
      expect(witness.zero.truth).not.toBe(witness.one.truth);
    }
  }
  expect(mask).toBe(effect.consumer_mask);
  expect([
    effect.sensitive_mask,
    effect.insensitive_mask,
    effect.unknown_mask,
  ]).toEqual([sensitive, insensitive, 255 & ~(sensitive | insensitive)]);
  expect(effect.sensitive_mask & effect.insensitive_mask).toBe(0);
  expect(
    effect.sensitive_mask | effect.insensitive_mask | effect.unknown_mask,
  ).toBe(255);
  expect(Object.hasOwn(effect, "witnesses")).toBe(false);
  for (const link of effect.links) {
    expect(query.input_data_routes).toContain(link.route);
    expect(link.route.writes).toContain(link.write);
    expect(link.write.analysis).toBe(effect.analysis);
    expect(link.write.output).toBe(effect.output);
  }
  for (const ref of effect.source_refs)
    expect(() => resolve(value.raw, ref)).not.toThrow();
  expect(JSON.stringify(value.raw)).toBe(value.rawSnapshot);
}

it.each([
  {
    kind: "nes-oam-input",
    field: "x",
    consumer: 255,
    raw: 1,
    selected: 1,
    insensitive: 254,
  },
  {
    kind: "nes-oam-ignored-attributes",
    field: "attributes",
    consumer: 227,
    raw: 1,
    selected: 0,
    insensitive: 255,
  },
] as const)(
  "projects $kind onto the original device field rather than the whole RAM byte",
  async (test) => {
    const value = await sample(test.kind),
      current = capture(value),
      effects = data(current).filter(
        (effect) =>
          effect.use.kind === "hardware-field-source" &&
          effect.use.use.destination.kind === "nes-oam" &&
          effect.use.use.destination.field === test.field,
      );
    expect(effects).toHaveLength(1);
    const effect = effects[0]!;
    expect(effect.consumption).toBe("device-bits");
    expect(effect.consumer_mask).toBe(test.consumer);
    expect(effect.cell.sensitive_mask).toBe(test.raw);
    expect([
      effect.sensitive_mask,
      effect.insensitive_mask,
      effect.unknown_mask,
    ]).toEqual([test.selected, test.insensitive, 0]);
    expect(effect.conditions).toEqual([]);
    if (test.field === "attributes") {
      expect(effect.bits.map((bit) => bit.bit)).toEqual([0, 1, 5, 6, 7]);
      expect(effect.output.write.value).toBe(4);
      if (value.platform !== "nes" || value.raw.code_trace.status !== "derived")
        throw new Error("Missing native OAM trace");
      const mapped = value.raw.code_trace.mapper_trace;
      if (mapped.status !== "derived" || !("ppu_trace" in mapped))
        throw new Error("Missing original PPU model");
      expect(mapped.ppu_trace.final.oam?.cells["254"]).toMatchObject({
        value: 0,
      });
    }
    proof(value, effect, current.query);
  },
);

it("keeps a real independent target-before read while projecting an input-fed bit write onto its constant tested bit", async () => {
  const value = await sample("nes-bit-input-set-test"),
    current = capture(value),
    effects = data(current).filter(
      (effect) => effect.use.kind === "bit-update-and-test",
    );
  expect(effects).toHaveLength(1);
  const effect = effects[0]!;
  expect(effect.consumption).toBe("updated-tested-bits");
  expect(effect.consumer_mask).toBe(128);
  expect([
    effect.cell.sensitive_mask,
    effect.cell.insensitive_mask,
    effect.cell.unknown_mask,
  ]).toEqual([127, 128, 0]);
  expect([
    effect.sensitive_mask,
    effect.insensitive_mask,
    effect.unknown_mask,
  ]).toEqual([0, 255, 0]);
  expect(effect.bits.map((bit) => bit.bit)).toEqual([7]);
  const before = effect.use.entry.event.before.find(
    (part) => part.write.source_ref === effect.output.write.source_ref,
  );
  if (before?.proof.kind !== "store-read")
    throw new Error("Missing independent target-before preservation");
  expect(before.proof.read.source_ref).not.toBe(effect.read.source_ref);
  expect(before.proof.read.address).toBe(16);
  expect(effect.read.cpu_address).toBe(0x4016);
  expect(effect.output.inputs).not.toContain(before.proof.read);
  proof(value, effect, current.query);
});

it("keeps the source input's mode gate as a background without manufacturing insensitive numerical fields", async () => {
  const value = await sample("sfc-game-mode"),
    current = capture(value),
    effects = current.effects.filter(
      (effect) => effect.use.entry.event.effect.point.id === "snes-state:11",
    );
  expect(effects.length).toBeGreaterThan(0);
  expect(effects.some((effect) => effect.kind === "gate-background")).toBe(
    true,
  );
  expect(effects.some((effect) => effect.kind === "data-effect")).toBe(false);
  for (const effect of effects) {
    expect(effect.read.point_id).toBe("snes-state:3");
    expect(Object.hasOwn(effect, "sensitive_mask")).toBe(false);
    expect(Object.hasOwn(effect, "insensitive_mask")).toBe(false);
    expect(Object.hasOwn(effect, "unknown_mask")).toBe(false);
  }
  expect(
    current.query.state_use_clues.some(
      (use) =>
        use.kind === "step-literal-test" &&
        use.entry.event.effect.point.id === "snes-state:11",
    ),
  ).toBe(true);
});

it("joins the original multi-update input to its exact final step and preserves that same rule's independent truth analysis", async () => {
  const value = await sample("sfc-chain"),
    current = capture(value),
    effects = data(current).filter(
      (effect) =>
        effect.use.kind === "step-literal-test" &&
        effect.use.entry.event.effect.point.address ===
          value.literal.addresses.output,
    );
  expect(effects.length).toBeGreaterThan(0);
  for (const effect of effects) {
    expect(effect.consumer_mask).toBe(255);
    expect(effect.consumption).toBe("saved-byte");
    expect([
      effect.sensitive_mask,
      effect.insensitive_mask,
      effect.unknown_mask,
    ]).toEqual([255, 0, 0]);
    expect(effect.output.write.source_ref).toBe("/discovery/ram_writes/3");
    expect(effect.conditions.length).toBeGreaterThan(0);
    for (const endpoint of effect.conditions) {
      expect(effect.use.kind).toBe("step-literal-test");
      if (effect.use.kind !== "step-literal-test")
        throw new Error("Missing original step use");
      expect(endpoint.rule).toBe(effect.use.condition.rule);
      expect(endpoint.analysis.formula.decision.rule).toBe(endpoint.rule);
      expect(endpoint.analysis.bytes).toContain(endpoint.row);
      expect(endpoint.row.read).toBe(effect.read);
      expect(endpoint.row.sensitivity).toMatchObject({
        sensitive_mask: 255,
        insensitive_mask: 0,
        unknown_mask: 0,
      });
      expect(endpoint.candidates).toEqual([]);
    }
    proof(value, effect, current.query);
  }
});

it("retains the AND0 write/condition distinction without inventing a literal-test state use", async () => {
  const value = await sample("sfc-chain-and0"),
    current = capture(value),
    route = current.query.input_data_routes.find(
      (item) =>
        item.target.kind === "condition" && item.read.cpu_address === 0x4218,
    );
  if (route?.analysis === null || route === undefined)
    throw new Error("Missing original condition data route");
  expect(
    route.analysis.bytes.find((row) => row.read === route.read)?.sensitivity,
  ).toMatchObject({
    sensitive_mask: 0,
    insensitive_mask: 255,
    unknown_mask: 0,
  });
  const output = route.writes.find(
    (write) =>
      write.analysis.effect.point.address === value.literal.addresses.output,
  );
  expect(
    output?.analysis.bytes.find((row) => row.read === route.read),
  ).toMatchObject({
    sensitive_mask: 255,
    insensitive_mask: 0,
    unknown_mask: 0,
  });
  expect(
    current.effects.filter(
      (effect) =>
        effect.use.entry.event.effect.point.address ===
        value.literal.addresses.output,
    ),
  ).toEqual([]);
});

it("does not reconnect the old input to a genuine later step after a same-cell STZ overwrite", async () => {
  const value = await sample("sfc-overwrite"),
    current = capture(value);
  expect(
    current.query.state_use_clues.some(
      (use) => use.kind === "step-literal-test",
    ),
  ).toBe(true);
  expect(current.query.input_data_routes.length).toBeGreaterThan(0);
  expect(
    current.query.input_data_routes.every(
      (route) =>
        route.target.kind === "write" &&
        route.target.analysis.effect.point.address ===
          value.literal.addresses.seed,
    ),
  ).toBe(true);
  expect(data(current)).toEqual([]);
});

it.each([
  "nes-oam-overwrite",
  "nes-oam-unverified",
  "snes-dma-word",
  "snes-dma-same-value",
  "sfc-unknown-both",
  "sfc-word-xba",
  "sfc-partial-word",
] as const)(
  "does not supply a missing input/use matrix for %s",
  async (kind) => {
    const value = await sample(kind),
      current = capture(value);
    expect(data(current)).toEqual([]);
    expect(JSON.stringify(value.raw)).toBe(value.rawSnapshot);
  },
);

it("rechecks consumer scope and exact route ownership before projecting a retained hardware clue", async () => {
  const value = await sample("nes-oam-input"),
    current = capture(value),
    effect = data(current)[0];
  if (
    effect?.use.kind !== "hardware-field-source" ||
    effect.use.use.context === null ||
    !(current.query.scope instanceof Set)
  )
    throw new Error("Missing original consumer");
  const scope = current.query.scope,
    point = effect.use.use.context.point_id;
  scope.delete(point);
  try {
    expect(
      actual(current.query).filter((item) => item.kind === "data-effect"),
    ).toEqual([]);
  } finally {
    scope.add(point);
  }
  expect(actual({ ...current.query, scope: new Set(scope) })).toEqual([]);
  expect(actual({ ...current.query, input_data_routes: [] })).toEqual([]);
  expect(
    actual({ ...current.query, labels: { ...current.query.labels } }),
  ).toEqual([]);
  expect(
    actual({
      ...current.query,
      input_data_routes: current.query.input_data_routes.map((route) => ({
        ...route,
      })),
    }),
  ).toEqual([]);
});

it("admits allocation and cancellation before expanding the original route/matrix product", async () => {
  const value = await sample("nes-oam-input"),
    current = capture(value),
    marker = new Error("input-state-use-capacity");
  expect(() =>
    actual({
      ...current.query,
      allocation: {
        reserve() {
          throw marker;
        },
      },
    }),
  ).toThrow(marker);
  expect(JSON.stringify(value.raw)).toBe(value.rawSnapshot);
});

it("drops a cached gate-only use when its later consumer branch leaves the current private scope", async () => {
  const value = await sample("sfc-game-mode"),
    current = capture(value),
    use = current.query.state_use_clues.find(
      (item) =>
        item.kind === "step-literal-test" &&
        item.entry.event.effect.point.id === "snes-state:11",
    );
  if (
    use?.kind !== "step-literal-test" ||
    !(current.query.scope instanceof Set)
  )
    throw new Error("Missing original step consumer scope");
  expect(
    current.effects.some(
      (item) => item.use === use && item.kind === "gate-background",
    ),
  ).toBe(true);
  const scope = current.query.scope,
    branch = use.condition.rule.branch.id;
  scope.delete(branch);
  try {
    expect(scope.has(use.entry.event.effect.point.id)).toBe(true);
    expect(current.query.clues.conditional_rules).toContain(use.condition.rule);
    expect(current.query.index.rules.get(use.condition.rule.edge_ref)).toBe(
      use.condition.rule,
    );
    expect(actual(current.query).filter((item) => item.use === use)).toEqual(
      [],
    );
  } finally {
    scope.add(branch);
  }
  expect(JSON.stringify(value.raw)).toBe(value.rawSnapshot);
});
