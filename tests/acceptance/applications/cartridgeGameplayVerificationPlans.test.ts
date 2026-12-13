import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";
import { parseEvidence, type Evidence } from "../../../src/domain/evidence.js";
import { cartridgeGameplayReportSchema } from "../../../src/domain/gameplay/cartridgeGameplay.js";
import {
  cartridgeGameplayComparisonReportSchema,
  type CartridgeGameplayComparisonReport,
} from "../../../src/domain/gameplay/gameplayComparison.js";
import {
  gameplayComparisonVerificationPlanProgram,
  gameplayComparisonVerificationPlanRequest,
  gameplayComparisonVerificationPlanGame,
} from "../../../src/domain/gameplay/gameplayComparisonVerificationPlans.fixture.js";
import { nesCodeTraceReportSchema } from "../../../src/domain/nesCodeTrace.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest, type TestCli } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
  invokeMcpEvidence,
} from "../../support/cliMcpDelivery.js";
import { assertSourceReferences } from "../../support/cartridgeGameplayDraftAssertions.js";

type Report = CartridgeGameplayComparisonReport;
type Game = ReturnType<typeof gameplayComparisonVerificationPlanGame>;

function planBlock(text: string) {
  expect(text.match(/^输入实验核查说明$/gmu)).toHaveLength(1);
  expect(text.match(/^输入实验核查说明结束。$/gmu)).toHaveLength(1);
  const start = text.indexOf("输入实验核查说明\n"),
    end = text.indexOf("输入实验核查说明结束。"),
    block = text.slice(start, end);
  expect(start).toBeGreaterThan(text.indexOf("玩法规则对照\n"));
  expect(end).toBeGreaterThan(start);
  expect(end).toBeLessThan(text.indexOf("左侧玩法说明（来源 "));
  expect(block).not.toMatch(/^数学(?:输出位)?算例：/gmu);
  return block;
}

function ownPlanSides(
  report: Report,
  parents: { left: Evidence; right: Evidence },
) {
  const block = planBlock(report.game_drafts![0]!.draft_text),
    left = block.indexOf(`左侧独立核查（来源 ${parents.left.evidence_id}）：`),
    right = block.indexOf(
      `右侧独立核查（来源 ${parents.right.evidence_id}）：`,
    );
  expect(left).toBeGreaterThan(0);
  expect(right).toBeGreaterThan(left);
  return { left: block.slice(left, right), right: block.slice(right) };
}

function assertPlans(
  report: Report,
  parents: { left: Evidence; right: Evidence },
) {
  const parts = ownPlanSides(report, parents);
  for (const side of ["left", "right"] as const) {
    const text = parts[side],
      name = side === "left" ? "Left" : "Right",
      other = side === "left" ? "Right" : "Left";
    expect(text).toContain(`${name}Action`);
    expect(text).not.toContain(`${other}Action`);
    expect(text).toMatch(/原玩法条目 \d+，事件 nes-trace:7：/u);
    expect(text).toContain(`${name}Counter`);
    expect(text).not.toContain(`${other}Counter`);
    expect(text).toContain(
      "/code_trace/instructions/6 → /code_trace/instructions/10",
    );
    expect(text).toContain("本次写值参与判断：/code_trace/instructions/10");
    expect(text).toContain(
      "原写入槽：/code_trace/instructions/7/writes/1；原字节位 0。",
    );
    expect(text).toContain("原读取：/code_trace/instructions/8/data_reads/0。");
    const candidate = text
      .split("\n")
      .find((line) =>
        line.includes(`${name}Threshold candidate remains unverified`),
      );
    expect(candidate).toContain("本侧候选结果（调用者解释，待验证）：");
    expect(candidate).toContain("原条件 /code_trace/instructions/10：");
    expect(text).not.toContain(`${other}Threshold`);
    const refs = [...text.matchAll(/\/code_trace\/[A-Za-z0-9_~/-]+/gu)].map(
      (match) => match[0],
    );
    expect(refs.length).toBeGreaterThan(0);
    assertSourceReferences(parents[side].normalized_result, refs);
  }
}

function nativeFacts(parent: Evidence, buttons: number, digest: string) {
  const raw = nesCodeTraceReportSchema.parse(parent.normalized_result);
  expect(raw.artifact.sha256).toBe(digest);
  if (raw.code_trace.status !== "derived")
    throw new Error("Missing original NES trace");
  const trace = raw.code_trace;
  expect(trace.instructions[4]?.data_reads[0]).toMatchObject({
    address: 0x4016,
    value: null,
    known_bits: { mask: 1, value: buttons },
  });
  expect(trace.instructions[6]?.branch_assumption).toBeNull();
  expect(trace.branch_choices_used).toBe(0);
  expect(trace.instructions[7]?.writes.map((write) => write.value)).toEqual(
    buttons === 1 ? [2, 3] : [5, 4],
  );
  expect(trace.controller_updates?.applied).toHaveLength(1);
  return trace;
}

function facts(report: Report, parents: { left: Evidence; right: Evidence }) {
  const row = report.game_drafts?.[0];
  if (row === undefined) throw new Error("Missing canonical comparison game");
  expect(report.assumptions).toMatchObject({
    basis: "controller-buttons-only",
    differences: [
      {
        path: "/controller_updates/0/buttons",
        left: { present: true, value: 1 },
        right: { present: true, value: 0 },
      },
    ],
  });
  expect(report.alignment.paired_instruction_count).toBe(7);
  expect(report.alignment.boundary.reason).toBe("continuation-divergence");
  expect(row.rule_contrasts).toHaveLength(1);
  const contrasts = row.rule_contrasts;
  if (contrasts === undefined)
    throw new Error("Missing original rule contrast");
  for (const side of ["left", "right"] as const) {
    const draft = row[side].draft,
      link = contrasts[0]![side],
      name = side === "left" ? "Left" : "Right",
      other = side === "left" ? "Right" : "Left";
    if (link === null)
      throw new Error("Missing scoped original input condition");
    expect(row[side].source_evidence_id).toBe(parents[side].evidence_id);
    expect(link.condition_ref).toBe("/code_trace/instructions/6");
    const selected = link.rule_summary_indices.map(
      (index) => draft.rule_summaries[index]!,
    );
    expect(selected.length).toBeGreaterThan(0);
    expect(
      selected.every((rule) => rule.condition_ref === link.condition_ref),
    ).toBe(true);
    expect(
      selected
        .flatMap((rule) => rule.candidate_results)
        .flatMap((part) => part.annotation_ids),
    ).not.toContain("threshold-candidate");
    expect(
      draft.rule_summaries.some(
        (rule) =>
          rule.condition_ref === "/code_trace/instructions/10" &&
          rule.candidate_results.some((part) =>
            part.annotation_ids.includes("threshold-candidate"),
          ),
      ),
    ).toBe(true);
    expect(draft.draft_text).toContain(`${name}Counter`);
    expect(draft.draft_text).not.toContain(`${other}Counter`);
    expect(draft.meaning_verification).toBe("unverified");
    for (const statement of draft.statements) {
      assertSourceReferences(
        parents[side].normalized_result,
        statement.source_refs,
      );
      if (statement.basis === "caller-interpretation")
        expect(statement.verification).toBe("unverified-meaning");
    }
  }
  expect(row.meaning_verification).toBe("unverified");
  expect(row.physical_gameplay_observed).toBe(false);
  expect(report.physical_gameplay_observed).toBe(false);
  expect(report.whole_game_rules_complete).toBe(false);
  return row;
}

type ComparisonContext = {
  cli: TestCli;
  client: Awaited<ReturnType<typeof connectTestMcp>>;
  delivery: Awaited<ReturnType<typeof createToolDelivery>>;
  workspace: string;
  left: Evidence;
  right: Evidence;
};

async function invokeComparison(
  context: ComparisonContext,
  selected: Game,
  label: string,
) {
  const { cli, client, delivery, workspace, left, right } = context;
  const input = { left, right, games: [selected] },
    contract = delivery.contract("compare_cartridge_gameplay"),
    workflow = join(workspace, `${label}.json`);
  expect(contract.input(input), JSON.stringify(contract.input.errors)).toBe(
    true,
  );
  await writeFile(workflow, JSON.stringify(input));
  const run = await cli.run({
    arguments: ["compare-cartridge-gameplay", workflow, "--json"],
  });
  expect(run.exitCode, run.stderr).toBe(0);
  expect(
    contract.output(run.json),
    JSON.stringify(contract.output.errors),
  ).toBe(true);
  const evidence = parseEvidence(run.json);
  assert.deepEqual(
    await invokeMcpEvidence(client, "compare_cartridge_gameplay", input),
    evidence,
  );
  assert.deepEqual(
    await invokeMcpEvidence(client, "compare_cartridge_gameplay", {
      left: { kind: "retained-evidence", evidence_id: left.evidence_id },
      right: { kind: "retained-evidence", evidence_id: right.evidence_id },
      games: [selected],
    }),
    evidence,
  );
  expect(evidence.subject).toBeNull();
  expect(evidence.evidence_links).toEqual([
    left.evidence_id,
    right.evidence_id,
  ]);
  expect(evidence.parameters).toEqual({
    left_evidence_id: left.evidence_id,
    right_evidence_id: right.evidence_id,
    games: [selected],
  });
  return {
    evidence,
    report: cartridgeGameplayComparisonReportSchema.parse(
      evidence.normalized_result,
    ),
  };
}

cliTest(
  "keeps controlled input anchors and each side's later verification path distinct through CLI/default SDK after ROM deletion",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory("rea-verification-plans-"),
      client = await connectTestMcp("gameplay-verification-plans"),
      delivery = await createToolDelivery(client, cli, workspace),
      literal = gameplayComparisonVerificationPlanProgram("opposite-branches"),
      path = join(workspace, "verification.nes"),
      digest = createHash("sha256").update(literal.bytes).digest("hex");
    await writeFile(path, literal.bytes);
    const lrequest = gameplayComparisonVerificationPlanRequest(
        "opposite-branches",
        "left",
        path,
      ),
      rrequest = gameplayComparisonVerificationPlanRequest(
        "opposite-branches",
        "right",
        path,
      ),
      left = await delivery.invoke("trace-nes-code", lrequest),
      right = await delivery.invoke("trace-nes-code", rrequest),
      original = JSON.stringify([left, right]);
    expect(left.parameters).toMatchObject(lrequest);
    expect(right.parameters).toMatchObject(rrequest);
    expect(
      createHash("sha256")
        .update(await readFile(path))
        .digest("hex"),
    ).toBe(digest);
    const ltrace = nativeFacts(left, 1, digest),
      rtrace = nativeFacts(right, 0, digest),
      game = gameplayComparisonVerificationPlanGame(
        ltrace,
        rtrace,
        "opposite-branches",
      );
    expect(
      ltrace.instructions.find(
        (item) => item.address === literal.addresses.common_end,
      )?.index,
    ).toBe(14);
    expect(
      rtrace.instructions.find(
        (item) => item.address === literal.addresses.common_end,
      )?.index,
    ).toBe(13);
    await unlink(path);
    const standalone = [];
    for (const [source, scope] of [
      [left, game.left],
      [right, game.right],
    ] as const) {
      const games = [{ id: game.id, title: game.title, ...scope }],
        analyzed = await delivery.invoke("analyze-cartridge-gameplay", {
          source,
          games,
        });
      assert.deepEqual(
        await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
          source: {
            kind: "retained-evidence",
            evidence_id: source.evidence_id,
          },
          games,
        }),
        analyzed,
      );
      standalone.push(
        cartridgeGameplayReportSchema.parse(analyzed.normalized_result)
          .game_drafts[0],
      );
    }

    const context = { cli, client, delivery, workspace, left, right },
      { report, evidence } = await invokeComparison(context, game, "main"),
      row = facts(report, { left, right });
    expect(row.left.draft).toEqual(standalone[0]);
    expect(row.right.draft).toEqual(standalone[1]);
    assertPlans(report, { left, right });
    const late: Game = structuredClone(game);
    late.right.entry_point_ids = ["nes-trace:7"];
    late.right.controls = [];
    late.right.outcomes = late.right.outcomes.filter(
      (outcome) => outcome.id === "threshold-candidate",
    );
    const later = await invokeComparison(context, late, "right-late"),
      lateRow = later.report.game_drafts?.[0];
    expect(lateRow?.rule_contrasts?.[0]?.right).toBeNull();
    expect(
      lateRow?.right.draft.rule_summaries.some(
        (rule) => rule.condition_ref === "/code_trace/instructions/10",
      ),
    ).toBe(true);
    expect(lateRow?.right.draft.draft_text).not.toContain("RightAction");
    const laterParts = ownPlanSides(later.report, { left, right });
    expect(laterParts.left).toContain(
      "LeftThreshold candidate remains unverified",
    );
    expect(laterParts.right).toContain(
      "尚无本侧原输入锚认证的后续核查路线，关联保持未知。",
    );
    expect(laterParts.right).not.toContain("原玩法条目 ");
    expect(laterParts.right).not.toContain("RightAction");
    expect(laterParts.right).not.toContain(
      "RightThreshold candidate remains unverified",
    );
    expect(report.paired_events.every((event) => event.ordinal <= 6)).toBe(
      true,
    );
    expect(JSON.stringify([left, right])).toBe(original);
    const validate = delivery.contract("compare_cartridge_gameplay").output;
    expect(
      validate({
        ...evidence,
        normalized_result: { ...report, verification_plans: [] },
      }),
    ).toBe(false);
  },
);
