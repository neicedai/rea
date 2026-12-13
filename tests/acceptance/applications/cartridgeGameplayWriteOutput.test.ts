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
  gameplayWriteOutputProgram,
  gameplayWriteOutputRequest,
  gameplayWriteOutputGame,
} from "../../../src/domain/gameplay/gameplayWriteOutput.fixture.js";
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

const cases = ["fc-known-copy", "sfc-chain-and0"] as const;
type Kind = (typeof cases)[number];
type Fixture = ReturnType<typeof gameplayWriteOutputProgram>;
type Effect = CartridgeGameplayReport["state_changes"][number];
const footer = "状态写值分析结束。";
const masks = (sensitive: string, insensitive: string) =>
  `保存值数学敏感位 ${sensitive}；数学不敏感位 ${insensitive}；未知位 $00`;

function nativeFacts(parent: Evidence, fixture: Fixture, digest: string) {
  if (fixture.platform === "nes") {
    const raw = nesCodeTraceReportSchema.parse(parent.normalized_result);
    expect(raw.artifact.sha256).toBe(digest);
    if (raw.code_trace.status !== "derived")
      throw new Error("Missing NES trace");
    const input = raw.code_trace.instructions.find(
        (item) => item.address === fixture.addresses.input,
      ),
      masked = raw.code_trace.instructions.find(
        (item) => item.address === fixture.addresses.mask,
      ),
      output = raw.code_trace.instructions.find(
        (item) => item.address === fixture.addresses.output,
      );
    if (input === undefined)
      throw new Error("Missing original controller read");
    expect(input.cpu_after.a).toBeNull();
    expect(input.data_reads).toHaveLength(1);
    expect(input.data_reads[0]).toMatchObject({
      address: 0x4016,
      value: null,
      known_bits: { mask: 1, value: 1 },
    });
    expect(input.cpu_after).toHaveProperty("register_bits.a", {
      mask: 1,
      value: 1,
    });
    expect(masked?.mnemonic).toBe("AND");
    expect(masked?.cpu_after.a).toBe(1);
    expect(output?.mnemonic).toBe("STA");
    expect(output?.cpu_after.a).toBe(1);
    return;
  }
  const raw = snesCodeDiscoveryReportSchema.parse(parent.normalized_result);
  expect(raw.cartridge.artifact.sha256).toBe(digest);
  if (raw.discovery.status !== "derived")
    throw new Error("Missing SFC discovery");
  const outputs = raw.discovery.states.filter(
      (state) => state.address === fixture.addresses.output,
    ),
    comparisons = raw.discovery.states.filter(
      (state) => state.address === fixture.addresses.compare,
    );
  expect(outputs.length).toBeGreaterThan(0);
  expect(comparisons.length).toBeGreaterThan(0);
  for (const state of outputs) {
    if (state.status !== "decoded") throw new Error("Missing actual INC");
    expect(state.instruction.mnemonic).toBe("INC");
    expect(state.ram_writes.length).toBeGreaterThan(0);
    for (const index of state.ram_writes)
      expect(raw.discovery.ram_writes[index]?.value).toBeNull();
  }
  for (const state of comparisons) {
    if (state.status !== "decoded") throw new Error("Missing original CMP");
    expect(state.facts.a_low).toBe(0);
    expect(state.facts_after.condition_flags.zero).toBe(true);
  }
}

function writeSection(text: string) {
  expect(text.match(/^状态写值分析$/gmu)).toHaveLength(1);
  expect(text.match(/^状态写值分析结束。$/gmu)).toHaveLength(1);
  const start = text.indexOf("状态写值分析\n"),
    finish = text.indexOf(footer);
  expect(start).toBeGreaterThan(text.indexOf("玩法导读\n"));
  expect(finish).toBeGreaterThan(start);
  expect(text.indexOf("\n待核查清单\n")).toBeGreaterThan(finish);
  return text.slice(start, finish);
}

function effectBlock(section: string, effect: Effect) {
  const marker = `原写值上下文：指令 ${effect.point.id}（`,
    start = section.indexOf(marker),
    next = section.indexOf("\n原写值上下文：", start);
  expect(start).toBeGreaterThanOrEqual(0);
  return section.slice(start, next === -1 ? undefined : next);
}

function witnessExamples(block: string, writeRef: string, kind: Kind) {
  const examples = [
    ...block.matchAll(
      /^数学输出位算例：只将此输入的位 (\d+) 从形式字节 \$([0-9A-F]+) 改为 \$([0-9A-F]+)，原写入 (\S+) 的逻辑字节 (\d+)、输出位 (\d+) 为 ([01]) → ([01])；其余形式读取同值：(.+)。$/gmu,
    ),
  ];
  expect(examples).toHaveLength(kind === "fc-known-copy" ? 1 : 8);
  const seen = new Set<number>();
  for (const match of examples) {
    const inputBit = Number(match[1]),
      zero = Number.parseInt(match[2]!, 16),
      one = Number.parseInt(match[3]!, 16),
      outputBit = Number(match[6]);
    expect(seen.has(inputBit)).toBe(false);
    seen.add(inputBit);
    expect(zero ^ one).toBe(1 << inputBit);
    expect(match[4]).toBe(writeRef);
    expect(Number(match[5])).toBe(0);
    expect(outputBit).toBeGreaterThanOrEqual(0);
    expect(outputBit).toBeLessThan(8);
    // Independent closed-form oracle for these authored bytes; no CPU replay or solver.
    const output = (value: number) =>
      kind === "fc-known-copy" ? value & 1 : (value + 2) & 255;
    expect(Number(match[7])).toBe((output(zero) >>> outputBit) & 1);
    expect(Number(match[8])).toBe((output(one) >>> outputBit) & 1);
    expect(match[7]).not.toBe(match[8]);
    expect(match[9]).toBe("无其他参数");
  }
  expect([...seen].sort((a, b) => a - b)).toEqual(
    kind === "fc-known-copy" ? [0] : [0, 1, 2, 3, 4, 5, 6, 7],
  );
}

function assertOutput(
  report: CartridgeGameplayReport,
  parent: Evidence,
  fixture: Fixture,
  kind: Kind,
) {
  expect(fixture.kind).toBe(kind);
  const effect = report.state_changes.find(
      (item) => item.point.address === fixture.addresses.output,
    ),
    input = report.input_candidates.find(
      (item) =>
        item.cpu_address === (fixture.platform === "nes" ? 0x4016 : 0x4218),
    ),
    draft = report.game_drafts[0]!;
  if (effect === undefined || input === undefined)
    throw new Error("Missing original write/input identity");
  expect(effect.operation).toBe(
    fixture.platform === "nes" ? "store" : "increment",
  );
  expect(effect.width_bits).toBe(8);
  const final = effect.write_facts.filter((fact) => fact.phase !== "rmw-dummy");
  expect(final).toHaveLength(1);
  expect(final[0]).toMatchObject({
    byte_position: 0,
    certainty: "definite",
    phase: fixture.platform === "nes" ? "store" : "rmw-result",
  });
  const write = effect.writes.find(
    (item) => item.source_ref === final[0]!.write_ref,
  );
  expect(write?.value).toBe(fixture.platform === "nes" ? 1 : null);
  const section = writeSection(draft.draft_text),
    block = effectBlock(section, effect),
    sensitive = fixture.platform === "nes" ? "$01" : "$FF",
    insensitive = fixture.platform === "nes" ? "$FE" : "$00";
  expect(block).toContain(`历史最终写入：${write!.source_ref}；`);
  expect(block).toContain(`原输入读取 ${input.access_ref}：`);
  expect(block).toContain(masks(sensitive, insensitive));
  expect(block).toContain(
    `原写入 ${write!.source_ref}、逻辑字节 0 的八位向量：数学敏感位 ${sensitive}；不敏感位 ${insensitive}；未知位 $00。`,
  );
  expect(block.match(/^原写入 .+、逻辑字节 0、输出位 \d+：/gmu)).toHaveLength(
    8,
  );
  for (const fact of effect.write_facts)
    if (fact.phase === "rmw-dummy")
      expect(block).not.toContain(`历史最终写入：${fact.write_ref}`);
  assertSourceReferences(parent.normalized_result, effect.source_refs);
  witnessExamples(block, write!.source_ref, kind);
  if (fixture.platform === "nes") {
    expect(
      report.memory_accesses.find(
        (read) => read.source_ref === input.access_ref,
      ),
    ).toMatchObject({
      value: null,
      bits: { known_mask: 1, value: 1 },
    });
    expect(effect.operand_reads ?? []).toEqual([]);
    expect(block).toContain("形式字节 $00 改为 $01");
  } else {
    const suppliers = [
      ...block.matchAll(/^原供值证明：写入 (\S+) → 实际读取 (\S+)（/gmu),
    ];
    expect(suppliers).toHaveLength(3);
    for (const [, writeRef, readRef] of suppliers) {
      const flow = report.memory_flows.find(
        (flow) => flow.write_ref === writeRef && flow.read_ref === readRef,
      );
      expect(flow?.qualification).toBe("local-path-last-writer");
      assertSourceReferences(parent.normalized_result, flow!.source_refs);
    }
    const rule = report.conditional_rules.find(
        (item) =>
          item.branch.address === fixture.addresses.branch &&
          item.admission === "followed",
      ),
      condition = (
        draft.draft_text.match(
          /^原输入条件筛选分析：\n[\s\S]*?^原输入条件筛选分析结束。$/gmu,
        ) ?? []
      ).find(
        (part) =>
          part.includes(`数学上下文：原出口 ${rule?.edge_ref}；`) &&
          part.includes(
            `原输入读取 ${input.access_ref}：数学敏感位 $00；数学不敏感位 $FF；未知位 $00。`,
          ),
      );
    expect(rule).toBeDefined();
    expect(condition).toBeDefined();
    expect(condition).not.toContain("数学输入算例（位");
  }
  expect(section).toContain("原读取值与已知位记录不是字面常量");
  expect(section).toContain("不同算例各自独立，不能混成一次共同执行");
  expect(section).toContain("未执行游戏或构造实际按键反事实");
  expect(draft.meaning_verification).toBe("unverified");
  expect(draft.whole_game_rules_complete).toBe(false);
  assertGameplayDraftSections(report, parent.normalized_result);
}

async function runOutput(cli: TestCli, kind: Kind) {
  const workspace = await createTestTempDirectory("rea-write-output-"),
    client = await connectTestMcp(`cartridge-write-output-${kind}`),
    delivery = await createToolDelivery(client, cli, workspace),
    fixture = gameplayWriteOutputProgram(kind),
    path = join(
      workspace,
      `${kind}.${fixture.platform === "nes" ? "nes" : "sfc"}`,
    ),
    request = gameplayWriteOutputRequest(kind, path),
    digest = createHash("sha256").update(fixture.bytes).digest("hex");
  await writeFile(path, fixture.bytes);
  const parent = await delivery.invoke(
      fixture.platform === "nes" ? "trace-nes-code" : "discover-snes-code",
      request,
    ),
    snapshot = JSON.stringify(parent);
  expect(parent.parameters).toMatchObject(request);
  expect(
    createHash("sha256")
      .update(await readFile(path))
      .digest("hex"),
  ).toBe(digest);
  nativeFacts(parent, fixture, digest);
  await unlink(path);
  const evidence = await delivery.invoke("analyze-cartridge-gameplay", {
      source: parent,
    }),
    report = cartridgeGameplayReportSchema.parse(evidence.normalized_result);
  assert.deepEqual(
    await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
      source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
    }),
    evidence,
  );
  const games = [gameplayWriteOutputGame(report, fixture)],
    described = await delivery.invoke("analyze-cartridge-gameplay", {
      source: parent,
      games,
    }),
    caller = cartridgeGameplayReportSchema.parse(described.normalized_result);
  assert.deepEqual(
    await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
      source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
      games,
    }),
    described,
  );
  expect(JSON.stringify({ ...caller, game_drafts: [] })).toBe(
    JSON.stringify({ ...report, game_drafts: [] }),
  );
  assertOutput(caller, parent, fixture, kind);
  for (const draft of caller.game_drafts)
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
      normalized_result: { ...caller, write_outputs: [] },
    }),
  ).toBe(false);
}

for (const kind of cases)
  cliTest(
    `retains ${kind} historical output mathematics through CLI/default SDK after ROM deletion`,
    async ({ cli }) => runOutput(cli, kind),
  );
