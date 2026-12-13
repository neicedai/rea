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
  gameplayStateConditionImageProgram,
  gameplayStateConditionImageRequest,
  gameplayStateConditionImageGame,
} from "../../../src/domain/gameplay/gameplayStateConditionImages.fixture.js";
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
  "snes-inc16-unknown",
  "snes-io-bit-inc",
  "snes-io-bit-delta",
] as const;
type Kind = (typeof kinds)[number];
type Report = CartridgeGameplayReport;
type Literal = ReturnType<typeof gameplayStateConditionImageProgram>;
type Owner = {
  cli: TestCli;
  client: Client;
  workspace: string;
  delivery: Awaited<ReturnType<typeof createToolDelivery>>;
};
async function project(
  owner: Owner,
  parent: Evidence,
  kind: Kind,
  original: Report | null,
) {
  const games =
      original === null
        ? null
        : [gameplayStateConditionImageGame(original, kind)],
    input = { source: parent, ...(games === null ? {} : { games }) },
    snapshot = JSON.stringify(input),
    wire = owner.delivery.contract("analyze_cartridge_gameplay"),
    path = join(
      owner.workspace,
      `${kind}-${games === null ? "omitted" : "caller"}.json`,
    );
  await writeFile(path, JSON.stringify(input));
  expect(wire.input(input)).toBe(true);
  const run = await owner.cli.run({
    arguments: ["analyze-cartridge-gameplay", path, "--json"],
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
      ...(games === null ? {} : { games }),
    }),
    evidence,
  );
  expect(JSON.stringify(input)).toBe(snapshot);
  expect(evidence.subject).toEqual(parent.subject);
  expect(evidence.evidence_links).toEqual([parent.evidence_id]);
  expect(evidence.parameters).toEqual({
    source_evidence_id: parent.evidence_id,
    ...(games === null ? {} : { games }),
  });
  if (games !== null)
    expect([
      games[0]!.controls,
      games[0]!.variables,
      games[0]!.outcomes,
    ]).toEqual([[], [], []]);
  const report = cartridgeGameplayReportSchema.parse(
    evidence.normalized_result,
  );
  assertGameplayDraftSections(report, parent.normalized_result);
  return { report, evidence, wire };
}

function nativeFacts(
  parent: Evidence,
  literal: Literal,
  digest: string,
  kind: Kind,
) {
  expect(literal.platform).toBe("snes");
  const raw = snesCodeDiscoveryReportSchema.parse(parent.normalized_result);
  expect(raw.cartridge.artifact.sha256).toBe(digest);
  if (raw.discovery.status !== "derived")
    throw new Error("Expected actual authored SFC discovery");
  const address =
      kind === "snes-io-bit-delta"
        ? literal.addresses.read
        : literal.addresses.store,
    before = raw.discovery.states.find(
      (state) => state.status === "decoded" && state.address === address,
    );
  if (before?.status !== "decoded")
    throw new Error("Missing actual target-before native read");
  expect(before.data_reads.map((read) => read.value)).toEqual(
    literal.width_bits === 16 ? [null, null] : [null],
  );
  if (kind !== "snes-inc16-unknown") {
    const input = raw.discovery.states.find(
      (state) =>
        state.status === "decoded" && state.address === literal.addresses.input,
    );
    expect(input?.status === "decoded" ? input.data_reads : null).toMatchObject(
      [{ cpu_address: 0x4218, value: null }],
    );
  }
}
function ownBlock(report: Report, literal: Literal) {
  const effect = report.state_changes.find(
      (item) => item.point.address === literal.addresses.store,
    ),
    rule = report.conditional_rules.find(
      (item) =>
        item.branch.address === literal.addresses.branch &&
        item.admission === "followed" &&
        item.condition.value,
    );
  if (effect === undefined || rule === undefined)
    throw new Error("Missing original update and selected predicate");
  const text = report.game_drafts[0]!.draft_text,
    entries = text
      .slice(text.indexOf("玩法说明条目\n"), text.indexOf("玩法说明条目结束。"))
      .split(/\n(?=条目 \d+：原事件 )/u),
    selected = entries.filter((entry) =>
      entry.split("\n")[0]?.includes(`：原事件 ${effect.point.id}（`),
    );
  expect(selected).toHaveLength(1);
  const entry = selected[0]!,
    judgment = entry.slice(
      entry.indexOf("该值参与的判断："),
      entry.indexOf("候选含义与缺口："),
    ),
    blocks = judgment
      .split("状态判定转换：\n")
      .slice(1)
      .map((part) => part.slice(0, part.indexOf("状态判定转换结束。"))),
    owned = blocks.filter((block) =>
      block.startsWith(`原出口 ${rule.edge_ref}；`),
    );
  expect(owned).toHaveLength(1);
  const block = owned[0]!;
  expect(block).toContain(`原更新事件 ${effect.point.id}`);
  expect(block).toContain("旧值代入用于数学对照，不表示此前实际执行过该判断");
  expect(block).toContain("不证明实际执行、按键可行性、重复次数或游戏胜负");
  expect(block).not.toContain("Caller");
  expect(report.game_drafts[0]!.meaning_verification).toBe("unverified");
  expect(
    report.game_drafts[0]!.state_summaries.every(
      (row) => row.semantic_role === null,
    ),
  ).toBe(true);
  expect(
    report.game_drafts[0]!.rule_summaries.every(
      (row) => row.candidate_results.length === 0,
    ),
  ).toBe(true);
  return { block, effect, rule };
}

const states = [
  [false, false],
  [false, true],
  [true, false],
  [true, true],
] as const;
const truth = (value: boolean) => (value ? "满足" : "不满足");
function conditions(block: string) {
  const selected = block
    .split("该转换的旧值条件：\n")
    .slice(1)
    .map((part) => part.slice(0, part.indexOf("该转换的旧值条件结束。")));
  expect(selected).toHaveLength(4);
  for (const [index, part] of selected.entries()) {
    const [before, after] = states[index]!;
    expect(part.split("\n")[0]).toBe(
      `原同次转换：旧值${truth(before)} → 保存值${truth(after)}。`,
    );
    expect(part).toContain("可能与保证都只描述本次原参数域");
  }
  return selected;
}
function sets(block: string, kind: Kind) {
  const domain =
      kind === "snes-inc16-unknown"
        ? "[$0000, $FFFF]（共 65536 个值）"
        : kind === "snes-io-bit-inc"
          ? "[$00, $01]（共 2 个值）"
          : "[$00, $FF]（共 256 个值）",
    domainBlocks = block.split("原域旧值范围：\n").slice(1);
  expect(domainBlocks).toHaveLength(1);
  const domainBlock = domainBlocks[0]!.slice(
    0,
    domainBlocks[0]!.indexOf("原域旧值范围结束。"),
  );
  expect(domainBlock).toContain(`原域旧值：${domain}。`);
  expect(domainBlock).toContain("原域之外的值没有按空集全称条件算作保证");
  const expected =
      kind === "snes-inc16-unknown"
        ? [
            "[$0001, $FFFE]（共 65534 个值）",
            "$FFFF（1 个值）",
            "$0000（1 个值）",
            "空集",
          ]
        : kind === "snes-io-bit-inc"
          ? ["空集", "$00（1 个值）", "$01（1 个值）", "空集"]
          : [
              "[$00, $01] ∪ [$03, $FF]（共 255 个值）",
              "$01（1 个值）",
              "$02（1 个值）",
              "$02（1 个值）",
            ],
    guaranteed =
      kind === "snes-io-bit-delta"
        ? ["$00 ∪ [$03, $FF]（共 254 个值）", "空集", "空集", "空集"]
        : expected,
    cases = conditions(block);
  for (const [index, part] of cases.entries()) {
    expect(part).toContain(`可能旧值：${expected[index]}。`);
    expect(part).toContain(`保证旧值：${guaranteed[index]}。`);
    expect(part).not.toContain("未知；");
    if (kind !== "snes-io-bit-delta")
      expect(part).not.toContain("不能单独保证");
  }
  return cases;
}
function example(block: string, label: string) {
  const lines = block.split("\n"),
    line = lines.find((value) => value.startsWith(`${label}：`)),
    match =
      line === undefined
        ? null
        : new RegExp(
            `^${label}：旧比较值 \\$([0-9A-F]{2}) → 保存后的比较值 \\$([0-9A-F]{2})。$`,
            "u",
          ).exec(line);
  if (match === null)
    throw new Error("Missing exact same-old-value complete example");
  const parameters = lines
    .filter((value) => value.startsWith(`${label}的原参数：读取 `))
    .map((value) => {
      const prefix = `${label}的原参数：读取 `,
        parameter = /^(\/.+) = \$([0-9A-F]{2})。$/u.exec(
          value.slice(prefix.length),
        );
      if (parameter === null)
        throw new Error("Missing original complete parameter line");
      return { ref: parameter[1]!, value: Number.parseInt(parameter[2]!, 16) };
    });
  return {
    before: Number.parseInt(match[1]!, 16),
    after: Number.parseInt(match[2]!, 16),
    parameters,
  };
}
function pairedExamples(
  block: string,
  index: number,
  inputRef: string,
  beforeRef: string,
) {
  const matching = example(block, "本转换数学例"),
    alternative = example(block, "另一转换数学例"),
    before = index < 2 ? 1 : 2,
    state = states[index]!;
  expect(block).toContain(
    `同一旧值 $0${before} 不能单独保证本转换；以下两组完整参数分别属于本转换和其补集。`,
  );
  for (const pair of [matching, alternative]) {
    expect(pair.before).toBe(before);
    expect(pair.parameters.map((parameter) => parameter.ref).sort()).toEqual(
      [inputRef, beforeRef].sort(),
    );
    const input = pair.parameters.find(
        (parameter) => parameter.ref === inputRef,
      ),
      target = pair.parameters.find((parameter) => parameter.ref === beforeRef);
    expect(target?.value).toBe(before);
    expect(pair.after).toBe((before + (input!.value & 1)) & 255);
  }
  expect(matching.before === 2).toBe(state[0]);
  expect(matching.after === 2).toBe(state[1]);
  expect(
    (alternative.before === 2) === state[0] &&
      (alternative.after === 2) === state[1],
  ).toBe(false);
}
function assertImages(
  parent: Evidence,
  report: Report,
  literal: Literal,
  kind: Kind,
) {
  const { block, effect, rule } = ownBlock(report, literal),
    cases = sets(block, kind),
    finals = effect.write_facts.filter(
      (fact) => fact.phase !== "rmw-dummy" && fact.certainty === "definite",
    ),
    input = report.input_candidates.find(
      (candidate) => candidate.cpu_address === 0x4218,
    ),
    point = report.points.find(
      (point) => point.address === literal.addresses.read,
    ),
    before = report.memory_accesses.find(
      (access) =>
        access.kind === "read" &&
        access.point_id === point?.id &&
        access.address === 0x900,
    );
  expect(finals).toHaveLength(literal.width_bits / 8);
  for (const final of finals)
    expect(
      effect.writes.find((write) => write.source_ref === final.write_ref)
        ?.value,
    ).toBeNull();
  if (kind === "snes-io-bit-delta") {
    if (input === undefined || before === undefined)
      throw new Error("Missing the two independent original reads");
    expect(before.source_ref).not.toBe(input.access_ref);
    for (const [index, part] of cases.entries())
      pairedExamples(part, index, input.access_ref, before.source_ref);
    expect(report.memory_flows?.some((flow) => flow.address === 0x901)).toBe(
      true,
    );
  } else if (kind === "snes-io-bit-inc") {
    expect(input).toBeDefined();
    expect(block).toContain(
      "参数范围沿原供值公式保留，不能推广为任意旧 RAM 值的规律",
    );
  }
  assertSourceReferences(parent.normalized_result, [
    ...finals.map((final) => final.write_ref),
    ...rule.condition.producer_refs,
    ...rule.condition.predicate_refs,
    ...(input === undefined ? [] : [input.access_ref]),
    ...(before === undefined ? [] : [before.source_ref]),
  ]);
}
for (const kind of kinds)
  cliTest(
    `retains the ${kind} possible and guaranteed old values through CLI and default SDK`,
    async ({ cli }) => {
      const workspace = await createTestTempDirectory(
          `rea-state-condition-${kind}-`,
        ),
        client = await connectTestMcp(`state-condition-${kind}`);
      try {
        const literal = gameplayStateConditionImageProgram(kind),
          path = join(
            workspace,
            `${kind}.${literal.platform === "nes" ? "nes" : "sfc"}`,
          ),
          request = gameplayStateConditionImageRequest(kind, path),
          digest = createHash("sha256").update(literal.bytes).digest("hex"),
          delivery = await createToolDelivery(client, cli, workspace),
          owner = { cli, client, workspace, delivery },
          operation =
            literal.platform === "nes"
              ? "trace_nes_code"
              : "discover_snes_code",
          wire = delivery.contract(operation);
        expect(request).toHaveProperty(
          literal.platform === "nes" ? "max_instructions" : "max_work_items",
          literal.platform === "nes" ? 64 : 128,
        );
        await writeFile(path, literal.bytes);
        expect(wire.input(request)).toBe(true);
        const run = await cli.run({
          arguments: [
            literal.platform === "nes"
              ? "trace-nes-code"
              : "discover-snes-code",
            JSON.stringify(request),
            "--json",
          ],
        });
        expect(run.exitCode, run.stderr).toBe(0);
        expect(wire.output(run.json)).toBe(true);
        const parent = parseEvidence(run.json);
        assert.deepEqual(
          await invokeMcpEvidence(client, operation, request),
          parent,
        );
        nativeFacts(parent, literal, digest, kind);
        await unlink(path);
        const plain = await project(owner, parent, kind, null),
          caller = await project(owner, parent, kind, plain.report);
        expect({ ...caller.report, game_drafts: [] }).toEqual({
          ...plain.report,
          game_drafts: [],
        });
        expect(plain.report.game_drafts[0]?.identity).toBe("unassigned");
        assertImages(parent, caller.report, literal, kind);
        expect(
          caller.wire.output({
            ...caller.evidence,
            normalized_result: {
              ...caller.report,
              state_condition_images: [],
            },
          }),
        ).toBe(false);
      } finally {
        await client.close();
      }
    },
  );
