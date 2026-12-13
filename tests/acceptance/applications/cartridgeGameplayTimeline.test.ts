import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";

import { parseEvidence, type Evidence } from "../../../src/domain/evidence.js";
import {
  cartridgeGameplayReportSchema,
  type CartridgeGameplayReport,
} from "../../../src/domain/gameplay/cartridgeGameplay.js";
import { cartridgeGameplayComparisonReportSchema } from "../../../src/domain/gameplay/gameplayComparison.js";
import type { GameplayGameInput } from "../../../src/domain/gameplay/gameplayExplanation.js";
import {
  nesCodeTraceReportSchema,
  type NesCodePath,
} from "../../../src/domain/nesCodeTrace.js";
import { nesGameplayTimelineCartridge } from "../../fixtures/nesGameplayTimelineCartridge.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest, type TestCli } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
  invokeMcpEvidence,
} from "../../support/cliMcpDelivery.js";

const point = (index: number) => `nes-trace:${index}`;
const ref = (index: number) => `/code_trace/instructions/${index}`;
function callerGame(
  trace: NesCodePath,
  name: "Timeline" | "Stable",
): GameplayGameInput {
  const updates = trace.instructions.filter(
      (instruction) => instruction.mnemonic === "INC",
    ),
    threshold = trace.instructions.find(
      (instruction) => instruction.address === 0x8039,
    )!;
  return {
    id: "timeline-game",
    title: "Caller-described ordered input sequence",
    entry_point_ids: [point(0)],
    objective: null,
    controls: [2, 5, 8].map((index, ordinal) => ({
      id: `sample-${ordinal}`,
      access_ref: `${ref(index)}/data_reads/0`,
      mask: 1,
      button: `${name}${["Earlier", "Middle", "Later"][ordinal]}Action`,
      description: `${name} interpretation of this exact original sample`,
    })),
    variables: [
      {
        id: "counter",
        space: "nes-ram",
        address: 0x10,
        label: `${name}Counter`,
        description: `${name} caller state meaning remains unverified`,
        at_point_ids:
          updates.length === 0
            ? [point(1)]
            : updates.map((instruction) => point(instruction.index)),
      },
    ],
    outcomes: [
      {
        id: "candidate",
        edge_ref: ref(threshold.index),
        kind: "win",
        description: `${name}Threshold is an unverified caller candidate`,
      },
    ],
  };
}
function resolve(source: unknown, reference: string): unknown {
  return reference
    .slice(1)
    .split("/")
    .reduce<unknown>((current, token) => {
      if (current === null || typeof current !== "object")
        throw new Error(`Invalid original timeline proof ${reference}`);
      const value = Reflect.get(
        current,
        token.replaceAll("~1", "/").replaceAll("~0", "~"),
      );
      expect(value, reference).not.toBeUndefined();
      return value;
    }, source);
}
function assertRaw(trace: NesCodePath, middle: number) {
  const coverage = trace.controller_updates!,
    mapped = trace.mapper_trace;
  expect(coverage).toMatchObject({
    applied: [
      { update_index: 0, before_instruction_index: 5 },
      { update_index: 1, before_instruction_index: 8 },
    ],
    frontier: [],
    pending: { start: 2, count: 0 },
  });
  expect(
    [2, 5, 8].map((index) => trace.instructions[index]!.data_reads[0]),
  ).toMatchObject([
    { address: 0x4016, value: null, known_bits: { mask: 1, value: 0 } },
    { address: 0x4016, value: null, known_bits: { mask: 1, value: middle } },
    { address: 0x4016, value: null, known_bits: { mask: 1, value: 0 } },
  ]);
  if (mapped.status !== "derived" || !("steps" in mapped))
    throw new Error("Missing committed controller events");
  for (const applied of coverage.applied) {
    const buttons = applied.update_index === 0 ? middle : 0,
      instruction = trace.instructions[applied.before_instruction_index]!,
      step = mapped.steps[applied.mapper_event_index]!;
    if (!("event" in step))
      throw new Error("Missing original input update event");
    expect(step.event).toEqual({
      kind: "controller-buttons",
      port: 1,
      buttons,
    });
    expect(instruction.data_reads[0]!.mapper_origins).toContainEqual(
      expect.objectContaining({
        strobe: true,
        live: {
          value: buttons,
          origin: {
            kind: "buttons-event",
            port: 1,
            index: 1000 + applied.mapper_event_index,
          },
        },
      }),
    );
  }
  expect(trace.branch_choices_used).toBe(0);
}
function assertGameplay(
  report: CartridgeGameplayReport,
  raw: unknown,
  moving: boolean,
) {
  const draft = report.game_drafts[0]!,
    pairs = report.input_pair_links.filter((link) =>
      [0x23, 0x24].includes(link.address),
    );
  expect(pairs).toMatchObject([
    {
      truth_table: 2,
      earlier_input_ref: `${ref(2)}/data_reads/0`,
      later_input_ref: `${ref(5)}/data_reads/0`,
      write_ref: `${ref(14)}/writes/0`,
    },
    {
      truth_table: 4,
      earlier_input_ref: `${ref(5)}/data_reads/0`,
      later_input_ref: `${ref(8)}/data_reads/0`,
      write_ref: `${ref(18)}/writes/0`,
    },
  ]);
  for (const pair of pairs)
    for (const reference of pair.source_refs) resolve(raw, reference);
  const increments = report.state_changes.filter(
    (effect) => effect.operation === "increment",
  );
  expect(
    increments.map((effect) => effect.writes.map((write) => write.value)),
  ).toEqual(
    moving
      ? [
          [0, 1],
          [1, 2],
        ]
      : [],
  );
  if (moving) {
    const summary = draft.rule_summaries.find(
      (item) =>
        item.relation === "state-update-chain" &&
        item.condition_ref === ref(27),
    )!;
    expect(summary).toBeDefined();
    const inputs = summary.inputs_and_guards.map((part) => part.text).join(" ");
    for (const name of ["Earlier", "Middle", "Later"])
      expect(inputs).toContain(`Timeline${name}Action`);
    expect(inputs).toContain("按下变化候选");
    expect(inputs).toContain("松开变化候选");
    expect(
      summary.inputs_and_guards.flatMap((part) => part.source_refs),
    ).toEqual(
      expect.arrayContaining([
        `${ref(2)}/data_reads/0`,
        `${ref(5)}/data_reads/0`,
        `${ref(8)}/data_reads/0`,
        ref(20),
        ref(23),
      ]),
    );
    expect(summary.candidate_results).toContainEqual(
      expect.objectContaining({
        annotation_ids: ["candidate"],
        verification: "unverified-meaning",
      }),
    );
    const changes = summary.state_changes.map((part) => part.text).join(" ");
    expect(changes).toContain("实际操作前值 $00 → 写入值 $01");
    expect(changes).toContain("实际操作前值 $01 → 写入值 $02");
  } else
    expect(
      draft.rule_summaries.some(
        (summary) => summary.relation === "state-update-chain",
      ),
    ).toBe(false);
  for (const statement of draft.statements) {
    for (const reference of statement.source_refs) resolve(raw, reference);
    if (statement.basis === "caller-interpretation")
      expect(statement.verification).toBe("unverified-meaning");
  }
  expect(draft.meaning_verification).toBe("unverified");
  expect(draft.whole_game_rules_complete).toBe(false);
  expect(
    draft.state_summaries.every((state) => state.semantic_role === null),
  ).toBe(true);
}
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
  const { cli, client, delivery, workspace } = context,
    input = { source, games: [game] },
    wire = delivery.contract("analyze_cartridge_gameplay"),
    path = join(workspace, `analyze-${name}.json`);
  expect(wire.input(input), JSON.stringify(wire.input.errors)).toBe(true);
  await writeFile(path, JSON.stringify(input));
  const run = await cli.run({
    arguments: ["analyze-cartridge-gameplay", path, "--json"],
  });
  expect(run.exitCode, run.stderr).toBe(0);
  expect(wire.output(run.json), JSON.stringify(wire.output.errors)).toBe(true);
  const evidence = parseEvidence(run.json);
  assert.deepEqual(
    await invokeMcpEvidence(client, "analyze_cartridge_gameplay", input),
    evidence,
  );
  assert.deepEqual(
    await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
      source: { kind: "retained-evidence", evidence_id: source.evidence_id },
      games: [game],
    }),
    evidence,
  );
  expect(evidence.subject).toEqual(source.subject);
  expect(evidence.evidence_links).toEqual([source.evidence_id]);
  return cartridgeGameplayReportSchema.parse(evidence.normalized_result);
}

cliTest(
  "preserves an anchored released-pressed-released controller sequence through real CLI/default SDK traces, exact gameplay chains and same-ROM comparison drafts",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-gameplay-timeline-public-",
      ),
      client = await connectTestMcp("cartridge-gameplay-timeline"),
      delivery = await createToolDelivery(client, cli, workspace),
      fixture = nesGameplayTimelineCartridge(),
      path = join(workspace, "timeline.nes");
    await writeFile(path, fixture.bytes);
    const request = (middle: number) => ({
        ...fixture.request,
        path,
        controller_updates: fixture.request.controller_updates.map(
          (update, index) => ({ ...update, buttons: index === 0 ? middle : 0 }),
        ),
      }),
      timeline = await delivery.invoke("trace-nes-code", request(1)),
      stable = await delivery.invoke("trace-nes-code", request(0)),
      timelineRaw = nesCodeTraceReportSchema.parse(timeline.normalized_result),
      stableRaw = nesCodeTraceReportSchema.parse(stable.normalized_result),
      original = JSON.stringify([timeline, stable]),
      digest = createHash("sha256").update(fixture.bytes).digest("hex");
    expect(
      createHash("sha256")
        .update(await readFile(path))
        .digest("hex"),
    ).toBe(digest);
    expect(timelineRaw.artifact.sha256).toBe(digest);
    expect(stableRaw.artifact.sha256).toBe(digest);
    expect(timeline.evidence_id).not.toBe(stable.evidence_id);
    expect(timeline.parameters.controller_updates).toEqual(
      request(1).controller_updates,
    );
    expect(stable.parameters.controller_updates).toEqual(
      request(0).controller_updates,
    );
    if (
      timelineRaw.code_trace.status !== "derived" ||
      stableRaw.code_trace.status !== "derived"
    )
      throw new Error("Missing actual timeline traces");
    assertRaw(timelineRaw.code_trace, 1);
    assertRaw(stableRaw.code_trace, 0);
    const timelineGame = callerGame(timelineRaw.code_trace, "Timeline"),
      stableGame = callerGame(stableRaw.code_trace, "Stable"),
      context = { cli, client, delivery, workspace };
    await unlink(path);
    const timelineReport = await analyze(
        context,
        timeline,
        timelineGame,
        "timeline",
      ),
      stableReport = await analyze(context, stable, stableGame, "stable");
    assertGameplay(timelineReport, timelineRaw, true);
    assertGameplay(stableReport, stableRaw, false);
    expect(
      stableRaw.code_trace.instructions.some(
        (instruction) =>
          instruction.address === fixture.addresses.candidate_write,
      ),
    ).toBe(false);
    const { id: _leftId, title: _leftTitle, ...left } = timelineGame,
      { id: _rightId, title: _rightTitle, ...right } = stableGame,
      games = [{ id: timelineGame.id, title: timelineGame.title, left, right }],
      input = { left: timeline, right: stable, games },
      wire = delivery.contract("compare_cartridge_gameplay"),
      workflow = join(workspace, "compare-timeline.json");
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
        left: { kind: "retained-evidence", evidence_id: timeline.evidence_id },
        right: { kind: "retained-evidence", evidence_id: stable.evidence_id },
        games,
      }),
      evidence,
    );
    const report = cartridgeGameplayComparisonReportSchema.parse(
        evidence.normalized_result,
      ),
      row = report.game_drafts![0]!;
    expect(report.artifact).toEqual({
      sha256: digest,
      left_path: path,
      right_path: path,
    });
    expect(evidence.subject).toBeNull();
    expect(evidence.evidence_links).toEqual([
      timeline.evidence_id,
      stable.evidence_id,
    ]);
    expect(report.assumptions.basis).toBe("controller-buttons-only");
    expect(report.scenarios.left.controller_updates).toEqual(
      timelineRaw.code_trace.controller_updates,
    );
    expect(report.scenarios.right.controller_updates).toEqual(
      stableRaw.code_trace.controller_updates,
    );
    expect(report.assumptions.differences).toEqual([
      {
        path: "/controller_updates/0/buttons",
        left: { present: true, value: 1 },
        right: { present: true, value: 0 },
      },
    ]);
    expect(report.alignment.paired_instruction_count).toBe(21);
    expect(report.alignment.boundary.reason).toBe("continuation-divergence");
    const middle = report.paired_events.find((event) => event.ordinal === 5)!;
    expect(
      middle.accesses.find((access) => access.left?.cpu_address === 0x4016),
    ).toMatchObject({ common_known_mask: 1, differing_known_mask: 1 });
    expect(
      report.suffixes.left.effects
        .filter((effect) => effect.operation === "increment")
        .map((effect) => effect.point.id),
    ).toEqual([point(21), point(24)]);
    expect(
      report.suffixes.right.effects.filter(
        (effect) => effect.operation === "increment",
      ),
    ).toEqual([]);
    expect(row.left.draft).toEqual(timelineReport.game_drafts[0]);
    expect(row.right.draft).toEqual(stableReport.game_drafts[0]);
    expect(row.left.source_evidence_id).toBe(timeline.evidence_id);
    expect(row.right.source_evidence_id).toBe(stable.evidence_id);
    expect(row.left.draft.draft_text).not.toContain("StableEarlierAction");
    expect(row.right.draft.draft_text).not.toContain("TimelineEarlierAction");
    expect(row.meaning_verification).toBe("unverified");
    expect(report.physical_gameplay_observed).toBe(false);
    expect(report.whole_game_rules_complete).toBe(false);
    expect(JSON.stringify([timeline, stable])).toBe(original);
  },
);
