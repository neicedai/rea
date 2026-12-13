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
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { gameplayValueByteInputs } from "../../../src/domain/gameplay/gameplayValueByteInputs.js";
import type { GameplayValueByte } from "../../../src/domain/gameplay/gameplayValueProvenance.js";
import {
  gameplayEffectId,
  gameplayMemoryReadId,
} from "../../../src/domain/gameplay/gameplayMechanicGraph.js";
import {
  gameplayComparisonId,
  gameplayValueId,
} from "../../../src/domain/gameplay/gameplayValueProvenanceGraph.js";
import {
  cartridgeGameplayStatusValueCartridge,
  cartridgeGameplayStatusValueGames,
  type GameplayStatusValueCartridge,
} from "../../fixtures/cartridgeGameplayStatusValueCartridge.js";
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

function lineage(report: CartridgeGameplayReport, source: GameplayValueByte) {
  const nodes = new Map(
      report.value_provenance!.nodes.map((node) => [node.id, node]),
    ),
    result = [],
    pending = [source],
    seen = new Set<string>();
  while (pending.length > 0) {
    const current = pending.pop()!,
      key = `${current.node_id}:${current.byte_position}`;
    expect(seen.has(key)).toBe(false);
    seen.add(key);
    const node = nodes.get(current.node_id)!;
    expect(node).toBeDefined();
    result.push(node);
    pending.push(...gameplayValueByteInputs(node, current.byte_position));
  }
  return result;
}

function assertPhysicalSource(
  parent: Evidence,
  report: CartridgeGameplayReport,
  fixture: GameplayStatusValueCartridge,
) {
  const discovery = snesCodeDiscoveryReportSchema.parse(
    parent.normalized_result,
  ).discovery;
  if (discovery.status !== "derived")
    throw new Error("Missing original native status discovery");
  const at = (key: string) =>
      report.points.find((point) => point.address === fixture.addresses[key])!,
    native = (key: string) => {
      const state = discovery.states.find(
        (state) => state.address === fixture.addresses[key],
      )!;
      if (state.status !== "decoded")
        throw new Error("Missing original decoded status state");
      return state;
    },
    values = report.value_provenance!,
    comparison = values.comparisons![0]!,
    effect = report.state_changes.find(
      (item) => item.point.id === at("increment").id,
    )!,
    packet = report.comparison_memory_sources![0]!,
    high = fixture.expected_high;
  expect(discovery.termination).toBe("queue-exhausted");
  expect(discovery.states.length).toBeLessThanOrEqual(128);
  expect(native("narrow").instruction.context_before.m).toBe(false);
  expect(native("narrow").instruction.context_after.m).toBe(true);
  expect(native("wide").instruction.context_before.m).toBe(true);
  expect(native("wide").instruction.context_after.m).toBe(false);
  expect(native("wide").facts_after.a_low).toBe(2);
  expect(native("wide").facts_after.a_high).toBe(high);
  expect(native("compare").facts.a_low).toBe(2);
  expect(native("compare").facts.a_high).toBe(high);
  expect(native("compare").facts_after.condition_flags.zero).toBe(true);
  expect(comparison).toMatchObject({
    width_bits: 16,
    point_id: at("compare").id,
    register: "a",
  });
  expect(comparison.before.map((fact) => fact.value)).toEqual([2, high]);
  expect(effect).toMatchObject({ width_bits: 8, operation: "increment" });
  expect(effect.writes.map((write) => write.value)).toEqual([2]);
  expect(effect.write_facts).toHaveLength(1);
  expect(effect.write_facts[0]).toMatchObject({
    phase: "rmw-result",
    byte_position: 0,
    certainty: "definite",
  });
  const readRef = `${at("reload").instruction_ref!.replace(/\/instruction$/u, "")}/data_reads/0`,
    lowNodes = lineage(report, comparison.left[0]),
    highNodes = lineage(report, comparison.left[1]!);
  expect(lowNodes.filter((node) => node.kind === "read")).toEqual([
    expect.objectContaining({ read_ref: readRef }),
  ]);
  expect(highNodes.at(-1)).toMatchObject({ kind: "constant", value: high });
  expect(highNodes.at(-1)!.source_refs).toContain(
    `${at("highLiteral").instruction_ref}/source_bytes/2`,
  );
  expect(report.comparison_memory_sources).toHaveLength(1);
  expect(packet).toMatchObject({
    comparison_id: comparison.id,
    role: "lhs",
    operand_byte_position: 0,
    read_ref: readRef,
    read_point_id: at("reload").id,
    effect_point_id: effect.point.id,
    write_ref: effect.writes[0]!.source_ref,
    write_byte_position: 0,
  });
  expect(packet.effect_point_id).not.toBe(at("seed").id);
  expect(report.mechanic_graph.nodes.map((node) => node.id)).toEqual(
    expect.arrayContaining([
      gameplayEffectId(effect.point.id),
      gameplayMemoryReadId(readRef),
      gameplayComparisonId(comparison.id),
      gameplayValueId(comparison.left[0].node_id),
    ]),
  );
  for (const group of [
    values.nodes,
    values.comparisons ?? [],
    report.comparison_memory_sources ?? [],
  ])
    for (const item of group)
      assertSourceReferences(parent.normalized_result, item.source_refs);
  expect(report.input_state_links).toEqual([]);
  expect(report.input_result_links).toEqual([]);
  expect(report.input_bit_links).toEqual([]);
  expect(report.input_pair_links).toEqual([]);
  return { at, effect };
}

function assertDraft(
  parent: Evidence,
  report: CartridgeGameplayReport,
  fixture: GameplayStatusValueCartridge,
  caller: boolean,
) {
  assertPhysicalSource(parent, report, fixture);
  assertGameplayDraftSections(report, parent.normalized_result);
  const first = report.game_drafts[0]!,
    text = first.draft_text;
  expect(text).toContain("比较输入来源：");
  expect(text).toContain("变量条件：");
  expect(text).toContain("条件代入：");
  expect(text).toContain("8 位递增");
  expect(text).toContain("16 位");
  expect(text).not.toContain("16 位递增");
  for (const draft of report.game_drafts) {
    expect(draft.whole_game_rules_complete).toBe(false);
    expect(draft.meaning_verification).toBe("unverified");
  }
  if (!caller) {
    expect(text).not.toMatch(/Caller|调用者候选胜利/u);
    return;
  }
  expect(text).toContain("CallerActualLow");
  expect(text).toContain("调用者候选胜利（待验证）");
  expect(text).toContain("调用者候选进程推进（待验证）");
  for (const line of text
    .split("\n")
    .filter((line) => /^(变量条件|条件代入)：/u.test(line)))
    expect(line).not.toContain("CallerSeedOnly");
  for (const statement of first.statements.filter(
    (statement) => statement.annotation_ids.length > 0,
  ))
    expect(statement).toMatchObject({
      basis: "caller-interpretation",
      verification: "unverified-meaning",
    });
  const late = report.game_drafts[1]!;
  expect(late.draft_text).not.toMatch(
    /CallerActualLow|CallerSeedOnly|变量条件：|条件代入：|比较输入来源：/u,
  );
}

async function runScenarios(
  cli: TestCli,
  fixtures: GameplayStatusValueCartridge[],
) {
  const workspace = await createTestTempDirectory("rea-status-values-"),
    client = await connectTestMcp("cartridge-status-values"),
    delivery = await createToolDelivery(client, cli, workspace),
    wire = delivery.contract("analyze_cartridge_gameplay");
  for (const fixture of fixtures) {
    const path = join(workspace, `${fixture.kind}.sfc`),
      digest = createHash("sha256").update(fixture.bytes).digest("hex");
    await writeFile(path, fixture.bytes);
    const parent = await delivery.invoke("discover-snes-code", {
        path,
        ...fixture.request,
      }),
      snapshot = JSON.stringify(parent),
      plain = await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
        source: parent,
      }),
      plainReport = cartridgeGameplayReportSchema.parse(
        plain.normalized_result,
      ),
      games = cartridgeGameplayStatusValueGames(plainReport, fixture),
      input = { source: parent, games };
    expect(
      createHash("sha256")
        .update(await readFile(path))
        .digest("hex"),
    ).toBe(digest);
    expect(plain.confidence).toBe("derived");
    assertDraft(parent, plainReport, fixture, false);
    expect(wire.input(input), JSON.stringify(wire.input.errors)).toBe(true);
    await unlink(path);
    const workflow = join(workspace, `${fixture.kind}.json`);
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
    expect(evidence.parameters).toEqual({
      source_evidence_id: parent.evidence_id,
      games,
    });
    expect(evidence.confidence).toBe("inferred");
    expect(JSON.stringify(parent)).toBe(snapshot);
    assertDraft(
      parent,
      cartridgeGameplayReportSchema.parse(evidence.normalized_result),
      fixture,
      true,
    );
  }
}

cliTest(
  "retains actual low read and explicit zero high across both original REP/SEP extension paths",
  ({ cli }) =>
    runScenarios(cli, [
      cartridgeGameplayStatusValueCartridge("after-extension"),
      cartridgeGameplayStatusValueCartridge("initial-extension"),
    ]),
);
cliTest(
  "preserves original nonzero hidden A high without treating it as an index-clear zero",
  ({ cli }) =>
    runScenarios(cli, [cartridgeGameplayStatusValueCartridge("hidden-high")]),
);
