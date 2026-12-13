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
  snesGameplayForkCartridge,
  snesGameplayForkGame,
} from "../../fixtures/snesGameplayForkCartridge.js";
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
async function scenario(context: Context, diamond: boolean) {
  const fixture = snesGameplayForkCartridge(
      diamond ? "same-value-diamond" : "fork",
    ),
    name = diamond ? "Diamond" : "Fork",
    path = join(context.workspace, `${name}.sfc`),
    digest = createHash("sha256").update(fixture.bytes).digest("hex");
  await writeFile(path, fixture.bytes);
  const parent = await context.delivery.invoke("discover-snes-code", {
      path,
      ...fixture.request,
    }),
    raw = snesCodeDiscoveryReportSchema.parse(parent.normalized_result),
    original = JSON.stringify(parent);
  expect(
    createHash("sha256")
      .update(await readFile(path))
      .digest("hex"),
  ).toBe(digest);
  expect(raw.cartridge.artifact.sha256).toBe(digest);
  if (raw.discovery.status !== "derived") throw new Error(raw.discovery.reason);
  const game = snesGameplayForkGame(raw, fixture, name),
    input = { source: parent, games: [game] },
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
      games: [game],
    }),
    evidence,
  );
  expect(evidence.subject).toEqual(parent.subject);
  expect(evidence.evidence_links).toEqual([parent.evidence_id]);
  expect(evidence.parameters.games).toEqual([game]);
  expect(evidence.confidence).toBe("inferred");
  expect(JSON.stringify(parent)).toBe(original);
  return {
    fixture,
    name,
    raw,
    graph: raw.discovery,
    parent,
    game,
    report: cartridgeGameplayReportSchema.parse(evidence.normalized_result),
  };
}
type Sample = Awaited<ReturnType<typeof scenario>>;
function at(sample: Sample, address: number) {
  const state = sample.graph.states.find(
    (item) => item.status === "decoded" && item.address === address,
  );
  if (state?.status !== "decoded")
    throw new Error(`Missing original SFC fork state ${address}`);
  return state;
}
function resolve(raw: unknown, reference: string): unknown {
  return reference
    .slice(1)
    .split("/")
    .reduce<unknown>((current, token) => {
      if (current === null || typeof current !== "object")
        throw new Error(`Invalid original SFC fork proof ${reference}`);
      const value = Reflect.get(
        current,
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
function assertFork(sample: Sample) {
  const { graph, fixture, report, game, name } = sample,
    draft = report.game_drafts[0]!,
    initial = at(sample, fixture.addresses.initial_write),
    initialRef = `/discovery/ram_writes/${initial.ram_writes[0]}`,
    branch = at(sample, fixture.addresses.branch);
  expect(
    graph.edges
      .filter((edge) => edge.from_state === branch.index)
      .map((edge) => [edge.kind, edge.admission]),
  ).toEqual([
    ["branch-taken", "followed"],
    ["branch-not-taken", "followed"],
  ]);
  for (const [index, leaf] of fixture.leaves.entries()) {
    const update = at(sample, leaf.update),
      read = at(sample, leaf.read),
      inputRef = `/discovery/states/${update.index}/data_reads/0`,
      ownWrite = `/discovery/ram_writes/${update.ram_writes[0]}`,
      flow = report.memory_flows.find((item) => item.read_ref === inputRef)!,
      edge = graph.edges.find(
        (item) =>
          item.to_state === update.index && item.admission === "followed",
      )!,
      chain = draft.rule_summaries.find(
        (item) =>
          item.relation === "state-update-chain" &&
          item.condition_ref === game.outcomes[index]!.edge_ref,
      )!;
    expect(update.data_reads[0]).toMatchObject({
      source: "ram",
      ram_offset: 0x900,
      value: 2,
      write_index: initial.ram_writes[0],
    });
    expect(update.facts.ram_version).toBe(initial.facts_after.ram_version);
    expect(graph.ram_writes[update.ram_writes[0]!]!.value).toBe(leaf.result);
    expect(flow).toMatchObject({
      space: "snes-wram",
      address: 0x900,
      write_ref: initialRef,
      write_point_id: `snes-state:${initial.index}`,
      read_point_id: `snes-state:${update.index}`,
      qualification: "local-path-last-writer",
    });
    expect(flow.source_refs).toContain(`/discovery/edges/${edge.index}`);
    for (const reference of flow.source_refs) resolve(sample.raw, reference);
    expect(report.memory_flows).toContainEqual(
      expect.objectContaining({
        write_ref: ownWrite,
        read_ref: `/discovery/states/${read.index}/data_reads/0`,
      }),
    );
    expect(report.mechanic_graph.links).toContainEqual(
      expect.objectContaining({
        from: `memory-write:${initialRef}`,
        to: `memory-read:${inputRef}`,
        kind: "reaching-write",
        source_refs: expect.arrayContaining(flow.source_refs),
      }),
    );
    expect(chain).toBeDefined();
    expect(
      machineGameplayEffects(report, chain.state_changes).map(
        (part) => part.mechanic_node_ids,
      ),
    ).toEqual([
      [`effect:snes-state:${initial.index}`],
      [`effect:snes-state:${update.index}`],
    ]);
    const text = chain.state_changes.map((part) => part.text).join(" ");
    expect(text).toContain(`实际操作前值 $02 → 写入值 $0${leaf.result}`);
    expect(text).toContain(`${name}${leaf.id}Counter`);
    for (const other of fixture.leaves.filter((item) => item.id !== leaf.id))
      expect(text).not.toContain(`${name}${other.id}Counter`);
    expect(chain.candidate_results).toContainEqual(
      expect.objectContaining({
        annotation_ids: [game.outcomes[index]!.id],
        verification: "unverified-meaning",
      }),
    );
    expect(
      chain.candidate_results.flatMap((part) => part.annotation_ids),
    ).toEqual([game.outcomes[index]!.id]);
    expect(draft.verification_tasks).toContainEqual(
      expect.objectContaining({
        target: expect.objectContaining({
          type: "outcome-meaning",
          annotation_id: game.outcomes[index]!.id,
        }),
        status: "unverified",
      }),
    );
    const owner = report.conditional_rules.find(
      (rule) => rule.edge_ref === `/discovery/edges/${edge.index}`,
    )!;
    expect(
      owner.effects
        .filter((effect) =>
          ["increment", "decrement"].includes(effect.operation),
        )
        .map((effect) => effect.point.id),
    ).toEqual([`snes-state:${update.index}`]);
  }
  expect(
    draft.statements.some(
      (statement) =>
        statement.basis === "hardware-layout-hypothesis" &&
        statement.annotation_ids.length === 0,
    ),
  ).toBe(true);
  canonical(draft, sample.raw);
}
function assertDiamond(sample: Sample) {
  const { fixture, graph, report, game } = sample,
    left = at(sample, fixture.addresses.left_overwrite!),
    right = at(sample, fixture.addresses.right_overwrite!),
    join = at(sample, fixture.addresses.join!),
    update = at(sample, fixture.leaves[0]!.update),
    draft = report.game_drafts[0]!,
    chain = draft.rule_summaries.find(
      (item) =>
        item.relation === "state-update-chain" &&
        item.condition_ref === game.outcomes[0]!.edge_ref,
    )!;
  expect(left.ram_writes[0]).not.toBe(right.ram_writes[0]);
  expect(
    [left, right].map((state) => [
      state.facts.ram_version,
      state.facts_after.ram_version,
      graph.ram_writes[state.ram_writes[0]!]!.value,
    ]),
  ).toEqual([
    [0, 0, 3],
    [0, 0, 3],
  ]);
  expect(
    graph.edges.filter(
      (edge) => edge.to_state === join.index && edge.admission === "followed",
    ),
  ).toHaveLength(2);
  expect(update.data_reads[0]).toMatchObject({
    source: "ram",
    ram_offset: 0x900,
    value: 3,
    write_index: 0,
  });
  expect(
    report.memory_flows.some(
      (flow) =>
        flow.read_ref === `/discovery/states/${update.index}/data_reads/0`,
    ),
  ).toBe(false);
  expect(
    machineGameplayEffects(report, chain.state_changes).map(
      (part) => part.mechanic_node_ids,
    ),
  ).toEqual([[`effect:snes-state:${update.index}`]]);
  expect(chain.boundaries).toContain("缺少实际写入到读取的证明");
  expect(chain.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["Joined-candidate"],
      verification: "unverified-meaning",
    }),
  );
  canonical(draft, sample.raw);
}

cliTest(
  "inherits a genuine SFC common WRAM writer into conditional sibling paths without mixing their updates or accepting an ambiguous same-value diamond through CLI and SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-gameplay-snes-forks-public-",
      ),
      client = await connectTestMcp("cartridge-gameplay-snes-forks"),
      delivery = await createToolDelivery(client, cli, workspace),
      context = { cli, client, delivery, workspace },
      fork = await scenario(context, false),
      diamond = await scenario(context, true);
    assertFork(fork);
    assertDiamond(diamond);
  },
);
