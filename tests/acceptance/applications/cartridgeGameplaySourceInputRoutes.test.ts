import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";
import type { Evidence } from "../../../src/domain/evidence.js";
import {
  cartridgeGameplayReportSchema,
  type CartridgeGameplayReport,
} from "../../../src/domain/gameplay/cartridgeGameplay.js";
import { cartridgeGameplayComparisonReportSchema } from "../../../src/domain/gameplay/gameplayComparison.js";
import {
  gameplaySourceInputRouteProgram,
  gameplaySourceInputRouteRequest,
  gameplaySourceInputRouteGame,
  gameplaySourceInputRouteSingleGame,
} from "../../../src/domain/gameplay/gameplaySourceInputRoutes.fixture.js";
import type { GameplayGameInput } from "../../../src/domain/gameplay/gameplayExplanation.js";
import { nesCodeTraceReportSchema } from "../../../src/domain/nesCodeTrace.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
  invokeMcpEvidence,
} from "../../support/cliMcpDelivery.js";
import { assertSourceReferences } from "../../support/cartridgeGameplayDraftAssertions.js";

type Report = CartridgeGameplayReport;
function sourceBlock(text: string) {
  expect(text.match(/^自动输入来源路线$/gmu)).toHaveLength(1);
  expect(text.match(/^自动输入来源路线结束。$/gmu)).toHaveLength(1);
  const start = text.indexOf("自动输入来源路线\n"),
    end = text.indexOf("自动输入来源路线结束。");
  expect(end).toBeGreaterThan(start);
  return text.slice(start, end);
}
function originalRefs(raw: unknown, text: string) {
  const refs = [...text.matchAll(/\/code_trace\/[A-Za-z0-9_~/-]+/gu)].map(
    (match) => match[0],
  );
  expect(refs.length).toBeGreaterThan(0);
  assertSourceReferences(raw, refs);
}
function native(parent: Evidence, digest: string, buttons: number) {
  const raw = nesCodeTraceReportSchema.parse(parent.normalized_result);
  expect(raw.artifact.sha256).toBe(digest);
  if (raw.code_trace.status !== "derived")
    throw new Error("Missing authentic NES trace");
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
  return trace;
}
type AnalysisContext = {
  client: Awaited<ReturnType<typeof connectTestMcp>>;
  delivery: Awaited<ReturnType<typeof createToolDelivery>>;
};
async function analyze(
  context: AnalysisContext,
  source: Evidence,
  games?: readonly GameplayGameInput[],
) {
  const { client, delivery } = context;
  const input = { source, ...(games === undefined ? {} : { games }) },
    result = await delivery.invoke("analyze-cartridge-gameplay", input);
  assert.deepEqual(
    await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
      source: {
        kind: "retained-evidence",
        evidence_id: source.evidence_id,
      },
      ...(games === undefined ? {} : { games }),
    }),
    result,
  );
  expect(result.evidence_links).toEqual([source.evidence_id]);
  expect(result.parameters).toEqual({
    source_evidence_id: source.evidence_id,
    ...(games === undefined ? {} : { games }),
  });
  return cartridgeGameplayReportSchema.parse(result.normalized_result);
}

function sourceLabels(text: string) {
  expect(text).toContain("A（标准手柄端口 1");
  expect(text).toContain("测试掩码 $1");
  expect(text).toContain("路线尚无已关联的候选结果解释。");
}

function automatic(report: Report, parent: Evidence) {
  const draft = report.game_drafts[0];
  if (draft === undefined) throw new Error("Missing original source draft");
  const text = sourceBlock(draft.draft_text);
  expect(text).toContain("来源路线 1");
  sourceLabels(text);
  expect(text).toContain("/code_trace/instructions/4/data_reads/0");
  expect(text).toContain(
    "/code_trace/instructions/6 → /code_trace/instructions/10",
  );
  expect(text).toContain("nes-trace:7");
  expect(text).not.toContain("LeftAction");
  expect(text).not.toContain("RightAction");
  expect(text).not.toContain("LeftCounter");
  expect(text).not.toContain("RightCounter");
  expect(
    draft.verification_tasks.some(
      (task) => task.target.type === "control-meaning",
    ),
  ).toBe(false);
  expect(draft.meaning_verification).toBe("unverified");
  expect(draft.whole_game_rules_complete).toBe(false);
  originalRefs(parent.normalized_result, text);
  const update = report.state_changes.find(
      (effect) => effect.point.id === "nes-trace:7",
    ),
    write = update?.write_facts.find((fact) => fact.phase === "rmw-result");
  expect(write).toMatchObject({
    write_ref: "/code_trace/instructions/7/writes/1",
    certainty: "definite",
    byte_position: 0,
  });
  expect(
    report.memory_flows.some(
      (flow) =>
        flow.write_ref === write?.write_ref &&
        flow.read_ref === "/code_trace/instructions/8/data_reads/0",
    ),
  ).toBe(true);
}

cliTest(
  "builds source-owned input routes without caller controls through CLI/default SDK while preserving empty-game selection and independent comparison sides",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory("rea-source-input-routes-"),
      client = await connectTestMcp("source-input-routes"),
      delivery = await createToolDelivery(client, cli, workspace),
      literal = gameplaySourceInputRouteProgram("opposite-branches"),
      path = join(workspace, "source-route.nes"),
      digest = createHash("sha256").update(literal.bytes).digest("hex");
    await writeFile(path, literal.bytes);
    const lrequest = gameplaySourceInputRouteRequest(
        "opposite-branches",
        "left",
        path,
      ),
      rrequest = gameplaySourceInputRouteRequest(
        "opposite-branches",
        "right",
        path,
      ),
      left = await delivery.invoke("trace-nes-code", lrequest),
      right = await delivery.invoke("trace-nes-code", rrequest),
      before = JSON.stringify([left, right]),
      lt = native(left, digest, 1),
      rt = native(right, digest, 0);
    expect(left.parameters).toMatchObject(lrequest);
    expect(right.parameters).toMatchObject(rrequest);
    await unlink(path);

    const context = { client, delivery },
      plain = await analyze(context, left),
      empty = await analyze(context, left, []);
    expect(plain.game_drafts).toHaveLength(1);
    expect(plain.game_drafts[0]?.identity).toBe("unassigned");
    automatic(plain, left);
    expect(empty.game_drafts).toEqual([]);
    expect(JSON.stringify({ ...plain, game_drafts: [] })).toBe(
      JSON.stringify(empty),
    );
    const leftGame = gameplaySourceInputRouteSingleGame(
        lt,
        "opposite-branches",
        "left",
      ),
      rightGame = gameplaySourceInputRouteSingleGame(
        rt,
        "opposite-branches",
        "right",
      ),
      lreport = await analyze(context, left, [leftGame]),
      rreport = await analyze(context, right, [rightGame]);
    automatic(lreport, left);
    automatic(rreport, right);
    const game = gameplaySourceInputRouteGame(lt, rt, "opposite-branches"),
      input = { left, right, games: [game] },
      result = await delivery.invoke("compare-cartridge-gameplay", input);
    assert.deepEqual(
      await invokeMcpEvidence(client, "compare_cartridge_gameplay", input),
      result,
    );
    assert.deepEqual(
      await invokeMcpEvidence(client, "compare_cartridge_gameplay", {
        left: { kind: "retained-evidence", evidence_id: left.evidence_id },
        right: { kind: "retained-evidence", evidence_id: right.evidence_id },
        games: [game],
      }),
      result,
    );
    const comparison = cartridgeGameplayComparisonReportSchema.parse(
        result.normalized_result,
      ),
      row = comparison.game_drafts?.[0];
    if (row === undefined)
      throw new Error("Missing source-owned comparison reading");
    expect(row.left.draft).toEqual(lreport.game_drafts[0]);
    expect(row.right.draft).toEqual(rreport.game_drafts[0]);
    expect(comparison.assumptions.basis).toBe("controller-buttons-only");
    expect(comparison.alignment.paired_instruction_count).toBe(7);
    expect(comparison.alignment.boundary.reason).toBe(
      "continuation-divergence",
    );
    const start = row.draft_text.indexOf("输入实验核查说明\n"),
      end = row.draft_text.indexOf("输入实验核查说明结束。"),
      block = row.draft_text.slice(start, end),
      rightStart = block.indexOf(`右侧独立核查（来源 ${right.evidence_id}）：`);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(rightStart).toBeGreaterThan(0);
    for (const [side, text, parent] of [
      ["left", block.slice(0, rightStart), left],
      ["right", block.slice(rightStart), right],
    ] as const) {
      expect(text).toContain(`来源 ${parent.evidence_id}`);
      expect(text).toContain(
        "/code_trace/instructions/6 → /code_trace/instructions/10",
      );
      expect(text).toContain("本次写值参与判断：/code_trace/instructions/10");
      expect(text).toContain("原写入槽：/code_trace/instructions/7/writes/1");
      expect(text).toContain("原读取：/code_trace/instructions/8/data_reads/0");
      sourceLabels(text);
      expect(text).not.toContain("原核查项 ");
      expect(text).not.toContain("LeftAction");
      expect(text).not.toContain("RightAction");
      expect(
        row[side].draft.verification_tasks.some(
          (task) => task.target.type === "outcome-meaning",
        ),
      ).toBe(false);
      originalRefs(parent.normalized_result, text);
    }
    expect(comparison.paired_events.every((event) => event.ordinal <= 6)).toBe(
      true,
    );
    expect(comparison.physical_gameplay_observed).toBe(false);
    expect(comparison.whole_game_rules_complete).toBe(false);
    expect(result.evidence_links).toEqual([
      left.evidence_id,
      right.evidence_id,
    ]);
    expect(result.parameters).toEqual({
      left_evidence_id: left.evidence_id,
      right_evidence_id: right.evidence_id,
      games: [game],
    });
    expect(JSON.stringify([left, right])).toBe(before);
    const validate = delivery.contract("compare_cartridge_gameplay").output;
    expect(validate(result)).toBe(true);
    expect(
      validate({
        ...result,
        normalized_result: { ...comparison, source_input_routes: [] },
      }),
    ).toBe(false);
  },
);
