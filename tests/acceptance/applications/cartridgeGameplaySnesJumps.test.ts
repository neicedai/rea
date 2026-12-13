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
  snesGameplayJumpCartridge,
  snesGameplayJumpGame,
} from "../../fixtures/snesGameplayJumpCartridge.js";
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
  const fixture = snesGameplayJumpCartridge(
      conflicting ? "BRA" : "JML",
      conflicting ? "conflicting" : "arms",
    ),
    name = conflicting ? "Conflicting" : "CrossBank",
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
  const game = snesGameplayJumpGame(raw, fixture, name),
    games = [game];
  if (!conflicting) {
    const scoped = structuredClone(game),
      read = raw.discovery.states.find(
        (state) =>
          state.status === "decoded" &&
          state.address === fixture.addresses.read &&
          state.data_reads[0]?.value === 3,
      );
    if (read === undefined)
      throw new Error("Missing original scoped JML arrival");
    scoped.id = `${name}-arrival-only`;
    scoped.title = `${name} caller scope begins after the long jump`;
    scoped.entry_point_ids = [`snes-state:${read.index}`];
    scoped.controls = [];
    scoped.variables = [];
    scoped.outcomes = [scoped.outcomes[0]!];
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
    name,
    game,
    raw,
    graph: raw.discovery,
    report: cartridgeGameplayReportSchema.parse(evidence.normalized_result),
  };
}
type Sample = Awaited<ReturnType<typeof scenario>>;
const point = (index: number) => `snes-state:${index}`;
const readRef = (index: number) => `/discovery/states/${index}/data_reads/0`;
const writeRef = (index: number) => `/discovery/ram_writes/${index}`;
function at(sample: Sample, address: number, value?: number) {
  const state = sample.graph.states.find(
    (item) =>
      item.status === "decoded" &&
      item.address === address &&
      (value === undefined || item.data_reads[0]?.value === value),
  );
  if (state?.status !== "decoded")
    throw new Error(`Missing original SFC jump state ${address}/${value}`);
  return state;
}
function resolve(raw: unknown, reference: string): unknown {
  return reference
    .slice(1)
    .split("/")
    .reduce<unknown>((current, token) => {
      if (current === null || typeof current !== "object")
        throw new Error(`Invalid original SFC jump proof ${reference}`);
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
    draft.state_summaries.every((item) => item.semantic_role === null),
  ).toBe(true);
}
function assertCrossBank(sample: Sample) {
  const { fixture, graph, report, game, name } = sample,
    seed = at(sample, fixture.addresses.seed),
    draft = report.game_drafts[0]!;
  expect(
    graph.states.filter(
      (state) =>
        state.status === "decoded" &&
        state.address === fixture.addresses.threshold,
    ),
  ).toHaveLength(2);
  for (const [position, arm] of fixture.arms.entries()) {
    const update = at(sample, arm.update, 2),
      read = at(sample, fixture.addresses.read, arm.result),
      jump = at(sample, arm.jump),
      edge = graph.edges.find(
        (item) =>
          item.from_state === jump.index && item.to_state === read.index,
      )!,
      flow = report.memory_flows.find(
        (item) => item.read_ref === readRef(read.index),
      )!,
      summary = draft.rule_summaries.find(
        (item) =>
          item.relation === "state-update-chain" &&
          item.condition_ref === game.outcomes[position]!.edge_ref,
      )!,
      guard = report.conditional_rules.find(
        (rule) =>
          rule.admission === "followed" &&
          rule.effects.some(
            (effect) => effect.point.id === point(update.index),
          ),
      )!;
    expect(jump.address >>> 16).toBe(0x80);
    expect(read.address >>> 16).toBe(0x81);
    expect(jump.instruction.flow).toEqual({
      kind: "jump",
      targets: [read.address],
      indirect: false,
    });
    expect(edge).toMatchObject({
      kind: "jump",
      admission: "followed",
      frame_index: null,
      pointer_index: null,
      stack_reads: [],
    });
    expect(read.data_reads[0]).toMatchObject({
      source: "ram",
      value: arm.result,
      write_index: update.ram_writes[0],
    });
    expect(flow).toMatchObject({
      write_ref: writeRef(update.ram_writes[0]!),
      write_point_id: point(update.index),
      read_ref: readRef(read.index),
      qualification: "local-path-last-writer",
    });
    expect(flow.source_refs).toEqual(
      expect.arrayContaining([
        `/discovery/edges/${edge.index}`,
        `/discovery/states/${jump.index}/instruction`,
        `/discovery/states/${jump.index}/facts_after/ram_version`,
        `/discovery/states/${read.index}/facts/ram_version`,
      ]),
    );
    for (const reference of flow.source_refs) resolve(sample.raw, reference);
    expect(report.mechanic_graph.links).toContainEqual(
      expect.objectContaining({
        from: `memory-write:${flow.write_ref}`,
        to: `memory-read:${flow.read_ref}`,
        kind: "reaching-write",
        source_refs: expect.arrayContaining(flow.source_refs),
      }),
    );
    expect(summary.qualification).toBe("local-path-last-writer");
    expect(
      machineGameplayEffects(report, summary.state_changes).map(
        (part) => part.mechanic_node_ids,
      ),
    ).toEqual([
      [`effect:${point(seed.index)}`],
      [`effect:${point(update.index)}`],
    ]);
    const stateText = summary.state_changes.map((part) => part.text).join(" ");
    expect(stateText).toContain(`实际操作前值 $02 → 写入值 $0${arm.result}`);
    expect(stateText).toContain(`${name}${arm.id}Counter`);
    expect(stateText).not.toContain(
      `${name}${arm.id === "Raised" ? "Lowered" : "Raised"}Counter`,
    );
    expect(
      summary.inputs_and_guards.map((part) => part.text).join(" "),
    ).toContain(`${name}Action`);
    expect(
      summary.inputs_and_guards.flatMap((part) => part.source_refs),
    ).toContain(guard.edge_ref);
    expect(
      summary.candidate_results.flatMap((part) => part.annotation_ids),
    ).toEqual([game.outcomes[position]!.id]);
    expect(
      summary.candidate_results.every(
        (part) => part.verification === "unverified-meaning",
      ),
    ).toBe(true);
  }
  const scoped = report.game_drafts[1]!,
    raised = at(sample, fixture.arms[0]!.update, 2),
    read = at(sample, fixture.addresses.read, 3);
  expect(scoped.scope_point_ids).toContain(point(read.index));
  expect(scoped.scope_point_ids).not.toContain(point(raised.index));
  expect(
    scoped.rule_summaries.some(
      (summary) => summary.relation === "state-update-chain",
    ),
  ).toBe(false);
  expect(scoped.draft_text).not.toMatch(
    /CrossBankAction|CrossBankSeed|CrossBankRaisedCounter|CrossBankLowered/u,
  );
  expect(scoped.statements).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["Raised-candidate"],
      verification: "unverified-meaning",
    }),
  );
  canonical(draft, sample.raw);
  canonical(scoped, sample.raw);
}
function assertConflicting(sample: Sample) {
  const { fixture, graph, report, game } = sample,
    update = at(sample, fixture.arms[0]!.update),
    jump = at(sample, fixture.arms[0]!.jump),
    overwrites = graph.states.filter(
      (state) =>
        state.status === "decoded" &&
        state.address === fixture.addresses.overwrite,
    ),
    draft = report.game_drafts[0]!,
    summary = draft.rule_summaries.find(
      (item) =>
        item.relation === "state-update-chain" &&
        item.condition_ref === game.outcomes[0]!.edge_ref,
    )!;
  expect(jump.instruction.flow).toMatchObject({
    kind: "branch",
    indirect: false,
  });
  expect(graph.edges).toContainEqual(
    expect.objectContaining({
      from_state: jump.index,
      kind: "branch-taken",
      admission: "followed",
    }),
  );
  expect(overwrites).toHaveLength(2);
  expect(
    new Set(
      overwrites.flatMap((state) =>
        state.status === "decoded" ? state.ram_writes : [],
      ),
    ).size,
  ).toBe(2);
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
  expect(update.data_reads[0]).toMatchObject({
    source: "ram",
    value: null,
    write_index: 0,
  });
  expect(
    report.memory_flows.some((flow) => flow.read_ref === readRef(update.index)),
  ).toBe(false);
  expect(summary.qualification).toBe("local-path-last-writer");
  expect(summary.boundaries).toContain("缺少实际写入到读取的证明");
  expect(
    summary.inputs_and_guards.some(
      (part) =>
        part.annotation_ids.includes("action") ||
        part.basis === "hardware-layout-hypothesis",
    ),
  ).toBe(false);
  expect(
    summary.state_changes.map((part) => part.text).join(" "),
  ).not.toContain("ConflictingSeed");
  expect(summary.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["Joined-candidate"],
      verification: "unverified-meaning",
    }),
  );
  canonical(draft, sample.raw);
}

cliTest(
  "retains separate SFC input-conditioned update paths through long direct jumps while same-value writers across a BRA join remain ambiguous through CLI and SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-gameplay-snes-jumps-public-",
      ),
      client = await connectTestMcp("cartridge-gameplay-snes-jumps"),
      delivery = await createToolDelivery(client, cli, workspace),
      context = { cli, client, delivery, workspace },
      direct = await scenario(context, false),
      conflicting = await scenario(context, true);
    assertCrossBank(direct);
    assertConflicting(conflicting);
  },
);
