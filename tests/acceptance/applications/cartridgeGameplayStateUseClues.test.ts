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
  gameplayStateUseClueProgram,
  gameplayStateUseClueRequest,
  gameplayStateUseClueGame,
} from "../../../src/domain/gameplay/gameplayStateUseClues.fixture.js";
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

const kinds = ["nes-oam-input", "sfc-game-mode"] as const;
type Kind = (typeof kinds)[number];
type Report = CartridgeGameplayReport;
type Literal = ReturnType<typeof gameplayStateUseClueProgram>;
type Effect = Report["state_changes"][number];

function originalEntry(report: Report, effect: Effect) {
  const text = report.game_drafts[0]!.draft_text,
    overview = text.slice(
      text.indexOf("玩法说明条目\n"),
      text.indexOf("玩法说明条目结束。"),
    ),
    entries = overview.split(/\n(?=条目 \d+：原事件 )/u),
    own = entries.filter((entry) =>
      entry.split("\n")[0]?.includes(`：原事件 ${effect.point.id}（`),
    );
  expect(own).toHaveLength(1);
  return own[0]!;
}

function clueBlock(report: Report, effect: Effect) {
  const entry = originalEntry(report, effect),
    start = entry.indexOf("自动用途线索：\n"),
    finish = entry.indexOf("自动用途线索结束。");
  expect(entry.match(/^自动用途线索：$/gmu)).toHaveLength(1);
  expect(entry.match(/^自动用途线索结束。$/gmu)).toHaveLength(1);
  expect(start).toBeGreaterThan(entry.indexOf("本次状态变化："));
  expect(finish).toBeGreaterThan(start);
  expect(finish).toBeLessThan(entry.indexOf("该值参与的判断："));
  const block = entry.slice(start, finish);
  expect(block).toContain("待验证");
  expect(block).not.toMatch(/数学(?:输出位)?算例|(?:来源|式)\d+ :=/u);
  expect(entry).not.toContain("CallerCounter");
  expect(entry).not.toContain("CallerAction");
  return block;
}

function nesUses(
  parent: Evidence,
  report: Report,
  literal: Literal,
  digest: string,
) {
  const raw = nesCodeTraceReportSchema.parse(parent.normalized_result);
  expect(raw.artifact.sha256).toBe(digest);
  if (raw.code_trace.status !== "derived")
    throw new Error("Missing original NES trace");
  const trace = raw.code_trace,
    input = trace.instructions.find(
      (instruction) => instruction.address === literal.addresses.input,
    ),
    masked = trace.instructions.find(
      (instruction) => instruction.address === literal.addresses["input-mask"],
    );
  expect(input?.cpu_after.a).toBeNull();
  expect(input?.data_reads[0]).toMatchObject({
    address: 0x4016,
    value: null,
    known_bits: { mask: 1, value: 1 },
  });
  expect(masked?.cpu_after.a).toBe(1);
  const effect = report.state_changes.find(
      (item) => item.point.address === literal.addresses["input-store"],
    ),
    use = report.hardware_uses?.find(
      (item) =>
        item.destination.kind === "nes-oam" && item.destination.address === 255,
    );
  if (effect === undefined || use?.source_writer === null || use === undefined)
    throw new Error("Missing input-fed OAM write version");
  expect(use.destination).toMatchObject({
    kind: "nes-oam",
    sprite_index: 63,
    field: "x",
    destination_mask: 255,
    status: "written",
  });
  expect(use.source_writer.point_id).toBe(effect.point.id);
  expect(effect.write_facts).toContainEqual(
    expect.objectContaining({
      write_ref: use.source_writer.write_ref,
      byte_position: 0,
      phase: "store",
      certainty: "definite",
    }),
  );
  const block = clueBlock(report, effect);
  expect(block).toContain(use.read_ref);
  expect(block).toContain(use.source_writer.write_ref);
  expect(block).toContain("X 坐标字节");
  assertSourceReferences(parent.normalized_result, use.source_refs);
  const attributes = report.hardware_uses?.find(
      (item) =>
        item.destination.kind === "nes-oam" &&
        item.destination.field === "attributes",
    ),
    attributeWriter = report.state_changes.find(
      (item) => item.point.id === attributes?.source_writer?.point_id,
    );
  if (attributes === undefined || attributeWriter === undefined)
    throw new Error("Missing attribute writer");
  expect(attributes.destination).toMatchObject({
    address: 254,
    destination_mask: 227,
  });
  expect(attributeWriter.writes[0]?.value).toBe(255);
  expect(clueBlock(report, attributeWriter)).toContain("$E3");
}

function sfcUses(
  parent: Evidence,
  report: Report,
  literal: Literal,
  digest: string,
) {
  const raw = snesCodeDiscoveryReportSchema.parse(parent.normalized_result);
  expect(raw.cartridge.artifact.sha256).toBe(digest);
  if (raw.discovery.status !== "derived")
    throw new Error("Missing original SFC discovery");
  const effect = report.state_changes.find(
      (item) => item.point.address === literal.addresses.increment,
    ),
    rule = report.conditional_rules.find(
      (item) =>
        item.branch.address === literal.addresses.threshold &&
        item.outcome === "branch-not-taken" &&
        item.admission === "followed",
    );
  if (effect === undefined || rule === undefined)
    throw new Error("Missing original update and exact later exit");
  const final = effect.write_facts.find((fact) => fact.phase === "rmw-result"),
    write = effect.writes.find((item) => item.source_ref === final?.write_ref),
    flow = report.memory_flows.find(
      (item) =>
        item.write_ref === write?.source_ref &&
        report.points.some(
          (point) =>
            point.id === item.read_point_id &&
            point.address === literal.addresses.reload,
        ),
    );
  if (write === undefined || flow === undefined)
    throw new Error("Missing final write and actual reload proof");
  expect(final).toMatchObject({ certainty: "definite", byte_position: 0 });
  expect(effect.operation).toBe("increment");
  expect(write.value).toBe(2);
  expect(rule.condition.predicate).toMatchObject({
    kind: "comparison",
    operator: "eq",
    operand: { origin: "immediate", value: 2, known_mask: 255 },
  });
  const block = clueBlock(report, effect);
  expect(block).toContain(write.source_ref);
  expect(originalEntry(report, effect)).toContain(flow.read_ref);
  expect(block).toContain("步进后检查字面值（形态候选）");
  expect(block).toContain("固定模差 1（mod 256）");
  expect(block).toContain("本次保存值（8 位）等于 2");
  expect(block).toContain(rule.edge_ref);
  expect(block).toContain(
    "这是沿原供值的一次原域形态，不能当成任意旧值计数律。",
  );
  expect(block).not.toContain("Caller candidate victory");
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

async function runStateUses(cli: TestCli, kind: Kind) {
  const workspace = await createTestTempDirectory("rea-state-uses-"),
    client = await connectTestMcp(`state-uses-${kind}`),
    delivery = await createToolDelivery(client, cli, workspace),
    literal = gameplayStateUseClueProgram(kind),
    path = join(
      workspace,
      `${kind}.${literal.platform === "nes" ? "nes" : "sfc"}`,
    ),
    request = gameplayStateUseClueRequest(kind, path),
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
  const game = gameplayStateUseClueGame(plain, kind),
    games = [game];
  expect(game.controls).toEqual([]);
  expect(game.variables).toEqual([]);
  expect(game.outcomes).toEqual([]);
  const described = await delivery.invoke("analyze-cartridge-gameplay", {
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
  expect({ ...report, game_drafts: [] }).toEqual({ ...plain, game_drafts: [] });
  expect(plain.game_drafts[0]?.identity).toBe("unassigned");
  expect(plain.game_drafts[0]?.draft_text).toContain("自动用途线索：");
  if (kind === "nes-oam-input") nesUses(parent, report, literal, digest);
  else sfcUses(parent, report, literal, digest);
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
      normalized_result: { ...report, state_use_clues: [] },
    }),
  ).toBe(false);
  expect(JSON.stringify(parent)).toBe(snapshot);
}

for (const kind of kinds)
  cliTest(
    `derives ${kind} original state-use candidates without caller meanings through CLI/default SDK`,
    async ({ cli }) => runStateUses(cli, kind),
  );
