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
  snesGameplayGuardCallCartridge,
  snesGameplayGuardCallGame,
  type SnesGameplayGuardCallKind,
} from "../../fixtures/snesGameplayGuardCallCartridge.js";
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
async function scenario(context: Context, kind: SnesGameplayGuardCallKind) {
  const fixture = snesGameplayGuardCallCartridge(kind),
    name =
      kind === "nested"
        ? "Nested"
        : kind === "multiple-returns"
          ? "Multiple"
          : "Overwritten",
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
  const game = snesGameplayGuardCallGame(raw, fixture, name),
    games = [game];
  if (kind === "nested") {
    const scoped = structuredClone(game),
      returned = raw.discovery.edges.find(
        (edge) => edge.kind === "return" && edge.frame_index === 0,
      )!;
    scoped.id = "after-return";
    scoped.title = "Caller scope begins after the outer return";
    scoped.entry_point_ids = [`snes-state:${returned.to_state}`];
    scoped.controls = [];
    scoped.variables = [];
    games.push(scoped);
  }
  const input = { source: parent, games },
    wire = context.delivery.contract("analyze_cartridge_gameplay"),
    workflow = join(context.workspace, `${name}-gameplay.json`);
  await unlink(path);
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
    name,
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
    throw new Error(`Missing original SFC guarded-call state ${address}`);
  return state;
}
function resolve(raw: unknown, reference: string): unknown {
  return reference
    .slice(1)
    .split("/")
    .reduce<unknown>((parent, token) => {
      if (parent === null || typeof parent !== "object")
        throw new Error(`Invalid original SFC guarded-call proof ${reference}`);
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
function assertNestedPackets(
  sample: Sample,
  guard: Sample["report"]["conditional_rules"][number],
) {
  const packets = guard.region.call_contexts!,
    report = sample.report;
  expect(packets).toHaveLength(2);
  for (const [index, packet] of packets.entries()) {
    if (packet.qualification !== "local-discovery-call-return")
      throw new Error("Missing original SFC call context");
    expect(packet.call_kind).toBe(index === 0 ? "JSR" : "JSL");
    expect(packet.traversed_return_edge_ref).toBe(
      packet.returns[0]!.return_edge_ref,
    );
    expect(resolve(sample.raw, packet.frame_ref)).toMatchObject({
      kind: index === 0 ? "rts" : "rtl",
      model: "physical-wram",
    });
    expect(packet.call_ref).not.toBe(packet.call_edge_ref);
    for (const exit of packet.returns) {
      expect(exit.stack_pairs.map((pair) => pair.byte_position)).toEqual(
        index === 0 ? [0, 1] : [0, 1, 2],
      );
      expect(resolve(sample.raw, exit.return_edge_ref)).toMatchObject({
        kind: "return",
        admission: "followed",
        target_address: exit.continuation_address,
      });
      for (const pair of exit.stack_pairs) {
        expect(resolve(sample.raw, pair.write_ref)).toMatchObject({
          ram_offset: pair.address,
          source: { kind: "stack" },
        });
        expect(resolve(sample.raw, pair.read_ref)).toMatchObject({
          source: "ram",
          ram_offset: pair.address,
        });
        expect(resolve(sample.raw, pair.origin_ref)).toMatchObject({
          physical_address: pair.address,
        });
      }
    }
    const effect = guard.effects[index]!,
      link = report.mechanic_graph.links.find(
        (item) =>
          item.kind === "conditional-effect" &&
          item.from === `condition:${guard.edge_ref}` &&
          item.to === `effect:${effect.point.id}`,
      )!;
    expect(new Set(link.source_refs)).toEqual(
      new Set([
        guard.edge_ref,
        effect.point.analysis_ref,
        ...packets
          .slice(0, index + 1)
          .flatMap((context) => context.source_refs),
      ]),
    );
  }
}
function assertNested(sample: Sample) {
  const { fixture, graph, report, game } = sample,
    updates = fixture.updates.map((update) => at(sample, update.address)),
    guard = report.conditional_rules.find(
      (rule) =>
        rule.branch.address === fixture.addresses.branch &&
        rule.outcome === "branch-not-taken",
    )!,
    packets = guard.region.call_contexts!,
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
  assertNestedPackets(sample, guard);
  expect(updates[1]!.address >>> 16).toBe(0x81);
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
  expect(summary.state_changes.map((part) => part.text).join(" ")).toMatch(
    /NestedOuterRise.*NestedInnerFall/u,
  );
  expect(
    summary.inputs_and_guards.map((part) => part.text).join(" "),
  ).toContain("NestedAction");
  const excerpt = summary.inputs_and_guards.find(
    (part) =>
      part.basis === "static-derivation" &&
      part.mechanic_node_ids.includes(`condition:${guard.edge_ref}`),
  )!;
  expect(excerpt.text).toContain("局部发现");
  for (const packet of packets)
    expect(excerpt.source_refs).toEqual(
      expect.arrayContaining(packet.source_refs),
    );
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
  const reads = graph.states.filter(
    (state) =>
      state.status === "decoded" && state.address === fixture.addresses.read,
  );
  expect(reads).toHaveLength(2);
  expect(
    reads.every(
      (state) => state.status === "decoded" && state.data_reads[0]?.value === 2,
    ),
  ).toBe(true);
  expect(
    draft.rule_summaries
      .filter((item) => item.condition_ref !== game.outcomes[0]!.edge_ref)
      .flatMap((item) => item.candidate_results)
      .some((part) => part.annotation_ids.includes("candidate")),
  ).toBe(false);
  const scoped = report.game_drafts[1]!;
  expect(scoped.draft_text).not.toMatch(
    /NestedAction|NestedSeed|NestedOuterRise|NestedInnerFall/u,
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
function assertMultiple(sample: Sample) {
  const { fixture, report } = sample,
    outer = report.conditional_rules.find(
      (rule) =>
        rule.branch.address === fixture.addresses.branch &&
        rule.outcome === "branch-not-taken",
    )!,
    packets = outer.region.call_contexts!;
  expect(packets).toHaveLength(1);
  const packet = packets[0]!;
  if (packet.qualification !== "local-discovery-call-return")
    throw new Error("Missing actual SFC closure alternatives");
  expect(packet.returns).toHaveLength(2);
  expect(
    new Set(packet.returns.map((exit) => exit.continuation_point_id)).size,
  ).toBe(2);
  expect(packet).not.toHaveProperty("traversed_return_edge_ref");
  expect(outer.region.stop_reason).toBe("branch");
  expect(outer.effects).toEqual([]);
  for (const update of fixture.updates) {
    const state = at(sample, update.address),
      inner = report.conditional_rules.find((rule) =>
        rule.effects.some((effect) => effect.point.id === point(state.index)),
      )!;
    expect(inner.branch.address).toBe(0x808045);
    expect(inner.effects.map((effect) => effect.point.id)).toEqual([
      point(state.index),
    ]);
    expect(inner.region.call_contexts ?? []).toEqual([]);
    expect(
      report.mechanic_graph.links.some(
        (link) =>
          link.kind === "conditional-effect" &&
          link.from === `condition:${outer.edge_ref}` &&
          link.to === `effect:${point(state.index)}`,
      ),
    ).toBe(false);
  }
  expect(
    report.game_drafts[0]!.rule_summaries.filter(
      (item) => item.condition_ref !== sample.game.outcomes[0]!.edge_ref,
    )
      .flatMap((item) => item.candidate_results)
      .some((part) => part.annotation_ids.includes("candidate")),
  ).toBe(false);
  canonical(report.game_drafts[0]!, sample.raw);
}
function assertOverwritten(sample: Sample) {
  const { fixture, graph, report } = sample,
    outer = report.conditional_rules.find(
      (rule) =>
        rule.branch.address === fixture.addresses.branch &&
        rule.outcome === "branch-not-taken",
    )!,
    returned = graph.edges.find((edge) => edge.kind === "return")!,
    state = graph.states[returned.from_state],
    update = at(sample, fixture.updates[0]!.address),
    draft = report.game_drafts[0]!;
  expect(returned).toMatchObject({
    target_address: fixture.addresses.read,
    frame_index: null,
    stack_reads: [],
  });
  if (state?.status !== "decoded")
    throw new Error("Missing original same-value return");
  expect(state.data_reads[0]).toMatchObject({
    source: "ram",
    ram_offset: 0x1fef,
    value: 14,
    write_index: 2,
  });
  expect(outer.effects).toEqual([]);
  expect(outer.region.call_contexts ?? []).toEqual([]);
  expect(report.state_changes).toContainEqual(
    expect.objectContaining({
      point: expect.objectContaining({ id: point(update.index) }),
      operation: "increment",
    }),
  );
  expect(
    draft.rule_summaries.some((item) => item.relation === "state-update-chain"),
  ).toBe(false);
  expect(draft.statements).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  canonical(draft, sample.raw);
}

cliTest(
  "retains exact input guard ownership through SFC nested physical calls while branching closures and overwritten return slots stay bounded through CLI and SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-gameplay-snes-guard-calls-public-",
      ),
      client = await connectTestMcp("cartridge-gameplay-snes-guard-calls"),
      delivery = await createToolDelivery(client, cli, workspace),
      context = { cli, client, delivery, workspace },
      nested = await scenario(context, "nested"),
      multiple = await scenario(context, "multiple-returns"),
      overwritten = await scenario(context, "same-value-return-overwrite");
    assertNested(nested);
    assertMultiple(multiple);
    assertOverwritten(overwritten);
  },
);
