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
  gameplayStateUpdateRelationProgram,
  gameplayStateUpdateRelationRequest,
  gameplayStateUpdateRelationGame,
} from "../../../src/domain/gameplay/gameplayStateUpdateRelations.fixture.js";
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

const kinds = ["nes-unknown-adc", "snes-unknown-adc16"] as const;
type Kind = (typeof kinds)[number];
type Literal = ReturnType<typeof gameplayStateUpdateRelationProgram>;
type Report = CartridgeGameplayReport;
type Effect = Report["state_changes"][number];
type Context = { parent: Evidence; literal: Literal; digest: string };
const header = "本次目标前值更新关系",
  footer = "本次目标前值更新关系结束。";

function nesFacts({ parent, literal, digest }: Context) {
  const raw = nesCodeTraceReportSchema.parse(parent.normalized_result);
  expect(raw.artifact.sha256).toBe(digest);
  if (raw.code_trace.status !== "derived") throw new Error("Missing NES trace");
  const read = raw.code_trace.instructions.find(
      (item) => item.address === literal.addresses.read,
    ),
    operation = raw.code_trace.instructions.find(
      (item) => item.address === literal.addresses.operation,
    ),
    carry = raw.code_trace.instructions.find(
      (item) => item.address === literal.addresses.carry,
    ),
    store = raw.code_trace.instructions.find(
      (item) => item.address === literal.addresses.store,
    );
  expect(read?.mnemonic).toBe("LDA");
  expect(read?.data_reads).toHaveLength(1);
  expect(read?.data_reads[0]?.value).toBeNull();
  expect(read?.cpu_after.a).toBeNull();
  expect(carry?.mnemonic).toBe("CLC");
  expect(carry?.cpu_after.c).toBe(false);
  expect(operation?.mnemonic).toBe("ADC");
  expect(operation?.cpu_after.a).toBeNull();
  expect(store?.mnemonic).toBe("STA");
  expect(store?.cpu_after.a).toBeNull();
}

function snesFacts({ parent, literal, digest }: Context) {
  const raw = snesCodeDiscoveryReportSchema.parse(parent.normalized_result);
  expect(raw.cartridge.artifact.sha256).toBe(digest);
  if (raw.discovery.status !== "derived")
    throw new Error("Missing SFC discovery");
  const read = raw.discovery.states.find(
      (state) =>
        state.status === "decoded" && state.address === literal.addresses.read,
    ),
    operation = raw.discovery.states.find(
      (state) =>
        state.status === "decoded" &&
        state.address === literal.addresses.operation,
    ),
    stores = raw.discovery.states.filter(
      (state) =>
        state.status === "decoded" && state.address === literal.addresses.store,
    );
  if (read?.status !== "decoded" || operation?.status !== "decoded")
    throw new Error("Missing original SFC word read/ADC");
  expect(read.instruction.mnemonic).toBe("LDA");
  expect(read.instruction.context_before.m).toBe(false);
  expect(read.data_reads.map((item) => item.value)).toEqual([null, null]);
  expect(operation.instruction.mnemonic).toBe("ADC");
  expect(operation.instruction.context_before.c).toBe(false);
  expect(operation.facts.decimal_mode).toBe(false);
  expect(stores).toHaveLength(1);
  for (const state of stores) {
    if (state.status !== "decoded") throw new Error("Missing original STA");
    expect(state.facts.a_low).toBeNull();
    expect(state.facts.a_high).toBeNull();
    expect(state.ram_writes).toHaveLength(2);
    for (const index of state.ram_writes)
      expect(raw.discovery.ram_writes[index]?.value).toBeNull();
  }
}

function eventRelation(text: string, effect: Effect) {
  const stateStart = text.indexOf("状态行为路线\n"),
    stateEnd = text.indexOf("状态行为路线结束。", stateStart),
    section = text.slice(stateStart, stateEnd),
    heading = new RegExp(
      `^更新事件 \\d+：原指令 ${effect.point.id.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}（`,
      "mu",
    ),
    match = heading.exec(section);
  expect(stateStart).toBeGreaterThanOrEqual(0);
  expect(match).not.toBeNull();
  const start = match!.index,
    next = section.indexOf("\n更新事件 ", start + 1),
    event = section.slice(start, next === -1 ? undefined : next),
    first = event.indexOf(`${header}\n`),
    finish = event.indexOf(footer);
  expect(first).toBeGreaterThanOrEqual(0);
  expect(finish).toBeGreaterThan(first);
  expect(event.match(/^本次目标前值更新关系$/gmu)).toHaveLength(1);
  expect(event.match(/^本次目标前值更新关系结束。$/gmu)).toHaveLength(1);
  return event.slice(first, finish);
}

function selectedRelation(block: string, width: 8 | 16) {
  const marker = `原目标更新函数：${width} 位；`,
    start = block.indexOf(marker),
    next = block.indexOf("\n原目标更新函数：", start + marker.length);
  expect(start).toBeGreaterThanOrEqual(0);
  return block.slice(start, next === -1 ? undefined : next);
}

function assertUpdate(report: Report, context: Context) {
  const { literal, parent } = context,
    effect = report.state_changes.find(
      (item) => item.point.address === literal.addresses.store,
    );
  if (effect === undefined) throw new Error("Missing original store event");
  expect(effect.operation).toBe("store");
  expect(effect.operand_reads ?? []).toEqual([]);
  expect(effect.width_bits).toBe(literal.width_bits);
  expect(effect.write_facts).toHaveLength(literal.width_bits / 8);
  const draft = report.game_drafts[0]!,
    block = eventRelation(draft.draft_text, effect),
    relation = selectedRelation(block, literal.width_bits),
    packets = report.store_before_reads?.filter(
      (packet) => packet.effect_point_id === effect.point.id,
    );
  expect(packets).toHaveLength(literal.width_bits / 8);
  for (const fact of effect.write_facts) {
    expect(fact).toMatchObject({ phase: "store", certainty: "definite" });
    const write = effect.writes.find(
        (item) => item.source_ref === fact.write_ref,
      ),
      packet = packets!.find((item) => item.write_ref === fact.write_ref),
      read = report.memory_accesses.find(
        (item) => item.source_ref === packet?.read_ref,
      );
    if (write === undefined || packet === undefined || read === undefined)
      throw new Error("Missing original before-read/write binding");
    expect(write.value).toBeNull();
    expect(read.value).toBeNull();
    expect(read.space).toBe(write.space);
    expect(read.address).toBe(write.address);
    expect(packet.write_byte_position).toBe(fact.byte_position);
    expect(packet.read_point_id).toBe(read.point_id);
    expect(packet.history.point_ids).toEqual(
      expect.arrayContaining([read.point_id, effect.point.id]),
    );
    expect(relation).toContain(
      `原写入 ${write.source_ref}、逻辑字节 ${fact.byte_position}；目标前值由原读取 ${read.source_ref} 保持至该写入（独立保存前证书）。`,
    );
    assertSourceReferences(parent.normalized_result, packet.source_refs);
  }
  expect(relation).toContain("数学来源域：目标前值来自独立原读取参数");
  expect(relation).toContain("样本值与已知位不冻结为常量");
  const increment = literal.width_bits === 16 ? "$0001" : "$01";
  expect(relation).toContain(
    `认证关系：本原公式域中，保存结果 = (目标前值 + ${increment}) mod ${2 ** literal.width_bits}。`,
  );
  expect(relation).toContain(
    "这是固定模差，不据此命名计数器或推定实际执行次数",
  );
  expect(relation).not.toContain("保存结果恒为");
  expect(relation).not.toContain("保存结果恒等于目标前值");
  expect(relation).toContain("carry_in=0");
  if (literal.width_bits === 16) expect(relation).toContain("decimal_mode=0");
  expect(block).not.toContain("调用者候选胜利");
  expect(block).toContain("按键作用、状态用途和胜负解释仍待验证");
  expect(draft.draft_text).toContain("调用者候选胜利（待验证）");
  expect(draft.meaning_verification).toBe("unverified");
  expect(draft.whole_game_rules_complete).toBe(false);
}

async function runStateUpdate(cli: TestCli, kind: Kind) {
  const workspace = await createTestTempDirectory("rea-state-update-"),
    client = await connectTestMcp(`state-update-${kind}`),
    delivery = await createToolDelivery(client, cli, workspace),
    literal = gameplayStateUpdateRelationProgram(kind),
    path = join(
      workspace,
      `${kind}.${literal.platform === "nes" ? "nes" : "sfc"}`,
    ),
    request = gameplayStateUpdateRelationRequest(kind, path),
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
  if (literal.platform === "nes") nesFacts({ parent, literal, digest });
  else snesFacts({ parent, literal, digest });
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
  const games = [gameplayStateUpdateRelationGame(plain, literal)],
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
  assertUpdate(report, { parent, literal, digest });
  assertGameplayDraftSections(report, parent.normalized_result);
  for (const draft of report.game_drafts)
    for (const statement of draft.statements) {
      assertSourceReferences(parent.normalized_result, statement.source_refs);
      if (statement.basis === "caller-interpretation")
        expect(statement.verification).toBe("unverified-meaning");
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
      normalized_result: { ...report, state_update_relations: [] },
    }),
  ).toBe(false);
}

for (const kind of kinds)
  cliTest(
    `retains ${kind} original before/final-write functions through CLI/default SDK after ROM deletion`,
    async ({ cli }) => runStateUpdate(cli, kind),
  );
