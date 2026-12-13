import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { parseNesHeader } from "../nes.js";
import { discoverNesCode } from "../nesCodeDiscoveryDerivation.js";
import {
  discoverNesCodeInputSchema,
  nesCodeDiscoveryReportSchema,
} from "../nesCodeDiscovery.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import { adaptNesGameplaySource } from "./nesGameplaySource.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { gameplayFlowDraftCardsFixture } from "./gameplayFlowDraftCards.fixture.js";
import { gameplayStoredGateConnectionFixture } from "./gameplayStoredGateConnection.fixture.js";
import { gameplayEffectControlsNativeFixture } from "./gameplayEffectControlsNative.fixture.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import {
  snesGameplayEffectControlCartridge,
  nesGameplayEffectControlCartridge,
} from "../../../tests/fixtures/cartridgeGameplayEffectControlCartridges.js";
import { snesGameplayRegisterInputFixture } from "./snesGameplayRegisterInput.fixture.js";
import { snesGameplayInputResultFixture } from "./snesGameplayInputResult.fixture.js";
import { nesGameplaySerialInputFixture } from "./nesGameplaySerialInput.fixture.js";
import { nesGameplayInputPairFixture } from "./nesGameplayInputPair.fixture.js";
import { nesGameplayRegisterResultCartridge } from "../../../tests/fixtures/cartridgeGameplayRegisterResultCartridges.js";
import { resolveComparisonMemorySource } from "./gameplayComparisonMemorySources.fixture.js";
import { gameplayComparisonMemoryFixture } from "./gameplayComparisonMemorySources.fixture.js";
import { projectGameplayInputDataClues } from "./gameplayInputDataClues.js";
import { GameplayExitConsequenceIndex } from "./gameplayExitConsequences.js";
import { nesAddressSelectionConsumer } from "./gameplayAddressSelectionConsumers.fixture.js";
import { projectGameplayInputRoleClues } from "./gameplayInputRoleClues.js";
import { gameplayInputRoleLines } from "./gameplayInputRoleNarrative.js";
import type { GameplaySource } from "./cartridgeGameplay.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";

const evidence = `ev_${"a".repeat(64)}`;
type Sample = { source: GameplaySource; raw: unknown };

function original(sample: Sample, game?: GameplayGameInput) {
  const source = structuredClone(sample.source),
    raw = JSON.stringify(sample.raw),
    current = gameplayFlowDraftCardsFixture(sample.source, game),
    report = projectCartridgeGameplay(
      sample.source,
      evidence,
      game === undefined ? undefined : [game],
    );
  return {
    ...current,
    report,
    immutable() {
      expect(sample.source).toEqual(source);
      expect(JSON.stringify(sample.raw)).toBe(raw);
    },
  };
}

function caller(source: GameplaySource): GameplayGameInput {
  const report = projectCartridgeGameplay(source, evidence),
    input = report.input_candidates[0]!;
  return {
    id: "input-roles",
    title: "Original input roles",
    entry_point_ids: [source.entries[0]!.point_id!],
    objective: null,
    controls: [
      {
        id: "masked",
        access_ref: input.access_ref,
        mask: 128,
        button: "CallerMasked",
        description: "Unverified exact source mask",
      },
      {
        id: "whole",
        access_ref: input.access_ref,
        mask: null,
        button: "CallerWhole",
        description: "Separate whole-byte meaning",
      },
    ],
    variables: [],
    outcomes: [],
  };
}

async function addressSample() {
  const cartridge = nesGameplayRegisterResultCartridge("input-zero"),
    path = "/synthetic/input-role-address-only.nes",
    derived = await deriveNesFixtureTrace(
      cartridge.bytes,
      cartridge.bytes.subarray(16, 16 + 16384),
      { ...cartridge.request, path },
    ),
    raw = nesCodeTraceReportSchema.parse({
      artifact: {
        path,
        bytes: cartridge.bytes.length,
        sha256: createHash("sha256").update(cartridge.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: [
        "Literal conditional address selection, not observed play.",
      ],
    });
  return { raw, source: adaptNesTraceGameplaySource(raw), cartridge };
}

async function discoverySample() {
  const cartridge = nesGameplayEffectControlCartridge(),
    parsed = parseNesHeader(cartridge.bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const path = "/synthetic/input-role-discovery.nes",
    prg = parsed.value.prgRom,
    raw = nesCodeDiscoveryReportSchema.parse({
      artifact: {
        path,
        bytes: cartridge.bytes.length,
        sha256: createHash("sha256").update(cartridge.bytes).digest("hex"),
      },
      header: parsed.value,
      code_discovery: await discoverNesCode(
        parsed.value,
        cartridge.bytes.subarray(prg.offset, prg.offset + prg.size),
        discoverNesCodeInputSchema.parse({ path, ...cartridge.request }),
      ),
      limitations: ["Literal local discovery, not observed play."],
    });
  return { raw, source: adaptNesGameplaySource(raw) };
}

function refs(sample: Sample, source_refs: readonly string[]) {
  for (const ref of source_refs)
    expect(resolveComparisonMemorySource(sample.raw, ref)).toBeDefined();
}

function data(current: ReturnType<typeof original>) {
  return projectGameplayInputDataClues({
    clues: current.clues,
    ...current.query,
  });
}

function inputQuery(
  current: ReturnType<typeof original>,
  game?: GameplayGameInput,
) {
  const consequences = new GameplayExitConsequenceIndex(
      current.query,
      current.gates,
    ),
    statements = [
      ...new Set(
        current.owners.flatMap((owner) =>
          [
            owner.condition,
            ...owner.inputs_and_guards,
            ...owner.state_changes,
            ...owner.candidate_results,
          ].map((part) => part.statement),
        ),
      ),
    ];
  return {
    ...current.query,
    clues: current.clues,
    owners: current.owners,
    statements,
    game,
    views: current.views.map((view) => {
      const rule = view.query.index.rules.get(view.query.owner.condition_ref);
      return {
        ...view,
        consequences: rule === undefined ? null : consequences.get(rule),
      };
    }),
  };
}

function roles(current: ReturnType<typeof original>, game?: GameplayGameInput) {
  const query = inputQuery(current, game),
    cards = projectGameplayInputRoleClues(query),
    text = gameplayInputRoleLines(cards, { labels: current.labels }).join("\n");
  for (const card of cards) {
    expect(query.index.inputs.get(card.input.access_ref)).toBe(card.input);
    expect(query.index.accesses.get(card.read.source_ref)).toBe(card.read);
    expect(query.scope.has(card.read.point_id)).toBe(true);
  }
  return { cards, text };
}

it("keeps two original same-button reads and their copy/pair roles separate without a frame or continuous-hold claim", async () => {
  const sample = await nesGameplayInputPairFixture("press"),
    current = original(sample),
    clues = data(current),
    copies = clues.filter((clue) => clue.kind === "copy"),
    pair = clues.filter((clue) => clue.kind === "pair");
  expect(copies.length).toBeGreaterThanOrEqual(2);
  expect(pair).toHaveLength(2);
  expect(pair.map((clue) => clue.position)).toEqual(["earlier", "later"]);
  expect(pair[0]!.read).not.toBe(pair[1]!.read);
  expect(pair.map((clue) => clue.mask)).toEqual([1, 1]);
  expect(pair[0]!.link).toBe(pair[1]!.link);
  expect(pair[0]!.other_read).toBe(pair[1]!.read);
  expect(pair[1]!.other_read).toBe(pair[0]!.read);
  for (const clue of [...copies, ...pair]) {
    expect(current.clues.state_changes).toContain(clue.effect);
    expect(clue.effect!.writes).toContain(clue.write);
    refs(sample, clue.source_refs);
  }
  const pairCards = roles(current).cards.filter((card) =>
    card.roles.some(
      (role) => role.kind === "data" && role.detail.kind === "pair",
    ),
  );
  expect(pairCards).toHaveLength(2);
  expect(new Set(pairCards.map((card) => card.read.source_ref)).size).toBe(2);
  expect(
    pairCards.every((card) => card.input.button_mapping?.button === "A"),
  ).toBe(true);
  current.immutable();
});

it("retains eight actual serial-read identities and only the final ROL result write for each packed bit", async () => {
  const sample = await nesGameplaySerialInputFixture(),
    current = original(sample),
    packed = data(current).filter((clue) => clue.kind === "bit"),
    packetRead = sample.source.nodes.find(
      (node) => node.point.address === sample.addresses.packet_read,
    )!.accesses[0]!,
    finalFlow = current.clues.memory_flows.find(
      (flow) => flow.read_ref === packetRead.source_ref,
    )!,
    finalBits = packed.filter(
      (clue) => clue.write.source_ref === finalFlow.write_ref,
    );
  expect(packed).toHaveLength(36);
  expect(finalBits).toHaveLength(8);
  expect(new Set(packed.map((clue) => clue.input_ref)).size).toBe(8);
  const inputReads = sample.source.nodes
      .filter((node) => node.point.address === sample.addresses.input_read)
      .map((node) => node.accesses[0]!.source_ref),
    positions = new Map(
      finalBits.map((clue) => [clue.input_ref, clue.link.target_bit]),
    );
  expect(inputReads.map((ref) => positions.get(ref))).toEqual([
    7, 6, 5, 4, 3, 2, 1, 0,
  ]);
  for (const clue of packed) {
    expect(clue.mask).toBe(1);
    expect(clue.link.source_bit).toBe(0);
    expect(
      clue.effect!.write_facts.find(
        (fact) => fact.write_ref === clue.write.source_ref,
      ),
    ).toMatchObject({ phase: "rmw-result", certainty: "definite" });
    expect(clue.effect!.writes[0]!.source_ref).not.toBe(clue.write.source_ref);
    refs(sample, clue.source_refs);
  }
  current.immutable();
});

it("keeps copy and inverted result-bit proofs separate from a saturated TRB's actual register consumption", async () => {
  const sample = await snesGameplayInputResultFixture("public"),
    current = original(sample),
    clues = data(current),
    results = clues.filter((clue) => clue.kind === "result"),
    registers = clues.filter((clue) => clue.kind === "register");
  expect(results.map((clue) => clue.link.relation)).toEqual([
    "local-bit-copy",
    "local-bit-inversion",
  ]);
  expect(registers).toHaveLength(3);
  const constant = registers.find(
    (clue) => clue.effect.point.address === sample.profiles[2]!.update_address,
  )!;
  expect(constant).toBeDefined();
  expect(results.some((clue) => clue.effect === constant.effect)).toBe(false);
  expect(constant.effect.writes[0]!.value).toBe(0);
  expect(constant.mask).toBe(128);
  for (const clue of results) {
    expect(clue.operand.point_id).toBe(clue.write.point_id);
    expect(clue.link.operand_read_ref).toBe(clue.operand.source_ref);
    expect(current.clues.input_result_links).toContain(clue.link);
    refs(sample, clue.source_refs);
  }
  current.immutable();
});

it("preserves XBA logical input slots independently of high-first writes and does not upgrade possible or dummy results", async () => {
  const sample = await snesGameplayInputResultFixture("tsb-word-xba"),
    current = original(sample),
    clues = data(current),
    results = clues.filter((clue) => clue.kind === "result"),
    registers = clues.filter((clue) => clue.kind === "register");
  expect(
    registers.map((clue) => [
      clue.read.cpu_address,
      clue.mask,
      clue.register_input.byte_position,
    ]),
  ).toEqual([
    [0x4219, 128, 0],
    [0x4218, 240, 1],
  ]);
  expect(results).toHaveLength(2);
  const effect = results[0]!.effect!;
  expect(effect.write_facts.map((fact) => fact.byte_position)).toEqual([1, 0]);
  const altered = {
      ...effect,
      write_facts: effect.write_facts.map((fact) => ({
        ...fact,
        certainty: "possible" as const,
      })),
    },
    index = {
      ...current.query.index,
      effects: new Map(current.query.index.effects),
    };
  for (const [key, value] of index.effects)
    if (value === effect) index.effects.set(key, altered);
  const possible = projectGameplayInputDataClues({
    clues: {
      ...current.clues,
      state_changes: current.clues.state_changes.map((item) =>
        item === effect ? altered : item,
      ),
    },
    ...current.query,
    index,
  });
  expect(possible.filter((clue) => clue.kind === "result")).toEqual([]);
  expect(possible.filter((clue) => clue.kind === "register")).toHaveLength(2);
  current.immutable();
});

it.each([false, true])(
  "keeps full-byte copy mask identity for an actual input-only store, explicit mask=%s",
  async (masked) => {
    const sample = await gameplayComparisonMemoryFixture([
        0xad,
        0x18,
        0x42,
        ...(masked ? [0x29, 255] : []),
        0x8d,
        0,
        9,
        0xdb,
      ]),
      game = caller(sample.source);
    game.controls.push({
      id: "ff",
      access_ref: game.controls[0]!.access_ref,
      mask: 255,
      button: "CallerFF",
      description: "Separate exact FF mask",
    });
    const current = original(sample, game),
      copies = data(current).filter((clue) => clue.kind === "copy");
    expect(current.clues.conditional_rules).toEqual([]);
    expect(current.owners).toEqual([]);
    expect(copies).toHaveLength(1);
    expect(copies[0]!.mask).toBe(sample.source.input_state_links![0]!.mask);
    expect(copies[0]!.mask).toBeNull();
    const projected = roles(current, game);
    expect(projected.cards).toHaveLength(1);
    expect(projected.cards[0]).toMatchObject({ mask: null, mask_known: true });
    expect(projected.text).toContain("CallerWhole");
    expect(projected.text).not.toContain("CallerFF");
    expect(current.report.game_drafts[0]!.draft_text).toContain("玩法流程草稿");
    current.immutable();
  },
);

it("indexes the main input's exact guard mask without turning it into the counter's data or borrowing the threshold's caller candidates", async () => {
  const sample = await gameplayStoredGateConnectionFixture(),
    game = caller(sample.source),
    report = projectCartridgeGameplay(sample.source, evidence),
    threshold = report.conditional_rules.find(
      (rule) =>
        rule.branch.address === sample.literal.addresses.threshold &&
        rule.condition.value,
    )!;
  game.outcomes = ["win", "progression"].map((kind) => ({
    id: kind,
    kind: kind === "win" ? "win" : "progression",
    edge_ref: threshold.edge_ref,
    description: `Unverified ${kind}`,
  }));
  const current = original(sample, game),
    { cards } = roles(current, game),
    card = cards.find((item) => item.mask_known && item.mask === 128)!;
  expect(card).toBeDefined();
  const direct = card.roles.filter((role) => role.kind === "condition"),
    gates = card.roles.filter((role) => role.kind === "gate");
  expect(direct).toHaveLength(2);
  expect(
    direct.every(
      (role) => role.rule.branch.address === sample.literal.addresses.outer,
    ),
  ).toBe(true);
  expect(direct.every((role) => role.candidates.length === 0)).toBe(true);
  expect(
    gates.some(
      (role) =>
        role.control.effect.point.address === sample.literal.addresses.output,
    ),
  ).toBe(true);
  expect(
    gates.some(
      (role) =>
        role.control.effect.point.address === sample.literal.addresses.seed,
    ),
  ).toBe(false);
  expect(card.roles.some((role) => role.kind === "data")).toBe(false);
  const exactText = gameplayInputRoleLines([card], {
    labels: current.labels,
  }).join("\n");
  expect(exactText).toContain("CallerMasked");
  expect(exactText).not.toContain("CallerWhole");
  for (const role of card.roles) refs(sample, role.source_refs);
  expect(
    current.report.game_drafts[0]!.rule_summaries.some(
      (owner) =>
        owner.condition_ref === threshold.edge_ref &&
        owner.candidate_results.length === 2,
    ),
  ).toBe(true);
  const directGame: GameplayGameInput = {
      ...game,
      outcomes: [
        ...game.outcomes,
        {
          id: "direct",
          kind: "progression",
          edge_ref: direct[0]!.rule.edge_ref,
          description: "Unverified direct-edge meaning",
        },
      ],
    },
    directFrame = original(sample, directGame),
    directRoles = roles(directFrame, directGame)
      .cards.flatMap((item) => item.roles)
      .filter((role) => role.kind === "condition");
  expect(
    directRoles
      .filter((role) => role.rule.edge_ref === direct[0]!.rule.edge_ref)
      .flatMap((role) => role.candidates)
      .map((candidate) => candidate.id),
  ).toEqual(["direct"]);
  expect(
    directRoles
      .flatMap((role) => role.candidates)
      .every(
        (candidate) =>
          candidate.id === "direct" &&
          candidate.edge_ref === direct[0]!.rule.edge_ref,
      ),
  ).toBe(true);
  directFrame.immutable();
  const full = current.report.game_drafts[0]!.draft_text;
  expect(
    full.split("\n").filter((line) => line === "按输入查看玩法线索"),
  ).toHaveLength(1);
  expect(
    full.split("\n").filter((line) => line === "按输入查看玩法线索结束。"),
  ).toHaveLength(1);
  current.immutable();
});

it("preserves both same-cell arm events and classifies a shared update as original region evidence, never an independent gate", async () => {
  const literal = snesGameplayEffectControlCartridge("sfc-rejoin-clones"),
    sample = await snesStateChangeFixture([...literal.program], {
      bytes: literal.bytes,
    }),
    current = original(sample),
    { cards } = roles(current),
    card = cards.find((item) => item.mask === 128)!;
  const stores = current.clues.state_changes.filter(
      (effect) =>
        effect.point.address === literal.addresses.leftWrite ||
        effect.point.address === literal.addresses.rightWrite,
    ),
    shared = current.clues.state_changes.filter(
      (effect) => effect.point.address === literal.addresses.joined,
    ),
    gates = card.roles.filter((role) => role.kind === "gate"),
    regions = card.roles.filter((role) => role.kind === "region");
  expect(stores).toHaveLength(2);
  expect(stores[0]!.writes[0]!.address).toBe(stores[1]!.writes[0]!.address);
  expect(stores[0]!.point.id).not.toBe(stores[1]!.point.id);
  for (const effect of stores)
    expect(gates.some((role) => role.control.effect === effect)).toBe(true);
  expect(shared.length).toBeGreaterThan(0);
  const retainedShared = shared.filter((effect) =>
    current.clues.conditional_rules.some((rule) =>
      rule.effects.includes(effect),
    ),
  );
  expect(retainedShared).toHaveLength(1);
  expect(shared).toHaveLength(2);
  for (const effect of shared) {
    expect(gates.some((role) => role.control.effect === effect)).toBe(false);
    expect(regions.some((role) => role.effect === effect)).toBe(
      retainedShared.includes(effect),
    );
  }
  current.immutable();
});

it("keeps an actual whole-byte input separate from narrower caller labels, and an excluded original read out of the late game", async () => {
  const sample = await gameplayStoredGateConnectionFixture("whole"),
    game = caller(sample.source),
    current = original(sample, game),
    projected = roles(current, game),
    whole = projected.cards.find(
      (card) => card.mask_known && card.mask === null,
    )!;
  expect(whole).toBeDefined();
  expect(projected.text).toContain("CallerWhole");
  expect(projected.text).not.toContain("CallerMasked");
  const comparison = current.clues.value_provenance!.comparisons![0]!,
    late = { ...game, id: "late", entry_point_ids: [comparison.point_id] },
    scoped = original(sample, late);
  expect(roles(scoped, late).cards).toEqual([]);
  expect(scoped.report.game_drafts[0]!.draft_text).not.toContain(
    "按输入查看玩法线索",
  );
  current.immutable();
  scoped.immutable();
});

it("retains a read-only AND0 input as unknown without inventing a mask, controller name, data association or effect", async () => {
  const native = await snesGameplayRegisterInputFixture("and-zero"),
    source = structuredClone(native.source);
  // Explicit normalized-boundary absence of the new complete register source preserves this unknown case.
  delete source.value_provenance!.memory_register_operands;
  const sample = { ...native, source },
    game = caller(sample.source),
    current = original(sample, game),
    projected = roles(current, game);
  expect(data(current)).toEqual([]);
  expect(projected.cards).toHaveLength(1);
  expect(projected.cards[0]).toMatchObject({ mask: null, mask_known: false });
  expect(projected.cards[0]!.roles.map((role) => role.kind)).toEqual([
    "unknown",
  ]);
  expect(projected.cards[0]!.layouts).toEqual([]);
  expect(projected.text).not.toContain("CallerMasked");
  expect(projected.text).not.toContain("CallerWhole");
  current.immutable();
});

it("keeps a complete AND0 source as a structural whole-byte association while its condition is mathematically insensitive", async () => {
  const sample = await snesGameplayRegisterInputFixture("and-zero"),
    game = caller(sample.source),
    current = original(sample, game),
    projected = roles(current, game),
    input = current.clues.input_candidates[0]!,
    operand = current.clues.value_provenance!.memory_register_operands![0]!;
  expect(data(current)).toEqual([]);
  expect(
    current.clues.state_changes.find(
      (effect) => effect.point.id === operand.point_id,
    )!.register_inputs,
  ).toEqual([]);
  expect(projected.cards).toHaveLength(1);
  const card = projected.cards[0]!;
  expect(card).toMatchObject({ mask: null, mask_known: true });
  expect(card.read.source_ref).toBe(input.access_ref);
  expect(card.roles.length).toBeGreaterThan(0);
  for (const role of card.roles) {
    expect(role.kind).toBe("association");
    if (role.kind !== "association")
      throw new Error("Unexpected input influence role");
    expect(role.use).toMatchObject({
      access_ref: input.access_ref,
      mask: null,
    });
    expect(role.source_refs).toContain(input.access_ref);
  }
  expect(projected.text).toContain("原视图关联未分类");
  expect(projected.text).toContain("CallerWhole");
  expect(projected.text).not.toContain("CallerMasked");
  expect(current.report.game_drafts[0]!.draft_text).toContain(
    `原输入读取 ${input.access_ref}：数学敏感位 $00；数学不敏感位 $FF；未知位 $00。`,
  );
  current.immutable();
});

it("keeps input-selected ROM lookup evidence as address-only even when its loaded value is zero and the condition has no input subject", async () => {
  const sample = await addressSample(),
    game = caller(sample.source),
    current = original(sample, game),
    { cards } = roles(current, game);
  expect(current.clues.value_provenance!.address_selections).toHaveLength(1);
  expect(
    current.clues.conditional_rules
      .flatMap((rule) => rule.condition.subjects)
      .filter((subject) => subject.kind === "input-read"),
  ).toEqual([]);
  expect(
    cards.some((card) => card.roles.some((role) => role.kind === "address")),
  ).toBe(true);
  const address = cards.find((card) =>
    card.roles.some((role) => role.kind === "address"),
  )!;
  expect(address.mask_known).toBe(false);
  expect(
    gameplayInputRoleLines([address], { labels: current.labels }).join("\n"),
  ).not.toContain("CallerWhole");
  for (const view of current.views)
    for (const use of view.query.owner.input_uses)
      expect(
        cards.some(
          (card) =>
            card.input.access_ref === use.access_ref &&
            card.mask_known &&
            card.mask === use.mask &&
            card.roles.some((role) =>
              role.views.some(
                (original) =>
                  original.query.owner === view.query.owner &&
                  original.position === view.position,
              ),
            ),
        ),
      ).toBe(true);
  expect(
    cards
      .flatMap((card) => card.roles)
      .some((role) => role.kind === "condition"),
  ).toBe(false);
  expect(
    cards.flatMap((card) => card.roles).some((role) => role.kind === "gate"),
  ).toBe(false);
  current.immutable();
});

it("preserves a conditional NES history as history and does not turn it into a local-ROM gate or move a later candidate onto the earlier input condition", async () => {
  const sample = await gameplayStoredGateConnectionFixture("main", "nes"),
    current = original(sample),
    { cards } = roles(current),
    card = cards[0]!;
  expect(card.roles.some((role) => role.kind === "history")).toBe(true);
  expect(card.roles.some((role) => role.kind === "gate")).toBe(false);
  expect(
    card.roles
      .filter((role) => role.kind === "condition")
      .every(
        (role) => role.rule.branch.address === sample.literal.addresses.outer,
      ),
  ).toBe(true);
  current.immutable();
});

it("retains the original direct input condition while an incomplete sibling prevents an independent local gate", async () => {
  const sample = await gameplayEffectControlsNativeFixture(
      "snes",
      "unknown-sibling",
    ),
    current = original(sample),
    { cards } = roles(current);
  expect(
    cards.some((card) => card.roles.some((role) => role.kind === "condition")),
  ).toBe(true);
  expect(
    cards.flatMap((card) => card.roles).some((role) => role.kind === "gate"),
  ).toBe(false);
  current.immutable();
});

it("retains authentic NES discovery subjects whose consumption point differs from the actual input read", async () => {
  const sample = await discoverySample(),
    current = original(sample),
    { cards } = roles(current),
    card = cards.find((item) => item.mask_known && item.mask === null)!;
  expect(card).toBeDefined();
  const conditions = card.roles.filter((role) => role.kind === "condition");
  expect(conditions).toHaveLength(2);
  for (const role of conditions) {
    expect(role.subject.access_ref).toBe(card.read.source_ref);
    expect(role.subject.at_point_id).not.toBe(card.read.point_id);
    expect(current.scope.has(role.subject.at_point_id)).toBe(true);
    expect(current.scope.has(card.read.point_id)).toBe(true);
  }
  expect(card.roles.some((role) => role.kind === "gate")).toBe(true);
  refs(sample, card.source_refs);
  current.immutable();
});

it("follows the original input-supplied pointer store by its exact write point, not a later same-cell same-value write", async () => {
  const sample = await nesAddressSelectionConsumer(
      [
        0xad, 0x16, 0x40, 0x29, 1, 0x85, 0x10, 0xa9, 0xc2, 0x85, 0x11, 0xa0, 0,
        0xb1, 0x10, 0xa2, 1, 0x86, 0x10, 0xc9, 7, 0xd0, 1, 2, 2,
      ],
      true,
    ),
    current = original(sample),
    projected = roles(current),
    selection = current.clues.value_provenance!.address_selections![0]!;
  if (selection.addressing_mode !== "indirect")
    throw new Error("Expected native pointer read");
  const flow = selection.pointer.reads[0]!.flow!,
    address = projected.cards
      .flatMap((card) => card.roles)
      .find(
        (role) =>
          role.kind === "address" &&
          role.pointer_flow === flow &&
          role.path.length > 0,
      );
  if (address?.kind !== "address")
    throw new Error("Missing original pointer-store path");
  const stores = current.query.index.value_stores!.get(flow.write_point_id)!;
  expect(
    stores.some((store) =>
      store.writes.some(
        (write) =>
          write.write_ref === flow.write_ref &&
          address.path[0] === write.source,
      ),
    ),
  ).toBe(true);
  expect(address.selection).toBe(selection);
  expect(selection.reads[0]!.cpu_address).toBe(0xc201);
  const later = current.clues.state_changes.find(
    (effect) => effect.point.mnemonic === "STX",
  )!;
  expect(later.writes[0]!.address).toBe(0x10);
  expect(later.writes[0]!.value).toBe(1);
  expect(flow.write_point_id).not.toBe(later.point.id);
  expect(
    projected.cards
      .flatMap((card) => card.roles)
      .some((role) => role.kind === "condition"),
  ).toBe(false);
  refs(sample, address.source_refs);
  current.immutable();
});
