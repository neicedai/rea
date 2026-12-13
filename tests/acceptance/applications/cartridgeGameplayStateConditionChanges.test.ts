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
  gameplayStateConditionChangeProgram,
  gameplayStateConditionChangeRequest,
  gameplayStateConditionChangeGame,
} from "../../../src/domain/gameplay/gameplayStateConditionChanges.fixture.js";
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
  "nes-inc-unknown",
  "snes-inc16-unknown",
  "snes-io-bit-inc",
] as const;
type Kind = (typeof kinds)[number];
type Report = CartridgeGameplayReport;
type Literal = ReturnType<typeof gameplayStateConditionChangeProgram>;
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
        : [gameplayStateConditionChangeGame(original, kind)],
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
function nativeFacts(parent: Evidence, literal: Literal, digest: string) {
  if (literal.platform === "nes") {
    const raw = nesCodeTraceReportSchema.parse(parent.normalized_result);
    expect(raw.artifact.sha256).toBe(digest);
    if (raw.code_trace.status !== "derived")
      throw new Error("Expected actual NES trace");
    const update = raw.code_trace.instructions.find(
      (instruction) => instruction.address === literal.addresses.store,
    );
    expect(update?.data_reads).toMatchObject([{ address: 0x10, value: null }]);
    expect(update?.writes.every((write) => write.value === null)).toBe(true);
  } else {
    const raw = snesCodeDiscoveryReportSchema.parse(parent.normalized_result);
    expect(raw.cartridge.artifact.sha256).toBe(digest);
    if (raw.discovery.status !== "derived")
      throw new Error("Expected actual SFC discovery");
    const update = raw.discovery.states.find(
      (state) =>
        state.status === "decoded" && state.address === literal.addresses.store,
    );
    if (update?.status !== "decoded")
      throw new Error("Missing actual RMW state");
    expect(update.data_reads.map((read) => read.value)).toEqual(
      literal.width_bits === 16 ? [null, null] : [null],
    );
    if (literal.addresses.input !== undefined) {
      const input = raw.discovery.states.find(
        (state) =>
          state.status === "decoded" &&
          state.address === literal.addresses.input,
      );
      expect(
        input?.status === "decoded" ? input.data_reads : null,
      ).toMatchObject([{ cpu_address: 0x4218, value: null }]);
    }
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
function cases(block: string, kind: Kind) {
  const lines = block.split("\n"),
    positions = states.map(([before, after]) =>
      lines.findIndex((line) =>
        line.startsWith(`旧值${truth(before)} → 保存值${truth(after)}：`),
      ),
    );
  expect(positions.every((position) => position >= 0)).toBe(true);
  expect([...positions].sort((left, right) => left - right)).toEqual(positions);
  return states.map(([before, after], index) => {
    const start = positions[index]!,
      finish = positions[index + 1] ?? lines.length,
      impossible =
        kind === "snes-io-bit-inc" ? index === 0 || index === 3 : index === 3,
      selected = lines.slice(start, finish);
    expect(selected[0]).toBe(
      `旧值${truth(before)} → 保存值${truth(after)}：${impossible ? "原公式域内不存在这种真假转换" : "原公式域内存在这种真假转换，另有参数属于其他转换"}。`,
    );
    const examples = selected.filter((line) =>
      line.startsWith("同一组形式参数的数学例："),
    );
    expect(examples).toHaveLength(impossible ? 0 : 1);
    if (impossible) return null;
    const match =
      /^同一组形式参数的数学例：目标前值 \$([0-9A-F]{2,4})，保存值 \$([0-9A-F]{2,4})；分别代入原判断后为(不满足|满足)、(不满足|满足)。$/u.exec(
        examples[0]!,
      );
    if (match === null)
      throw new Error("Missing exact coherent original-domain example");
    const oldValue = Number.parseInt(match[1]!, 16),
      newValue = Number.parseInt(match[2]!, 16),
      modulus = kind === "snes-inc16-unknown" ? 65536 : 256,
      target =
        kind === "nes-inc-unknown" ? 2 : kind === "snes-io-bit-inc" ? 1 : 0;
    expect(newValue).toBe((oldValue + 1) % modulus);
    expect(oldValue === target).toBe(before);
    expect(newValue === target).toBe(after);
    expect(match[3]).toBe(truth(before));
    expect(match[4]).toBe(truth(after));
    const parameters = selected
      .filter((line) => line.startsWith("该例原参数：读取 "))
      .map((line) => {
        const parameter = /^该例原参数：读取 (\/.+) = \$([0-9A-F]{2})。$/u.exec(
          line,
        );
        if (parameter === null)
          throw new Error("Missing complete original parameter assignment");
        return {
          ref: parameter[1]!,
          value: Number.parseInt(parameter[2]!, 16),
        };
      });
    return { oldValue, newValue, parameters };
  });
}
function parameterValue(
  operands: NonNullable<Report["state_changes"][number]["operand_reads"]>,
  example: NonNullable<ReturnType<typeof cases>[number]>,
) {
  let before = 0;
  for (const operand of operands) {
    const parameter = example.parameters.find(
      (item) => item.ref === operand.read_ref,
    );
    if (parameter === undefined || operand.byte_position === null)
      throw new Error("Incomplete logical-byte parameter assignment");
    before += parameter.value * 2 ** (operand.byte_position * 8);
  }
  return before;
}
function assertChanges(
  parent: Evidence,
  report: Report,
  literal: Literal,
  kind: Kind,
) {
  const { block, effect, rule } = ownBlock(report, literal),
    examples = cases(block, kind),
    operands = effect.operand_reads ?? [],
    finals = effect.write_facts.filter(
      (fact) => fact.certainty === "definite" && fact.phase === "rmw-result",
    );
  expect(operands).toHaveLength(literal.width_bits / 8);
  expect(finals).toHaveLength(literal.width_bits / 8);
  for (const final of finals) {
    const write = effect.writes.find(
      (item) => item.source_ref === final.write_ref,
    );
    expect(write?.value).toBeNull();
    expect(write?.address).toBe(
      (literal.platform === "nes" ? 0x10 : 0x900) + final.byte_position!,
    );
  }
  const input =
      kind === "snes-io-bit-inc"
        ? report.input_candidates.find((item) => item.cpu_address === 0x4218)
        : undefined,
    refs =
      input === undefined
        ? operands.map((operand) => operand.read_ref)
        : [input.access_ref];
  for (const example of examples)
    if (example !== null) {
      expect(
        example.parameters.map((parameter) => parameter.ref).sort(),
      ).toEqual([...refs].sort());
      if (kind === "snes-io-bit-inc") {
        expect(example.oldValue).toBe(example.parameters[0]!.value & 1);
        expect([0, 1]).toContain(example.oldValue);
      } else {
        expect(parameterValue(operands, example)).toBe(example.oldValue);
      }
    }
  expect(block).toContain(
    kind === "snes-io-bit-inc"
      ? "参数范围沿原供值公式保留，不能推广为任意旧 RAM 值的规律"
      : "所给样本值不冻结为常量",
  );
  assertSourceReferences(parent.normalized_result, [
    ...refs,
    ...finals.map((final) => final.write_ref),
    ...rule.condition.producer_refs,
    ...rule.condition.predicate_refs,
  ]);
}

for (const kind of kinds)
  cliTest(
    `retains the ${kind} original joint domain through CLI and default SDK`,
    async ({ cli }) => {
      const workspace = await createTestTempDirectory(
          `rea-state-condition-${kind}-`,
        ),
        client = await connectTestMcp(`state-condition-${kind}`);
      try {
        const literal = gameplayStateConditionChangeProgram(kind),
          path = join(
            workspace,
            `${kind}.${literal.platform === "nes" ? "nes" : "sfc"}`,
          ),
          request = gameplayStateConditionChangeRequest(kind, path),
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
        nativeFacts(parent, literal, digest);
        await unlink(path);
        const plain = await project(owner, parent, kind, null),
          caller = await project(owner, parent, kind, plain.report);
        expect({ ...caller.report, game_drafts: [] }).toEqual({
          ...plain.report,
          game_drafts: [],
        });
        expect(plain.report.game_drafts[0]?.identity).toBe("unassigned");
        assertChanges(parent, caller.report, literal, kind);
        expect(
          caller.wire.output({
            ...caller.evidence,
            normalized_result: {
              ...caller.report,
              state_condition_changes: [],
            },
          }),
        ).toBe(false);
      } finally {
        await client.close();
      }
    },
  );
