import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";
import { parseEvidence, type Evidence } from "../../../src/domain/evidence.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import {
  cartridgeGameplayReportSchema,
  type CartridgeGameplayReport,
} from "../../../src/domain/gameplay/cartridgeGameplay.js";
import { gameplayEffectId } from "../../../src/domain/gameplay/gameplayMechanicGraph.js";
import {
  gameplayBitFlagGame,
  nesGameplayBitFlagCartridge,
  snesGameplayBitFlagCartridge,
  type GameplayBitFlagCartridge,
} from "../../fixtures/cartridgeGameplayBitFlagCartridges.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest, type TestCli } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
  invokeMcpEvidence,
} from "../../support/cliMcpDelivery.js";
import { assertSourceReferences } from "../../support/cartridgeGameplayDraftAssertions.js";
import { stateUpdateChainStatement } from "../../support/cartridgeGameplayChainAssertions.js";

function assertWordSource(parent: Evidence, fixture: GameplayBitFlagCartridge) {
  const discovery = snesCodeDiscoveryReportSchema.parse(
    parent.normalized_result,
  ).discovery;
  if (discovery.status !== "derived")
    throw new Error("Missing derived original SFC source");
  const at = (address: number) => {
      const state = discovery.states.find((s) => s.address === address);
      if (state?.status !== "decoded")
        throw new Error("Missing original decoded word state");
      return state;
    },
    bit = at(fixture.addresses.bit!),
    branch = at(fixture.addresses.threshold!);
  expect(bit.instruction.mnemonic).toBe("BIT");
  expect(bit.instruction.context_before.m).toBe(false);
  expect(branch.instruction.context_before.m).toBe(true);
  expect(bit.data_reads.map((read) => read.value)).toEqual([
    0,
    fixture.kind === "negative" ? 128 : 64,
  ]);
  expect(
    bit.facts_after.condition_flags[
      fixture.kind === "negative" ? "negative" : "overflow"
    ],
  ).toBe(true);
}

function assertDraft(
  report: CartridgeGameplayReport,
  fixture: GameplayBitFlagCartridge,
  parent: Evidence,
) {
  const at = (key: string) =>
      report.points.find((p) => p.address === fixture.addresses[key])!,
    rule = report.conditional_rules.find(
      (r) => r.branch.id === at("threshold").id && r.admission === "followed",
    )!,
    flag = fixture.kind === "negative" ? "n" : "v",
    position = Number(fixture.word),
    mask = fixture.kind === "negative" ? 128 : 64,
    width = fixture.word ? 16 : 8,
    nativeRef = `${at("bit").analysis_ref}/${fixture.platform === "nes" ? `cpu_after/${flag}` : `facts_after/condition_flags/${flag === "n" ? "negative" : "overflow"}`}`;
  expect(rule.condition).toMatchObject({ flag, value: true });
  expect(rule.condition.predicate).toEqual({
    kind: "bit-test",
    expression: "operand",
    width_bits: width,
    bit_index: width - (flag === "n" ? 1 : 2),
    is_set: true,
  });
  expect(rule.condition.memory_result).toBeUndefined();
  expect(rule.condition.producer_refs).toContain(at("bit").instruction_ref);
  expect(rule.condition.predicate_refs).toContain(nativeRef);
  expect(rule.condition.subjects).toHaveLength(1);
  const subject = rule.condition.subjects[0]!;
  expect(subject).toMatchObject({
    kind: "state-variable",
    relation: "actual-read",
    role: "bit-operand",
    byte_position: position,
    at_point_id: at("bit").id,
    address: fixture.counter + position,
    mask,
  });
  expect(subject.access_ref).not.toBeNull();
  const flow = report.memory_flows.find(
    (f) => f.read_ref === subject.access_ref,
  )!;
  expect(flow).toBeDefined();
  expect(flow.read_point_id).toBe(at("bit").id);
  expect(flow.write_point_id).toBe(at("update").id);
  expect(report.state_changes.some((c) => c.point.id === at("bit").id)).toBe(
    false,
  );
  expect(
    report.value_provenance?.conditions?.some(
      (c) => c.point_id === at("threshold").id,
    ) ?? false,
  ).toBe(false);
  const effect = report.state_changes.find(
    (c) => c.point.id === at("update").id,
  )!;
  expect(
    effect.write_facts.find((w) => w.write_ref === flow.write_ref)?.phase,
  ).toBe("rmw-result");
  if (fixture.word) {
    expect(effect.write_facts.map((w) => w.byte_position)).toEqual([1, 0]);
    assertWordSource(parent, fixture);
  }
  const draft = report.game_drafts[0]!,
    { summary, statement } = stateUpdateChainStatement(draft, rule.edge_ref);
  expect(statement.text).toContain("包含 1 次更新");
  expect(statement.text).toContain("CallerUpdate");
  expect(statement.text).not.toContain("CallerLaterWrite");
  expect(statement.text).toContain(
    `${width} 位操作数的第 ${width - (flag === "n" ? 1 : 2)} 位已设置`,
  );
  expect(statement.text).not.toContain("溢出标志");
  expect(summary.inputs_and_guards.map((p) => p.text).join(" ")).toContain(
    "CallerAction",
  );
  expect(summary.inputs_and_guards.map((p) => p.text).join(" ")).not.toContain(
    "WholeInput",
  );
  expect(summary.state_changes.flatMap((p) => p.mechanic_node_ids)).toContain(
    gameplayEffectId(at("update").id),
  );
  expect(
    summary.state_changes.flatMap((p) => p.mechanic_node_ids),
  ).not.toContain(gameplayEffectId(at("later").id));
  expect(summary.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  const whole = draft.verification_tasks.find(
    (t) =>
      t.target.type === "control-meaning" && t.target.annotation_id === "whole",
  );
  expect(whole).toBeDefined();
  expect(whole!.rule_summary_indices).toEqual([]);
  const guard = report.conditional_rules.find(
    (r) => r.branch.id === at("guard").id && r.admission === "followed",
  )!;
  expect(
    draft.rule_summaries.some(
      (s) => s.condition_ref === guard.edge_ref && s.relation === "memory-flow",
    ),
  ).toBe(true);
  expect(draft.draft_text).toContain("玩法导读");
  expect(draft.draft_text).toContain("CallerAction");
  const late = report.game_drafts[1]!;
  expect(late.draft_text).not.toMatch(/CallerAction|CallerUpdate/u);
  expect(
    late.rule_summaries.some((s) => s.relation === "state-update-chain"),
  ).toBe(false);
  for (const game of report.game_drafts) {
    expect(game.meaning_verification).toBe("unverified");
    expect(game.whole_game_rules_complete).toBe(false);
    for (const statement of game.statements)
      assertSourceReferences(parent.normalized_result, statement.source_refs);
  }
  assertSourceReferences(parent.normalized_result, [
    ...rule.condition.producer_refs,
    ...rule.condition.predicate_refs,
    ...subject.source_refs,
  ]);
}
async function runScenarios(
  cli: TestCli,
  fixtures: GameplayBitFlagCartridge[],
) {
  const workspace = await createTestTempDirectory("rea-bit-flags-"),
    client = await connectTestMcp("cartridge-bit-flags"),
    delivery = await createToolDelivery(client, cli, workspace);
  for (const fixture of fixtures) {
    const name = `${fixture.platform}-${fixture.kind}-${fixture.word ? "word" : "byte"}`,
      path = join(
        workspace,
        `${name}.${fixture.platform === "nes" ? "nes" : "sfc"}`,
      ),
      digest = createHash("sha256").update(fixture.bytes).digest("hex");
    await writeFile(path, fixture.bytes);
    const parent =
        fixture.platform === "nes"
          ? await delivery.invoke("trace-nes-code", {
              path,
              ...fixture.request,
            })
          : await delivery.invoke("discover-snes-code", {
              path,
              ...fixture.request,
            }),
      snapshot = JSON.stringify(parent);
    expect(
      createHash("sha256")
        .update(await readFile(path))
        .digest("hex"),
    ).toBe(digest);
    const plain = await invokeMcpEvidence(
        client,
        "analyze_cartridge_gameplay",
        { source: parent },
      ),
      report = cartridgeGameplayReportSchema.parse(plain.normalized_result),
      game = gameplayBitFlagGame(report, fixture),
      rule = report.conditional_rules.find(
        (r) => r.edge_ref === game.outcomes[0]!.edge_ref,
      )!,
      late = {
        ...structuredClone(game),
        id: "late",
        entry_point_ids: [rule.branch.id],
        controls: [],
        variables: [],
      },
      games = [game, late],
      input = { source: parent, games },
      wire = delivery.contract("analyze_cartridge_gameplay"),
      workflow = join(workspace, `${name}.json`);
    expect(wire.input(input), JSON.stringify(wire.input.errors)).toBe(true);
    await unlink(path);
    await writeFile(workflow, JSON.stringify(input));
    const run = await cli.run({
      arguments: ["analyze-cartridge-gameplay", workflow, "--json"],
    });
    expect(run.exitCode, run.stderr).toBe(0);
    expect(wire.output(run.json), JSON.stringify(wire.output.errors)).toBe(
      true,
    );
    const evidence = parseEvidence(run.json);
    assert.deepEqual(
      await invokeMcpEvidence(client, "analyze_cartridge_gameplay", input),
      evidence,
    );
    assert.deepEqual(
      await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
        source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
        games,
      }),
      evidence,
    );
    expect(evidence.subject).toEqual(parent.subject);
    expect(evidence.evidence_links).toEqual([parent.evidence_id]);
    expect(evidence.parameters.games).toEqual(games);
    expect(JSON.stringify(parent)).toBe(snapshot);
    assertDraft(
      cartridgeGameplayReportSchema.parse(evidence.normalized_result),
      fixture,
      parent,
    );
  }
}
cliTest(
  "connects FC/SFC BIT operand sign checks to original RAM updates and exact candidate outcomes through CLI/default SDK",
  ({ cli }) =>
    runScenarios(cli, [
      nesGameplayBitFlagCartridge("negative"),
      snesGameplayBitFlagCartridge("negative"),
    ]),
);
cliTest(
  "retains FC operand bit6 and SFC word bit14 through later same-cell writes and width changes after ROM removal",
  ({ cli }) =>
    runScenarios(cli, [
      nesGameplayBitFlagCartridge("overflow"),
      snesGameplayBitFlagCartridge("overflow", true),
    ]),
);
