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
  snesGameplayJoinCartridge,
  snesGameplayJoinGame,
} from "../../fixtures/snesGameplayJoinCartridge.js";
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
async function scenario(context: Context, conflicting: boolean) {
  const fixture = snesGameplayJoinCartridge(
      conflicting ? "conflicting" : "common",
    ),
    name = conflicting ? "Conflicting" : "Shared",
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
  const game = snesGameplayJoinGame(raw, fixture, name),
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
    throw new Error(`Missing original SFC join state ${address}`);
  return state;
}
function resolve(raw: unknown, reference: string): unknown {
  return reference
    .slice(1)
    .split("/")
    .reduce<unknown>((current, token) => {
      if (current === null || typeof current !== "object")
        throw new Error(`Invalid original SFC join proof ${reference}`);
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
function assertCommon(sample: Sample) {
  const { fixture, graph, report, game, name } = sample,
    copy = at(sample, fixture.addresses.copy),
    update = at(sample, fixture.addresses.update),
    incoming = graph.edges.filter(
      (edge) => edge.admission === "followed" && edge.to_state === update.index,
    ),
    flow = report.memory_flows.find(
      (item) =>
        item.read_ref === `/discovery/states/${update.index}/data_reads/0`,
    )!,
    draft = report.game_drafts[0]!,
    summary = draft.rule_summaries.find(
      (item) =>
        item.relation === "state-update-chain" &&
        item.condition_ref === game.outcomes[0]!.edge_ref,
    )!;
  expect(incoming).toHaveLength(2);
  expect(incoming.map((edge) => edge.from_state)[0]).not.toBe(
    incoming.map((edge) => edge.from_state)[1],
  );
  expect(
    incoming.every(
      (edge) =>
        edge.kind === "fallthrough" &&
        graph.states[edge.from_state]!.address === update.address - 2,
    ),
  ).toBe(true);
  expect(update.data_reads[0]).toMatchObject({
    source: "ram",
    value: null,
    write_index: copy.ram_writes[0],
  });
  expect(graph.ram_writes[copy.ram_writes[0]!]!.byte_facts).toMatchObject({
    known_mask: 127,
    value: 0,
  });
  expect(graph.ram_writes[update.ram_writes[0]!]!.byte_facts).toMatchObject({
    known_mask: 127,
    value: 1,
  });
  expect(flow).toMatchObject({
    write_ref: `/discovery/ram_writes/${copy.ram_writes[0]}`,
    write_point_id: `snes-state:${copy.index}`,
    read_point_id: `snes-state:${update.index}`,
    qualification: "local-join-last-writer",
  });
  for (const edge of incoming)
    expect(flow.source_refs).toContain(`/discovery/edges/${edge.index}`);
  for (const reference of flow.source_refs) resolve(sample.raw, reference);
  expect(report.mechanic_graph.links).toContainEqual(
    expect.objectContaining({
      from: `memory-write:${flow.write_ref}`,
      to: `memory-read:${flow.read_ref}`,
      kind: "reaching-write",
      relation: "local-join-last-writer",
      source_refs: expect.arrayContaining(flow.source_refs),
    }),
  );
  expect(summary.qualification).toBe("local-join-last-writer");
  expect(
    machineGameplayEffects(report, summary.state_changes).map(
      (part) => part.mechanic_node_ids,
    ),
  ).toEqual([
    [`effect:snes-state:${copy.index}`],
    [`effect:snes-state:${update.index}`],
  ]);
  const text = summary.inputs_and_guards.map((part) => part.text).join(" "),
    ids = summary.inputs_and_guards.flatMap((part) => part.annotation_ids);
  expect(text).toContain(`${name}Action`);
  expect(text).not.toContain(`${name}OtherBit`);
  expect(text).not.toContain(`${name}WholeByte`);
  expect(ids).toContain("action");
  expect(ids).not.toContain("other-bit");
  expect(ids).not.toContain("whole-byte");
  expect(summary.inputs_and_guards).toContainEqual(
    expect.objectContaining({
      basis: "hardware-layout-hypothesis",
      verification: "unverified-meaning",
      annotation_ids: [],
      input_layout: {
        access_ref: "/discovery/states/0/data_reads/0",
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
  expect(
    report.conditional_rules.every((rule) =>
      rule.effects.every(
        (effect) => effect.point.id !== `snes-state:${update.index}`,
      ),
    ),
  ).toBe(true);
  expect(draft.verification_tasks).toContainEqual(
    expect.objectContaining({
      target: expect.objectContaining({
        type: "outcome-meaning",
        annotation_id: "candidate",
      }),
      status: "unverified",
    }),
  );
  expect(
    draft.statements.some(
      (statement) =>
        statement.text.includes("本次局部发现保留的全部汇合来路") &&
        statement.source_refs.includes(flow.write_ref) &&
        statement.source_refs.includes(flow.read_ref),
    ),
  ).toBe(true);
  canonical(draft, sample.raw);
}
function assertConflicting(sample: Sample) {
  const { fixture, graph, report, game } = sample,
    update = at(sample, fixture.addresses.update),
    draft = report.game_drafts[0]!,
    overwrites = graph.states.filter(
      (state) =>
        state.status === "decoded" &&
        state.address === fixture.forks[0]!.overwrite,
    ),
    incoming = graph.edges.filter(
      (edge) => edge.admission === "followed" && edge.to_state === update.index,
    ),
    summary = draft.rule_summaries.find(
      (item) =>
        item.relation === "state-update-chain" &&
        item.condition_ref === game.outcomes[0]!.edge_ref,
    )!;
  expect(overwrites).toHaveLength(2);
  expect(
    new Set(
      overwrites.map((state) =>
        state.status === "decoded" ? state.ram_writes[0] : null,
      ),
    ).size,
  ).toBe(2);
  expect(
    overwrites.every(
      (state) =>
        state.status === "decoded" &&
        state.facts.ram_version === 0 &&
        state.facts_after.ram_version === 0,
    ),
  ).toBe(true);
  expect(
    graph.ram_writes
      .slice(0, 3)
      .map((write) => [
        write.value,
        write.byte_facts?.known_mask,
        write.byte_facts?.value,
      ]),
  ).toEqual([
    [null, 127, 0],
    [null, 127, 0],
    [null, 127, 0],
  ]);
  expect(incoming.map((edge) => edge.kind)).toEqual([
    "fallthrough",
    "fallthrough",
  ]);
  expect(update.data_reads[0]).toMatchObject({
    source: "ram",
    value: null,
    write_index: 0,
  });
  expect(
    report.memory_flows.some(
      (flow) =>
        flow.read_ref === `/discovery/states/${update.index}/data_reads/0`,
    ),
  ).toBe(false);
  expect(summary.qualification).toBe("local-path-last-writer");
  expect(
    summary.inputs_and_guards.flatMap((part) => part.source_refs),
  ).not.toContain("/discovery/states/0/data_reads/0");
  expect(
    summary.inputs_and_guards.some((part) =>
      part.annotation_ids.includes("action"),
    ),
  ).toBe(false);
  expect(
    summary.inputs_and_guards.some(
      (part) =>
        part.basis === "hardware-layout-hypothesis" &&
        part.source_refs.includes("/discovery/states/0/data_reads/0"),
    ),
  ).toBe(false);
  expect(summary.boundaries).toContain("缺少实际写入到读取的证明");
  expect(summary.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  canonical(draft, sample.raw);
}

cliTest(
  "retains a shared SFC input writer through every real join arrival while conflicting same-value STX writes stay unknown through CLI and SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-gameplay-snes-joins-public-",
      ),
      client = await connectTestMcp("cartridge-gameplay-snes-joins"),
      delivery = await createToolDelivery(client, cli, workspace),
      context = { cli, client, delivery, workspace },
      common = await scenario(context, false),
      conflicting = await scenario(context, true);
    assertCommon(common);
    assertConflicting(conflicting);
  },
);
