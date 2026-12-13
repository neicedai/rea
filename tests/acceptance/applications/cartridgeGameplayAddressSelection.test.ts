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
import { nesCodeTraceReportSchema } from "../../../src/domain/nesCodeTrace.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import {
  gameplayEffectId,
  gameplayMemoryReadId,
} from "../../../src/domain/gameplay/gameplayMechanicGraph.js";
import { gameplayAddressSelectionId } from "../../../src/domain/gameplay/gameplayAddressSelectionGraph.js";
import { gameplayValueId } from "../../../src/domain/gameplay/gameplayValueProvenanceGraph.js";
import type { GameplayAddressSelection } from "../../../src/domain/gameplay/gameplayValueProvenance.js";
import {
  gameplayAddressSelectionGame,
  nesGameplayAddressSelectionCartridge,
  snesGameplayAddressSelectionCartridge,
  type GameplayAddressCartridge,
} from "../../fixtures/cartridgeGameplayAddressSelectionCartridges.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest, type TestCli } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
  invokeMcpEvidence,
} from "../../support/cliMcpDelivery.js";
import { assertSourceReferences } from "../../support/cartridgeGameplayDraftAssertions.js";
import { stateUpdateChainStatement } from "../../support/cartridgeGameplayChainAssertions.js";

function assertHistory(
  parent: Evidence,
  fixture: GameplayAddressCartridge,
  selection: GameplayAddressSelection,
) {
  const coordinates = selection.reads.map(({ cpu_address, file_offset }) => ({
    cpu_address,
    file_offset,
  }));
  if (fixture.platform === "nes") {
    const raw = nesCodeTraceReportSchema.parse(
      parent.normalized_result,
    ).code_trace;
    if (raw.status !== "derived")
      throw new Error("Missing conditional source trace");
    const lookup = raw.instructions.find(
        (i) => i.address === fixture.addresses.lookup,
      )!,
      later = raw.instructions.find(
        (i) => i.address === fixture.addresses.laterIndex,
      )!;
    expect(lookup.cpu_after.x).toBe(fixture.kind === "ram-counter" ? 2 : 1);
    expect(later.cpu_after.x).toBe(0);
    expect(lookup.data_reads.map((r) => r.address)).toEqual([0x8301]);
    expect(coordinates).toEqual(
      lookup.data_reads.map((r) => ({
        cpu_address: r.address,
        file_offset: r.file_offset,
      })),
    );
    return;
  }
  const raw = snesCodeDiscoveryReportSchema.parse(
    parent.normalized_result,
  ).discovery;
  if (raw.status !== "derived")
    throw new Error("Missing local source discovery");
  const at = (address: number) => {
      const state = raw.states.find((s) => s.address === address);
      if (state?.status !== "decoded")
        throw new Error("Missing decoded lookup state");
      return state;
    },
    lookup = at(fixture.addresses.lookup!),
    later = at(fixture.addresses.laterIndex!);
  expect(lookup.instruction.context_before.m).toBe(!fixture.word);
  expect(lookup.instruction.context_before.x).toBe(!fixture.long);
  expect(fixture.long ? lookup.facts.x_value : lookup.facts.y_value).toBe(
    fixture.long ? 0x101 : 1,
  );
  expect(
    fixture.long ? later.facts_after.x_value : later.facts_after.y_value,
  ).toBe(0);
  expect(lookup.data_reads.map((r) => r.cpu_address)).toEqual(
    fixture.word ? [0x8101, 0x8102] : [0x808201],
  );
  expect(coordinates).toEqual(
    lookup.data_reads.map((r) => {
      if (r.source !== "rom") throw new Error("Missing original ROM read");
      return { cpu_address: r.cpu_address, file_offset: r.file_offset };
    }),
  );
}
function assertGraph(
  report: CartridgeGameplayReport,
  fixture: GameplayAddressCartridge,
  parent: Evidence,
) {
  const at = (key: string) =>
      report.points.find((p) => p.address === fixture.addresses[key])!,
    selection = report.value_provenance!.address_selections!.find(
      (s) => s.point_id === at("lookup").id,
    )!,
    graph = report.mechanic_graph,
    id = gameplayAddressSelectionId(selection.id);
  if (selection.addressing_mode === "indirect")
    throw new Error("Expected original direct indexed fixture");
  expect(report.value_provenance!.address_selections).toHaveLength(1);
  expect(selection).toMatchObject({
    index_register: fixture.word ? "y" : "x",
    index_width_bits: fixture.long ? 16 : 8,
    addressing_mode: fixture.long ? "long-indexed" : "absolute-indexed",
    qualification:
      fixture.platform === "nes"
        ? "conditional-trace-rom-indexed-read"
        : "local-discovery-rom-indexed-read",
  });
  expect(selection.before.map((f) => f.value)).toEqual(
    fixture.long ? [1, 1] : [fixture.kind === "ram-counter" ? 2 : 1],
  );
  expect(selection.reads).toHaveLength(fixture.word ? 2 : 1);
  expect(selection.sources.every((s) => s !== null)).toBe(true);
  expect(graph.nodes.filter((n) => n.kind === "address-selection")).toEqual([
    expect.objectContaining({
      id,
      point_id: at("lookup").id,
      space: null,
      address: null,
    }),
  ]);
  for (const [position, source] of selection.sources.entries()) {
    if (source === null) throw new Error("Missing authored selector identity");
    expect(graph.links).toContainEqual(
      expect.objectContaining({
        kind: "read-index",
        from: gameplayValueId(source.node_id),
        to: id,
        relation: selection.qualification,
        index_mapping: {
          source_byte_position: source.byte_position,
          index_byte_position: position,
        },
      }),
    );
  }
  for (const read of selection.reads) {
    expect(graph.links).toContainEqual(
      expect.objectContaining({
        kind: "selected-read",
        from: id,
        to: gameplayMemoryReadId(read.read_ref),
        relation: selection.qualification,
      }),
    );
    const actual = report.memory_accesses.find(
      (a) => a.source_ref === read.read_ref,
    )!;
    expect(actual).toMatchObject({
      kind: "read",
      purpose: "data",
      point_id: selection.point_id,
      cpu_address: read.cpu_address,
    });
    expect(read.file_offset).toBeGreaterThanOrEqual(0);
  }
  for (const link of graph.links.filter(
    (l) => l.kind === "read-index" || l.kind === "selected-read",
  )) {
    expect(link.role).toBeNull();
    expect(link.byte_position).toBeNull();
    expect(link.mask).toBeNull();
    expect("value_mapping" in link).toBe(false);
  }
  expect(
    report.state_changes.some((c) => c.point.id === selection.point_id),
  ).toBe(false);
  assertSourceReferences(parent.normalized_result, selection.source_refs);
  assertHistory(parent, fixture, selection);
  return { at, selection };
}
function assertDraft(
  report: CartridgeGameplayReport,
  fixture: GameplayAddressCartridge,
  parent: Evidence,
) {
  const { at } = assertGraph(report, fixture, parent),
    draft = report.game_drafts[0]!,
    rule = report.conditional_rules.find(
      (r) => r.branch.id === at("threshold").id && r.admission === "followed",
    )!,
    plain = draft.rule_summaries.find(
      (s) => s.condition_ref === rule.edge_ref && s.relation === "condition",
    )!;
  expect(plain).toBeDefined();
  expect(plain.state_changes.map((p) => p.text).join(" ")).toContain(
    "ROM 选址",
  );
  expect(plain.state_changes.map((p) => p.text).join(" ")).toContain(
    "索引用于选址",
  );
  expect(plain.state_changes.map((p) => p.text).join(" ")).not.toContain(
    "CallerLaterCounter",
  );
  if (fixture.kind === "ram-counter" || fixture.long) {
    const { summary, statement } = stateUpdateChainStatement(
      draft,
      rule.edge_ref,
    );
    expect(statement.text).toContain("包含 1 次更新");
    expect(statement.text).toContain("ROM 选址");
    expect(statement.text).toContain("CallerCounterUpdate");
    expect(statement.text).not.toContain("CallerLaterCounter");
    expect(summary.state_changes.flatMap((p) => p.mechanic_node_ids)).toContain(
      gameplayEffectId(at("update").id),
    );
    expect(summary.inputs_and_guards.map((p) => p.text).join(" ")).toContain(
      "CallerGate",
    );
  } else
    expect(
      draft.rule_summaries.some(
        (s) =>
          s.condition_ref === rule.edge_ref &&
          s.relation === "state-update-chain",
      ),
    ).toBe(false);
  expect(plain.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  if (fixture.kind === "input-index") {
    expect(plain.inputs_and_guards.map((p) => p.text).join(" ")).toContain(
      "选址索引来源输入",
    );
    expect(plain.inputs_and_guards.map((p) => p.text).join(" ")).toContain(
      "CallerIndexByte",
    );
    expect(plain.inputs_and_guards.map((p) => p.text).join(" ")).not.toContain(
      "CallerExactBit",
    );
    const task = draft.verification_tasks.find(
      (t) =>
        t.target.type === "control-meaning" &&
        t.target.annotation_id === "exact-bit",
    );
    expect(task).toBeDefined();
    expect(task!.rule_summary_indices).toEqual([]);
  } else {
    const selector = draft.state_summaries.find(
      (s) => s.address === fixture.counter,
    )!;
    expect(selector.condition_uses).toEqual([]);
    expect(
      selector.related_rules.some(
        (r) =>
          r.roles.includes("address-source") &&
          draft.rule_summaries[r.rule_summary_index]!.condition_ref ===
            rule.edge_ref,
      ),
    ).toBe(true);
    if (fixture.word)
      expect(
        draft.state_summaries.find((s) => s.address === fixture.counter + 1)!
          .related_rules,
      ).toEqual([]);
    if (fixture.long)
      expect(
        draft.state_summaries
          .find((s) => s.address === fixture.counter + 1)!
          .related_rules.some((r) => r.roles.includes("address-source")),
      ).toBe(true);
  }
  expect(draft.draft_text).toContain("玩法导读");
  expect(draft.draft_text).toContain("ROM 选址");
  const late = report.game_drafts[1]!;
  expect(late.draft_text).not.toMatch(
    /CallerSelector|CallerIndexByte|CallerCounterUpdate/u,
  );
  expect(
    late.rule_summaries.some((s) =>
      s.state_changes.some((p) => p.text.includes("ROM 选址")),
    ),
  ).toBe(false);
  for (const current of report.game_drafts) {
    expect(current.meaning_verification).toBe("unverified");
    expect(current.whole_game_rules_complete).toBe(false);
    for (const statement of current.statements)
      assertSourceReferences(parent.normalized_result, statement.source_refs);
  }
}
async function runScenarios(
  cli: TestCli,
  fixtures: GameplayAddressCartridge[],
) {
  const workspace = await createTestTempDirectory("rea-rom-index-"),
    client = await connectTestMcp("cartridge-rom-index"),
    delivery = await createToolDelivery(client, cli, workspace);
  for (const fixture of fixtures) {
    const path = join(
        workspace,
        `${fixture.kind}.${fixture.platform === "nes" ? "nes" : "sfc"}`,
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
      game = gameplayAddressSelectionGame(report, fixture),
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
      workflow = join(workspace, `${fixture.kind}.json`);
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
  "connects real NES counter updates and a SFC word read to original byte-index selection through CLI/default SDK",
  ({ cli }) =>
    runScenarios(cli, [
      nesGameplayAddressSelectionCartridge("ram-counter"),
      snesGameplayAddressSelectionCartridge("word-value"),
    ]),
);
cliTest(
  "retains pure input selection and historical SFC word indices in per-game guides after ROM removal",
  ({ cli }) =>
    runScenarios(cli, [
      nesGameplayAddressSelectionCartridge("input-index"),
      snesGameplayAddressSelectionCartridge("long-index"),
    ]),
);
