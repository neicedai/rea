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
import type { GameplayGameInput } from "../../../src/domain/gameplay/gameplayExplanation.js";
import { nesCodeTraceReportSchema } from "../../../src/domain/nesCodeTrace.js";
import {
  cartridgeGameplayRuleContrastCartridge,
  cartridgeGameplayRuleContrastGame,
} from "../../fixtures/cartridgeGameplayRuleContrastCartridge.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest, type TestCli } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
  invokeMcpEvidence,
} from "../../support/cliMcpDelivery.js";

type Context = {
  cli: TestCli;
  client: Awaited<ReturnType<typeof connectTestMcp>>;
  delivery: Awaited<ReturnType<typeof createToolDelivery>>;
  workspace: string;
};
async function analyze(
  context: Context,
  source: Evidence,
  game: GameplayGameInput,
  name: string,
) {
  const input = { source, games: [game] },
    wire = context.delivery.contract("analyze_cartridge_gameplay"),
    path = join(context.workspace, `analyze-${name}.json`);
  expect(wire.input(input), JSON.stringify(wire.input.errors)).toBe(true);
  await writeFile(path, JSON.stringify(input));
  const run = await context.cli.run({
    arguments: ["analyze-cartridge-gameplay", path, "--json"],
  });
  expect(run.exitCode, run.stderr).toBe(0);
  expect(wire.output(run.json), JSON.stringify(wire.output.errors)).toBe(true);
  const evidence = parseEvidence(run.json);
  assert.deepEqual(
    await invokeMcpEvidence(
      context.client,
      "analyze_cartridge_gameplay",
      input,
    ),
    evidence,
  );
  assert.deepEqual(
    await invokeMcpEvidence(context.client, "analyze_cartridge_gameplay", {
      source: { kind: "retained-evidence", evidence_id: source.evidence_id },
      games: [game],
    }),
    evidence,
  );
  expect(evidence.subject).toEqual(source.subject);
  expect(evidence.evidence_links).toEqual([source.evidence_id]);
  return cartridgeGameplayReportSchema.parse(evidence.normalized_result);
}
function resolve(raw: unknown, reference: string): unknown {
  return reference
    .slice(1)
    .split("/")
    .reduce<unknown>((current, token) => {
      if (current === null || typeof current !== "object")
        throw new Error(`Invalid original rule contrast proof ${reference}`);
      const result = Reflect.get(
        current,
        token.replaceAll("~1", "/").replaceAll("~0", "~"),
      );
      expect(result, reference).not.toBeUndefined();
      return result;
    }, raw);
}

function assertRaw(
  raw: ReturnType<typeof nesCodeTraceReportSchema.parse>,
  buttons: number,
) {
  if (raw.code_trace.status !== "derived")
    throw new Error("Missing actual trace");
  const trace = raw.code_trace,
    coverage = trace.controller_updates!,
    mapped = trace.mapper_trace;
  expect(coverage).toMatchObject({
    applied: [{ update_index: 0, before_instruction_index: 4 }],
    frontier: [],
    pending: { start: 1, count: 0 },
  });
  if (mapped.status !== "derived" || !("steps" in mapped))
    throw new Error("Missing original controller event replay");
  const step = mapped.steps[coverage.applied[0]!.mapper_event_index]!;
  if (!("event" in step))
    throw new Error("Missing original controller update event");
  expect(step.event).toEqual({
    kind: "controller-buttons",
    port: 1,
    buttons,
  });
  expect(trace.instructions[4]!.data_reads[0]).toMatchObject({
    address: 0x4016,
    value: null,
    known_bits: { mask: 1, value: buttons },
    mapper_origins: [
      {
        live: {
          value: buttons,
          origin: {
            kind: "buttons-event",
            port: 1,
            index: 1000 + coverage.applied[0]!.mapper_event_index,
          },
        },
      },
    ],
  });
  expect(trace.instructions[7]!.writes.map((write) => write.value)).toEqual(
    buttons === 1 ? [2, 3] : [5, 4],
  );
  expect(trace.branch_choices_used).toBe(0);
}

function assertRuleSides(
  report: CartridgeGameplayComparisonReport,
  query: {
    left: Evidence;
    right: Evidence;
    leftRaw: ReturnType<typeof nesCodeTraceReportSchema.parse>;
    rightRaw: ReturnType<typeof nesCodeTraceReportSchema.parse>;
  },
) {
  const { left, right, leftRaw, rightRaw } = query,
    row = report.game_drafts![0]!,
    contrast = row.rule_contrasts![0]!;
  for (const [side, parent, raw, cell, transition] of [
    ["left", left, leftRaw, 0x10, "实际操作前值 $02 → 写入值 $03"],
    ["right", right, rightRaw, 0x11, "实际操作前值 $05 → 写入值 $04"],
  ] as const) {
    const selected = contrast[side]!,
      draft = row[side].draft,
      name = side === "left" ? "Left" : "Right",
      other = side === "left" ? "Right" : "Left",
      rules = selected.rule_summary_indices.map(
        (index) => draft.rule_summaries[index]!,
      );
    expect(row[side].source_evidence_id).toBe(parent.evidence_id);
    expect(selected).toMatchObject({
      point_id: "nes-trace:6",
      condition_ref: "/code_trace/instructions/6",
    });
    expect(rules.length).toBeGreaterThan(0);
    expect(
      rules.every((rule) => rule.condition_ref === selected.condition_ref),
    ).toBe(true);
    expect(
      rules
        .flatMap((rule) => rule.state_changes)
        .map((part) => part.text)
        .join(" "),
    ).toContain(transition);
    expect(
      rules
        .flatMap((rule) => rule.inputs_and_guards)
        .map((part) => part.text)
        .join(" "),
    ).toContain(`${name}Action`);
    expect(rules.flatMap((rule) => rule.candidate_results)).toContainEqual(
      expect.objectContaining({
        annotation_ids: ["path-candidate"],
        verification: "unverified-meaning",
      }),
    );
    expect(
      rules
        .flatMap((rule) => rule.candidate_results)
        .flatMap((part) => part.annotation_ids),
    ).not.toContain("threshold-candidate");
    expect(
      draft.rule_summaries.some(
        (rule) =>
          rule.condition_ref !== selected.condition_ref &&
          rule.candidate_results.some((part) =>
            part.annotation_ids.includes("threshold-candidate"),
          ),
      ),
    ).toBe(true);
    expect(
      selected.state_summary_indices.map(
        (index) => draft.state_summaries[index]!,
      ),
    ).toContainEqual(
      expect.objectContaining({
        address: cell,
        operation_point_ids: expect.arrayContaining(["nes-trace:7"]),
      }),
    );
    const tasks = selected.verification_task_indices.map(
      (index) => draft.verification_tasks[index]!,
    );
    expect(tasks).toContainEqual(
      expect.objectContaining({
        target: expect.objectContaining({
          type: "outcome-meaning",
          annotation_id: "path-candidate",
        }),
        status: "unverified",
      }),
    );
    expect(
      tasks.some(
        (task) =>
          task.target.type === "outcome-meaning" &&
          task.target.annotation_id === "threshold-candidate",
      ),
    ).toBe(false);
    expect(draft.draft_text).not.toContain(`${other}Action`);
    expect(draft.draft_text).not.toContain(`${other}Counter`);
    for (const statement of draft.statements) {
      for (const reference of statement.source_refs) resolve(raw, reference);
      if (statement.basis === "caller-interpretation")
        expect(statement.verification).toBe("unverified-meaning");
    }
  }
}

cliTest(
  "connects same-ROM conditional input differences to exact per-game RAM rules and unverified side candidates through CLI and default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-gameplay-rule-contrasts-public-",
      ),
      client = await connectTestMcp("cartridge-gameplay-rule-contrasts"),
      delivery = await createToolDelivery(client, cli, workspace),
      fixture = cartridgeGameplayRuleContrastCartridge(),
      path = join(workspace, "rule-contrast.nes"),
      digest = createHash("sha256").update(fixture.bytes).digest("hex");
    await writeFile(path, fixture.bytes);
    const request = (buttons: number) => ({
        ...fixture.request,
        path,
        controller_updates: fixture.request.controller_updates.map(
          (update) => ({ ...update, buttons }),
        ),
      }),
      left = await delivery.invoke("trace-nes-code", request(1)),
      right = await delivery.invoke("trace-nes-code", request(0)),
      leftRaw = nesCodeTraceReportSchema.parse(left.normalized_result),
      rightRaw = nesCodeTraceReportSchema.parse(right.normalized_result),
      original = JSON.stringify([left, right]);
    expect(
      createHash("sha256")
        .update(await readFile(path))
        .digest("hex"),
    ).toBe(digest);
    expect(leftRaw.artifact.sha256).toBe(digest);
    expect(rightRaw.artifact.sha256).toBe(digest);
    expect(left.evidence_id).not.toBe(right.evidence_id);
    if (
      leftRaw.code_trace.status !== "derived" ||
      rightRaw.code_trace.status !== "derived"
    )
      throw new Error("Missing actual conditional input traces");
    assertRaw(leftRaw, 1);
    assertRaw(rightRaw, 0);
    const leftGame = cartridgeGameplayRuleContrastGame(
        leftRaw.code_trace,
        fixture,
        "Left",
      ),
      rightGame = cartridgeGameplayRuleContrastGame(
        rightRaw.code_trace,
        fixture,
        "Right",
      ),
      context = { cli, client, delivery, workspace };
    await unlink(path);
    const leftReport = await analyze(context, left, leftGame, "left"),
      rightReport = await analyze(context, right, rightGame, "right"),
      { id, title, ...leftScope } = leftGame,
      { id: _rightId, title: _rightTitle, ...rightScope } = rightGame,
      games = [{ id, title, left: leftScope, right: rightScope }],
      input = { left, right, games },
      wire = delivery.contract("compare_cartridge_gameplay"),
      workflow = join(workspace, "compare-rule-contrast.json");
    expect(wire.input(input), JSON.stringify(wire.input.errors)).toBe(true);
    await writeFile(workflow, JSON.stringify(input));
    const run = await cli.run({
      arguments: ["compare-cartridge-gameplay", workflow, "--json"],
    });
    expect(run.exitCode, run.stderr).toBe(0);
    expect(wire.output(run.json), JSON.stringify(wire.output.errors)).toBe(
      true,
    );
    const evidence = parseEvidence(run.json);
    assert.deepEqual(
      await invokeMcpEvidence(client, "compare_cartridge_gameplay", input),
      evidence,
    );
    assert.deepEqual(
      await invokeMcpEvidence(client, "compare_cartridge_gameplay", {
        left: { kind: "retained-evidence", evidence_id: left.evidence_id },
        right: { kind: "retained-evidence", evidence_id: right.evidence_id },
        games,
      }),
      evidence,
    );
    const report = cartridgeGameplayComparisonReportSchema.parse(
        evidence.normalized_result,
      ),
      row = report.game_drafts![0]!,
      contrast = row.rule_contrasts![0]!;
    expect(evidence.subject).toBeNull();
    expect(evidence.evidence_links).toEqual([
      left.evidence_id,
      right.evidence_id,
    ]);
    expect(report.artifact).toEqual({
      sha256: digest,
      left_path: path,
      right_path: path,
    });
    expect(report.assumptions.basis).toBe("controller-buttons-only");
    expect(report.assumptions.differences).toEqual([
      {
        path: "/controller_updates/0/buttons",
        left: { present: true, value: 1 },
        right: { present: true, value: 0 },
      },
    ]);
    expect(report.alignment.paired_instruction_count).toBe(7);
    expect(report.alignment.boundary.reason).toBe("continuation-divergence");
    expect(row.rule_contrasts).toHaveLength(1);
    expect(report.paired_events[contrast.paired_event_index]!.ordinal).toBe(6);
    expect(contrast.outcome_comparison).toBe("different-selected-branch");
    expect(
      report.paired_events.find((event) => event.ordinal === 4)!.accesses[0],
    ).toMatchObject({ common_known_mask: 1, differing_known_mask: 1 });
    expect(row.left.draft).toEqual(leftReport.game_drafts[0]);
    expect(row.right.draft).toEqual(rightReport.game_drafts[0]);
    assertRuleSides(report, { left, right, leftRaw, rightRaw });
    expect(
      leftRaw.code_trace.instructions.find(
        (instruction) => instruction.address === fixture.addresses.common_end,
      )!.index,
    ).toBe(14);
    expect(
      rightRaw.code_trace.instructions.find(
        (instruction) => instruction.address === fixture.addresses.common_end,
      )!.index,
    ).toBe(13);
    expect(row.draft_text).toContain("不在游戏范围内重新对齐");
    expect(row.meaning_verification).toBe("unverified");
    expect(row.physical_gameplay_observed).toBe(false);
    expect(report.whole_game_rules_complete).toBe(false);
    expect(JSON.stringify([left, right])).toBe(original);
  },
);
