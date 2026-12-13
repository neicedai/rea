import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";
import { parseEvidence, type Evidence } from "../../../src/domain/evidence.js";
import {
  cartridgeGameplayReportSchema,
  type CartridgeGameplayReport,
} from "../../../src/domain/gameplay/cartridgeGameplay.js";
import { GameplayCausalIndex } from "../../../src/domain/gameplay/gameplayCausalSlice.js";
import { nesCodeDiscoveryReportSchema } from "../../../src/domain/nesCodeDiscovery.js";
import {
  gameplayEffectId,
  gameplayRuleId,
} from "../../../src/domain/gameplay/gameplayMechanicGraph.js";
import type { GameplayEffectControl } from "../../../src/domain/gameplay/gameplayEffectControl.js";
import {
  gameplayEffectControlGame,
  nesGameplayEffectControlCartridge,
  snesGameplayEffectControlCartridge,
  type GameplayEffectControlCartridge,
} from "../../fixtures/cartridgeGameplayEffectControlCartridges.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest, type TestCli } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
  invokeMcpEvidence,
} from "../../support/cliMcpDelivery.js";
import { assertSourceReferences } from "../../support/cartridgeGameplayDraftAssertions.js";
import { stateUpdateChainStatement } from "../../support/cartridgeGameplayChainAssertions.js";

type Rule = CartridgeGameplayReport["conditional_rules"][number];
type Draft = CartridgeGameplayReport["game_drafts"][number];
type Summary = Draft["rule_summaries"][number];

function actionBlock(draft: Draft, summary: Summary) {
  const position = draft.rule_summaries.indexOf(summary),
    heading = `线索 · 见关联视图 ${position + 1} /`,
    start = draft.draft_text.indexOf(heading),
    end = draft.draft_text.indexOf("\n输入来源：", start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  const text = draft.draft_text.slice(start, end),
    action = text.indexOf("候选动作摘要\n");
  return action < 0 ? null : text.slice(action);
}

function actionEvent(block: string, point: string) {
  const marker = `原更新候选 ${point}：`,
    start = block.indexOf(marker);
  expect(start).toBeGreaterThanOrEqual(0);
  const ends = [
    block.indexOf("\n原更新候选 ", start + marker.length),
    block.indexOf("\n同视图判断：", start + marker.length),
    block.length,
  ].filter((position) => position > start);
  return block.slice(start, Math.min(...ends));
}

function assertActionEvent(
  context: {
    report: CartridgeGameplayReport;
    summary: Summary;
    fixture: GameplayEffectControlCartridge;
  },
  text: string,
  effect: CartridgeGameplayReport["state_changes"][number],
) {
  const { report, summary, fixture } = context,
    event = actionEvent(text, effect.point.id),
    refs = new Set(
      summary.inputs_and_guards
        .filter(
          (part) => part.effect_control?.effect_point_id === effect.point.id,
        )
        .map((part) => part.effect_control!.guard_edge_ref),
    ),
    guards = new Set(
      report.conditional_rules
        .filter((rule) => refs.has(rule.edge_ref))
        .map((rule) => rule.branch.id),
    );
  if (refs.size === 0) expect(event).toContain("局部条件：未知");
  else expect(event).toContain("各自保留，不表示同时必要或保证执行");
  for (const rule of report.conditional_rules) {
    if (guards.has(rule.branch.id))
      expect(event).toContain(`${rule.branch.id}：`);
    else expect(event).not.toContain(`${rule.branch.id}：`);
  }
  if (
    fixture.kind === "nes-discovery" ||
    (fixture.kind === "sfc-rejoin-clones" && effect.operation === "increment")
  ) {
    expect(event).toContain("8 位递增");
    expect(event).toContain("未知 → 未知");
    expect(event).not.toContain("$00 → $01");
  }
}

function assertActionViews(
  report: CartridgeGameplayReport,
  fixture: GameplayEffectControlCartridge,
) {
  const effects = new Map(
    report.state_changes.map((effect) => [
      gameplayEffectId(effect.point.id),
      effect,
    ]),
  );
  for (const draft of report.game_drafts)
    for (const summary of draft.rule_summaries) {
      const ids = new Set(
          summary.state_changes.flatMap((part) => part.mechanic_node_ids),
        ),
        owned = [...ids].flatMap((id) =>
          effects.has(id) ? [effects.get(id)!] : [],
        ),
        block = actionBlock(draft, summary);
      if (owned.length === 0) {
        expect(block).toBeNull();
        continue;
      }
      expect(block).not.toBeNull();
      const text = block!,
        displayed = [...text.matchAll(/^原更新候选 ([^\n：]+)：/gmu)].map(
          (match) => match[1],
        );
      expect(displayed).toEqual(owned.map((effect) => effect.point.id));
      expect(new Set(displayed).size).toBe(displayed.length);
      expect(text).toContain("同视图判断：");
      expect(text).toContain("尚未逐项确认哪次更新决定该判断");
      for (const effect of owned)
        assertActionEvent({ report, summary, fixture }, text, effect);
      if (
        fixture.kind === "sfc-game-mode" &&
        summary.relation === "state-update-chain"
      ) {
        const update = owned.find(
            (effect) => effect.operation === "increment",
          )!,
          increment = actionEvent(text, update.point.id),
          seed = owned.find(
            (effect) => effect.point.address === fixture.addresses.seed,
          )!;
        expect(increment).toContain("8 位递增");
        expect(increment).toContain("$01 → $02");
        expect(increment).toContain("CallerAction");
        expect(increment).toContain("CallerMode");
        expect(actionEvent(text, seed.point.id)).toContain("局部条件：未知");
        expect(text).not.toContain("CallerJoined");
        expect(text).toContain("等于 2");
        expect(text).toContain("调用者候选胜利（待验证）");
        expect(text).toContain("调用者候选进程推进（待验证）");
      }
    }
}

const identity = (packet: GameplayEffectControl) => ({
  guard_edge_ref: packet.guard_edge_ref,
  effect_point_id: packet.effect_point_id,
  qualification: packet.qualification,
});
function branch(report: CartridgeGameplayReport, address: number): Rule {
  const rule = report.conditional_rules.find(
    (rule) =>
      rule.branch.address === address &&
      rule.outcome === "branch-not-taken" &&
      rule.admission === "followed",
  );
  if (rule === undefined) throw new Error("Missing original followed guard");
  return rule;
}

function canonicalPackets(report: CartridgeGameplayReport, parent: Evidence) {
  const packets = report.guard_effect_controls ?? [];
  expect(packets.length).toBeGreaterThan(0);
  expect(
    report.mechanic_graph.links.filter(
      (link) => link.kind === "effect-control",
    ),
  ).toHaveLength(packets.length);
  for (const packet of packets) {
    const rule = report.conditional_rules.find(
        (rule) => rule.edge_ref === packet.guard_edge_ref,
      )!,
      opposite = report.conditional_rules.find(
        (rule) => rule.edge_ref === packet.opposite_edge_ref,
      )!,
      effect = report.state_changes.find(
        (effect) => effect.point.id === packet.effect_point_id,
      )!;
    expect(rule.branch.id).toBe(opposite.branch.id);
    expect(rule.outcome).not.toBe(opposite.outcome);
    expect(rule.condition.outcome_basis).toBe("source-condition");
    expect(packet.qualification).toBe("local-discovery-rom-outcome-gate");
    expect(packet.witness_point_ids.at(-1)).toBe(effect.point.id);
    expect(packet.witness_transfer_refs[0]).toBe(rule.edge_ref);
    expect(packet.region_point_ids).toContain(effect.point.id);
    expect(packet.boundary_point_ids).not.toContain(effect.point.id);
    assertSourceReferences(parent.normalized_result, packet.source_refs);
    expect(report.mechanic_graph.links).toContainEqual(
      expect.objectContaining({
        kind: "effect-control",
        from: gameplayRuleId(rule.edge_ref),
        to: gameplayEffectId(effect.point.id),
        at_point_id: effect.point.id,
        relation: packet.qualification,
        role: null,
        byte_position: null,
        mask: null,
        effect_control: identity(packet),
        source_refs: packet.source_refs,
      }),
    );
    expect(
      report.mechanic_graph.nodes.filter(
        (node) => node.id === gameplayEffectId(effect.point.id),
      ),
    ).toHaveLength(1);
  }
}

function comparisonMemorySources(
  report: CartridgeGameplayReport,
  parent: Evidence,
  fixture: GameplayEffectControlCartridge,
) {
  if (fixture.kind !== "sfc-game-mode") {
    expect(report.comparison_memory_sources).toBeUndefined();
    for (const draft of report.game_drafts)
      expect(draft.draft_text).not.toContain("比较输入来源：");
    for (const draft of report.game_drafts)
      expect(draft.draft_text).not.toContain("变量条件：");
    for (const draft of report.game_drafts)
      expect(draft.draft_text).not.toContain("条件代入：");
    return;
  }
  const comparison = report.value_provenance!.comparisons!.find(
      (record) =>
        report.points.find((point) => point.id === record.point_id)?.address ===
        fixture.addresses.compare,
    )!,
    update = report.state_changes.find(
      (effect) => effect.point.address === fixture.addresses.increment,
    )!,
    result = update.write_facts.find((fact) => fact.phase === "rmw-result")!,
    read = report.memory_accesses.find(
      (access) =>
        access.kind === "read" &&
        report.points.find((point) => point.id === access.point_id)?.address ===
          fixture.addresses.reload,
    )!;
  expect(report.comparison_memory_sources).toHaveLength(1);
  const source = report.comparison_memory_sources![0]!;
  expect(source).toMatchObject({
    comparison_id: comparison.id,
    role: "lhs",
    operand_byte_position: 0,
    operand_source: comparison.left[0],
    read_ref: read.source_ref,
    read_point_id: read.point_id,
    effect_point_id: update.point.id,
    write_ref: result.write_ref,
    write_byte_position: 0,
    qualification: "local-discovery-register-value",
    memory_qualification: "local-path-last-writer",
  });
  expect(source.value_path[0]).toEqual(comparison.left[0]);
  expect(report.value_provenance!.nodes).toContainEqual(
    expect.objectContaining({
      id: source.value_path.at(-1)!.node_id,
      kind: "read",
      read_ref: read.source_ref,
    }),
  );
  expect(comparison.right).not.toContainEqual(source.operand_source);
  expect(
    report.comparison_memory_sources!.some(
      (relation) => relation.effect_point_id !== update.point.id,
    ),
  ).toBe(false);
  assertSourceReferences(parent.normalized_result, source.source_refs);
  const draft = report.game_drafts[0]!,
    threshold = branch(report, fixture.addresses.threshold!),
    { summary } = stateUpdateChainStatement(draft, threshold.edge_ref),
    block = actionBlock(draft, summary)!,
    updated = actionEvent(block, update.point.id),
    evidenceLine = updated
      .split("\n")
      .find((line) => line.startsWith("比较输入来源："))!,
    seed = report.state_changes.find(
      (effect) => effect.point.address === fixture.addresses.seed,
    )!;
  expect(evidenceLine).toContain(
    `原 ${comparison.width_bits} 位 CMP（${comparison.point_id}）左侧输入字节 0`,
  );
  expect(evidenceLine).toContain(source.read_point_id);
  expect(evidenceLine).toContain("写入字节 0");
  expect(evidenceLine).toContain("这是结构性消费，不证明改写就会改变判断");
  expect(actionEvent(block, seed.point.id)).toContain("比较输入来源：未知");
  const lateSources = report.game_drafts[1]!.draft_text.split("\n").filter(
    (line) => line.startsWith("比较输入来源："),
  );
  expect(lateSources.length).toBeGreaterThan(0);
  expect(
    lateSources.every(
      (line) =>
        line ===
        "比较输入来源：未知；尚无该写入到本视图原比较输入的逐字节来源证书。",
    ),
  ).toBe(true);
  const variableConditions = block
    .split("\n")
    .filter((line) => line.startsWith("变量条件："));
  expect(variableConditions).toHaveLength(1);
  expect(variableConditions[0]).toContain("原读取 WRAM[$900] 的值");
  expect(variableConditions[0]).toContain("等于 2");
  expect(variableConditions[0]).toContain("变量用途与结果含义待验证");
  expect(variableConditions[0]).not.toMatch(
    /CallerCounter|CallerMode|CallerJoined/u,
  );
  expect(report.game_drafts[1]!.draft_text).not.toContain("变量条件：");
  const substitutions = updated
    .split("\n")
    .filter((line) => line.startsWith("条件代入："));
  expect(substitutions).toHaveLength(1);
  expect(substitutions[0]).toContain("原操作前对应字节代入不满足");
  expect(substitutions[0]).toContain("原结果字节代入满足");
  expect(substitutions[0]).toContain("按保留比较输入排列代入同一条件");
  expect(substitutions[0]).toContain("并非执行前后两次判断");
  expect(actionEvent(block, seed.point.id)).not.toContain("条件代入：");
  expect(report.game_drafts[1]!.draft_text).not.toContain("条件代入：");
}

function mainChain(
  report: CartridgeGameplayReport,
  fixture: GameplayEffectControlCartridge,
) {
  const outer = branch(report, fixture.addresses.outer!),
    inner = branch(report, fixture.addresses.inner!),
    threshold = branch(report, fixture.addresses.threshold!),
    update = report.state_changes.find(
      (effect) => effect.point.address === fixture.addresses.increment,
    )!;
  const gates = report.guard_effect_controls!.filter(
    (packet) => packet.effect_point_id === update.point.id,
  );
  expect(new Set(gates.map((packet) => packet.guard_edge_ref))).toEqual(
    new Set([outer.edge_ref, inner.edge_ref]),
  );
  expect(gates).toHaveLength(2);
  expect(outer.effects).toEqual([]);
  expect(outer.region.stop_reason).toBe("branch");
  expect(
    inner.effects
      .filter((effect) => effect.operation === "increment")
      .map((effect) => effect.point.id),
  ).toEqual([update.point.id]);
  for (const effect of report.state_changes.filter(
    (effect) => effect.point.address === fixture.addresses.joined,
  )) {
    expect(
      report.guard_effect_controls!.some(
        (gate) =>
          gate.effect_point_id === effect.point.id &&
          gate.guard_edge_ref === inner.edge_ref,
      ),
    ).toBe(false);
    expect(
      report.guard_effect_controls!.some(
        (gate) =>
          gate.effect_point_id === effect.point.id &&
          gate.guard_edge_ref === outer.edge_ref,
      ),
    ).toBe(true);
  }
  const slice = new GameplayCausalIndex(report).slice(
      threshold,
      new Set(report.points.map((point) => point.id)),
    ),
    updates = slice.changes.filter(
      (effect) => effect.operation === "increment",
    ),
    draft = report.game_drafts[0]!,
    { summary } = stateUpdateChainStatement(draft, threshold.edge_ref);
  expect(updates.map((effect) => effect.point.id)).toEqual([update.point.id]);
  expect(slice.has_update).toBe(true);
  expect(
    new Set(
      summary.inputs_and_guards
        .filter(
          (part) => part.effect_control?.effect_point_id === update.point.id,
        )
        .map((part) => part.effect_control!.guard_edge_ref),
    ),
  ).toEqual(new Set([outer.edge_ref, inner.edge_ref]));
  expect(
    summary.state_changes.every((part) => part.effect_control === undefined),
  ).toBe(true);
  for (const id of ["candidate-win", "candidate-progress"])
    expect(
      summary.candidate_results.some(
        (part) =>
          part.annotation_ids.includes(id) &&
          part.verification === "unverified-meaning",
      ),
    ).toBe(true);
  const flow = report.memory_flows.find(
    (flow) =>
      flow.write_point_id === update.point.id &&
      report.points.find((point) => point.id === flow.read_point_id)
        ?.address === fixture.addresses.reload,
  );
  expect(flow).toBeDefined();
  expect(flow!.write_ref).toBe(
    update.write_facts.find((fact) => fact.phase === "rmw-result")!.write_ref,
  );
  expect(threshold.condition.subjects).toContainEqual(
    expect.objectContaining({
      kind: "state-variable",
      space: "snes-wram",
      address: fixture.cells.counter,
      relation: "actual-read",
      access_ref: flow!.read_ref,
    }),
  );
  expect(threshold.condition.predicate).toMatchObject({
    kind: "comparison",
    width_bits: 8,
    operator: "eq",
    operand: { origin: "immediate", known_mask: 255, value: 2 },
  });
  expect(update.writes.map((write) => write.value)).toEqual([2]);
  return { outer, inner, update, gates };
}

function cloneBoundary(
  report: CartridgeGameplayReport,
  fixture: GameplayEffectControlCartridge,
) {
  const copies = report.state_changes.filter(
    (effect) => effect.point.address === fixture.addresses.joined,
  );
  expect(copies).toHaveLength(2);
  expect(copies[0]!.point.id).not.toBe(copies[1]!.point.id);
  expect(copies[0]!.point.file_offsets).toEqual(copies[1]!.point.file_offsets);
  for (const effect of copies) {
    expect(effect.operation).toBe("increment");
    expect(effect.writes.every((write) => write.value === null)).toBe(true);
    expect(
      report.guard_effect_controls!.some(
        (packet) => packet.effect_point_id === effect.point.id,
      ),
    ).toBe(false);
  }
  const armWrites = report.state_changes.filter(
    (effect) =>
      effect.point.address === fixture.addresses.leftWrite ||
      effect.point.address === fixture.addresses.rightWrite,
  );
  expect(armWrites.map((effect) => effect.writes[0]!.value).sort()).toEqual([
    1, 2,
  ]);
  expect(
    report.game_drafts[0]!.statements.filter(
      (statement) => statement.effect_control,
    ).every((statement) =>
      copies.every(
        (copy) => statement.effect_control!.effect_point_id !== copy.point.id,
      ),
    ),
  ).toBe(true);
}

function nesCodeBoundaries(
  report: CartridgeGameplayReport,
  parent: Evidence,
  fixture: GameplayEffectControlCartridge,
) {
  const raw = nesCodeDiscoveryReportSchema.parse(
    parent.normalized_result,
  ).code_discovery;
  if (raw.status !== "derived")
    throw new Error("Missing original NES discovery");
  const update = report.state_changes.find(
      (effect) => effect.point.address === fixture.addresses.increment,
    )!,
    gates = report.guard_effect_controls!.filter(
      (packet) => packet.effect_point_id === update.point.id,
    );
  expect(gates).toHaveLength(1);
  const gate = gates[0]!;
  expect(gate.boundary_point_ids).toEqual([]);
  expect(gate.boundary_transfer_refs).toHaveLength(2);
  for (const edgeRef of gate.boundary_transfer_refs) {
    const frontier = report.control_target_frontiers!.find(
      (frontier) => frontier.edge_ref === edgeRef,
    )!;
    expect(frontier).toMatchObject({
      model: "nes-2a03",
      qualification: "local-discovery-rom-code-target",
      cpu_address: fixture.addresses.outside,
    });
    expect(frontier.candidate_point_ids).toHaveLength(2);
    expect(gate.witness_transfer_refs).not.toContain(edgeRef);
    expect(gate.transfer_refs).toContain(edgeRef);
    expect(gate.region_point_ids).toContain(frontier.from_point_id);
    expect(report.game_drafts[0]!.coverage.unresolved_transfer_refs).toContain(
      edgeRef,
    );
    const edgeIndex = Number(edgeRef.split("/").at(-1));
    expect(raw.edges[edgeIndex]!.resolution).toBe("resolved");
    for (const id of frontier.candidate_point_ids) {
      expect(gate.witness_point_ids).not.toContain(id);
      expect(gate.region_point_ids).not.toContain(id);
      const point = report.points.find((point) => point.id === id)!;
      expect(point.address).toBe(frontier.cpu_address);
      expect(point.file_offsets).toEqual(frontier.file_offsets);
    }
    assertSourceReferences(parent.normalized_result, frontier.source_refs);
  }
  const opposite = report.conditional_rules.find(
    (rule) => rule.edge_ref === gate.opposite_edge_ref,
  )!;
  expect(opposite.effects).toEqual([]);
  expect(opposite.region.stop_reason).toBe("unresolved");
  expect(update.writes.map((write) => write.value)).toEqual([null, null]);
  expect(update.write_facts.map((fact) => fact.phase)).toEqual([
    "rmw-dummy",
    "rmw-result",
  ]);
  expect(
    report.input_candidates.every((input) => input.button_mapping === null),
  ).toBe(true);
}

function draftMeaning(
  report: CartridgeGameplayReport,
  original: CartridgeGameplayReport,
  parent: Evidence,
  fixture: GameplayEffectControlCartridge,
) {
  for (const key of [
    "points",
    "memory_accesses",
    "state_changes",
    "memory_flows",
    "value_provenance",
    "conditional_rules",
    "guard_continuations",
    "guard_effect_controls",
    "control_target_frontiers",
  ] as const)
    expect(report[key]).toEqual(original[key]);
  const draft = report.game_drafts[0]!,
    controls = draft.statements.filter((statement) => statement.effect_control);
  expect(controls.length).toBeGreaterThan(0);
  expect(
    controls.some(
      (statement) =>
        statement.basis === "static-derivation" &&
        statement.verification === "machine-evidence",
    ),
  ).toBe(true);
  expect(
    controls.some((statement) => statement.annotation_ids.includes("action")),
  ).toBe(true);
  for (const statement of controls) {
    if (statement.annotation_ids.length > 0) {
      expect(statement.basis).toBe("caller-interpretation");
      expect(statement.verification).toBe("unverified-meaning");
    }
    if (statement.text.startsWith("局部 ROM 门控")) {
      expect(statement.text).toContain("仍可能受后续条件限制，不保证执行");
      expect(statement.text).toContain("不确认游戏结果");
    }
  }
  if (fixture.kind === "sfc-game-mode") {
    const facts = mainChain(report, fixture);
    expect(
      controls.some(
        (statement) =>
          statement.effect_control!.guard_edge_ref === facts.inner.edge_ref &&
          statement.annotation_ids.includes("mode") &&
          statement.text.includes("CallerMode"),
      ),
    ).toBe(true);
    expect(
      controls.some(
        (statement) =>
          statement.effect_control!.effect_point_id === facts.update.point.id &&
          statement.annotation_ids.includes("counter"),
      ),
    ).toBe(true);
  } else if (fixture.kind === "sfc-rejoin-clones")
    cloneBoundary(report, fixture);
  else nesCodeBoundaries(report, parent, fixture);
  for (const current of report.game_drafts) {
    expect(current.whole_game_rules_complete).toBe(false);
    expect(current.meaning_verification).toBe("unverified");
    for (const statement of current.statements)
      assertSourceReferences(parent.normalized_result, statement.source_refs);
    for (const summary of current.rule_summaries)
      for (const part of summary.inputs_and_guards.filter(
        (part) => part.effect_control,
      ))
        for (const index of part.statement_indices)
          expect(current.statements[index]!.effect_control).toEqual(
            part.effect_control,
          );
  }
  const late = report.game_drafts[1]!;
  expect(late.statements.some((statement) => statement.effect_control)).toBe(
    false,
  );
  expect(late.draft_text).not.toMatch(
    /CallerAction|CallerMode|CallerCounter|局部 ROM 门控/u,
  );
  assertActionViews(report, fixture);
  comparisonMemorySources(report, parent, fixture);
}

async function runScenarios(
  cli: TestCli,
  fixtures: GameplayEffectControlCartridge[],
) {
  const workspace = await createTestTempDirectory("rea-effect-controls-"),
    client = await connectTestMcp("cartridge-effect-controls"),
    delivery = await createToolDelivery(client, cli, workspace);
  for (const fixture of fixtures) {
    const path = join(
        workspace,
        `${fixture.kind}.${fixture.platform === "nes" ? "nes" : "sfc"}`,
      ),
      digest = createHash("sha256").update(fixture.bytes).digest("hex");
    await writeFile(path, fixture.bytes);
    const parent = await delivery.invoke(
        fixture.platform === "nes" ? "discover-nes-code" : "discover-snes-code",
        { path, ...fixture.request },
      ),
      snapshot = JSON.stringify(parent);
    expect(
      createHash("sha256")
        .update(await readFile(path))
        .digest("hex"),
    ).toBe(digest);
    expect(parent.subject).toMatchObject({
      local_path: path,
      digest: { sha256: digest },
      format: fixture.platform,
    });
    const machine = await invokeMcpEvidence(
        client,
        "analyze_cartridge_gameplay",
        { source: parent },
      ),
      original = cartridgeGameplayReportSchema.parse(machine.normalized_result),
      game = gameplayEffectControlGame(original, fixture),
      latePoint = original.points.find(
        (point) =>
          point.address ===
          (fixture.addresses.threshold ?? fixture.addresses.outside),
      )!;
    canonicalPackets(original, parent);
    expect(
      original.game_drafts[0]!.statements.filter(
        (statement) => statement.effect_control,
      ).every((statement) => statement.basis === "static-derivation"),
    ).toBe(true);
    const late = {
        ...structuredClone(game),
        id: "late",
        entry_point_ids: [latePoint.id],
        controls: [],
        variables: [],
        outcomes: [],
      },
      games = [game, late],
      input = { source: parent, games },
      wire = delivery.contract("analyze_cartridge_gameplay"),
      file = join(workspace, `${fixture.kind}.json`);
    expect(wire.input(input), JSON.stringify(wire.input.errors)).toBe(true);
    await unlink(path);
    await writeFile(file, JSON.stringify(input));
    const run = await cli.run({
      arguments: ["analyze-cartridge-gameplay", file, "--json"],
    });
    expect(run.exitCode, run.stderr).toBe(0);
    expect(wire.output(run.json), JSON.stringify(wire.output.errors)).toBe(
      true,
    );
    const evidence = parseEvidence(run.json);
    assert.deepEqual(
      await invokeMcpEvidence(client, "analyze_cartridge_gameplay", input),
      evidence,
    );
    assert.deepEqual(
      await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
        source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
        games,
      }),
      evidence,
    );
    expect(evidence.subject).toEqual(parent.subject);
    expect(evidence.evidence_links).toEqual([parent.evidence_id]);
    expect(evidence.parameters.games).toEqual(games);
    expect(evidence.confidence).toBe("inferred");
    expect(JSON.stringify(parent)).toBe(snapshot);
    const report = cartridgeGameplayReportSchema.parse(
      evidence.normalized_result,
    );
    canonicalPackets(report, parent);
    draftMeaning(report, original, parent, fixture);
    const malformed = structuredClone(evidence);
    const changed = malformed.normalized_result as Record<string, unknown>;
    const packets = changed.guard_effect_controls as Array<
      Record<string, unknown>
    >;
    packets[0]!.qualification = "conditional-trace-path-order";
    expect(wire.output(malformed)).toBe(false);
  }
}

cliTest(
  "connects SFC input and RAM-mode gates to the same threshold chain without gating both-arm shared updates",
  ({ cli }) =>
    runScenarios(cli, [
      snesGameplayEffectControlCartridge("sfc-game-mode"),
      snesGameplayEffectControlCartridge("sfc-rejoin-clones"),
    ]),
);
cliTest(
  "retains a native NES whole-byte guard and unknown RMW facts through CLI/default SDK after ROM removal",
  ({ cli }) => runScenarios(cli, [nesGameplayEffectControlCartridge()]),
);
