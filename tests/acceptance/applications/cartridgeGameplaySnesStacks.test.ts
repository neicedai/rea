import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";
import { machineGameplayEffects } from "../../support/cartridgeGameplayDraftAssertions.js";

import { parseEvidence } from "../../../src/domain/evidence.js";
import { cartridgeGameplayReportSchema } from "../../../src/domain/gameplay/cartridgeGameplay.js";
import type { GameplayDraft } from "../../../src/domain/gameplay/gameplayExplanation.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import {
  snesGameplayStackCartridge,
  snesGameplayStackGame,
} from "../../fixtures/snesGameplayStackCartridge.js";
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
async function scenario(context: Context, kind: "nested" | "same-value-alias") {
  const fixture = snesGameplayStackCartridge(kind),
    name = kind === "nested" ? "Saved" : "Alias",
    path = join(context.workspace, `${name}.sfc`),
    digest = createHash("sha256").update(fixture.bytes).digest("hex");
  await writeFile(path, fixture.bytes);
  const parent = await context.delivery.invoke("discover-snes-code", {
      path,
      ...fixture.request,
    }),
    raw = snesCodeDiscoveryReportSchema.parse(parent.normalized_result),
    original = JSON.stringify(parent);
  if (raw.discovery.status !== "derived") throw new Error(raw.discovery.reason);
  expect(
    createHash("sha256")
      .update(await readFile(path))
      .digest("hex"),
  ).toBe(digest);
  expect(raw.cartridge.artifact.sha256).toBe(digest);
  const game = snesGameplayStackGame(raw, fixture, name),
    games = [game];
  if (kind === "nested") {
    const scoped = structuredClone(game),
      returned = raw.discovery.edges.find(
        (edge) =>
          edge.kind === "return" &&
          raw.discovery.status === "derived" &&
          raw.discovery.states[edge.from_state]?.address ===
            fixture.addresses.candidate_return,
      )!;
    scoped.id = "after-return";
    scoped.title = "The caller chooses a scope after the saved helper returns";
    scoped.entry_point_ids = [`snes-state:${returned.to_state}`];
    scoped.controls = [];
    scoped.variables = [];
    games.push(scoped);
  }
  await unlink(path);
  const input = { source: parent, games },
    wire = context.delivery.contract("analyze_cartridge_gameplay"),
    workflow = join(context.workspace, `${name}-gameplay.json`);
  expect(wire.input(input), JSON.stringify(wire.input.errors)).toBe(true);
  await writeFile(workflow, JSON.stringify(input));
  const run = await context.cli.run({
    arguments: ["analyze-cartridge-gameplay", workflow, "--json"],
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
      source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
      games,
    }),
    evidence,
  );
  expect(evidence.subject).toEqual(parent.subject);
  expect(evidence.evidence_links).toEqual([parent.evidence_id]);
  expect(evidence.parameters.games).toEqual(games);
  expect(evidence.confidence).toBe("inferred");
  expect(JSON.stringify(parent)).toBe(original);
  return {
    fixture,
    kind,
    raw,
    graph: raw.discovery,
    game,
    report: cartridgeGameplayReportSchema.parse(evidence.normalized_result),
  };
}
type Sample = Awaited<ReturnType<typeof scenario>>;
const point = (index: number) => `snes-state:${index}`;
function at(sample: Sample, address: number) {
  const state = sample.graph.states.find(
    (item) => item.status === "decoded" && item.address === address,
  );
  if (state?.status !== "decoded")
    throw new Error(`Missing original public stack state ${address}`);
  return state;
}
function resolve(raw: unknown, reference: string): unknown {
  return reference
    .slice(1)
    .split("/")
    .reduce<unknown>((parent, token) => {
      if (parent === null || typeof parent !== "object")
        throw new Error(`Invalid original public stack proof ${reference}`);
      const value = Reflect.get(
        parent,
        token.replaceAll("~1", "/").replaceAll("~0", "~"),
      );
      expect(value, reference).not.toBeUndefined();
      return value;
    }, raw);
}
function canonical(draft: GameplayDraft, raw: unknown) {
  for (const statement of draft.statements) {
    for (const reference of statement.source_refs) resolve(raw, reference);
    if (
      statement.basis === "caller-interpretation" ||
      statement.basis === "hardware-layout-hypothesis"
    )
      expect(statement.verification).toBe("unverified-meaning");
  }
  for (const summary of draft.rule_summaries)
    for (const part of [
      summary.condition,
      ...summary.inputs_and_guards,
      ...summary.state_changes,
      ...summary.candidate_results,
    ])
      for (const index of part.statement_indices)
        expect(draft.statements[index]!.source_refs).toEqual(
          expect.arrayContaining(part.source_refs),
        );
  expect(draft.meaning_verification).toBe("unverified");
  expect(draft.whole_game_rules_complete).toBe(false);
  expect(
    draft.state_summaries.every((state) => state.semantic_role === null),
  ).toBe(true);
}
function assertNested(sample: Sample) {
  const { fixture, report, game } = sample,
    updates = fixture.updates.map((update) => at(sample, update.address)),
    guard = report.conditional_rules.find(
      (rule) =>
        rule.branch.address === fixture.addresses.branch &&
        rule.outcome === "branch-not-taken",
    )!,
    draft = report.game_drafts[0]!,
    summary = draft.rule_summaries.find(
      (item) =>
        item.relation === "state-update-chain" &&
        item.condition_ref === game.outcomes[0]!.edge_ref,
    )!;
  expect(guard.condition.outcome_basis).toBe("source-condition");
  expect(
    guard.effects.map((effect) => [
      effect.point.id,
      effect.operation,
      effect.writes[0]!.value,
    ]),
  ).toEqual([
    [point(updates[0]!.index), "increment", 3],
    [point(updates[1]!.index), "decrement", 2],
  ]);
  expect(guard.region.call_contexts).toHaveLength(2);
  for (const [index, packet] of guard.region.call_contexts!.entries()) {
    if (packet.qualification !== "local-discovery-call-return")
      throw new Error("Missing local SFC call proof");
    expect(packet.call_kind).toBe(index === 0 ? "JSR" : "JSL");
    expect(packet.traversed_return_edge_ref).toBe(
      packet.returns[0]!.return_edge_ref,
    );
    expect(resolve(sample.raw, packet.frame_ref)).toMatchObject({
      model: "physical-wram",
    });
    const link = report.mechanic_graph.links.find(
      (item) =>
        item.kind === "conditional-effect" &&
        item.from === `condition:${guard.edge_ref}` &&
        item.to === `effect:${point(updates[index]!.index)}`,
    )!;
    expect(link.source_refs).toEqual(
      expect.arrayContaining(packet.source_refs),
    );
  }
  expect(summary.qualification).toBe("local-path-last-writer");
  expect(
    machineGameplayEffects(report, summary.state_changes).map(
      (part) => part.mechanic_node_ids,
    ),
  ).toEqual(
    [at(sample, fixture.addresses.seed), ...updates].map((state) => [
      `effect:${point(state.index)}`,
    ]),
  );
  const text = summary.state_changes.map((part) => part.text).join(" ");
  expect(text).toContain("实际操作前值 $02 → 写入值 $03");
  expect(text).toContain("实际操作前值 $03 → 写入值 $02");
  expect(text).toMatch(/SavedSeed.*SavedOuterRise.*SavedInnerFall/u);
  expect(
    summary.inputs_and_guards.map((part) => part.text).join(" "),
  ).toContain("SavedAction");
  expect(summary.inputs_and_guards).toContainEqual(
    expect.objectContaining({
      basis: "hardware-layout-hypothesis",
      verification: "unverified-meaning",
      input_layout: {
        access_ref: game.controls[0]!.access_ref,
        layout: "snes-standard-controller-auto",
        mask: 128,
      },
    }),
  );
  expect(summary.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  assertStackFlowProof(sample, updates);
  const scoped = report.game_drafts[1]!;
  expect(scoped.draft_text).not.toMatch(
    /SavedAction|SavedSeed|SavedOuterRise|SavedInnerFall/u,
  );
  expect(
    scoped.rule_summaries.some(
      (item) => item.relation === "state-update-chain",
    ),
  ).toBe(false);
  expect(scoped.statements).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  canonical(draft, sample.raw);
  canonical(scoped, sample.raw);
}
function assertStackFlowProof(
  sample: Sample,
  updates: ReturnType<typeof at>[],
) {
  const returned = sample.graph.edges.find(
      (edge) =>
        edge.kind === "return" &&
        sample.graph.states[edge.from_state]?.address ===
          sample.fixture.addresses.candidate_return,
    )!,
    read = sample.graph.states[returned.to_state!]!;
  if (read.status !== "decoded")
    throw new Error("Missing original public helper continuation");
  expect(read.data_reads[0]!.value).toBe(2);
  const flows = [...updates, read].map((state) =>
    sample.report.memory_flows.find(
      (flow) =>
        flow.read_point_id === point(state.index) && flow.address === 0x900,
    )!,
  );
  expect(flows.every(Boolean)).toBe(true);
  expect(flows.map((flow) => flow.write_point_id)).toEqual([
    point(at(sample, sample.fixture.addresses.seed).index),
    ...updates.map((state) => point(state.index)),
  ]);
  const refs = flows.flatMap((flow) => flow.source_refs),
    stackIds: string[] = [];
  for (const state of sample.graph.states)
    if (
      state.status === "decoded" &&
      ["PHP", "PHB", "PHA", "PLA", "PLB", "PLP"].includes(
        state.instruction.mnemonic,
      )
    ) {
      stackIds.push(point(state.index));
      expect(refs).toContain(`/discovery/states/${state.index}/instruction`);
    }
  expect(stackIds.length).toBeGreaterThan(0);
  expect(
    sample.report.state_changes.some((effect) =>
      stackIds.includes(effect.point.id),
    ),
  ).toBe(false);
  expect(
    sample.report.memory_flows.some(
      (flow) =>
        stackIds.includes(flow.read_point_id) ||
        stackIds.includes(flow.write_point_id),
    ),
  ).toBe(false);
  expect(sample.report.input_state_links).toEqual([]);
  for (const ref of refs) resolve(sample.raw, ref);
}
function assertAlias(sample: Sample) {
  const { fixture, report } = sample,
    push = at(sample, fixture.addresses.push),
    seed = at(sample, fixture.addresses.seed),
    aliasSeed = at(sample, fixture.addresses.alias_seed!),
    read = at(sample, fixture.addresses.read),
    flow = report.memory_flows.find(
      (item) =>
        item.read_point_id === point(read.index) && item.address === 0x900,
    )!;
  expect(push.facts.ram_version).toBe(push.facts_after.ram_version);
  expect(sample.graph.ram_writes[push.ram_writes[0]!]).toMatchObject({
    ram_offset: 0x1ff0,
    value: 128,
    source: { kind: "stack" },
  });
  expect(push.ram_writes[0]).not.toBe(aliasSeed.ram_writes[0]);
  for (const address of fixture.addresses.alias_reads) {
    const aliased = at(sample, address);
    expect(aliased.data_reads[0]).toMatchObject({
      value: 128,
      write_index: aliasSeed.ram_writes[0],
    });
    expect(
      report.memory_flows.some(
        (item) =>
          item.read_point_id === point(aliased.index) &&
          item.address === 0x1ff0,
      ),
    ).toBe(false);
  }
  expect(flow).toMatchObject({
    write_point_id: point(seed.index),
    write_ref: `/discovery/ram_writes/${seed.ram_writes[0]}`,
    qualification: "local-path-last-writer",
  });
  expect(flow.source_refs).toContain(
    `/discovery/ram_writes/${push.ram_writes[0]}`,
  );
  expect(
    report.state_changes.some(
      (effect) => effect.point.id === point(push.index),
    ),
  ).toBe(false);
  const draft = report.game_drafts[0]!,
    summaries = draft.rule_summaries.filter(
      (item) => item.condition_ref === sample.game.outcomes[0]!.edge_ref,
    );
  expect(summaries.length).toBeGreaterThan(0);
  expect(
    summaries
      .flatMap((item) => item.state_changes)
      .map((part) => part.text)
      .join(" "),
  ).not.toContain("AliasOldAlias");
  expect(summaries.flatMap((item) => item.candidate_results)).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  expect(report.input_state_links).toEqual([]);
  canonical(draft, sample.raw);
}

cliTest(
  "preserves real SFC saved-helper gameplay chains and same-value stack overwrite boundaries through CLI and default SDK after ROM removal",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-gameplay-snes-stacks-public-",
      ),
      client = await connectTestMcp("cartridge-gameplay-snes-stacks"),
      delivery = await createToolDelivery(client, cli, workspace),
      context = { cli, client, delivery, workspace },
      nested = await scenario(context, "nested"),
      alias = await scenario(context, "same-value-alias");
    assertNested(nested);
    assertAlias(alias);
  },
);
