import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";
import type { Evidence } from "../../../src/domain/evidence.js";
import {
  cartridgeGameplayReportSchema,
  type CartridgeGameplayReport,
} from "../../../src/domain/gameplay/cartridgeGameplay.js";
import {
  gameplayInputDataRouteProgram,
  gameplayInputDataRouteRequest,
  gameplayInputDataRouteGame,
} from "../../../src/domain/gameplay/gameplayInputDataRoutes.fixture.js";
import { nesCodeTraceReportSchema } from "../../../src/domain/nesCodeTrace.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest, type TestCli } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
  invokeMcpEvidence,
} from "../../support/cliMcpDelivery.js";
import {
  assertGameplayDraftSections,
  assertSourceReferences,
} from "../../support/cartridgeGameplayDraftAssertions.js";

const kinds = ["fc-direct-copy", "sfc-unknown-both"] as const;
type Kind = (typeof kinds)[number];
type Literal = ReturnType<typeof gameplayInputDataRouteProgram>;
type Report = CartridgeGameplayReport;
type Effect = Report["state_changes"][number];
const header = "输入数据关联路线",
  footer = "输入数据关联路线结束。";

function section(text: string) {
  expect(text.match(/^输入数据关联路线$/gmu)).toHaveLength(1);
  expect(text.match(/^输入数据关联路线结束。$/gmu)).toHaveLength(1);
  const start = text.indexOf(header),
    end = text.indexOf(footer);
  expect(start).toBeGreaterThan(text.indexOf("玩法流程草稿\n"));
  expect(end).toBeGreaterThan(start);
  expect(end).toBeLessThan(text.indexOf("按输入查看玩法线索\n"));
  expect(end).toBeLessThan(text.indexOf("玩法导读\n"));
  const selected = text.slice(start, end);
  expect(selected).toContain("仅展示与该读取关联的结构子图");
  expect(selected).toContain("其他形式读取及完整双侧来源仍见原式");
  expect(selected).not.toContain("CallerInput");
  expect(selected).not.toMatch(/^数学(?:输出位)?算例：/gmu);
  expect(selected).toContain("原式导航：保存值见“状态写值分析”");
  return selected;
}

function routeBlocks(text: string, read: string) {
  const blocks = text.split(/\n(?=数据路线 \d+：)/u).slice(1);
  expect(blocks.length).toBeGreaterThan(0);
  for (const block of blocks)
    expect(block.split("\n")[0]).toMatch(
      new RegExp(
        `^数据路线 \\d+：原输入读取 ${read.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}。$`,
        "u",
      ),
    );
  return blocks;
}

function finalWrite(effect: Effect) {
  const facts = effect.write_facts.filter(
    (fact) => fact.phase === "store" && fact.certainty === "definite",
  );
  expect(facts).toHaveLength(1);
  expect(facts[0]!.byte_position).toBe(0);
  const write = effect.writes.find(
    (item) => item.source_ref === facts[0]!.write_ref,
  );
  if (write === undefined) throw new Error("Missing original final write");
  return write;
}

function assertRoute(
  report: Report,
  blocks: readonly string[],
  target: { effect: Effect; rule: Report["conditional_rules"][number] },
  masks: readonly [string, string],
) {
  const { effect, rule } = target,
    [sensitive, insensitive] = masks,
    write = finalWrite(effect),
    selected = blocks.filter((block) =>
      block.includes(`条件端点：原出口 ${rule.edge_ref}；`),
    );
  expect(selected).toHaveLength(1);
  const block = selected[0]!,
    flow = report.memory_flows.find(
      (item) => item.write_ref === write.source_ref,
    );
  if (flow === undefined) throw new Error("Missing original reload supplier");
  expect(block).toContain(`原更新 ${effect.point.id}（`);
  expect(block).toContain(
    `写入 ${write.source_ref} 的逻辑字节 0；保存值数学敏感位 ${sensitive}；数学不敏感位 ${insensitive}；未知位 $00。`,
  );
  expect(block).toContain(
    `原数据供值边：写入 ${write.source_ref} 的逻辑字节 0 → 实际读取 ${flow.read_ref}（`,
  );
  expect(block).toContain(
    `本条件函数要求 ${rule.condition.flag.toUpperCase()}=${Number(rule.condition.value)}；同一读取的条件函数数学敏感位 ${sensitive}；数学不敏感位 ${insensitive}；未知位 $00。`,
  );
  return block;
}

function fcFacts(parent: Evidence, literal: Literal, digest: string) {
  const raw = nesCodeTraceReportSchema.parse(parent.normalized_result);
  expect(raw.artifact.sha256).toBe(digest);
  if (raw.code_trace.status !== "derived") throw new Error("Missing NES trace");
  const input = raw.code_trace.instructions.find(
    (item) => item.address === literal.addresses.input,
  );
  expect(input?.cpu_after.a).toBeNull();
  expect(input?.data_reads).toHaveLength(1);
  expect(input?.data_reads[0]).toMatchObject({
    address: 0x4016,
    value: null,
    known_bits: { mask: 1, value: 1 },
  });
  expect(input?.cpu_after).toHaveProperty("register_bits.a", {
    mask: 1,
    value: 1,
  });
  const branch = raw.code_trace.instructions.find(
    (item) => item.address === literal.addresses.branch,
  );
  expect(branch?.branch_assumption).toBeNull();
  expect(branch?.cpu_after.z).toBe(false);
  expect(raw.code_trace.branch_choices_used).toBe(0);
  return raw;
}

function assertFc(
  report: Report,
  parent: Evidence,
  literal: Literal,
  digest: string,
) {
  fcFacts(parent, literal, digest);
  const draft = report.game_drafts[0]!,
    input = report.input_candidates.find((item) => item.cpu_address === 0x4016),
    effect = report.state_changes.find(
      (item) => item.point.address === literal.addresses.output,
    ),
    rule = report.conditional_rules.find(
      (item) =>
        item.branch.address === literal.addresses.branch &&
        item.admission === "followed",
    );
  if (input === undefined || effect === undefined || rule === undefined)
    throw new Error("Missing original FC route endpoints");
  expect(rule.condition.outcome_basis).toBe("source-condition");
  expect(effect.operation).toBe("store");
  const blocks = routeBlocks(section(draft.draft_text), input.access_ref);
  expect(blocks).toHaveLength(1);
  const block = assertRoute(report, blocks, { effect, rule }, ["$0F", "$F0"]);
  const controlPosition = draft.verification_tasks.findIndex(
    (task) =>
      task.target.type === "control-meaning" &&
      task.target.access_ref === input.access_ref &&
      task.target.mask === 15,
  );
  expect(controlPosition).toBeGreaterThanOrEqual(0);
  expect(draft.verification_tasks[controlPosition]).toMatchObject({
    status: "unverified",
    question: expect.stringContaining("CallerInput"),
    target: { type: "control-meaning", access_ref: input.access_ref, mask: 15 },
  });
  expect(block).toContain(
    `原任务导航：核查任务 ${controlPosition + 1}；同一原读取 ${input.access_ref}；任务原指定掩码 $0F（非本数据子图的来源掩码资格）。`,
  );
  expect(block).toContain("仅此原出口的调用者候选胜利（待验证）");
  expect(block).not.toContain("数学输出位算例：");
  expect(draft.draft_text).toContain("数学输出位算例：");
  expect(
    report.memory_accesses.find((item) => item.source_ref === input.access_ref),
  ).toMatchObject({
    value: null,
    bits: { known_mask: 1, value: 1 },
  });
  expect(finalWrite(effect)).toMatchObject({
    value: null,
    bits: { known_mask: 241, value: 1 },
  });
}

function assertSfc(
  report: Report,
  parent: Evidence,
  literal: Literal,
  digest: string,
) {
  const raw = snesCodeDiscoveryReportSchema.parse(parent.normalized_result);
  expect(raw.cartridge.artifact.sha256).toBe(digest);
  if (raw.discovery.status !== "derived")
    throw new Error("Missing SFC discovery");
  const graph = raw.discovery,
    arithmetic = graph.states.filter(
      (state) =>
        state.status === "decoded" && state.address === literal.addresses.add,
    ),
    stores = graph.states.filter(
      (state) =>
        state.status === "decoded" &&
        state.address === literal.addresses.output,
    );
  expect(arithmetic).toHaveLength(4);
  expect(stores).toHaveLength(3);
  const draft = report.game_drafts[0]!,
    input = report.input_candidates.find((item) => item.cpu_address === 0x4218);
  if (input === undefined) throw new Error("Missing actual original input");
  const leading = section(draft.draft_text),
    blocks = routeBlocks(leading, input.access_ref),
    conditions = report.value_provenance?.conditions;
  if (conditions === undefined)
    throw new Error("Missing original typed comparison conditions");
  expect(blocks).toHaveLength(4);
  let positive = 0,
    merged = 0;
  for (const store of stores) {
    const incoming = graph.edges.filter(
        (edge) =>
          edge.admission === "followed" && edge.to_state === store.index,
      ),
      effect = report.state_changes.find(
        (item) =>
          item.point.analysis_ref === `/discovery/states/${store.index}`,
      );
    if (effect === undefined)
      throw new Error("Missing exact original store event");
    if (incoming.length === 2) {
      merged++;
      expect(leading).not.toContain(`原更新 ${effect.point.id}（`);
      expect(leading).not.toContain(
        `写入 ${finalWrite(effect).source_ref} 的逻辑字节`,
      );
      continue;
    }
    expect(incoming).toHaveLength(1);
    const original = graph.states.find(
      (state) => state.index === incoming[0]!.from_state,
    );
    if (original?.status !== "decoded")
      throw new Error("Missing original ADC parent");
    expect(original.instruction.mnemonic).toBe("ADC");
    expect(original.facts.decimal_mode).toBe(false);
    const write = finalWrite(effect),
      packets = report.comparison_memory_sources!.filter(
        (packet) => packet.write_ref === write.source_ref,
      ),
      comparisonIds = new Set(packets.map((packet) => packet.comparison_id)),
      roots = conditions.filter(
        (condition) =>
          "comparison_id" in condition &&
          comparisonIds.has(condition.comparison_id),
      ),
      rules = report.conditional_rules.filter(
        (rule) =>
          rule.admission === "followed" &&
          roots.some((root) => root.point_id === rule.branch.id),
      );
    expect(rules).toHaveLength(2);
    for (const rule of rules) {
      const block = assertRoute(report, blocks, { effect, rule }, [
        "$FF",
        "$00",
      ]);
      expect(block).toContain(
        `carry_in=${Number(original.instruction.context_before.c)}`,
      );
      expect(block).toContain("decimal_mode=0");
      for (const other of stores)
        if (other !== store) {
          const otherEffect = report.state_changes.find(
            (item) =>
              item.point.analysis_ref === `/discovery/states/${other.index}`,
          )!;
          expect(block).not.toContain(`原更新 ${otherEffect.point.id}（`);
        }
      positive++;
    }
  }
  expect([positive, merged]).toEqual([4, 1]);
  const outcome = gameplayInputDataRouteGame(report, literal).outcomes[0]!;
  expect(leading.match(/仅此原出口的调用者候选胜利（待验证）/gu)).toHaveLength(
    1,
  );
  expect(
    blocks.find((block) =>
      block.includes("仅此原出口的调用者候选胜利（待验证）"),
    ),
  ).toContain(`条件端点：原出口 ${outcome.edge_ref}；`);
  const controlPosition = draft.verification_tasks.findIndex(
      (task) => task.target.type === "control-meaning",
    ),
    start = draft.draft_text.indexOf(`核查任务 ${controlPosition + 1}：`),
    next = draft.draft_text.indexOf("\n核查任务 ", start + 1),
    task = draft.draft_text.slice(start, next === -1 ? undefined : next);
  expect(controlPosition).toBeGreaterThanOrEqual(0);
  expect(task).toContain("数据关联导航：见数据路线");
  expect(task).toContain("本任务没有保留合格的精确输入、目标出口或原视图锚点");
}

async function runRoutes(cli: TestCli, kind: Kind) {
  const workspace = await createTestTempDirectory("rea-input-data-routes-"),
    client = await connectTestMcp(`input-data-routes-${kind}`),
    delivery = await createToolDelivery(client, cli, workspace),
    literal = gameplayInputDataRouteProgram(kind),
    path = join(
      workspace,
      `${kind}.${literal.platform === "nes" ? "nes" : "sfc"}`,
    ),
    request = gameplayInputDataRouteRequest(kind, path),
    digest = createHash("sha256").update(literal.bytes).digest("hex");
  await writeFile(path, literal.bytes);
  const parent = await delivery.invoke(
      literal.platform === "nes" ? "trace-nes-code" : "discover-snes-code",
      request,
    ),
    snapshot = JSON.stringify(parent);
  expect(parent.parameters).toMatchObject(request);
  expect(
    createHash("sha256")
      .update(await readFile(path))
      .digest("hex"),
  ).toBe(digest);
  await unlink(path);
  const evidence = await delivery.invoke("analyze-cartridge-gameplay", {
      source: parent,
    }),
    plain = cartridgeGameplayReportSchema.parse(evidence.normalized_result);
  assert.deepEqual(
    await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
      source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
    }),
    evidence,
  );
  expect(section(plain.game_drafts[0]!.draft_text)).not.toContain(
    "CallerInput",
  );
  const games = [gameplayInputDataRouteGame(plain, literal)],
    described = await delivery.invoke("analyze-cartridge-gameplay", {
      source: parent,
      games,
    }),
    report = cartridgeGameplayReportSchema.parse(described.normalized_result);
  assert.deepEqual(
    await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
      source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
      games,
    }),
    described,
  );
  expect(JSON.stringify({ ...report, game_drafts: [] })).toBe(
    JSON.stringify({ ...plain, game_drafts: [] }),
  );
  assertGameplayDraftSections(report, parent.normalized_result);
  if (kind === "fc-direct-copy") assertFc(report, parent, literal, digest);
  else assertSfc(report, parent, literal, digest);
  for (const draft of report.game_drafts) {
    expect(draft.meaning_verification).toBe("unverified");
    expect(draft.whole_game_rules_complete).toBe(false);
    for (const statement of draft.statements) {
      assertSourceReferences(parent.normalized_result, statement.source_refs);
      if (statement.basis === "caller-interpretation")
        expect(statement.verification).toBe("unverified-meaning");
    }
  }
  expect(JSON.stringify(parent)).toBe(snapshot);
  expect(evidence.evidence_links).toEqual([parent.evidence_id]);
  expect(described.evidence_links).toEqual([parent.evidence_id]);
  expect(evidence.parameters).toEqual({
    source_evidence_id: parent.evidence_id,
  });
  expect(described.parameters).toEqual({
    source_evidence_id: parent.evidence_id,
    games,
  });
  const validate = delivery.contract("analyze_cartridge_gameplay").output;
  expect(validate(described)).toBe(true);
  expect(
    validate({
      ...described,
      normalized_result: { ...report, input_data_routes: [] },
    }),
  ).toBe(false);
}

for (const kind of kinds)
  cliTest(
    `retains ${kind} exact input data routes through CLI/default SDK after ROM deletion`,
    async ({ cli }) => runRoutes(cli, kind),
  );
