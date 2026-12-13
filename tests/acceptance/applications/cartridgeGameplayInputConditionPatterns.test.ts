import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";
import type { Client } from "@modelcontextprotocol/client";
import { parseEvidence, type Evidence } from "../../../src/domain/evidence.js";
import {
  cartridgeGameplayReportSchema,
  type CartridgeGameplayReport,
} from "../../../src/domain/gameplay/cartridgeGameplay.js";
import {
  gameplayInputConditionPatternProgram,
  gameplayInputConditionPatternRequest,
  gameplayInputConditionPatternGame,
} from "../../../src/domain/gameplay/gameplayInputConditionPatterns.fixture.js";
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

const kinds = ["sfc-all3", "sfc-any3", "sfc-partial3"] as const;
type Kind = (typeof kinds)[number];
type Literal = ReturnType<typeof gameplayInputConditionPatternProgram>;
type Report = CartridgeGameplayReport;
type Delivery = Awaited<ReturnType<typeof createToolDelivery>>;
type Owner = {
  cli: TestCli;
  client: Client;
  workspace: string;
  delivery: Delivery;
};
async function project(
  owner: Owner,
  parent: Evidence,
  kind: Kind,
  sourceReport: Report | null,
) {
  const caller = sourceReport !== null,
    games = caller
      ? [gameplayInputConditionPatternGame(sourceReport, kind)]
      : [],
    input = { source: parent, ...(caller ? { games } : {}) },
    original = JSON.stringify(input),
    wire = owner.delivery.contract("analyze_cartridge_gameplay"),
    file = join(
      owner.workspace,
      `${kind}-${caller ? "caller" : "omitted"}.json`,
    );
  expect(wire.input(input)).toBe(true);
  await writeFile(file, JSON.stringify(input));
  const run = await owner.cli.run({
    arguments: ["analyze-cartridge-gameplay", file, "--json"],
  });
  expect(run.exitCode, run.stderr).toBe(0);
  expect(wire.output(run.json)).toBe(true);
  const evidence = parseEvidence(run.json);
  assert.deepEqual(
    await invokeMcpEvidence(owner.client, "analyze_cartridge_gameplay", input),
    evidence,
  );
  assert.deepEqual(
    await invokeMcpEvidence(owner.client, "analyze_cartridge_gameplay", {
      source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
      ...(caller ? { games } : {}),
    }),
    evidence,
  );
  expect(JSON.stringify(input)).toBe(original);
  expect(evidence.subject).toEqual(parent.subject);
  expect(evidence.evidence_links).toEqual([parent.evidence_id]);
  expect(evidence.parameters).toEqual({
    source_evidence_id: parent.evidence_id,
    ...(caller ? { games } : {}),
  });
  const report = cartridgeGameplayReportSchema.parse(
    evidence.normalized_result,
  );
  assertGameplayDraftSections(report, parent.normalized_result);
  expect(report.coverage.whole_game_rules_complete).toBe(false);
  if (caller)
    expect([
      games[0]!.controls,
      games[0]!.variables,
      games[0]!.outcomes,
    ]).toEqual([[], [], []]);
  return { evidence, report, wire };
}
function nativeFacts(
  parent: Evidence,
  literal: Literal,
  digest: string,
  kind: Kind,
) {
  const raw = snesCodeDiscoveryReportSchema.parse(parent.normalized_result);
  expect(raw.cartridge.artifact.sha256).toBe(digest);
  if (raw.discovery.status !== "derived")
    throw new Error("Expected real authored discovery");
  const at = (address: number) => {
    const states =
      raw.discovery.status === "derived"
        ? raw.discovery.states.filter(
            (state) => state.status === "decoded" && state.address === address,
          )
        : [];
    expect(states).toHaveLength(1);
    const state = states[0];
    if (state?.status !== "decoded")
      throw new Error("Missing original decoded instruction");
    return state;
  };
  for (const [name, address] of [
    ["first", 0x4218],
    ["second", 0x4219],
    ["third", kind === "sfc-partial3" ? 0x902 : 0x421a],
  ] as const) {
    const read = at(literal.addresses[name]!);
    expect(read.data_reads).toMatchObject([
      { cpu_address: address, value: null },
    ]);
  }
  expect(at(literal.addresses.compare!).instruction.mnemonic).toBe("CMP");
  expect(
    at(literal.addresses.compare!).instruction.source_bytes.map(
      (byte) => byte.value,
    ),
  ).toEqual([0xc9, kind === "sfc-any3" ? 0 : 7]);
  expect(raw.discovery.frontiers).toEqual([]);
  return raw;
}
function ownCondition(report: Report, literal: Literal, kind: Kind) {
  const effect = report.state_changes.find(
      (item) => item.point.address === literal.addresses.increment,
    ),
    rule = report.conditional_rules.find(
      (item) =>
        item.branch.address === literal.addresses.branch &&
        item.admission === "followed" &&
        item.condition.value === (kind !== "sfc-any3"),
    );
  if (effect === undefined || rule === undefined)
    throw new Error("Missing original condition and scoped update");
  const overview = report.game_drafts[0]!.draft_text,
    start = overview.indexOf("玩法说明条目\n"),
    finish = overview.indexOf("玩法说明条目结束。"),
    entries = overview.slice(start, finish).split(/\n(?=条目 \d+：原事件 )/u),
    owned = entries.filter((entry) =>
      entry.split("\n")[0]?.includes(`：原事件 ${effect.point.id}（`),
    );
  expect(owned).toHaveLength(1);
  const entry = owned[0]!,
    judgment = entry.slice(
      entry.indexOf("该值参与的判断："),
      entry.indexOf("候选含义与缺口："),
    ),
    blocks = judgment
      .split("输入组合条件：\n")
      .slice(1)
      .map((part) => part.slice(0, part.indexOf("输入组合条件结束。"))),
    selected = blocks.filter((block) =>
      block.startsWith(`原出口 ${rule.edge_ref}；`),
    );
  expect(selected).toHaveLength(1);
  const block = selected[0]!;
  expect(block).toContain("各次原读取、原模式假设和未知来源保留各自资格");
  expect(block).toContain(
    "公式关系不证明跨读取同时按键、实际动作执行或游戏胜负",
  );
  expect(block).not.toContain("数学输出位算例：");
  expect(block).not.toContain("Caller");
  expect(entry).toContain("详情导航：");
  expect(
    report.game_drafts[0]!.rule_summaries.every(
      (summary) => summary.candidate_results.length === 0,
    ),
  ).toBe(true);
  expect(
    report.game_drafts[0]!.state_summaries.every(
      (summary) => summary.semantic_role === null,
    ),
  ).toBe(true);
  return { block, rule, effect };
}
function assertPattern(
  report: Report,
  literal: Literal,
  kind: Kind,
  parent: Evidence,
) {
  const { block, rule, effect } = ownCondition(report, literal, kind),
    first = report.memory_accesses.find(
      (read) =>
        read.point_id ===
          report.points.find(
            (point) => point.address === literal.addresses.first,
          )?.id &&
        read.kind === "read" &&
        read.purpose === "data",
    ),
    second = report.memory_accesses.find(
      (read) =>
        read.point_id ===
          report.points.find(
            (point) => point.address === literal.addresses.second,
          )?.id &&
        read.kind === "read" &&
        read.purpose === "data",
    ),
    third = report.memory_accesses.find(
      (read) =>
        read.point_id ===
          report.points.find(
            (point) => point.address === literal.addresses.third,
          )?.id &&
        read.kind === "read" &&
        read.purpose === "data",
    );
  if (first === undefined || second === undefined || third === undefined)
    throw new Error("Missing exact three original reads");
  expect(
    new Set([first.source_ref, second.source_ref, third.source_ref]).size,
  ).toBe(3);
  expect(block).toContain(`原读取 ${first.source_ref} 的位 0 = 1`);
  expect(block).toContain(`原读取 ${second.source_ref} 的位 1 = 1`);
  if (kind === "sfc-partial3") {
    expect(report.input_candidates).toHaveLength(2);
    expect(block).toContain("必要输入位：");
    expect(block).toContain("未将这些必要位当作完整充分条件");
    expect(block).not.toContain(`原读取 ${third.source_ref} 的位 2`);
    expect(block).not.toContain("完整合取条件：");
    expect(block).not.toContain("完整析取条件：");
    expect(block).not.toContain("逐项充分输入位：");
  } else {
    expect(report.input_candidates).toHaveLength(3);
    expect(block).toContain(`原读取 ${third.source_ref} 的位 2 = 1`);
    expect(block).toContain(
      kind === "sfc-all3" ? "完整合取条件：" : "完整析取条件：",
    );
    expect(block).toContain(
      kind === "sfc-all3"
        ? "这些原读取位条件的合取与该原判断公式等价"
        : "所列析取与该公式等价",
    );
  }
  expect(
    rule.effects.some((update) => update.point.id === effect.point.id),
  ).toBe(true);
  assertSourceReferences(parent.normalized_result, [
    ...rule.condition.producer_refs,
    ...rule.condition.predicate_refs,
    first.source_ref,
    second.source_ref,
    third.source_ref,
  ]);
  expect(report.game_drafts[0]!.meaning_verification).toBe("unverified");
}

for (const kind of kinds)
  cliTest(
    `explains the original ${kind} condition through CLI and default SDK without gameplay claims`,
    async ({ cli }) => {
      const workspace = await createTestTempDirectory(
          `rea-condition-pattern-${kind}-`,
        ),
        client = await connectTestMcp(`condition-pattern-${kind}`);
      try {
        const literal = gameplayInputConditionPatternProgram(kind),
          path = join(workspace, `${kind}.sfc`),
          digest = createHash("sha256").update(literal.bytes).digest("hex"),
          request = gameplayInputConditionPatternRequest(kind, path),
          delivery = await createToolDelivery(client, cli, workspace),
          owner = { cli, client, workspace, delivery },
          wire = delivery.contract("discover_snes_code");
        expect(request).toHaveProperty("max_work_items", 128);
        await writeFile(path, literal.bytes);
        expect(wire.input(request)).toBe(true);
        const run = await cli.run({
          arguments: ["discover-snes-code", JSON.stringify(request), "--json"],
        });
        expect(run.exitCode, run.stderr).toBe(0);
        expect(wire.output(run.json)).toBe(true);
        const parent = parseEvidence(run.json);
        assert.deepEqual(
          await invokeMcpEvidence(client, "discover_snes_code", request),
          parent,
        );
        nativeFacts(parent, literal, digest, kind);
        await unlink(path);
        const plain = await project(owner, parent, kind, null),
          caller = await project(owner, parent, kind, plain.report);
        expect({ ...plain.report, game_drafts: [] }).toEqual({
          ...caller.report,
          game_drafts: [],
        });
        expect(plain.report.game_drafts[0]?.identity).toBe("unassigned");
        assertPattern(caller.report, literal, kind, parent);
        expect(
          caller.wire.output({
            ...caller.evidence,
            normalized_result: {
              ...caller.report,
              input_condition_patterns: [],
            },
          }),
        ).toBe(false);
      } finally {
        await client.close();
      }
    },
  );
