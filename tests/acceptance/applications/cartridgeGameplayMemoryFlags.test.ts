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
import {
  gameplayEffectId,
  gameplayRuleId,
} from "../../../src/domain/gameplay/gameplayMechanicGraph.js";
import {
  gameplayMemoryFlagGame,
  nesGameplayMemoryFlagCartridge,
  snesGameplayMemoryFlagCartridge,
  type GameplayMemoryFlagCartridge,
} from "../../fixtures/cartridgeGameplayMemoryFlagCartridges.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest, type TestCli } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
  invokeMcpEvidence,
} from "../../support/cliMcpDelivery.js";
import { assertSourceReferences } from "../../support/cartridgeGameplayDraftAssertions.js";
import { stateUpdateChainStatement } from "../../support/cartridgeGameplayChainAssertions.js";
type Context = {
  cli: TestCli;
  client: Awaited<ReturnType<typeof connectTestMcp>>;
  delivery: Awaited<ReturnType<typeof createToolDelivery>>;
  workspace: string;
};
function assertBindings(
  report: CartridgeGameplayReport,
  fixture: GameplayMemoryFlagCartridge,
  parent: Evidence,
) {
  const at = (key: string) =>
      report.points.find((p) => p.address === fixture.addresses[key])!,
    rule = report.conditional_rules.find(
      (r) => r.branch.id === at("threshold").id && r.admission === "followed",
    )!,
    root = rule.condition.memory_result!,
    change = report.state_changes.find((c) => c.point.id === at("update").id)!,
    flag = fixture.kind === "zero" ? "z" : fixture.kind === "carry" ? "c" : "n";
  expect(rule.condition).toMatchObject({ flag, value: true, subjects: [] });
  expect(rule.condition.producer_refs).toContain(change.point.instruction_ref);
  expect(rule.condition.predicate).toEqual(
    fixture.kind === "zero"
      ? {
          kind: "zero-test",
          width_bits: 8,
          operation_width_bits: 8,
          expression: "result",
          mask: null,
          equals_zero: true,
        }
      : fixture.kind === "carry"
        ? { kind: "shift-carry", operator: "ASL", width_bits: 8, is_set: true }
        : {
            kind: "bit-test",
            width_bits: 16,
            expression: "result",
            bit_index: 15,
            is_set: true,
          },
  );
  expect(root).toMatchObject({
    effect_point_id: change.point.id,
    qualification:
      fixture.platform === "nes"
        ? "conditional-trace-memory-result"
        : "local-discovery-memory-result",
  });
  const results = change.write_facts
    .filter((f) => f.phase === "rmw-result")
    .sort((a, b) => a.byte_position! - b.byte_position!);
  expect(root.result_write_refs).toEqual(results.map((f) => f.write_ref));
  expect(root.result_write_refs).toHaveLength(fixture.word ? 2 : 1);
  expect(change.flags_after).toMatchObject({ [flag]: { value: true } });
  expect(Object.keys(change.flags_after!).sort()).toEqual(
    fixture.kind === "carry" ? ["c", "n", "z"] : ["n", "z"],
  );
  if (fixture.platform === "nes") {
    expect(change.write_facts.map((f) => f.phase)).toEqual([
      "rmw-dummy",
      "rmw-result",
    ]);
    expect(root.result_write_refs).not.toContain(
      change.write_facts[0]!.write_ref,
    );
  }
  if (fixture.word)
    expect(change.write_facts.map((f) => f.byte_position)).toEqual([1, 0]);
  expect(
    report.value_provenance?.conditions?.some(
      (c) => c.point_id === rule.branch.id,
    ) ?? false,
  ).toBe(false);
  expect(report.mechanic_graph.links).toContainEqual(
    expect.objectContaining({
      kind: "memory-result-condition",
      from: gameplayEffectId(change.point.id),
      to: gameplayRuleId(rule.edge_ref),
      flag,
      byte_position: null,
      mask: null,
    }),
  );
  for (const c of report.state_changes)
    for (const fact of Object.values(c.flags_after ?? {}))
      assertSourceReferences(parent.normalized_result, [fact.source_ref]);
  for (const r of report.conditional_rules) {
    assertSourceReferences(parent.normalized_result, r.condition.producer_refs);
    assertSourceReferences(
      parent.normalized_result,
      r.condition.predicate_refs,
    );
    if (r.condition.memory_result !== undefined)
      assertSourceReferences(parent.normalized_result, [
        ...r.condition.memory_result.source_refs,
        ...r.condition.memory_result.result_write_refs,
      ]);
  }
  return { at, rule, change };
}
function assertLiteralZeroWrites(
  report: CartridgeGameplayReport,
  parent: Evidence,
  fixture: GameplayMemoryFlagCartridge,
) {
  const value = report.value_provenance,
    zero = value?.stores.filter((store) => "source_kind" in store) ?? [];
  if (fixture.platform === "nes") {
    expect(zero).toEqual([]);
    return;
  }
  expect(zero).toHaveLength(1);
  const store = zero[0]!,
    effect = report.state_changes.find(
      (item) => item.point.id === store.point_id,
    )!,
    native = snesCodeDiscoveryReportSchema.parse(
      parent.normalized_result,
    ).discovery,
    width = fixture.word ? 16 : 8;
  if (native.status !== "derived")
    throw new Error("Missing original zero writes");
  expect(store).toMatchObject({ source_kind: "literal-zero" });
  expect(store).not.toHaveProperty("register");
  expect(effect.point.address).toBe(fixture.addresses.later);
  expect(effect.point.mnemonic).toBe("STZ");
  expect(effect.operation).toBe("store");
  expect(effect.width_bits).toBe(width);
  expect(effect.flags_after).toBeUndefined();
  expect(store.writes.map((write) => write.byte_position)).toEqual(
    width === 16 ? [0, 1] : [0],
  );
  expect(new Set(store.writes.map((write) => write.source.node_id)).size).toBe(
    store.writes.length,
  );
  for (const binding of store.writes) {
    const node = value!.nodes.find(
        (item) => item.id === binding.source.node_id,
      )!,
      write = effect.writes.find(
        (item) => item.source_ref === binding.write_ref,
      )!,
      raw = native.ram_writes.find(
        (_, index) => `/discovery/ram_writes/${index}` === binding.write_ref,
      );
    expect(binding.source.byte_position).toBe(0);
    expect(node).toMatchObject({
      kind: "constant",
      width_bits: 8,
      value: 0,
      point_id: store.point_id,
    });
    expect(node.source_refs).toContain(`${binding.write_ref}/source`);
    expect(store.source_refs).toContain(binding.write_ref);
    expect(store.source_refs).toContain(`${binding.write_ref}/source`);
    expect(write).toMatchObject({
      kind: "write",
      purpose: "data",
      point_id: store.point_id,
      address: fixture.counter + binding.byte_position,
    });
    expect(effect.write_facts).toContainEqual(
      expect.objectContaining({
        write_ref: binding.write_ref,
        byte_position: binding.byte_position,
        phase: "store",
        certainty: "definite",
      }),
    );
    expect(raw).toMatchObject({
      source: { kind: "zero" },
      definite: true,
      byte_index: binding.byte_position,
    });
    expect(effect.point.instruction_ref).toBe(
      `/discovery/states/${raw!.state_index}/instruction`,
    );
    assertSourceReferences(parent.normalized_result, node.source_refs);
  }
  assertSourceReferences(parent.normalized_result, store.source_refs);
}
function assertDraft(
  report: CartridgeGameplayReport,
  fixture: GameplayMemoryFlagCartridge,
  parent: Evidence,
) {
  assertLiteralZeroWrites(report, parent, fixture);
  const { at, rule, change } = assertBindings(report, fixture, parent),
    draft = report.game_drafts[0]!,
    { summary, statement } = stateUpdateChainStatement(draft, rule.edge_ref);
  expect(statement.text).toContain("包含 1 次更新");
  expect(statement.text).toContain("CallerUpdate");
  expect(statement.text).not.toContain("CallerLaterWrite");
  expect(summary.inputs_and_guards.map((p) => p.text).join(" ")).toContain(
    "CallerAction",
  );
  expect(summary.inputs_and_guards.map((p) => p.text).join(" ")).not.toContain(
    "WholeInput",
  );
  expect(summary.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  const laterEffects = report.mechanic_graph.nodes.filter(
    (n) => n.kind === "effect" && n.point_id === at("later").id,
  );
  expect(laterEffects).toHaveLength(1);
  expect(
    summary.state_changes.some((p) =>
      p.mechanic_node_ids.includes(laterEffects[0]!.id),
    ),
  ).toBe(false);
  expect(summary.state_changes.flatMap((p) => p.mechanic_node_ids)).toContain(
    gameplayEffectId(change.point.id),
  );
  const guard = report.conditional_rules.find(
    (r) => r.branch.id === at("guard").id && r.admission === "followed",
  )!;
  expect(
    draft.rule_summaries.some(
      (s) => s.condition_ref === guard.edge_ref && s.relation === "memory-flow",
    ),
  ).toBe(true);
  const whole = draft.verification_tasks.find(
    (t) =>
      t.target.type === "control-meaning" && t.target.annotation_id === "whole",
  );
  expect(whole).toBeDefined();
  expect(whole!.rule_summary_indices).toEqual([]);
  expect(draft.draft_text).toContain("玩法导读");
  expect(draft.draft_text).toContain("CallerAction");
  const footer = "以上为玩法线索草稿；原始导读与证据如下。",
    flow = draft.draft_text.slice(0, draft.draft_text.indexOf(footer)),
    sections = flow.split("\n状态行为路线\n"),
    updateCard = sections[0]!
      .split(/(?=^线索卡 \d+\n)/gmu)
      .find((block) =>
        block.includes(
          `读改写结果：原生标志记录为 ${rule.condition.flag.toUpperCase()}=1`,
        ),
      );
  expect(draft.draft_text.startsWith("玩法流程草稿\n")).toBe(true);
  expect(updateCard).toBeDefined();
  if (fixture.platform === "snes") expect(updateCard).toContain("CallerAction");
  else
    expect(updateCard).toContain(
      "局部门控线索：未知；尚无此原写入的合格局部门控。",
    );
  expect(updateCard).toContain("CallerUpdate");
  expect(updateCard).not.toContain("CallerLaterWrite");
  expect(sections).toHaveLength(2);
  expect(updateCard).not.toContain("状态行为路线");
  const behaviors = sections[1]!.split("\n状态行为路线结束。")[0]!,
    laterEvent = behaviors
      .split(/(?=^(?:更新事件 \d+：|条件端点 \d+：|物理字节导航：))/gmu)
      .find(
        (block) =>
          block.startsWith("更新事件 ") &&
          block.split("\n")[0]!.includes(`原指令 ${at("later").id}（`),
      );
  expect(laterEvent).toBeDefined();
  expect(laterEvent).toContain("CallerLaterWrite");
  expect(
    behaviors
      .split("\n")
      .filter(
        (line) =>
          line.startsWith("更新事件 ") &&
          line.includes(`原指令 ${at("later").id}（`),
      ),
  ).toHaveLength(1);
  expect(flow).toContain("读改写结果");
  expect(flow).toContain(
    `原生标志记录为 ${rule.condition.flag.toUpperCase()}=1`,
  );
  expect(flow).toContain("调用者候选");
  expect(flow).toContain("待验证");
  expect(flow).toContain("见关联视图");
  expect(flow).toContain("原判断依据：");
  expect(flow).toContain(`本出口要求 ${rule.condition.flag.toUpperCase()}=1`);
  expect(flow).toContain("合格比较代入");
  const following = rule.effects.find(
    (effect) => effect.point.id === at("candidate").id,
  );
  expect(following).toBeDefined();
  expect(flow).toContain(`原指令 ${following!.point.id}`);
  expect(flow).toContain(
    fixture.platform === "nes"
      ? "原区域记录：本次条件化追踪"
      : "原区域记录：本次局部发现路径",
  );
  expect(flow).toContain("不表示其他出口不能到达");
  expect(flow).toContain("原更新过程：");
  for (const operand of change.operand_reads ?? []) {
    const read = report.memory_accesses.find(
        (access) => access.source_ref === operand.read_ref,
      )!,
      resultRef = change.write_facts.find(
        (fact) =>
          fact.phase === "rmw-result" &&
          fact.byte_position === operand.byte_position,
      )!.write_ref,
      write = change.writes.find((access) => access.source_ref === resultRef)!;
    expect(read.value).not.toBeNull();
    expect(write.value).not.toBeNull();
    const hex = (value: number) =>
      `$${value.toString(16).toUpperCase().padStart(2, "0")}`;
    expect(flow).toContain(
      `原操作前值 ${hex(read.value!)} → 原结果写值 ${hex(write.value!)}`,
    );
  }
  for (const current of report.game_drafts) {
    expect(current.meaning_verification).toBe("unverified");
    expect(current.whole_game_rules_complete).toBe(false);
    for (const s of current.statements)
      assertSourceReferences(parent.normalized_result, s.source_refs);
  }
  const late = report.game_drafts[1]!;
  expect(late.draft_text).not.toMatch(/CallerUpdate|CallerAction/u);
  expect(
    late.rule_summaries.some((s) => s.relation === "state-update-chain"),
  ).toBe(false);
}
async function runScenario(
  context: Context,
  fixture: GameplayMemoryFlagCartridge,
) {
  const { cli, client, delivery, workspace } = context,
    name = `${fixture.platform}-${fixture.kind}`,
    path = join(
      workspace,
      `${name}.${fixture.platform === "nes" ? "nes" : "sfc"}`,
    ),
    digest = createHash("sha256").update(fixture.bytes).digest("hex");
  await writeFile(path, fixture.bytes);
  const parent =
      fixture.platform === "nes"
        ? await delivery.invoke("trace-nes-code", { path, ...fixture.request })
        : await delivery.invoke("discover-snes-code", {
            path,
            ...fixture.request,
          }),
    snapshot = JSON.stringify(parent);
  expect(
    createHash("sha256")
      .update(await readFile(path))
      .digest("hex"),
  ).toBe(digest);
  const plain = await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
      source: parent,
    }),
    report = cartridgeGameplayReportSchema.parse(plain.normalized_result),
    game = gameplayMemoryFlagGame(report, fixture),
    rule = report.conditional_rules.find(
      (r) => r.edge_ref === game.outcomes[0]!.edge_ref,
    )!,
    late = {
      ...structuredClone(game),
      id: "late",
      entry_point_ids: [rule.branch.id],
      controls: [],
      variables: [],
    },
    games = [game, late],
    input = { source: parent, games },
    wire = delivery.contract("analyze_cartridge_gameplay"),
    workflow = join(workspace, `${name}.json`);
  expect(wire.input(input), JSON.stringify(wire.input.errors)).toBe(true);
  await unlink(path);
  await writeFile(workflow, JSON.stringify(input));
  const run = await cli.run({
    arguments: ["analyze-cartridge-gameplay", workflow, "--json"],
  });
  expect(run.exitCode, run.stderr).toBe(0);
  expect(wire.output(run.json), JSON.stringify(wire.output.errors)).toBe(true);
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
  expect(JSON.stringify(parent)).toBe(snapshot);
  assertDraft(
    cartridgeGameplayReportSchema.parse(evidence.normalized_result),
    fixture,
    parent,
  );
}
async function runScenarios(
  cli: TestCli,
  fixtures: GameplayMemoryFlagCartridge[],
) {
  const workspace = await createTestTempDirectory("rea-memory-result-"),
    client = await connectTestMcp("cartridge-memory-result"),
    delivery = await createToolDelivery(client, cli, workspace),
    context = { cli, client, delivery, workspace };
  for (const fixture of fixtures) await runScenario(context, fixture);
}
cliTest(
  "connects FC/SFC direct memory-decrement zero flags to real input guards and candidate results without result reloads",
  ({ cli }) =>
    runScenarios(cli, [
      nesGameplayMemoryFlagCartridge("zero"),
      snesGameplayMemoryFlagCartridge("zero"),
    ]),
);
cliTest(
  "retains original NES shift carry and SFC word RMW sign results across later RAM writes through CLI/default SDK after ROM removal",
  ({ cli }) =>
    runScenarios(cli, [
      nesGameplayMemoryFlagCartridge("carry"),
      snesGameplayMemoryFlagCartridge("word-negative"),
    ]),
);
