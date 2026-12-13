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
  gameplayExplanationEntryProgram,
  gameplayExplanationEntryRequest,
  gameplayExplanationEntryGame,
} from "../../../src/domain/gameplay/gameplayExplanationEntries.fixture.js";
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

const kinds = ["sfc-game-mode", "fc-direct-copy"] as const;
type Kind = (typeof kinds)[number];
type Literal = ReturnType<typeof gameplayExplanationEntryProgram>;
type Report = CartridgeGameplayReport;
type Effect = Report["state_changes"][number];
const header = "玩法说明条目",
  footer = "玩法说明条目结束。";

function section(text: string) {
  expect(text.match(/^玩法说明条目$/gmu)).toHaveLength(1);
  expect(text.match(/^玩法说明条目结束。$/gmu)).toHaveLength(1);
  const start = text.indexOf(`${header}\n`),
    finish = text.indexOf(footer),
    data = text.indexOf("输入数据关联路线\n");
  expect(start).toBeGreaterThan(text.indexOf("玩法流程草稿\n"));
  expect(finish).toBeGreaterThan(start);
  if (data !== -1) expect(finish).toBeLessThan(data);
  expect(finish).toBeLessThan(text.indexOf("按输入查看玩法线索\n"));
  expect(finish).toBeLessThan(text.indexOf("玩法导读\n"));
  const selected = text.slice(start, finish);
  expect(selected).not.toMatch(/^数学(?:输出位)?算例：/gmu);
  expect(selected).not.toMatch(/(?:式|来源)\d+ :=/u);
  return selected;
}

function entryFor(block: string, effect: Effect) {
  const entries = block.split(/\n(?=条目 \d+：原事件 )/u).slice(1),
    matches = entries.filter((entry) =>
      entry.split("\n")[0]?.includes(`：原事件 ${effect.point.id}（`),
    );
  expect(matches).toHaveLength(1);
  const text = matches[0]!,
    prefixes = [
      "关联输入与背景：",
      "本次状态变化：",
      "该值参与的判断：",
      "候选含义与缺口：",
      "详情导航：",
    ],
    positions = prefixes.map((prefix) => {
      expect(text.split(`\n${prefix}`)).toHaveLength(2);
      return text.indexOf(`\n${prefix}`);
    });
  for (let index = 1; index < positions.length; index++)
    expect(positions[index]).toBeGreaterThan(positions[index - 1]!);
  return {
    text,
    inputs: text.slice(positions[0], positions[1]),
    change: text.slice(positions[1], positions[2]),
    uses: text.slice(positions[2], positions[3]),
    meanings: text.slice(positions[3], positions[4]),
  };
}

function exactEntryInventory(report: Report, block: string) {
  expect(block.match(/^条目 \d+：原事件 /gmu)).toHaveLength(
    report.state_changes.length,
  );
  for (const effect of report.state_changes) {
    const entry = entryFor(block, effect);
    expect(entry.text).toContain(effect.point.mnemonic);
    expect(entry.text).toContain("详情导航：状态行为路线 / 更新事件 ");
  }
}

function finalWrite(effect: Effect) {
  const facts = effect.write_facts.filter(
    (fact) => fact.phase === "store" || fact.phase === "rmw-result",
  );
  expect(facts).toHaveLength(1);
  expect(facts[0]).toMatchObject({ byte_position: 0, certainty: "definite" });
  const write = effect.writes.find(
    (item) => item.source_ref === facts[0]!.write_ref,
  );
  if (write === undefined) throw new Error("Missing original final write");
  return write;
}

function fcFacts(parent: Evidence, literal: Literal, digest: string) {
  const raw = nesCodeTraceReportSchema.parse(parent.normalized_result);
  expect(raw.artifact.sha256).toBe(digest);
  if (raw.code_trace.status !== "derived") throw new Error("Missing NES trace");
  const input = raw.code_trace.instructions.find(
      (item) => item.address === literal.addresses.input,
    ),
    branch = raw.code_trace.instructions.find(
      (item) => item.address === literal.addresses.branch,
    );
  expect(input?.cpu_after.a).toBeNull();
  expect(input?.data_reads[0]).toMatchObject({
    address: 0x4016,
    value: null,
    known_bits: { mask: 1, value: 1 },
  });
  expect(branch?.branch_assumption).toBeNull();
  expect(branch?.cpu_after.z).toBe(false);
  expect(raw.code_trace.branch_choices_used).toBe(0);
}

function sfcFacts(parent: Evidence, literal: Literal, digest: string) {
  const raw = snesCodeDiscoveryReportSchema.parse(parent.normalized_result);
  expect(raw.cartridge.artifact.sha256).toBe(digest);
  if (raw.discovery.status !== "derived")
    throw new Error("Missing SFC discovery");
  expect(
    raw.discovery.states.some(
      (state) =>
        state.status === "decoded" &&
        state.address === literal.addresses.inputMask &&
        state.facts_after.condition_flags.zero === null,
    ),
  ).toBe(true);
}

function assertCandidateReference(
  entry: ReturnType<typeof entryFor>,
  rule: Report["conditional_rules"][number],
) {
  const line = entry.uses
    .split("\n")
    .find((value) => value.includes(`原出口 ${rule.edge_ref}。`));
  if (line === undefined) throw new Error("Missing this original exit line");
  const match = line.match(/^判断 (\d+)：/u);
  if (match === null) throw new Error("Missing original judgment navigation");
  expect(entry.meanings).toContain(`判断 ${match[1]}的出口：`);
  expect(entry.meanings).not.toContain(`判断 ${match[1]}的上游背景：`);
}

function assertMode(report: Report, parent: Evidence, literal: Literal) {
  const effect = report.state_changes.find(
      (item) => item.point.address === literal.addresses.increment,
    ),
    rule = report.conditional_rules.find(
      (item) =>
        item.branch.address === literal.addresses.threshold &&
        item.admission === "followed" &&
        item.outcome === "branch-not-taken",
    ),
    input = report.input_candidates.find((item) => item.cpu_address === 0x4218);
  if (effect === undefined || rule === undefined || input === undefined)
    throw new Error("Missing original mode/update/condition endpoints");
  expect(effect.operation).toBe("increment");
  const write = finalWrite(effect),
    flow = report.memory_flows.find(
      (item) =>
        item.write_ref === write.source_ref &&
        report.points.some(
          (point) =>
            point.id === item.read_point_id &&
            point.address === literal.addresses.reload,
        ),
    ),
    gate = report.guard_effect_controls?.find(
      (item) =>
        item.effect_point_id === effect.point.id &&
        report.conditional_rules.some(
          (guard) =>
            guard.edge_ref === item.guard_edge_ref &&
            guard.branch.address === literal.addresses.outer,
        ),
    );
  if (flow === undefined || gate === undefined)
    throw new Error(
      "Missing original gate and independently directed supplier",
    );
  expect(write.value).toBe(2);
  assertSourceReferences(parent.normalized_result, flow.source_refs);
  assertSourceReferences(parent.normalized_result, gate.source_refs);
  const text = report.game_drafts[0]!.draft_text,
    block = section(text),
    entry = entryFor(block, effect);
  exactEntryInventory(report, block);
  expect(entry.inputs).toContain(input.access_ref);
  expect(entry.inputs).toContain("$80");
  expect(entry.inputs).toContain("CallerAction");
  expect(entry.inputs).toContain(gate.guard_edge_ref);
  expect(entry.inputs).toContain("门控");
  expect(entry.text.split("\n")[0]).toContain("CallerCounter");
  expect(entry.uses).toContain(rule.edge_ref);
  expect(entry.uses).toContain(flow.read_ref);
  assertCandidateReference(entry, rule);
  expect(entry.meanings).toContain("待验证");
  expect(entry.meanings).toContain(
    "Caller candidate victory; unverified meaning",
  );
  expect(entry.meanings).toContain(
    "Caller candidate progression; unverified meaning",
  );
  expect(block).not.toContain("OtherMask");
  expect(block).not.toContain("WholeInput");
}

function assertFc(report: Report, parent: Evidence, literal: Literal) {
  const effect = report.state_changes.find(
      (item) => item.point.address === literal.addresses.output,
    ),
    rule = report.conditional_rules.find(
      (item) =>
        item.branch.address === literal.addresses.branch &&
        item.admission === "followed",
    ),
    input = report.input_candidates.find((item) => item.cpu_address === 0x4016);
  if (effect === undefined || rule === undefined || input === undefined)
    throw new Error("Missing original FC data/update/condition endpoints");
  expect(effect.operation).toBe("store");
  expect(effect.operand_reads ?? []).toEqual([]);
  expect(rule.condition.outcome_basis).toBe("source-condition");
  expect(rule.condition.flag).toBe("z");
  expect(rule.condition.value).toBe(false);
  expect(report.guard_effect_controls ?? []).toEqual([]);
  const write = finalWrite(effect),
    flow = report.memory_flows.find(
      (item) => item.write_ref === write.source_ref,
    );
  if (flow === undefined) throw new Error("Missing original FC RAM reload");
  expect(write).toMatchObject({
    value: null,
    bits: { known_mask: 241, value: 1 },
  });
  expect(
    report.memory_accesses.find((item) => item.source_ref === input.access_ref),
  ).toMatchObject({ value: null, bits: { known_mask: 1, value: 1 } });
  assertSourceReferences(parent.normalized_result, flow.source_refs);
  const text = report.game_drafts[0]!.draft_text,
    block = section(text),
    entry = entryFor(block, effect);
  exactEntryInventory(report, block);
  expect(entry.inputs).toContain(input.access_ref);
  expect(entry.inputs).toContain("数据");
  expect(entry.inputs).not.toContain("独立局部门控");
  expect(entry.change).toContain("目标旧值到保存值的关系尚未认证");
  expect(entry.change).toContain("未知");
  expect(entry.uses).toContain(flow.read_ref);
  expect(entry.uses).toContain(rule.edge_ref);
  assertCandidateReference(entry, rule);
  expect(entry.meanings).toContain("待验证");
  expect(entry.meanings).toContain("Caller candidate; unverified meaning");
  expect(text).toContain("数学输出位算例：");
}

async function runPlayEntries(cli: TestCli, kind: Kind) {
  const workspace = await createTestTempDirectory("rea-play-entries-"),
    client = await connectTestMcp(`play-entries-${kind}`),
    delivery = await createToolDelivery(client, cli, workspace),
    literal = gameplayExplanationEntryProgram(kind),
    path = join(
      workspace,
      `${kind}.${literal.platform === "nes" ? "nes" : "sfc"}`,
    ),
    request = gameplayExplanationEntryRequest(kind, path),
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
  if (literal.platform === "nes") fcFacts(parent, literal, digest);
  else sfcFacts(parent, literal, digest);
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
  const games = [gameplayExplanationEntryGame(plain, kind)],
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
  if (kind === "sfc-game-mode") assertMode(report, parent, literal);
  else assertFc(report, parent, literal);
  assertGameplayDraftSections(report, parent.normalized_result);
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
  for (const item of [evidence, described])
    expect(item.evidence_links).toEqual([parent.evidence_id]);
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
      normalized_result: { ...report, explanation_entries: [] },
    }),
  ).toBe(false);
}

for (const kind of kinds)
  cliTest(
    `reads ${kind} exact original update entries through CLI/default SDK after ROM deletion`,
    async ({ cli }) => runPlayEntries(cli, kind),
  );
