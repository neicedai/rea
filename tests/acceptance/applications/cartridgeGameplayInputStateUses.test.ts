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
  gameplayInputStateUseProgram,
  gameplayInputStateUseRequest,
  gameplayInputStateUseGame,
} from "../../../src/domain/gameplay/gameplayInputStateUses.fixture.js";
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

const kinds = [
  "nes-oam-input",
  "nes-oam-ignored-attributes",
  "sfc-game-mode",
] as const;
type Kind = (typeof kinds)[number];
type Report = CartridgeGameplayReport;
type Literal = ReturnType<typeof gameplayInputStateUseProgram>;
type Effect = Report["state_changes"][number];
const nesCases = {
  "nes-oam-input": {
    field: "x",
    address: 255,
    mask: 255,
    written: 1,
    device: 1,
    maskText: "$FF",
    sensitive: "$01",
    insensitive: "$FE",
    bits: "0、1、2、3、4、5、6、7",
  },
  "nes-oam-ignored-attributes": {
    field: "attributes",
    address: 254,
    mask: 227,
    written: 4,
    device: 0,
    maskText: "$E3",
    sensitive: "$00",
    insensitive: "$FF",
    bits: "0、1、5、6、7",
  },
} as const;
function ownBlock(report: Report, effect: Effect) {
  const text = report.game_drafts[0]!.draft_text,
    entries = text
      .slice(text.indexOf("玩法说明条目\n"), text.indexOf("玩法说明条目结束。"))
      .split(/\n(?=条目 \d+：原事件 )/u),
    matches = entries.filter((entry) =>
      entry.split("\n")[0]?.includes(`：原事件 ${effect.point.id}（`),
    );
  expect(matches).toHaveLength(1);
  const entry = matches[0]!,
    start = entry.indexOf("输入用途作用：\n"),
    finish = entry.indexOf("输入用途作用结束。");
  expect(entry.match(/^输入用途作用：$/gmu)).toHaveLength(1);
  expect(entry.match(/^输入用途作用结束。$/gmu)).toHaveLength(1);
  expect(start).toBeGreaterThan(entry.indexOf("自动用途线索：\n"));
  expect(finish).toBeGreaterThan(start);
  expect(finish).toBeLessThan(entry.indexOf("原写入版本：", start));
  expect(entry).not.toContain("CallerAction");
  expect(entry).not.toContain("CallerCounter");
  const block = entry.slice(start, finish);
  expect(block).toContain("真实按键可达性、动作、画面反馈及胜负仍待验证");
  expect(block).not.toContain("数学输出位算例：");
  return block;
}
function nesUse(
  parent: Evidence,
  report: Report,
  {
    literal,
    kind,
    digest,
  }: { literal: Literal; kind: Exclude<Kind, "sfc-game-mode">; digest: string },
) {
  const raw = nesCodeTraceReportSchema.parse(parent.normalized_result);
  expect(raw.artifact.sha256).toBe(digest);
  if (raw.code_trace.status !== "derived")
    throw new Error("Missing native NES trace");
  const input = raw.code_trace.instructions.find(
    (instruction) => instruction.address === literal.addresses.input,
  );
  expect(input?.cpu_after.a).toBeNull();
  expect(input?.data_reads[0]).toMatchObject({
    address: 0x4016,
    value: null,
    known_bits: { mask: 1, value: 1 },
  });
  const wanted = nesCases[kind],
    use = report.hardware_uses?.find(
      (item) =>
        item.destination.kind === "nes-oam" &&
        item.destination.field === wanted.field,
    ),
    effect = report.state_changes.find(
      (item) => item.point.id === use?.source_writer?.point_id,
    );
  if (use?.source_writer === null || use === undefined || effect === undefined)
    throw new Error("Missing exact input-fed hardware version");
  expect(effect.point.address).toBe(literal.addresses["input-store"]);
  expect(use.destination).toMatchObject({
    address: wanted.address,
    destination_mask: wanted.mask,
    status: "written",
  });
  const write = effect.writes.find(
    (item) => item.source_ref === use.source_writer?.write_ref,
  );
  expect(write?.value).toBe(wanted.written);
  expect(effect.write_facts).toContainEqual(
    expect.objectContaining({
      write_ref: write?.source_ref,
      phase: "store",
      byte_position: 0,
      certainty: "definite",
    }),
  );
  const block = ownBlock(report, effect);
  expect(block).toContain(report.input_candidates[0]!.access_ref);
  expect(block).toContain(write!.source_ref);
  expect(report.game_drafts[0]!.draft_text).toContain(
    `原写入 ${write!.source_ref}、逻辑字节 0 的八位向量：数学敏感位 $01；不敏感位 $FE；未知位 $00。`,
  );
  expect(block).toContain(`硬件字段的原有效位掩码 ${wanted.maskText}`);
  expect(block).toContain(
    `用途供值的数学敏感输入位 ${wanted.sensitive}；数学不敏感输入位 ${wanted.insensitive}；未知输入位 $00。`,
  );
  expect(block).toContain(`原逐输出位证书：${wanted.bits}`);
  expect(block).not.toContain("同一原读取对后续判断");
  expect(block).not.toContain("来源掩码");
  const mapped = raw.code_trace.mapper_trace;
  if (mapped.status !== "derived" || !("ppu_trace" in mapped))
    throw new Error("Missing original device model");
  expect(
    mapped.ppu_trace.final.oam?.cells[String(wanted.address)],
  ).toMatchObject({ value: wanted.device });
  assertSourceReferences(parent.normalized_result, use.source_refs);
}
function gateUse(
  parent: Evidence,
  report: Report,
  literal: Literal,
  digest: string,
) {
  const raw = snesCodeDiscoveryReportSchema.parse(parent.normalized_result);
  expect(raw.cartridge.artifact.sha256).toBe(digest);
  if (raw.discovery.status !== "derived")
    throw new Error("Missing SFC native discovery");
  const effect = report.state_changes.find(
      (item) => item.point.address === literal.addresses.increment,
    ),
    input = report.input_candidates.find((item) => item.cpu_address === 0x4218);
  if (effect === undefined || input === undefined)
    throw new Error("Missing original mode-gated update");
  const gate = report.guard_effect_controls?.find(
      (item) =>
        item.effect_point_id === effect.point.id &&
        report.conditional_rules.some(
          (rule) =>
            rule.edge_ref === item.guard_edge_ref &&
            rule.branch.address === literal.addresses.outer,
        ),
    ),
    flow = report.memory_flows.find(
      (item) =>
        item.write_point_id === effect.point.id &&
        report.points.some(
          (point) =>
            point.id === item.read_point_id &&
            point.address === literal.addresses.reload,
        ),
    );
  if (gate === undefined || flow === undefined)
    throw new Error("Missing independent gate and actual reload");
  const block = ownBlock(report, effect);
  expect(block).toContain(`门控背景：原输入读取 ${input.access_ref}`);
  expect(block).toContain("此关系没有给出用途供值的数值敏感性结论");
  expect(block).not.toContain("用途供值的数学敏感输入位");
  expect(block).not.toContain("数学不敏感输入位 $FF");
  expect(block).not.toContain("数值供值：");
  assertSourceReferences(parent.normalized_result, gate.source_refs);
  assertSourceReferences(parent.normalized_result, flow.source_refs);
  expect(
    raw.discovery.states.some(
      (state) =>
        state.status === "decoded" &&
        state.address === literal.addresses.inputMask &&
        state.facts_after.condition_flags.zero === null,
    ),
  ).toBe(true);
}

async function runInputUses(cli: TestCli, kind: Kind) {
  const workspace = await createTestTempDirectory("rea-input-state-uses-"),
    client = await connectTestMcp(`input-state-uses-${kind}`),
    delivery = await createToolDelivery(client, cli, workspace),
    literal = gameplayInputStateUseProgram(kind),
    path = join(
      workspace,
      `${kind}.${literal.platform === "nes" ? "nes" : "sfc"}`,
    ),
    request = gameplayInputStateUseRequest(kind, path),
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
  const original = await delivery.invoke("analyze-cartridge-gameplay", {
      source: parent,
    }),
    plain = cartridgeGameplayReportSchema.parse(original.normalized_result);
  assert.deepEqual(
    await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
      source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
    }),
    original,
  );
  const game = gameplayInputStateUseGame(plain, kind),
    games = [game];
  expect(game.controls).toEqual([]);
  expect(game.variables).toEqual([]);
  expect(game.outcomes).toEqual([]);
  const evidence = await delivery.invoke("analyze-cartridge-gameplay", {
      source: parent,
      games,
    }),
    report = cartridgeGameplayReportSchema.parse(evidence.normalized_result);
  assert.deepEqual(
    await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
      source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
      games,
    }),
    evidence,
  );
  expect({ ...report, game_drafts: [] }).toEqual({ ...plain, game_drafts: [] });
  expect(plain.game_drafts[0]?.identity).toBe("unassigned");
  expect(plain.game_drafts[0]?.draft_text).toContain("输入用途作用：");
  if (kind === "sfc-game-mode") gateUse(parent, report, literal, digest);
  else nesUse(parent, report, { literal, kind, digest });
  assertGameplayDraftSections(report, parent.normalized_result);
  for (const draft of report.game_drafts) {
    expect(draft.meaning_verification).toBe("unverified");
    expect(draft.whole_game_rules_complete).toBe(false);
    expect(
      draft.state_summaries.every((state) => state.semantic_role === null),
    ).toBe(true);
    expect(
      draft.rule_summaries.every((rule) => rule.candidate_results.length === 0),
    ).toBe(true);
    for (const statement of draft.statements)
      assertSourceReferences(parent.normalized_result, statement.source_refs);
  }
  for (const item of [original, evidence])
    expect(item.evidence_links).toEqual([parent.evidence_id]);
  expect(original.parameters).toEqual({
    source_evidence_id: parent.evidence_id,
  });
  expect(evidence.parameters).toEqual({
    source_evidence_id: parent.evidence_id,
    games,
  });
  const validate = delivery.contract("analyze_cartridge_gameplay").output;
  expect(validate(evidence)).toBe(true);
  expect(
    validate({
      ...evidence,
      normalized_result: { ...report, input_state_uses: [] },
    }),
  ).toBe(false);
  expect(JSON.stringify(parent)).toBe(snapshot);
}

for (const kind of kinds)
  cliTest(
    `projects ${kind} original input mathematics onto one qualified use through CLI/default SDK`,
    async ({ cli }) => runInputUses(cli, kind),
  );
