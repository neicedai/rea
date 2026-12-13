import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";

import { parseEvidence } from "../../../src/domain/evidence.js";
import { cartridgeGameplayReportSchema } from "../../../src/domain/gameplay/cartridgeGameplay.js";
import type { GameplayDraft } from "../../../src/domain/gameplay/gameplayExplanation.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import {
  snesGameplayBranchCartridge,
  snesGameplayBranchGame,
} from "../../fixtures/snesGameplayBranchCartridge.js";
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
async function scenario(context: Context, overwrite: boolean) {
  const fixture = snesGameplayBranchCartridge(
      overwrite ? "same-value-overwrite" : "known-not-taken",
    ),
    name = overwrite ? "Overwrite" : "Flow",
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
  const game = snesGameplayBranchGame(raw, fixture, name),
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
function resolve(raw: unknown, reference: string): unknown {
  return reference
    .slice(1)
    .split("/")
    .reduce<unknown>((current, token) => {
      if (current === null || typeof current !== "object")
        throw new Error(`Invalid original SFC memory proof ${reference}`);
      const result = Reflect.get(
        current,
        token.replaceAll("~1", "/").replaceAll("~0", "~"),
      );
      expect(result, reference).not.toBeUndefined();
      return result;
    }, raw);
}
function assertCanonical(
  draft: GameplayDraft,
  chain: GameplayDraft["rule_summaries"][number],
  raw: unknown,
) {
  for (const statement of draft.statements) {
    for (const reference of statement.source_refs) resolve(raw, reference);
    if (statement.basis === "caller-interpretation")
      expect(statement.verification).toBe("unverified-meaning");
  }
  for (const part of [
    chain.condition,
    ...chain.inputs_and_guards,
    ...chain.state_changes,
    ...chain.candidate_results,
  ])
    for (const index of part.statement_indices)
      expect(draft.statements[index]!.source_refs).toEqual(
        expect.arrayContaining(part.source_refs),
      );
}

function assertSample(sample: Sample, overwrite: boolean) {
  const { fixture, raw, graph, report, game, name } = sample,
    at = (address: number) => {
      const state = graph.states.find(
        (item) => item.status === "decoded" && item.address === address,
      );
      if (state?.status !== "decoded")
        throw new Error(`Missing original SFC state ${address}`);
      return state;
    },
    first = at(fixture.addresses.first_increment),
    second = at(fixture.addresses.second_increment),
    middle = at(fixture.addresses.middle_branch),
    latest = overwrite ? at(fixture.addresses.overwrite!) : first,
    followed = graph.edges.find(
      (edge) =>
        edge.from_state === middle.index && edge.admission === "followed",
    )!,
    readRef = `/discovery/states/${second.index}/data_reads/0`,
    writeRef = `/discovery/ram_writes/${latest.ram_writes[0]}`,
    flow = report.memory_flows.find((item) => item.read_ref === readRef)!,
    draft = report.game_drafts[0]!,
    chain = draft.rule_summaries.find(
      (summary) =>
        summary.relation === "state-update-chain" &&
        summary.condition_ref === game.outcomes[0]!.edge_ref,
    )!;
  expect(
    graph.edges
      .filter((edge) => edge.from_state === middle.index)
      .map((edge) => [edge.kind, edge.admission]),
  ).toEqual([
    ["branch-taken", "excluded"],
    ["branch-not-taken", "followed"],
  ]);
  expect(second.data_reads[0]).toMatchObject({
    source: "ram",
    ram_offset: 0x900,
    value: 3,
    write_index: first.ram_writes[0],
  });
  expect(graph.ram_writes[first.ram_writes[0]!]!.value).toBe(3);
  expect(graph.ram_writes[second.ram_writes[0]!]!.value).toBe(4);
  expect(flow).toMatchObject({
    space: "snes-wram",
    address: 0x900,
    write_ref: writeRef,
    write_point_id: `snes-state:${latest.index}`,
    read_ref: readRef,
    read_point_id: `snes-state:${second.index}`,
    qualification: "local-path-last-writer",
  });
  for (const reference of flow.source_refs) resolve(raw, reference);
  expect(chain).toBeDefined();
  expect(
    chain.state_changes.some((part) =>
      part.mechanic_node_ids.includes(`effect:snes-state:${first.index}`),
    ),
  ).toBe(!overwrite);
  expect(chain.state_changes).toContainEqual(
    expect.objectContaining({
      basis: "static-derivation",
      mechanic_node_ids: [`effect:snes-state:${second.index}`],
      verification: "machine-evidence",
    }),
  );
  const changes = chain.state_changes.map((part) => part.text).join(" ");
  expect(changes).toContain("实际操作前值 $03 → 写入值 $04");
  if (overwrite) {
    expect(latest.ram_writes[0]).not.toBe(first.ram_writes[0]);
    expect(graph.ram_writes[latest.ram_writes[0]!]!.value).toBe(3);
    expect(changes).not.toContain("实际操作前值 $02 → 写入值 $03");
  } else {
    expect(flow.source_refs).toContain(`/discovery/edges/${followed.index}`);
    expect(first.facts_after.ram_version).toBe(second.facts.ram_version);
    expect(changes).toContain("实际操作前值 $02 → 写入值 $03");
    expect(
      chain.inputs_and_guards.some(
        (part) =>
          part.annotation_ids.includes("action") &&
          part.text.includes(`${name}Action`),
      ),
    ).toBe(true);
    const inputRule = report.conditional_rules.find(
        (rule) =>
          rule.admission === "followed" &&
          rule.branch.address === fixture.addresses.input_branch &&
          rule.effects.some(
            (effect) => effect.point.id === `snes-state:${first.index}`,
          ),
      )!,
      middleRule = report.conditional_rules.find(
        (rule) => rule.edge_ref === `/discovery/edges/${followed.index}`,
      )!;
    expect(
      inputRule.effects
        .filter((effect) => effect.operation === "increment")
        .map((effect) => effect.point.id),
    ).toEqual([`snes-state:${first.index}`]);
    expect(
      middleRule.effects
        .filter((effect) => effect.operation === "increment")
        .map((effect) => effect.point.id),
    ).toEqual([`snes-state:${second.index}`]);
    expect(chain.inputs_and_guards.flatMap((part) => part.source_refs)).toEqual(
      expect.arrayContaining([inputRule.edge_ref, middleRule.edge_ref]),
    );
  }
  expect(chain.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  expect(draft.verification_tasks).toContainEqual(
    expect.objectContaining({
      target: expect.objectContaining({
        type: "outcome-meaning",
        annotation_id: "candidate",
      }),
      status: "unverified",
    }),
  );
  const hardware = draft.statements.filter(
    (statement) => statement.basis === "hardware-layout-hypothesis",
  );
  expect(hardware.length).toBeGreaterThan(0);
  expect(
    hardware.every(
      (statement) =>
        statement.annotation_ids.length === 0 &&
        statement.verification === "unverified-meaning",
    ),
  ).toBe(true);
  assertCanonical(draft, chain, raw);
  expect(draft.meaning_verification).toBe("unverified");
  expect(draft.whole_game_rules_complete).toBe(false);
  expect(
    draft.state_summaries.every((state) => state.semantic_role === null),
  ).toBe(true);
}

cliTest(
  "carries exact SFC WRAM updates across a known conditional branch while a same-value overwrite retires the earlier update through real CLI and SDK workflows",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-gameplay-snes-branches-public-",
      ),
      client = await connectTestMcp("cartridge-gameplay-snes-branches"),
      delivery = await createToolDelivery(client, cli, workspace),
      context = { cli, client, delivery, workspace },
      positive = await scenario(context, false),
      overwritten = await scenario(context, true);
    assertSample(positive, false);
    assertSample(overwritten, true);
  },
);
