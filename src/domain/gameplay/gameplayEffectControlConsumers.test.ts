import { beforeAll, expect, it } from "vitest";
import { gameplayEffectControlConsumerFixture } from "./gameplayEffectControlConsumers.fixture.js";
import {
  projectCartridgeGameplay,
  projectCartridgeGameplayClues,
} from "./cartridgeGameplayProjection.js";
import {
  gameplayDraftSchema,
  gameplayGameInputSchema,
  type GameplayGameInput,
} from "./gameplayExplanation.js";
import {
  gameplayDraftEffectControls,
  gameplayEffectControlInScope,
} from "./gameplayDraftEffectControls.js";
import { gameplayEffectControlsNativeFixture } from "./gameplayEffectControlsNative.fixture.js";
import { gameplayScopeIndex } from "./gameplayScope.js";
import { labelIndex } from "./gameplayDraftLabels.js";
import { gameplayEffectId, gameplayRuleId } from "./gameplayMechanicGraph.js";
import { finalizeGameplayRuleSummaries } from "./gameplayRuleSummaries.js";
import { gameplayRuleSummaryIdentity } from "./gameplayRuleSummaryIdentity.js";
import { gameplayEffectControlNarratives } from "./gameplayEffectControlNarrative.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";

let fixture: Awaited<ReturnType<typeof gameplayEffectControlConsumerFixture>>;
const evidence = `ev_${"b".repeat(64)}`;
beforeAll(async () => {
  fixture = await gameplayEffectControlConsumerFixture();
});

function selected() {
  const { clues } = fixture;
  const update = clues.state_changes.find(
    (effect) => effect.operation === "increment",
  )!;
  const outer = clues.conditional_rules.find(
    (rule) =>
      rule.branch.address === 0x808005 && rule.outcome === "branch-not-taken",
  )!;
  const inner = clues.conditional_rules.find(
    (rule) =>
      rule.branch.address === 0x80800c && rule.outcome === "branch-not-taken",
  )!;
  const packet = clues.guard_effect_controls!.find(
    (gate) =>
      gate.guard_edge_ref === outer.edge_ref &&
      gate.effect_point_id === update.point.id,
  )!;
  return { update, outer, inner, packet };
}
function query() {
  return {
    clues: fixture.clues,
    summaries: [],
    scope: new Set(fixture.source.nodes.map((node) => node.point.id)),
    accesses: new Map(
      fixture.clues.memory_accesses.map((access) => [
        access.source_ref,
        access,
      ]),
    ),
    labels: labelIndex(undefined, new Map()),
    game: undefined,
    outcome_supports: new Map(),
  };
}
function annotatedGame(): GameplayGameInput {
  const { outer, inner, update } = selected();
  const input = outer.condition.subjects.find(
    (subject) => subject.kind === "input-read",
  )!;
  if (input.kind !== "input-read")
    throw new Error("Expected actual controller source");
  const mode = inner.condition.subjects.find(
    (subject) => subject.kind === "state-variable",
  )!;
  return gameplayGameInputSchema.parse({
    id: "candidate",
    title: "Caller game",
    entry_point_ids: [fixture.source.nodes[0]!.point.id],
    objective: null,
    controls: [
      {
        id: "whole",
        access_ref: input.access_ref,
        mask: null,
        button: "Whole input",
        description: "Not the exact tested mask",
      },
      {
        id: "exact",
        access_ref: input.access_ref,
        mask: input.mask,
        button: "Candidate action",
        description: "Meaning still unknown",
      },
    ],
    variables: [
      {
        id: "mode",
        space: "snes-wram",
        address: 0x905,
        at_point_ids: [mode.at_point_id],
        label: "CallerMode",
        description: "Unverified mode",
      },
      {
        id: "counter",
        space: "snes-wram",
        address: 0x900,
        at_point_ids: [update.point.id],
        label: "CallerCounter",
        description: "Unverified counter",
      },
    ],
    outcomes: [
      {
        id: "progress",
        edge_ref: outer.edge_ref,
        kind: "progression",
        description: "Candidate progress",
      },
    ],
  });
}

it("connects input across a RAM mode decision without replacing original direct owners or propagating membership", () => {
  const snapshot = structuredClone(fixture.source),
    { outer, inner, update } = selected();
  const report = projectCartridgeGameplay(fixture.source, evidence),
    draft = gameplayDraftSchema.parse(report.game_drafts[0]);
  expect(outer.effects).toEqual([]);
  expect(inner.effects.map((effect) => effect.point.id)).toContain(
    update.point.id,
  );
  const outerView = draft.rule_summaries.find(
    (view) =>
      view.condition_ref === outer.edge_ref && view.relation === "condition",
  )!;
  const innerView = draft.rule_summaries.find(
    (view) =>
      view.condition_ref === inner.edge_ref && view.relation === "condition",
  )!;
  expect(outerView.state_changes).toEqual([]);
  expect(
    outerView.inputs_and_guards.some(
      (part) => part.effect_control?.effect_point_id === update.point.id,
    ),
  ).toBe(true);
  expect(
    innerView.inputs_and_guards.some(
      (part) => part.effect_control?.guard_edge_ref === outer.edge_ref,
    ),
  ).toBe(true);
  expect(
    innerView.inputs_and_guards.some(
      (part) => part.effect_control?.guard_edge_ref === inner.edge_ref,
    ),
  ).toBe(true);
  expect(
    outerView.inputs_and_guards.some(
      (part) => part.effect_control?.guard_edge_ref === inner.edge_ref,
    ),
  ).toBe(false);
  expect(
    draft.rule_summaries.filter(
      (view) => view.relation === "state-update-chain",
    ),
  ).toEqual([]);
  expect(fixture.source).toEqual(snapshot);
});

it("excludes both-arm inner stores from inner gates and retains one canonical effect graph node", () => {
  const report = projectCartridgeGameplay(fixture.source, evidence),
    { outer, inner, update } = selected();
  const stores = report.state_changes.filter((effect) =>
    effect.writes.some((write) => write.address === 0x901),
  );
  expect(stores.length).toBeGreaterThan(0);
  for (const store of stores) {
    expect(
      report.guard_effect_controls!.some(
        (gate) =>
          gate.guard_edge_ref === inner.edge_ref &&
          gate.effect_point_id === store.point.id,
      ),
    ).toBe(false);
    expect(
      report.guard_effect_controls!.some(
        (gate) =>
          gate.guard_edge_ref === outer.edge_ref &&
          gate.effect_point_id === store.point.id,
      ),
    ).toBe(true);
  }
  const links = report.mechanic_graph.links.filter(
    (link) => link.kind === "effect-control",
  );
  expect(links).toHaveLength(report.guard_effect_controls!.length);
  expect(links).toContainEqual(
    expect.objectContaining({
      from: gameplayRuleId(outer.edge_ref),
      to: gameplayEffectId(update.point.id),
      at_point_id: update.point.id,
      relation: "local-discovery-rom-outcome-gate",
      role: null,
      byte_position: null,
      mask: null,
      effect_control: {
        guard_edge_ref: outer.edge_ref,
        effect_point_id: update.point.id,
        qualification: "local-discovery-rom-outcome-gate",
      },
    }),
  );
  expect(
    report.mechanic_graph.nodes.filter(
      (node) => node.id === gameplayEffectId(update.point.id),
    ),
  ).toHaveLength(1);
});

it("creates missing plain condition views with independent canonical support and candidate-only excerpts", () => {
  const { packet, outer } = selected(),
    input = query();
  const result = gameplayDraftEffectControls({
    ...input,
    clues: { ...input.clues, guard_effect_controls: [packet] },
  });
  expect(result.summaries).toHaveLength(1);
  const owner = result.summaries[0]!;
  expect(owner.condition_ref).toBe(outer.edge_ref);
  expect(owner.effect_controls![0]).toBe(packet);
  expect(owner.state_changes).toEqual([]);
  expect(owner.condition.effect_control).toBeUndefined();
  expect(owner.input_uses.map((use) => use.mask)).toContain(0x80);
  expect(owner.input_uses).toHaveLength(1);
  for (const use of owner.input_uses) {
    expect(use.source_refs).toContain(outer.edge_ref);
    expect(use.source_refs).not.toContain(packet.opposite_edge_ref);
    expect(use.mechanic_node_ids).not.toContain(
      gameplayEffectId(packet.effect_point_id),
    );
    for (const write of selected().update.writes)
      expect(use.source_refs).not.toContain(write.source_ref);
  }
  const final = finalizeGameplayRuleSummaries(
    result.summaries,
    result.statements,
  );
  for (const part of final[0]!.inputs_and_guards) {
    expect(part.statement_indices).toHaveLength(1);
    expect(
      result.statements[part.statement_indices[0]!]!.effect_control,
    ).toEqual(part.effect_control);
  }
  const originalUses = owner.input_uses;
  const next = gameplayDraftEffectControls({
    ...input,
    summaries: [owner],
    clues: { ...input.clues, guard_effect_controls: [packet] },
  });
  expect(next.summaries[0]!.input_uses).toBe(originalUses);
});

it("requires scoped event boundaries or an exact admitted code-only boundary without adding candidate states", async () => {
  const { packet, outer } = selected(),
    input = query();
  for (const missing of new Set([
    outer.branch.id,
    packet.effect_point_id,
    ...packet.region_point_ids,
    ...packet.boundary_point_ids,
    ...packet.witness_point_ids,
  ])) {
    const scope = new Set(input.scope);
    scope.delete(missing);
    const result = gameplayDraftEffectControls({
      ...input,
      scope,
      clues: { ...input.clues, guard_effect_controls: [packet] },
    });
    expect(result.statements, missing).toEqual([]);
    expect(result.summaries, missing).toEqual([]);
  }
  const native = await gameplayEffectControlsNativeFixture(
    "nes",
    "nes-frontier",
  );
  const frontiers = new Map(
    (native.clues.control_target_frontiers ?? []).map((certificate) => [
      certificate.edge_ref,
      certificate,
    ]),
  );
  const codePacket = native.clues.guard_effect_controls!.find(
    (gate) => gate.boundary_transfer_refs.length > 0,
  )!;
  expect(codePacket).toBeDefined();
  const entry = native.source.entries.find(
    (candidate) => candidate.point_id !== null,
  )!.point_id!;
  const game = gameplayGameInputSchema.parse({
    id: "scope",
    title: "Code-only scope",
    entry_point_ids: [entry],
    controls: [],
    variables: [],
    outcomes: [],
    objective: null,
  });
  const draft = projectCartridgeGameplay(native.source, evidence, [game])
    .game_drafts[0]!;
  expect(draft.scope_point_ids).toEqual([
    ...gameplayScopeIndex(native.source)(game.entry_point_ids),
  ]);
  const scope = new Set(draft.scope_point_ids);
  expect(gameplayEffectControlInScope(codePacket, scope, frontiers)).toBe(true);
  expect(gameplayEffectControlInScope(codePacket, scope)).toBe(false);
  const reference = codePacket.boundary_transfer_refs[0]!,
    certificate = frontiers.get(reference)!;
  const missing = new Map(frontiers);
  missing.delete(reference);
  expect(gameplayEffectControlInScope(codePacket, scope, missing)).toBe(false);
  const outside = new Set(scope);
  outside.delete(certificate.from_point_id);
  expect(gameplayEffectControlInScope(codePacket, outside, frontiers)).toBe(
    false,
  );
  const noProof = {
    ...codePacket,
    source_refs: codePacket.source_refs.filter(
      (ref) => ref !== certificate.source_refs.find((ref) => ref !== reference),
    ),
  };
  expect(gameplayEffectControlInScope(noProof, scope, frontiers)).toBe(false);
  expect(
    draft.statements.some(
      (statement) =>
        statement.effect_control?.effect_point_id ===
          codePacket.effect_point_id &&
        statement.effect_control.guard_edge_ref === codePacket.guard_edge_ref,
    ),
  ).toBe(true);
  expect(
    draft.draft_text.slice(0, draft.draft_text.indexOf("玩法规则速览")),
  ).toContain("局部 ROM 门控");
});

it("preserves possible unclassified write knowledge without creating an actual-update card", () => {
  const input = query(),
    { update, outer, packet } = selected();
  // A normalized boundary variant; this does not claim native INC writes are uncertain.
  const { flags_after: _nativeFlags, ...withoutFlags } = update;
  const effect = {
    ...withoutFlags,
    write_facts: update.write_facts.map((fact) => ({
      ...fact,
      certainty: "possible" as const,
      phase: "unclassified" as const,
    })),
  };
  const result = gameplayDraftEffectControls({
    ...input,
    clues: {
      ...input.clues,
      state_changes: [effect],
      guard_effect_controls: [packet],
    },
  });
  expect(result.summaries[0]!.state_changes).toEqual([]);
  const candidate = result.statements.find((statement) =>
    statement.text.startsWith("原更新候选指令记录"),
  )!;
  expect(candidate.text).toContain("可能写入");
  expect(candidate.text).toContain("物理写入阶段未分类");
  expect(candidate.text).toContain("未知");
  expect(candidate.effect_control?.guard_edge_ref).toBe(outer.edge_ref);
  expect(
    effect.write_facts.every((fact) => fact.certainty === "possible"),
  ).toBe(true);
});

it("keeps exact input masks, read/write point labels and caller outcomes unverified", () => {
  const report = projectCartridgeGameplay(fixture.source, evidence, [
    annotatedGame(),
  ]);
  const draft = gameplayDraftSchema.parse(report.game_drafts[0]),
    { outer, update } = selected();
  const control = draft.statements.filter(
    (statement) => statement.effect_control?.guard_edge_ref === outer.edge_ref,
  );
  expect(
    control.some((statement) => statement.annotation_ids.includes("exact")),
  ).toBe(true);
  expect(
    control.some((statement) => statement.annotation_ids.includes("whole")),
  ).toBe(false);
  expect(
    control.some((statement) => statement.annotation_ids.includes("counter")),
  ).toBe(true);
  expect(
    control
      .filter((statement) => statement.annotation_ids.length > 0)
      .every((statement) => statement.verification === "unverified-meaning"),
  ).toBe(true);
  const tasks = draft.verification_tasks.filter(
    (task) => task.target.type === "control-meaning",
  );
  expect(
    tasks.find(
      (task) =>
        task.target.type === "control-meaning" &&
        task.target.annotation_id === "whole",
    )!.rule_summary_indices,
  ).toEqual([]);
  expect(
    tasks.find(
      (task) =>
        task.target.type === "control-meaning" &&
        task.target.annotation_id === "exact",
    )!.rule_summary_indices.length,
  ).toBeGreaterThan(0);
  const guide = draft.draft_text.slice(
    0,
    draft.draft_text.indexOf("玩法规则速览"),
  );
  for (const text of [
    "局部 ROM 门控",
    "仍可能受后续条件限制",
    "不保证执行",
    "Candidate progress",
    "CallerCounter",
    update.point.id,
  ])
    expect(guide).toContain(text);
  expect(draft.meaning_verification).toBe("unverified");
});

it("rejects broad or historical support in place of an exact outcome-gate identity", () => {
  const { packet, outer, update } = selected(),
    input = query();
  const statement = gameplayEffectControlNarratives({
    packet,
    guard: outer,
    effect: update,
    ...input,
  }).controls[0]!;
  const context = {
    basis: statement.basis,
    verification: statement.verification,
    source_refs: statement.source_refs,
  };
  const { effect_control: _gate, ...ungated } = statement;
  expect(() =>
    gameplayRuleSummaryIdentity(
      { effect_control: statement.effect_control },
      ungated,
      context,
    ),
  ).toThrow(/exact|canonical/u);
  expect(() => gameplayRuleSummaryIdentity({}, statement, context)).toThrow(
    /exact|canonical/u,
  );
  expect(() =>
    gameplayRuleSummaryIdentity(
      {
        effect_control: {
          ...statement.effect_control!,
          effect_point_id: "different-original-point",
        },
      },
      statement,
      context,
    ),
  ).toThrow(/exact|canonical/u);
  const draft = structuredClone(
    projectCartridgeGameplay(fixture.source, evidence).game_drafts[0]!,
  );
  const part = draft.rule_summaries
    .flatMap((view) => view.inputs_and_guards)
    .find((part) => part.effect_control !== undefined)!;
  const original = part.statement_indices[0]!;
  part.statement_indices = [
    draft.statements.findIndex(
      (statement) =>
        statement.effect_control === undefined &&
        statement.mechanic_node_ids.includes(gameplayRuleId(outer.edge_ref)),
    ),
  ];
  expect(part.statement_indices[0]).toBeGreaterThanOrEqual(0);
  expect(gameplayDraftSchema.safeParse(draft).success).toBe(false);
  part.statement_indices = [original];
  delete part.effect_control;
  expect(gameplayDraftSchema.safeParse(draft).success).toBe(false);
});

it("retains history as separately typed path order rather than a necessary effect condition", () => {
  const report = projectCartridgeGameplay(fixture.source, evidence),
    draft = report.game_drafts[0]!;
  expect(report.guard_continuations?.length).toBeGreaterThan(0);
  const history = draft.statements.filter(
    (statement) => statement.guard_path !== undefined,
  );
  expect(history.length).toBeGreaterThan(0);
  expect(
    history.every((statement) => statement.effect_control === undefined),
  ).toBe(true);
  expect(
    draft.statements
      .filter((statement) => statement.effect_control !== undefined)
      .every((statement) => statement.guard_path === undefined),
  ).toBe(true);
});

it("honors allocation refusal before attachment and leaves retained raw facts intact", () => {
  const snapshot = structuredClone(fixture.source),
    input = query(),
    stopped = new Error("gate allocation refused");
  expect(() =>
    gameplayDraftEffectControls({
      ...input,
      labels: labelIndex(undefined, new Map(), {
        reserve(_bytes, phase) {
          if (phase === "draft-effect-controls") throw stopped;
        },
      }),
    }),
  ).toThrow(stopped);
  expect(fixture.source).toEqual(snapshot);
  expect(input.summaries).toEqual([]);
});

it("keeps the local gate but drops an earlier out-of-scope input and its caller label", () => {
  const input = query(),
    { packet, outer } = selected();
  const subject = outer.condition.subjects.find(
    (value) => value.kind === "input-read",
  )!;
  if (subject.kind !== "input-read") throw new Error("Expected actual read");
  const read = input.accesses.get(subject.access_ref)!;
  expect(packet.region_point_ids).not.toContain(read.point_id);
  const scope = new Set(input.scope);
  scope.delete(read.point_id);
  const result = gameplayDraftEffectControls({
    ...input,
    scope,
    labels: labelIndex(annotatedGame(), new Map()),
    clues: { ...input.clues, guard_effect_controls: [packet] },
  });
  expect(result.summaries[0]!.effect_controls).toHaveLength(1);
  expect(result.summaries[0]!.input_uses).toEqual([]);
  expect(
    result.statements.some((statement) =>
      statement.annotation_ids.includes("exact"),
    ),
  ).toBe(false);
  expect(outer.condition.subjects).toContain(subject);
});

it("retains incomplete CPU-mode forks as unknown instead of presenting a proved gate", async () => {
  const native = await snesStateChangeFixture([
    0xad, 0x18, 0x42, 0x29, 0x80, 0xf0, 0x0a, 0xfb, 0xc2, 0x20, 0xe2, 0x20,
    0xee, 0x00, 0x09, 0x80, 0x01, 0xea, 0xea, 0xdb,
  ]);
  expect(
    projectCartridgeGameplayClues(native.source).guard_effect_controls,
  ).toBeUndefined();
});

it("retains an exclusive arm that uses a decoded unconditional BRA to the shared frontier", async () => {
  const native = await snesStateChangeFixture([
    0xad, 0x18, 0x42, 0x29, 0x80, 0xf0, 0x05, 0xee, 0x00, 0x09, 0x80, 0x01,
    0xea, 0x80, 0xfe,
  ]);
  const report = projectCartridgeGameplay(native.source, evidence);
  const update = report.state_changes.find(
    (effect) => effect.operation === "increment",
  )!;
  const interior = native.source.nodes.find(
    (node) => node.point.address === 0x80800a,
  )!;
  expect(
    native.source.transfers.find((edge) => edge.from === interior.point.id)
      ?.kind,
  ).toBe("jump");
  expect(
    report.guard_effect_controls!.some(
      (gate) => gate.effect_point_id === update.point.id,
    ),
  ).toBe(true);
  expect(
    report.game_drafts[0]!.statements.some(
      (statement) =>
        statement.effect_control?.effect_point_id === update.point.id,
    ),
  ).toBe(true);
});
