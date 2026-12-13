import { expect, it } from "vitest";
import { machineGameplayEffects } from "../../../tests/support/cartridgeGameplayDraftAssertions.js";

import {
  snesGameplayGuardCallCartridge,
  snesGameplayGuardCallGame,
  type SnesGameplayGuardCallKind,
} from "../../../tests/fixtures/snesGameplayGuardCallCartridge.js";
import { createEvidence } from "../../domain/evidence.js";
import { cartridgeGameplayReportSchema } from "../../domain/gameplay/cartridgeGameplay.js";
import type { GameplayDraft } from "../../domain/gameplay/gameplayExplanation.js";
import { snesDraftCoverageFixture } from "../../domain/gameplay/gameplayDraftCoverage.fixture.js";
import { SNES_CARTRIDGE_PROVIDER } from "../InvestigationProviders.js";
import { analyzeCartridgeGameplayValidated } from "./CartridgeGameplayService.js";

async function source(kind: SnesGameplayGuardCallKind = "jsr", budget = 256) {
  const fixture = snesGameplayGuardCallCartridge(kind),
    { raw, source: projected } = await snesDraftCoverageFixture(
      fixture.bytes,
      fixture.roots,
      budget,
    ),
    artifact = raw.cartridge.artifact,
    parent = createEvidence(
      {
        path: artifact.path,
        sha256: artifact.sha256,
        format: "snes",
        architecture: "65816",
      },
      SNES_CARTRIDGE_PROVIDER,
      {
        operation: "discover_snes_code",
        parameters: {
          path: artifact.path,
          ...fixture.request,
          max_work_items: budget,
        },
        result: raw,
        confidence: "derived",
      },
    );
  if (raw.discovery.status !== "derived") throw new Error(raw.discovery.reason);
  return { fixture, raw, graph: raw.discovery, projected, parent };
}
type Scenario = Awaited<ReturnType<typeof source>>;
const point = (index: number) => `snes-state:${index}`;
function at(scenario: Scenario, address: number) {
  const state = scenario.graph.states.find(
    (item) => item.status === "decoded" && item.address === address,
  );
  if (state?.status !== "decoded")
    throw new Error(`Missing original guarded helper state ${address}`);
  return state;
}
function analyze(
  scenario: Scenario,
  game = snesGameplayGuardCallGame(scenario.raw, scenario.fixture),
) {
  const result = analyzeCartridgeGameplayValidated({
    source: scenario.parent,
    games: [game],
  });
  if (!result.ok) throw result.error;
  return {
    evidence: result.value,
    report: cartridgeGameplayReportSchema.parse(result.value.normalized_result),
  };
}
function resolve(raw: unknown, reference: string): unknown {
  return reference
    .slice(1)
    .split("/")
    .reduce<unknown>((parent, token) => {
      if (parent === null || typeof parent !== "object")
        throw new Error(`Invalid original SFC guarded-call proof ${reference}`);
      const value = Reflect.get(
        parent,
        token.replaceAll("~1", "/").replaceAll("~0", "~"),
      );
      expect(value, reference).not.toBeUndefined();
      return value;
    }, raw);
}
function canonical(draft: GameplayDraft, raw: unknown) {
  for (const statement of draft.statements) {
    for (const reference of statement.source_refs) resolve(raw, reference);
    if (
      statement.basis === "caller-interpretation" ||
      statement.basis === "hardware-layout-hypothesis"
    )
      expect(statement.verification).toBe("unverified-meaning");
  }
  for (const summary of draft.rule_summaries)
    for (const part of [
      summary.condition,
      ...summary.inputs_and_guards,
      ...summary.state_changes,
      ...summary.candidate_results,
    ])
      for (const index of part.statement_indices)
        expect(draft.statements[index]!.source_refs).toEqual(
          expect.arrayContaining(part.source_refs),
        );
  expect(draft.meaning_verification).toBe("unverified");
  expect(draft.whole_game_rules_complete).toBe(false);
  expect(
    draft.state_summaries.every((state) => state.semantic_role === null),
  ).toBe(true);
}
function contexts(scenario: Scenario) {
  return (scenario.projected.call_contexts ?? []).filter(
    (context) => context.qualification === "local-discovery-call-return",
  );
}
function assertContextProof(scenario: Scenario) {
  for (const context of contexts(scenario)) {
    expect(context).not.toHaveProperty("traversed_return_edge_ref");
    const call = scenario.projected.nodes.find(
      (node) => node.point.id === context.call_point_id,
    )!;
    expect(call.point.instruction_ref).toBe(context.call_ref);
    expect(context.call_edge_ref).not.toBe(context.call_ref);
    expect(resolve(scenario.raw, context.frame_ref)).toMatchObject({
      model: "physical-wram",
      kind: context.call_kind === "JSR" ? "rts" : "rtl",
    });
    expect(resolve(scenario.raw, context.call_edge_ref)).toMatchObject({
      kind: "call",
      admission: "followed",
    });
    for (const exit of context.returns) {
      expect(exit.stack_pairs.map((pair) => pair.byte_position)).toEqual(
        context.call_kind === "JSR" ? [0, 1] : [0, 1, 2],
      );
      const returned = scenario.projected.nodes.find(
        (node) => node.point.id === exit.return_point_id,
      )!;
      expect(returned.point.instruction_ref).toBe(exit.return_ref);
      expect(resolve(scenario.raw, exit.return_edge_ref)).toMatchObject({
        kind: "return",
        admission: "followed",
        target_address: exit.continuation_address,
      });
      for (const pair of exit.stack_pairs) {
        expect(resolve(scenario.raw, pair.write_ref)).toMatchObject({
          ram_offset: pair.address,
          source: { kind: "stack" },
        });
        expect(resolve(scenario.raw, pair.read_ref)).toMatchObject({
          source: "ram",
          ram_offset: pair.address,
        });
        expect(resolve(scenario.raw, pair.origin_ref)).toMatchObject({
          physical_address: pair.address,
        });
        expect(exit.source_refs).toEqual(
          expect.arrayContaining([
            pair.write_ref,
            pair.read_ref,
            pair.origin_ref,
          ]),
        );
      }
      expect(context.source_refs).toEqual(
        expect.arrayContaining(exit.source_refs),
      );
    }
    for (const reference of context.source_refs)
      resolve(scenario.raw, reference);
  }
}

it.each<SnesGameplayGuardCallKind>(["jsr", "jsl"])(
  "keeps the original input guard on a real %s helper update and links its exact state transition to the caller candidate",
  async (kind) => {
    const scenario = await source(kind),
      game = snesGameplayGuardCallGame(scenario.raw, scenario.fixture),
      original = JSON.stringify(scenario.parent),
      { report, evidence } = analyze(scenario, game),
      update = at(scenario, scenario.fixture.updates[0]!.address),
      branch = at(scenario, scenario.fixture.addresses.branch),
      guard = report.conditional_rules.find(
        (rule) =>
          rule.branch.id === point(branch.index) &&
          rule.outcome === "branch-not-taken",
      )!,
      summary = report.game_drafts[0]!.rule_summaries.find(
        (item) =>
          item.relation === "state-update-chain" &&
          item.condition_ref === game.outcomes[0]!.edge_ref,
      )!,
      packet = guard.region.call_contexts![0]!;
    expect(guard.effects.map((effect) => effect.point.id)).toEqual([
      point(update.index),
    ]);
    expect(guard.condition.subjects).toContainEqual(
      expect.objectContaining({
        kind: "input-read",
        access_ref: game.controls[0]!.access_ref,
        mask: 128,
      }),
    );
    expect(guard.region.stop_reason).toBe("branch");
    expect(packet.qualification).toBe("local-discovery-call-return");
    if (packet.qualification !== "local-discovery-call-return")
      throw new Error("Missing actual local discovery context");
    expect(packet.call_kind).toBe(kind === "jsr" ? "JSR" : "JSL");
    expect(packet.traversed_return_edge_ref).toBe(
      packet.returns[0]!.return_edge_ref,
    );
    expect(summary.qualification).toBe("local-path-last-writer");
    expect(
      summary.inputs_and_guards.map((part) => part.text).join(" "),
    ).toContain("CurrentAction");
    expect(summary.state_changes.map((part) => part.text).join(" ")).toContain(
      kind === "jsr"
        ? "实际操作前值 $02 → 写入值 $03"
        : "实际操作前值 $02 → 写入值 $01",
    );
    expect(summary.state_changes.map((part) => part.text).join(" ")).toContain(
      "CurrentUpdate",
    );
    const excerpt = summary.inputs_and_guards.find(
      (part) =>
        part.basis === "static-derivation" &&
        part.mechanic_node_ids.includes(`condition:${guard.edge_ref}`),
    )!;
    expect(excerpt.text).toContain("局部发现");
    expect(excerpt.text).not.toContain("调用关联仅限本次条件化追踪");
    expect(excerpt.source_refs).toEqual(
      expect.arrayContaining(packet.source_refs),
    );
    expect(summary.candidate_results).toContainEqual(
      expect.objectContaining({
        annotation_ids: ["candidate"],
        verification: "unverified-meaning",
      }),
    );
    expect(report.mechanic_graph.links).toContainEqual(
      expect.objectContaining({
        from: `condition:${guard.edge_ref}`,
        to: `effect:${point(update.index)}`,
        kind: "conditional-effect",
        source_refs: expect.arrayContaining(packet.source_refs),
      }),
    );
    expect(
      report.game_drafts[0]!.rule_summaries.filter(
        (item) => item.condition_ref !== game.outcomes[0]!.edge_ref,
      )
        .flatMap((item) => item.candidate_results)
        .some((part) => part.annotation_ids.includes("candidate")),
    ).toBe(false);
    assertContextProof(scenario);
    canonical(report.game_drafts[0]!, scenario.raw);
    expect(JSON.stringify(scenario.parent)).toBe(original);
    expect(evidence.evidence_links).toEqual([scenario.parent.evidence_id]);
  },
);

it("keeps nested INC then cross-bank DEC under one guard, with per-effect call-proof prefixes even when the final value equals the skipped-call path", async () => {
  const scenario = await source("nested"),
    game = snesGameplayGuardCallGame(scenario.raw, scenario.fixture),
    { report } = analyze(scenario, game),
    updates = scenario.fixture.updates.map((update) =>
      at(scenario, update.address),
    ),
    guard = report.conditional_rules.find(
      (rule) =>
        rule.branch.address === scenario.fixture.addresses.branch &&
        rule.outcome === "branch-not-taken",
    )!,
    packets = guard.region.call_contexts!,
    draft = report.game_drafts[0]!,
    summary = draft.rule_summaries.find(
      (item) =>
        item.relation === "state-update-chain" &&
        item.condition_ref === game.outcomes[0]!.edge_ref,
    )!;
  expect(
    guard.effects.map((effect) => [
      effect.point.id,
      effect.operation,
      effect.writes[0]!.value,
    ]),
  ).toEqual([
    [point(updates[0]!.index), "increment", 3],
    [point(updates[1]!.index), "decrement", 2],
  ]);
  expect(
    packets.map((packet) =>
      packet.qualification === "local-discovery-call-return"
        ? packet.call_kind
        : "NES",
    ),
  ).toEqual(["JSR", "JSL"]);
  for (const [index, effect] of guard.effects.entries()) {
    const link = report.mechanic_graph.links.find(
      (item) =>
        item.kind === "conditional-effect" &&
        item.from === `condition:${guard.edge_ref}` &&
        item.to === `effect:${effect.point.id}`,
    )!;
    expect(new Set(link.source_refs)).toEqual(
      new Set([
        guard.edge_ref,
        effect.point.analysis_ref,
        ...packets.slice(0, index + 1).flatMap((packet) => packet.source_refs),
      ]),
    );
  }
  expect(
    machineGameplayEffects(report, summary.state_changes).map(
      (part) => part.mechanic_node_ids,
    ),
  ).toEqual(
    [at(scenario, scenario.fixture.addresses.seed), ...updates].map((state) => [
      `effect:${point(state.index)}`,
    ]),
  );
  expect(
    summary.inputs_and_guards.map((part) => part.text).join(" "),
  ).toContain("CurrentAction");
  expect(summary.state_changes.map((part) => part.text).join(" ")).toMatch(
    /CurrentOuterRise.*CurrentInnerFall/u,
  );
  const reads = scenario.graph.states.filter(
    (state) =>
      state.status === "decoded" &&
      state.address === scenario.fixture.addresses.read,
  );
  expect(reads).toHaveLength(2);
  expect(
    reads.every(
      (state) => state.status === "decoded" && state.data_reads[0]?.value === 2,
    ),
  ).toBe(true);
  expect(new Set(reads.map((state) => state.index)).size).toBe(2);
  expect(summary.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  assertContextProof(scenario);
  canonical(draft, scenario.raw);
});

it("retains one multi-exit closure but stops the outer guard at the callee branch and keeps each inner update and returned threshold on its own path", async () => {
  const scenario = await source("multiple-returns"),
    { report } = analyze(scenario),
    packets = contexts(scenario),
    outer = report.conditional_rules.find(
      (rule) =>
        rule.branch.address === scenario.fixture.addresses.branch &&
        rule.outcome === "branch-not-taken",
    )!,
    updates = scenario.fixture.updates.map((update) =>
      at(scenario, update.address),
    );
  expect(packets).toHaveLength(1);
  expect(packets[0]!.returns).toHaveLength(2);
  expect(
    new Set(packets[0]!.returns.map((exit) => exit.continuation_point_id)).size,
  ).toBe(2);
  expect(outer.effects).toEqual([]);
  expect(outer.region.stop_reason).toBe("branch");
  expect(outer.region.call_contexts).toHaveLength(1);
  expect(outer.region.call_contexts![0]).not.toHaveProperty(
    "traversed_return_edge_ref",
  );
  for (const update of updates) {
    const inner = report.conditional_rules.find((rule) =>
      rule.effects.some((effect) => effect.point.id === point(update.index)),
    )!;
    expect(inner.branch.address).toBe(0x808045);
    expect(inner.effects.map((effect) => effect.point.id)).toEqual([
      point(update.index),
    ]);
    expect(inner.region.call_contexts ?? []).toEqual([]);
    expect(
      report.mechanic_graph.links.some(
        (link) =>
          link.kind === "conditional-effect" &&
          link.from === `condition:${outer.edge_ref}` &&
          link.to === `effect:${point(update.index)}`,
      ),
    ).toBe(false);
  }
  expect(
    report.memory_flows.filter(
      (flow) =>
        updates.some((update) => flow.write_point_id === point(update.index)) &&
        scenario.projected.nodes.find(
          (node) => node.point.id === flow.read_point_id,
        )?.point.address === scenario.fixture.addresses.read,
    ),
  ).toHaveLength(2);
  assertContextProof(scenario);
  canonical(report.game_drafts[0]!, scenario.raw);
});

it("does not grant guarded effects or a completed context after a same-value replacement of the actual saved return slot", async () => {
  const scenario = await source("same-value-return-overwrite"),
    { report } = analyze(scenario),
    guard = report.conditional_rules.find(
      (rule) =>
        rule.branch.address === scenario.fixture.addresses.branch &&
        rule.outcome === "branch-not-taken",
    )!,
    returned = scenario.graph.edges.find((edge) => edge.kind === "return")!,
    update = at(scenario, scenario.fixture.updates[0]!.address),
    returnState = scenario.graph.states[returned.from_state];
  expect(contexts(scenario)).toEqual([]);
  expect(returned).toMatchObject({
    target_address: scenario.fixture.addresses.read,
    frame_index: null,
    stack_reads: [],
  });
  if (returnState?.status !== "decoded")
    throw new Error("Missing same-value replacement return");
  expect(returnState.data_reads[0]).toMatchObject({
    source: "ram",
    ram_offset: 0x1fef,
    value: 14,
    write_index: 2,
  });
  expect(guard.effects).toEqual([]);
  expect(guard.region.call_contexts ?? []).toEqual([]);
  expect(report.state_changes).toContainEqual(
    expect.objectContaining({
      point: expect.objectContaining({ id: point(update.index) }),
      operation: "increment",
    }),
  );
  expect(
    report.game_drafts[0]!.rule_summaries.some(
      (summary) => summary.relation === "state-update-chain",
    ),
  ).toBe(false);
  canonical(report.game_drafts[0]!, scenario.raw);
});

it("never borrows an external frame when a guard starts in its callee, while retaining that guard's legitimate update-to-threshold memory chain", async () => {
  const scenario = await source("callee-guard"),
    game = snesGameplayGuardCallGame(scenario.raw, scenario.fixture),
    { report } = analyze(scenario, game),
    guard = report.conditional_rules.find(
      (rule) =>
        rule.branch.address === scenario.fixture.addresses.branch &&
        rule.outcome === "branch-not-taken",
    )!,
    update = at(scenario, scenario.fixture.updates[0]!.address),
    callerWrites = scenario.graph.states.filter(
      (state) =>
        state.status === "decoded" &&
        state.address === scenario.fixture.addresses.caller_after_return_write,
    ),
    summary = report.game_drafts[0]!.rule_summaries.find(
      (item) =>
        item.relation === "state-update-chain" &&
        item.condition_ref === game.outcomes[0]!.edge_ref,
    )!;
  expect(contexts(scenario)[0]!.returns).toHaveLength(2);
  expect(guard.effects.map((effect) => effect.point.id)).toEqual([
    point(update.index),
  ]);
  expect(guard.region.call_contexts ?? []).toEqual([]);
  expect(guard.region.stop_reason).toBe("control-transfer");
  for (const write of callerWrites)
    expect(guard.region.point_ids).not.toContain(point(write.index));
  expect(
    summary.inputs_and_guards.map((part) => part.text).join(" "),
  ).toContain("CurrentAction");
  expect(summary.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  canonical(report.game_drafts[0]!, scenario.raw);
});

it.each(["callee", "after-return"])(
  "keeps global call proof but excludes an outer input meaning from a %s draft scope",
  async (scope) => {
    const scenario = await source(),
      game = snesGameplayGuardCallGame(scenario.raw, scenario.fixture),
      update = at(scenario, scenario.fixture.updates[0]!.address),
      returned = scenario.graph.edges.find(
        (edge) => edge.kind === "return" && edge.frame_index === 0,
      )!;
    game.entry_point_ids = [
      point(scope === "callee" ? update.index : returned.to_state!),
    ];
    game.controls = [];
    game.variables =
      scope === "callee"
        ? game.variables.filter((variable) => variable.id !== "seed")
        : [];
    const { report } = analyze(scenario, game),
      draft = report.game_drafts[0]!;
    expect(contexts(scenario)).toHaveLength(1);
    expect(draft.draft_text).not.toMatch(/CurrentAction|CurrentSeed/u);
    expect(draft.scope_point_ids).not.toContain(
      point(at(scenario, scenario.fixture.addresses.branch).index),
    );
    if (scope === "callee") {
      const summary = draft.rule_summaries.find(
        (item) => item.relation === "state-update-chain",
      )!;
      expect(
        machineGameplayEffects(report, summary.state_changes).map(
          (part) => part.mechanic_node_ids,
        ),
      ).toEqual([[`effect:${point(update.index)}`]]);
      expect(
        summary.inputs_and_guards.some((part) =>
          part.annotation_ids.includes("action"),
        ),
      ).toBe(false);
    } else
      expect(
        draft.rule_summaries.some(
          (item) => item.relation === "state-update-chain",
        ),
      ).toBe(false);
    canonical(draft, scenario.raw);
  },
);

it.each([10, 12])(
  "keeps the executed helper update standalone at work budget %s without granting an incomplete guarded call region",
  async (budget) => {
    const scenario = await source("jsr", budget),
      result = analyzeCartridgeGameplayValidated({ source: scenario.parent });
    if (!result.ok) throw result.error;
    const report = cartridgeGameplayReportSchema.parse(
        result.value.normalized_result,
      ),
      update = at(scenario, scenario.fixture.updates[0]!.address),
      guard = report.conditional_rules.find(
        (rule) =>
          rule.branch.address === scenario.fixture.addresses.branch &&
          rule.outcome === "branch-not-taken",
      )!;
    expect(contexts(scenario)).toEqual([]);
    expect(guard.effects).toEqual([]);
    expect(guard.region.call_contexts ?? []).toEqual([]);
    expect(report.state_changes).toContainEqual(
      expect.objectContaining({
        point: expect.objectContaining({ id: point(update.index) }),
        operation: "increment",
      }),
    );
    expect(scenario.graph.states).toContainEqual(
      expect.objectContaining({
        status: "pending",
        address: budget === 10 ? 0x808043 : scenario.fixture.addresses.read,
      }),
    );
    expect(
      report.game_drafts[0]!.rule_summaries.some(
        (summary) => summary.relation === "state-update-chain",
      ),
    ).toBe(false);
  },
);
