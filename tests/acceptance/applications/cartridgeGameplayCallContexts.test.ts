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
import { nesGameplayCallCartridge } from "../../fixtures/nesGameplayCallCartridge.js";
import { machineGameplayEffects } from "../../support/cartridgeGameplayDraftAssertions.js";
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
  name: "Held" | "Released",
): GameplayGameInput {
  const inputs = trace.instructions.filter(
      (instruction) => instruction.address === 0x8020,
    ),
    updates = trace.instructions.filter(
      (instruction) => instruction.address === 0x8040,
    ),
    terminal = trace.instructions.find(
      (instruction) => instruction.address === 0x8013,
    )!;
  return {
    id: "call-loop",
    title: "Caller-described nested polling game",
    entry_point_ids: [point(0)],
    controls: inputs.map((instruction, index) => ({
      id: `action-${index}`,
      access_ref: `${ref(instruction.index)}/data_reads/0`,
      mask: 1,
      button: `${name}Poll${index + 1}Action`,
      description: `${name} caller action for this exact poll`,
    })),
    variables: [
      {
        id: "counter",
        space: "nes-ram",
        address: 0,
        label: `${name}Counter`,
        description: `${name} caller state meaning remains unverified`,
        at_point_ids:
          updates.length === 0
            ? [point(3)]
            : updates.map((instruction) => point(instruction.index)),
      },
    ],
    outcomes: [
      {
        id: "threshold-candidate",
        edge_ref: ref(terminal.index),
        kind: "win",
        description: `${name}Threshold is a caller candidate, not observed victory`,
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
        throw new Error(`Invalid original call-context proof ${reference}`);
      const value = Reflect.get(
        current,
        token.replaceAll("~1", "/").replaceAll("~0", "~"),
      );
      expect(value, reference).not.toBeUndefined();
      return value;
    }, source);
}
function assertHeld(report: CartridgeGameplayReport, raw: unknown) {
  const draft = report.game_drafts[0]!,
    increments = report.state_changes.filter(
      (change) => change.operation === "increment",
    ),
    guards = report.conditional_rules.filter(
      (rule) => rule.branch.address === 0x8025,
    ),
    chain = draft.rule_summaries.find(
      (summary) =>
        summary.condition_ref === ref(27) &&
        summary.relation === "state-update-chain",
    )!;
  expect(increments.map((change) => change.point.id)).toEqual([
    point(10),
    point(20),
  ]);
  expect(
    increments.map((change) => change.writes.map((write) => write.value)),
  ).toEqual([
    [2, 3],
    [3, 4],
  ]);
  expect(increments.map((change) => change.operand_reads)).toEqual([
    [{ read_ref: `${ref(10)}/data_reads/0`, byte_position: 0 }],
    [{ read_ref: `${ref(20)}/data_reads/0`, byte_position: 0 }],
  ]);
  expect(
    guards.map((guard) => guard.effects.map((effect) => effect.point.id)),
  ).toEqual([[point(10)], [point(20)]]);
  expect(chain).toBeDefined();
  expect(chain.qualification).toBe("conditional-trace-last-writer");
  const inputs = chain.inputs_and_guards.map((part) => part.text).join(" ");
  expect(inputs).toContain("HeldPoll1Action");
  expect(inputs).toContain("HeldPoll2Action");
  expect(inputs).not.toContain("ReleasedPoll");
  expect(chain.inputs_and_guards.flatMap((part) => part.source_refs)).toEqual(
    expect.arrayContaining([
      `${ref(6)}/data_reads/0`,
      `${ref(16)}/data_reads/0`,
      ref(8),
      ref(18),
    ]),
  );
  const transitions = chain.state_changes
    .filter((part) => part.basis === "static-derivation")
    .map((part) => part.text)
    .join(" ");
  expect(transitions).toContain("实际操作前值 $02 → 写入值 $03");
  expect(transitions).toContain("实际操作前值 $03 → 写入值 $04");
  expect(chain.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["threshold-candidate"],
      basis: "caller-interpretation",
      verification: "unverified-meaning",
    }),
  );
  for (const guard of guards) {
    expect(guard.region.call_contexts?.length).toBeGreaterThan(0);
    for (const context of guard.region.call_contexts ?? []) {
      expect(context.qualification).toBe("conditional-trace-call-return");
      if (context.qualification !== "conditional-trace-call-return")
        throw new Error(
          "Expected the original NES conditional-trace call proof",
        );
      for (const reference of context.source_refs) resolve(raw, reference);
      for (const pair of context.stack_pairs) {
        expect(resolve(raw, pair.write_ref)).toMatchObject({
          address: pair.address,
        });
        expect(resolve(raw, pair.read_ref)).toMatchObject({
          address: pair.address,
        });
        resolve(raw, pair.origin_ref);
      }
    }
  }
  for (const statement of draft.statements) {
    for (const reference of statement.source_refs) resolve(raw, reference);
    if (statement.basis === "caller-interpretation")
      expect(statement.verification).toBe("unverified-meaning");
  }
  expect(draft.whole_game_rules_complete).toBe(false);
  expect(
    draft.state_summaries.every((state) => state.semantic_role === null),
  ).toBe(true);
}

async function analyze(
  context: {
    cli: TestCli;
    client: Awaited<ReturnType<typeof connectTestMcp>>;
    delivery: Awaited<ReturnType<typeof createToolDelivery>>;
    workspace: string;
  },
  source: Evidence,
  game: GameplayGameInput,
) {
  const { cli, client, delivery, workspace } = context,
    input = { source, games: [game] },
    wire = delivery.contract("analyze_cartridge_gameplay"),
    workflow = join(workspace, `analyze-${game.controls[0]!.button}.json`);
  expect(wire.input(input), JSON.stringify(wire.input.errors)).toBe(true);
  await writeFile(workflow, JSON.stringify(input));
  const run = await cli.run({
    arguments: ["analyze-cartridge-gameplay", workflow, "--json"],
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

function assertReleasedLoopChains(
  report: CartridgeGameplayReport,
  trace: NesCodePath,
  loopAddress: number,
) {
  const loopBranches = trace.instructions.filter(
      (instruction) => instruction.address === loopAddress,
    ),
    loopChains = report.game_drafts[0]!.rule_summaries.filter(
      (summary) => summary.relation === "state-update-chain",
    );
  expect(loopChains.map((summary) => summary.condition_ref)).toEqual(
    loopBranches.map((branch) => ref(branch.index)),
  );
  for (const [index, summary] of loopChains.entries()) {
    const producer = trace.instructions[loopBranches[index]!.index - 1]!,
      value = report.value_provenance!.nodes.find(
        (node) =>
          node.kind === "unary" && node.point_id === point(producer.index),
      );
    expect(producer.mnemonic).toBe("DEX");
    expect(value).toMatchObject({ kind: "unary", operator: "DEX" });
    expect(
      summary.state_changes.flatMap((part) => part.mechanic_node_ids),
    ).toContain(`value:${value!.id}`);
    expect(machineGameplayEffects(report, summary.state_changes)).toEqual([]);
    expect(summary.inputs_and_guards).toEqual([]);
    expect(summary.candidate_results).toEqual([]);
  }
}

cliTest(
  "preserves exact repeated polling call proofs, scoped caller meanings and authentic parents through CLI and default SDK analysis and comparison",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-gameplay-call-contexts-public-",
      ),
      client = await connectTestMcp("cartridge-gameplay-call-contexts"),
      delivery = await createToolDelivery(client, cli, workspace),
      fixture = nesGameplayCallCartridge(),
      path = join(workspace, "polling-calls.nes");
    await writeFile(path, fixture.bytes);
    const request = (buttons: number) => ({
        ...fixture.request,
        path,
        initial_controllers: {
          ...fixture.request.initial_controllers,
          buttons: [buttons, null],
        },
      }),
      held = await delivery.invoke("trace-nes-code", request(1)),
      released = await delivery.invoke("trace-nes-code", request(0)),
      heldSource = nesCodeTraceReportSchema.parse(held.normalized_result),
      releasedSource = nesCodeTraceReportSchema.parse(
        released.normalized_result,
      ),
      original = JSON.stringify([held, released]),
      digest = createHash("sha256").update(fixture.bytes).digest("hex");
    expect(
      createHash("sha256")
        .update(await readFile(path))
        .digest("hex"),
    ).toBe(digest);
    expect(heldSource.artifact.sha256).toBe(digest);
    expect(releasedSource.artifact.sha256).toBe(digest);
    if (
      heldSource.code_trace.status !== "derived" ||
      releasedSource.code_trace.status !== "derived"
    )
      throw new Error("Missing authentic repeated-call traces");
    const heldGame = callerGame(heldSource.code_trace, "Held"),
      releasedGame = callerGame(releasedSource.code_trace, "Released");
    await unlink(path);
    const context = { cli, client, delivery, workspace },
      heldReport = await analyze(context, held, heldGame),
      releasedReport = await analyze(context, released, releasedGame);
    assertHeld(heldReport, heldSource);
    expect(
      releasedReport.state_changes.filter(
        (change) => change.operation === "increment",
      ),
    ).toEqual([]);
    assertReleasedLoopChains(
      releasedReport,
      releasedSource.code_trace,
      fixture.addresses.loop_branch,
    );
    expect(
      releasedSource.code_trace.instructions.some(
        (instruction) =>
          instruction.address === fixture.addresses.candidate_write,
      ),
    ).toBe(false);
    const { id: _leftId, title: _leftTitle, ...leftGame } = heldGame,
      { id: _rightId, title: _rightTitle, ...rightGame } = releasedGame,
      games = [
        {
          id: "call-loop",
          title: heldGame.title,
          left: leftGame,
          right: rightGame,
        },
      ],
      input = { left: held, right: released, games },
      wire = delivery.contract("compare_cartridge_gameplay"),
      workflow = join(workspace, "compare-calls.json");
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
        left: { kind: "retained-evidence", evidence_id: held.evidence_id },
        right: { kind: "retained-evidence", evidence_id: released.evidence_id },
        games,
      }),
      evidence,
    );
    const report = cartridgeGameplayComparisonReportSchema.parse(
        evidence.normalized_result,
      ),
      row = report.game_drafts![0]!;
    expect(report.assumptions.basis).toBe("controller-buttons-only");
    expect(report.physical_gameplay_observed).toBe(false);
    expect(report.whole_game_rules_complete).toBe(false);
    expect(report.alignment.paired_instruction_count).toBe(9);
    expect(report.alignment.boundary.reason).toBe("continuation-divergence");
    expect(
      report.paired_events
        .flatMap((event) => event.accesses)
        .find((access) => access.left?.cpu_address === 0x4016),
    ).toMatchObject({ common_known_mask: 1, differing_known_mask: 1 });
    expect(
      report.suffixes.left.effects
        .filter((effect) => effect.operation === "increment")
        .map((effect) => effect.point.id),
    ).toEqual([point(10), point(20)]);
    expect(
      report.suffixes.right.effects.filter(
        (effect) => effect.operation === "increment",
      ),
    ).toEqual([]);
    expect(row.left.draft).toEqual(heldReport.game_drafts[0]);
    expect(row.right.draft).toEqual(releasedReport.game_drafts[0]);
    expect(row.left.source_evidence_id).toBe(held.evidence_id);
    expect(row.right.source_evidence_id).toBe(released.evidence_id);
    expect(row.meaning_verification).toBe("unverified");
    expect(row.draft_text).toContain("HeldPoll1Action");
    expect(row.draft_text).toContain("HeldPoll2Action");
    expect(row.right.draft.draft_text).not.toContain("HeldPoll");
    expect(evidence.evidence_links).toEqual([
      held.evidence_id,
      released.evidence_id,
    ]);
    expect(evidence.subject).toBeNull();
    expect(report.artifact).toEqual({
      sha256: digest,
      left_path: heldSource.artifact.path,
      right_path: releasedSource.artifact.path,
    });
    expect(JSON.stringify([held, released])).toBe(original);
  },
);
