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
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../../src/domain/snesCodeDiscovery.js";
import { gameplayRegisterResultId } from "../../../src/domain/gameplay/gameplayRegisterResultGraph.js";
import { gameplayValueId } from "../../../src/domain/gameplay/gameplayValueProvenanceGraph.js";
import {
  snesGameplayKnownReadCartridge,
  snesGameplayKnownReadGame,
  type SnesGameplayKnownReadKind,
  type SnesGameplayKnownReadCartridge,
} from "../../fixtures/snesGameplayKnownReadCartridge.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest, type TestCli } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
  invokeMcpEvidence,
} from "../../support/cliMcpDelivery.js";
import {
  assertSourceReferences,
  machineGameplayEffects,
} from "../../support/cartridgeGameplayDraftAssertions.js";
import { stateUpdateChainStatement } from "../../support/cartridgeGameplayChainAssertions.js";

type Context = {
  cli: TestCli;
  client: Awaited<ReturnType<typeof connectTestMcp>>;
  delivery: Awaited<ReturnType<typeof createToolDelivery>>;
  workspace: string;
};
function assertSourceProofs(report: CartridgeGameplayReport, parent: Evidence) {
  for (const condition of report.conditional_rules.map((r) => r.condition)) {
    assertSourceReferences(parent.normalized_result, condition.producer_refs);
    assertSourceReferences(parent.normalized_result, condition.predicate_refs);
    for (const subject of condition.subjects)
      assertSourceReferences(parent.normalized_result, subject.source_refs);
  }
  for (const current of report.game_drafts)
    for (const statement of current.statements)
      assertSourceReferences(parent.normalized_result, statement.source_refs);
}
function assertRegisterResult(
  report: CartridgeGameplayReport,
  fixture: SnesGameplayKnownReadCartridge,
  query: {
    producer: CartridgeGameplayReport["points"][number];
    rule: CartridgeGameplayReport["conditional_rules"][number];
    graph: SnesCodeDiscovery;
  },
) {
  const { producer, rule, graph } = query,
    native = graph.states.find((state) => state.address === producer.address),
    roots = report.value_provenance!.conditions!.filter(
      (root) => root.point_id === rule.branch.id,
    );
  if (native?.status !== "decoded")
    throw new Error("Missing original result producer");
  expect(roots).toHaveLength(1);
  const root = roots[0]!;
  if (!("register_result_id" in root))
    throw new Error("Missing passive result root");
  const result = report.value_provenance!.register_results!.find(
    (record) => record.id === root.register_result_id,
  )!;
  expect(result).toMatchObject({
    point_id: producer.id,
    operator:
      fixture.kind === "word-sign"
        ? "LDX"
        : fixture.kind === "transfer"
          ? "TAX"
          : "LDA",
    register: fixture.kind === "zero" ? "a" : "x",
    model: "snes-65c816",
    width_bits: fixture.kind === "word-sign" ? 16 : 8,
  });
  expect(result.result.map((fact) => fact.value)).toEqual(
    fixture.kind === "word-sign" ? [0, 128] : [0],
  );
  expect(result.sources).toHaveLength(fixture.kind === "word-sign" ? 2 : 1);
  expect(
    result.register === "a"
      ? native.facts_after.a_low
      : native.facts_after.x_value,
  ).toBe(fixture.kind === "word-sign" ? 32768 : 0);
  for (const fact of result.result)
    expect(fact.bits).toEqual({ known_mask: 255, value: fact.value });
  for (const [flag, member] of [
    ["z", "zero"],
    ["n", "negative"],
  ] as const) {
    expect(result.flags_after[flag]).toEqual({
      value: native.facts_after.condition_flags[member],
      source_ref: `${producer.analysis_ref}/facts_after/condition_flags/${member}`,
    });
  }
  expect(root.flag).toBe(fixture.kind === "word-sign" ? "n" : "z");
  expect(result.flags_after[root.flag].value).toBe(true);
  expect(root.source_refs).toContain(result.flags_after[root.flag].source_ref);
  expect(root.source_refs).toContain(rule.branch.instruction_ref);
  expect(root).not.toHaveProperty("operation_id");
  expect(root).not.toHaveProperty("comparison_id");
  const id = gameplayRegisterResultId(result.id);
  expect(report.mechanic_graph.nodes).toContainEqual(
    expect.objectContaining({
      id,
      kind: "register-result",
      point_id: producer.id,
    }),
  );
  expect(report.mechanic_graph.links).toContainEqual(
    expect.objectContaining({
      kind: "value-condition",
      from: id,
      to: `condition:${rule.edge_ref}`,
      at_point_id: rule.branch.id,
      flag: root.flag,
    }),
  );
  for (const [position, source] of result.sources.entries()) {
    if (source === null)
      throw new Error("Missing authored result byte identity");
    expect(report.mechanic_graph.links).toContainEqual(
      expect.objectContaining({
        kind: "register-result-source",
        from: gameplayValueId(source.node_id),
        to: id,
        role: null,
        byte_position: null,
        mask: null,
        result_mapping: {
          source_byte_position: source.byte_position,
          result_byte_position: position,
        },
      }),
    );
  }
  expect(
    report.value_provenance!.nodes.some(
      (node) =>
        node.point_id === producer.id &&
        ["arithmetic", "logical", "unary"].includes(node.kind),
    ),
  ).toBe(false);
  expect(
    report.state_changes.some((change) => change.point.id === producer.id),
  ).toBe(false);
}
function assertScenario(
  report: CartridgeGameplayReport,
  fixture: SnesGameplayKnownReadCartridge,
  parent: Evidence,
) {
  const raw = snesCodeDiscoveryReportSchema.parse(parent.normalized_result);
  if (raw.discovery.status !== "derived") throw new Error(raw.discovery.reason);
  const graph = raw.discovery,
    at = (key: string) =>
      report.points.find((p) => p.address === fixture.addresses[key])!,
    rule = report.conditional_rules.find(
      (r) => r.branch.id === at("threshold").id && r.admission === "followed",
    )!,
    readRef = `${at("read").analysis_ref}/data_reads/${fixture.kind === "word-sign" ? 1 : 0}`,
    draft = report.game_drafts[0]!,
    chain = draft.rule_summaries.find(
      (s) =>
        s.condition_ref === rule.edge_ref &&
        s.relation === "state-update-chain",
    )!;
  expect(rule.condition.predicate).toEqual(
    fixture.kind === "word-sign"
      ? {
          kind: "bit-test",
          width_bits: 16,
          expression: "result",
          bit_index: 15,
          is_set: true,
        }
      : {
          kind: "zero-test",
          width_bits: 8,
          operation_width_bits: 8,
          expression: "result",
          mask: null,
          equals_zero: true,
        },
  );
  const producer = at(fixture.kind === "transfer" ? "transfer" : "read");
  expect(rule.condition.producer_refs).toContain(producer.instruction_ref);
  expect(rule.condition.subjects).toHaveLength(1);
  expect(rule.condition.subjects).toContainEqual(
    expect.objectContaining({
      kind: "state-variable",
      space: "snes-wram",
      address: fixture.counter,
      access_ref: readRef,
      at_point_id: at("read").id,
      relation: "actual-read",
      role: "result",
      byte_position: fixture.kind === "word-sign" ? 1 : 0,
      mask: fixture.kind === "word-sign" ? 128 : null,
    }),
  );
  expect(report.memory_flows).toContainEqual(
    expect.objectContaining({
      read_ref: readRef,
      read_point_id: at("read").id,
      write_point_id: at("update").id,
      address: fixture.counter,
    }),
  );
  assertRegisterResult(report, fixture, { producer, rule, graph });
  expect(report.state_changes.some((c) => c.point.id === at("read").id)).toBe(
    false,
  );
  expect(chain).toBeDefined();
  const parts = chain.state_changes.map((p) => p.text).join(" ");
  expect(parts).toContain("CallerUpdate");
  expect(parts).not.toContain("CallerLaterWrite");
  const { statement } = stateUpdateChainStatement(draft, rule.edge_ref);
  expect(statement.text).toContain("CallerRead");
  expect(statement.text).not.toContain("CallerLaterWrite");
  expect(statement.source_refs).toContain(readRef);
  const laterEffects = report.mechanic_graph.nodes.filter(
    (node) => node.kind === "effect" && node.point_id === at("laterWrite").id,
  );
  expect(laterEffects).toHaveLength(1);
  expect(
    chain.state_changes.some((part) =>
      part.mechanic_node_ids.includes(laterEffects[0]!.id),
    ),
  ).toBe(false);
  expect(
    machineGameplayEffects(report, chain.state_changes).length,
  ).toBeGreaterThan(0);
  expect(chain.inputs_and_guards.map((p) => p.text).join(" ")).toContain(
    "CallerAction",
  );
  expect(chain.inputs_and_guards.map((p) => p.text).join(" ")).not.toContain(
    "WholeInput",
  );
  expect(chain.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  const guard = report.conditional_rules.find(
    (r) => r.branch.id === at("guard").id && r.admission === "followed",
  )!;
  expect(
    draft.rule_summaries.some(
      (s) => s.condition_ref === guard.edge_ref && s.relation === "memory-flow",
    ),
  ).toBe(true);
  const wholeTask = draft.verification_tasks.find(
    (task) =>
      task.target.type === "control-meaning" &&
      task.target.annotation_id === "whole",
  );
  expect(wholeTask).toBeDefined();
  expect(wholeTask!.rule_summary_indices).toEqual([]);
  if (fixture.kind === "word-sign") {
    const read = graph.states.find(
        (s) => `snes-state:${s.index}` === at("read").id,
      ),
      branch = graph.states.find(
        (s) => `snes-state:${s.index}` === rule.branch.id,
      );
    expect(read).toMatchObject({
      status: "decoded",
      context: { x: false },
      facts_after: { x_value: 32768 },
    });
    expect(branch).toMatchObject({
      status: "decoded",
      context: { x: true },
      facts: { x_value: 0 },
    });
  }
  expect(draft.draft_text).toContain("玩法导读");
  expect(draft.draft_text).toContain("CallerAction");
  expect(draft.meaning_verification).toBe("unverified");
  expect(draft.whole_game_rules_complete).toBe(false);
  assertSourceProofs(report, parent);
  const late = report.game_drafts[1]!;
  expect(late.draft_text).not.toMatch(/CallerAction|CallerUpdate|CallerRead/u);
  expect(
    late.rule_summaries.some((s) => s.relation === "state-update-chain"),
  ).toBe(false);
}
async function runScenario(context: Context, kind: SnesGameplayKnownReadKind) {
  const { cli, client, delivery, workspace } = context,
    fixture = snesGameplayKnownReadCartridge(kind),
    path = join(workspace, `${kind}.sfc`),
    digest = createHash("sha256").update(fixture.bytes).digest("hex");
  await writeFile(path, fixture.bytes);
  const parent = await delivery.invoke("discover-snes-code", {
      path,
      ...fixture.request,
    }),
    snapshot = JSON.stringify(parent);
  expect(
    createHash("sha256")
      .update(await readFile(path))
      .digest("hex"),
  ).toBe(digest);
  const plain = await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
      source: parent,
    }),
    report = cartridgeGameplayReportSchema.parse(plain.normalized_result),
    game = snesGameplayKnownReadGame(report, fixture),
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
    workflow = join(workspace, `${kind}.json`);
  expect(wire.input(input), JSON.stringify(wire.input.errors)).toBe(true);
  await unlink(path);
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
      source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
      games,
    }),
    evidence,
  );
  expect(evidence.subject).toEqual(parent.subject);
  expect(evidence.evidence_links).toEqual([parent.evidence_id]);
  expect(evidence.parameters.games).toEqual(games);
  expect(JSON.stringify(parent)).toBe(snapshot);
  assertScenario(
    cartridgeGameplayReportSchema.parse(evidence.normalized_result),
    fixture,
    parent,
  );
}
cliTest(
  "retains known SFC load and copy conditions with exact RAM history, scoped gameplay meanings and original word flags through CLI/default SDK after ROM removal",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory("rea-snes-known-read-"),
      client = await connectTestMcp("snes-known-read"),
      delivery = await createToolDelivery(client, cli, workspace),
      context = { cli, client, delivery, workspace };
    for (const kind of ["zero", "word-sign", "transfer"] as const)
      await runScenario(context, kind);
  },
);
