import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";

import { parseEvidence } from "../../../src/domain/evidence.js";
import {
  cartridgeGameplayComparisonReportSchema,
  type CartridgeGameplayComparisonReport,
} from "../../../src/domain/gameplay/gameplayComparison.js";
import type { GameplayGameInput } from "../../../src/domain/gameplay/gameplayExplanation.js";
import {
  nesCodeTraceReportSchema,
  type NesCodePath,
} from "../../../src/domain/nesCodeTrace.js";
import { nesTraceGameplayCartridge } from "../../fixtures/nesTraceGameplayCartridge.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
  invokeMcpEvidence,
} from "../../support/cliMcpDelivery.js";

type Side = Omit<GameplayGameInput, "id" | "title">;
function at(trace: NesCodePath, address: number) {
  const instruction = trace.instructions.find(
    (item) => item.address === address,
  );
  if (instruction === undefined)
    throw new Error(`Missing original scoped instruction ${address}`);
  return instruction;
}
function callerSide(trace: NesCodePath, name: "Left" | "Right"): Side {
  const input = at(trace, 0x8020),
    initial = at(trace, 0x8005),
    branch = at(trace, 0x8025);
  return {
    entry_point_ids: [`nes-trace:${trace.instructions[0]!.index}`],
    controls: [
      {
        id: "action",
        access_ref: `/code_trace/instructions/${input.index}/data_reads/0`,
        mask: 1,
        button: `${name}Action`,
        description: `${name} caller action description`,
      },
    ],
    variables: [
      {
        id: "state",
        space: "nes-ram",
        address: 0,
        label: `${name}Counter`,
        description: `${name} caller state description`,
        at_point_ids: [`nes-trace:${initial.index}`],
      },
    ],
    outcomes: [
      {
        id: "finish",
        edge_ref: `/code_trace/instructions/${branch.index}`,
        kind: name === "Left" ? "win" : "loss",
        description: `${name} candidate result description`,
      },
    ],
    objective: null,
  };
}
function resolve(source: unknown, reference: string) {
  return reference
    .slice(1)
    .split("/")
    .reduce<unknown>((current, token) => {
      if (current === null || typeof current !== "object")
        throw new Error(`Invalid original game comparison proof ${reference}`);
      const value = Reflect.get(
        current,
        token.replaceAll("~1", "/").replaceAll("~0", "~"),
      );
      expect(value, reference).not.toBeUndefined();
      return value;
    }, source);
}
function assertGameFacts(report: CartridgeGameplayComparisonReport) {
  const row = report.game_drafts![0]!;
  expect(row).toMatchObject({
    game_id: "same-local-id",
    identity: "caller-defined",
    meaning_verification: "unverified",
    whole_game_rules_complete: false,
    physical_gameplay_observed: false,
  });
  expect(report.alignment.paired_instruction_count).toBe(10);
  expect(report.alignment.boundary.reason).toBe("continuation-divergence");
  expect(report.assumptions.basis).toBe("controller-buttons-only");
  expect(row.left.comparison.paired_event_indices).toEqual(
    report.paired_events.map((_, index) => index),
  );
  expect(row.right.comparison.paired_event_indices).toEqual(
    report.paired_events.map((_, index) => index),
  );
  const increment = report.suffixes.left.effects.findIndex(
    (effect) => effect.point.id === "nes-trace:10",
  );
  expect(increment).toBeGreaterThanOrEqual(0);
  expect(row.left.comparison.suffix_effect_indices).toContain(increment);
  expect(
    report.suffixes.left.effects[increment]!.writes.map((write) => write.value),
  ).toEqual([2, 3]);
  expect(row.right.comparison.suffix_effect_indices).toEqual([]);
  expect(row.left.draft.draft_text).toContain("LeftAction");
  expect(row.left.draft.draft_text).not.toContain("RightAction");
  expect(row.right.draft.draft_text).toContain("RightAction");
  expect(row.right.draft.draft_text).not.toContain("LeftAction");
  expect(row.right.draft.draft_text).not.toContain("LeftThreshold");
  expect(row.draft_text).toContain("LeftAction");
  expect(row.draft_text).toContain("RightAction");
  expect(
    row.left.draft.state_summaries.find((state) => state.address === 0)!
      .operation_point_ids,
  ).toContain("nes-trace:10");
  expect(
    row.right.draft.state_summaries.find((state) => state.address === 0)!
      .operation_point_ids,
  ).not.toContain("nes-trace:10");
  expect(row.right.draft.verification_tasks).toContainEqual(
    expect.objectContaining({
      status: "unverified",
      target: expect.objectContaining({
        type: "outcome-meaning",
        annotation_id: "finish",
        kind: "loss",
      }),
    }),
  );
  expect(
    row.right.draft.verification_tasks.some(
      (task) =>
        task.target.type === "outcome-meaning" &&
        task.target.annotation_id === "threshold",
    ),
  ).toBe(false);
}

cliTest(
  "keeps explicit caller game pairings and reused local IDs scoped to each authenticated NES scenario through CLI and default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-gameplay-comparison-games-public-",
      ),
      client = await connectTestMcp("cartridge-gameplay-comparison-games"),
      delivery = await createToolDelivery(client, cli, workspace),
      fixture = nesTraceGameplayCartridge("held-a"),
      path = join(workspace, "same-game.nes");
    await writeFile(path, fixture.bytes);
    const request = (buttons: number) => ({
        ...fixture.request,
        path,
        initial_controllers: {
          ...fixture.request.initial_controllers,
          buttons: [buttons, null],
        },
      }),
      left = await delivery.invoke("trace-nes-code", request(1)),
      right = await delivery.invoke("trace-nes-code", request(0)),
      leftSource = nesCodeTraceReportSchema.parse(left.normalized_result),
      rightSource = nesCodeTraceReportSchema.parse(right.normalized_result),
      original = JSON.stringify([left, right]);
    if (
      leftSource.code_trace.status !== "derived" ||
      rightSource.code_trace.status !== "derived"
    )
      throw new Error("Missing authentic game comparison traces");
    const selected = {
        id: "same-local-id",
        title: "Caller explicitly pairs these game scopes",
        left: callerSide(leftSource.code_trace, "Left"),
        right: callerSide(rightSource.code_trace, "Right"),
      },
      increment = at(leftSource.code_trace, fixture.addresses.increment),
      threshold = at(leftSource.code_trace, fixture.addresses.threshold_branch);
    selected.left.variables[0]!.at_point_ids.push(
      `nes-trace:${increment.index}`,
    );
    selected.left.outcomes.push({
      id: "threshold",
      edge_ref: `/code_trace/instructions/${threshold.index}`,
      kind: "win",
      description:
        "LeftThreshold remains a caller candidate on the unpaired left path",
    });
    expect(increment.index).toBe(10);
    expect(rightSource.code_trace.instructions[10]).toMatchObject({
      address: fixture.addresses.return,
      mnemonic: "RTS",
    });
    const digest = (bytes: Uint8Array) =>
      createHash("sha256").update(bytes).digest("hex");
    expect(digest(await readFile(path))).toBe(digest(fixture.bytes));
    await unlink(path);
    const input = { left, right, games: [selected] },
      wire = delivery.contract("compare_cartridge_gameplay"),
      workflow = join(workspace, "compare-caller-games.json");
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
        games: [selected],
      }),
      evidence,
    );
    const report = cartridgeGameplayComparisonReportSchema.parse(
        evidence.normalized_result,
      ),
      row = report.game_drafts![0]!;
    expect(evidence.confidence).toBe("inferred");
    expect(evidence.parameters.games).toEqual([selected]);
    expect(evidence.evidence_links).toEqual([
      left.evidence_id,
      right.evidence_id,
    ]);
    expect(row.left.source_evidence_id).toBe(left.evidence_id);
    expect(row.right.source_evidence_id).toBe(right.evidence_id);
    assertGameFacts(report);
    for (const [which, source] of [
      ["left", leftSource],
      ["right", rightSource],
    ] as const) {
      for (const statement of row[which].draft.statements) {
        for (const ref of statement.source_refs) resolve(source, ref);
        if (statement.basis === "caller-interpretation")
          expect(statement.verification).toBe("unverified-meaning");
      }
      for (const state of row[which].draft.state_summaries)
        expect(state.semantic_role).toBeNull();
    }
    expect(
      wire.output({
        ...evidence,
        normalized_result: {
          ...report,
          game_drafts: [{ ...row, meaning_verification: "verified" }],
        },
      }),
    ).toBe(false);
    const invalidState = structuredClone(selected),
      invalidOutcome = structuredClone(selected);
    invalidState.right.variables[0]!.at_point_ids = [
      `nes-trace:${increment.index}`,
    ];
    invalidOutcome.right.outcomes[0]!.edge_ref = `/code_trace/instructions/${threshold.index}`;
    for (const invalid of [invalidState, invalidOutcome]) {
      const rejected = { left, right, games: [invalid] };
      expect(wire.input(rejected)).toBe(true);
      expect(
        (
          await client.callTool({
            name: "compare_cartridge_gameplay",
            arguments: rejected,
          })
        ).isError,
      ).toBe(true);
    }
    expect(JSON.stringify([left, right])).toBe(original);
    await client.ping();
  },
);
