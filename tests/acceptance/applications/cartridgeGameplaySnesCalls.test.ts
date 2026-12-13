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
  snesGameplayCallCartridge,
  snesGameplayCallGame,
  type SnesGameplayCallKind,
} from "../../fixtures/snesGameplayCallCartridge.js";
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
async function scenario(context: Context, kind: SnesGameplayCallKind) {
  const fixture = snesGameplayCallCartridge(kind),
    path = join(context.workspace, `${kind}.sfc`),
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
  const game = snesGameplayCallGame(raw, fixture, kind),
    games = [game];
  if (kind === "jsl") {
    const scoped = structuredClone(game),
      read = raw.discovery.states.find(
        (state) =>
          state.status === "decoded" &&
          state.address === fixture.addresses.read,
      );
    if (read === undefined) throw new Error("Missing original caller arrival");
    scoped.id = "after-return";
    scoped.title = "Caller scope begins after the cross-bank return";
    scoped.entry_point_ids = [`snes-state:${read.index}`];
    scoped.controls = [];
    scoped.variables = [];
    games.push(scoped);
  }
  const input = { source: parent, games },
    wire = context.delivery.contract("analyze_cartridge_gameplay"),
    workflow = join(context.workspace, `${kind}-gameplay.json`);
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
function at(sample: Sample, address: number) {
  const state = sample.graph.states.find(
    (item) => item.status === "decoded" && item.address === address,
  );
  if (state?.status !== "decoded")
    throw new Error(`Missing original SFC call state ${address}`);
  return state;
}
function resolve(raw: unknown, reference: string): unknown {
  return reference
    .slice(1)
    .split("/")
    .reduce<unknown>((current, token) => {
      if (current === null || typeof current !== "object")
        throw new Error(`Invalid original SFC call proof ${reference}`);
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
function assertMatched(sample: Sample) {
  const { fixture, graph, report, game, kind } = sample,
    copy = at(sample, fixture.addresses.copy),
    update = at(sample, fixture.updates[0]!),
    read = at(sample, fixture.addresses.read),
    frame = graph.call_frames[0]!,
    returned = graph.edges.find(
      (edge) => edge.kind === "return" && edge.frame_index === frame.index,
    )!,
    returnState = graph.states[returned.from_state],
    before = report.memory_flows.find(
      (flow) => flow.read_ref === readRef(update.index),
    )!,
    after = report.memory_flows.find(
      (flow) => flow.read_ref === readRef(read.index),
    )!,
    refs = new Set([...before.source_refs, ...after.source_refs]),
    draft = report.game_drafts[0]!,
    summary = draft.rule_summaries.find(
      (item) =>
        item.relation === "state-update-chain" &&
        item.condition_ref === game.outcomes[0]!.edge_ref,
    )!;
  if (returnState?.status !== "decoded")
    throw new Error("Missing actual decoded return");
  expect(frame).toMatchObject({
    model: "physical-wram",
    kind: kind === "jsl" ? "rtl" : "rts",
    call_state: at(sample, fixture.addresses.call).index,
    return_address: fixture.addresses.read,
  });
  expect(returned).toMatchObject({
    admission: "followed",
    target_address: fixture.addresses.read,
    stack_reads: [...frame.stack_indices].reverse(),
  });
  expect(before).toMatchObject({
    write_ref: writeRef(copy.ram_writes[0]!),
    read_point_id: point(update.index),
    qualification: "local-path-last-writer",
  });
  expect(after).toMatchObject({
    write_ref: writeRef(update.ram_writes[0]!),
    read_point_id: point(read.index),
    qualification: "local-path-last-writer",
  });
  expect(refs.has(`/discovery/call_frames/${frame.index}`)).toBe(true);
  expect(refs.has(`/discovery/edges/${returned.index}`)).toBe(true);
  for (const [position, stackIndex] of returned.stack_reads.entries()) {
    const stack = graph.stack_bytes[stackIndex]!,
      write = graph.ram_writes.find(
        (item) =>
          item.source.kind === "stack" &&
          item.source.stack_index === stackIndex,
      )!;
    expect(returnState.data_reads[position]).toMatchObject({
      source: "ram",
      cpu_address: stack.physical_address,
      value: stack.value,
      write_index: write.index,
    });
    expect(refs.has(`/discovery/stack_bytes/${stackIndex}`)).toBe(true);
    expect(refs.has(writeRef(write.index))).toBe(true);
    expect(
      refs.has(`/discovery/states/${returnState.index}/data_reads/${position}`),
    ).toBe(true);
  }
  for (const reference of refs) resolve(sample.raw, reference);
  for (const flow of [before, after])
    expect(report.mechanic_graph.links).toContainEqual(
      expect.objectContaining({
        from: `memory-write:${flow.write_ref}`,
        to: `memory-read:${flow.read_ref}`,
        kind: "reaching-write",
        source_refs: expect.arrayContaining(flow.source_refs),
      }),
    );
  expect(
    machineGameplayEffects(report, summary.state_changes).map(
      (part) => part.mechanic_node_ids,
    ),
  ).toEqual([
    [`effect:${point(copy.index)}`],
    [`effect:${point(update.index)}`],
  ]);
  expect(summary.qualification).toBe("local-path-last-writer");
  expect(summary.state_changes.map((part) => part.text).join(" ")).toContain(
    `${kind}InputCopy`,
  );
  expect(summary.state_changes.map((part) => part.text).join(" ")).toContain(
    `${kind}Callee0Counter`,
  );
  expect(
    summary.inputs_and_guards.map((part) => part.text).join(" "),
  ).toContain(`${kind}Action`);
  expect(summary.inputs_and_guards).toContainEqual(
    expect.objectContaining({
      basis: "hardware-layout-hypothesis",
      verification: "unverified-meaning",
      input_layout: {
        access_ref: readRef(0),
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
    report.state_changes.some((change) =>
      ["JSR", "JSL", "RTS", "RTL"].includes(change.point.mnemonic ?? ""),
    ),
  ).toBe(false);
  if (kind === "jsl") {
    expect(update.address >>> 16).toBe(0x81);
    expect(read.address >>> 16).toBe(0x80);
    const scoped = report.game_drafts[1]!;
    expect(scoped.scope_point_ids).not.toContain(point(update.index));
    expect(scoped.draft_text).not.toMatch(/jslAction|jslInputCopy|jslCallee/u);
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
    canonical(scoped, sample.raw);
  }
  canonical(draft, sample.raw);
}
function assertOverwritten(sample: Sample) {
  const { fixture, graph, report } = sample,
    read = at(sample, fixture.addresses.read),
    update = at(sample, fixture.updates[0]!),
    frame = graph.call_frames[0]!,
    returned = graph.edges.find((edge) => edge.kind === "return")!,
    returnState = graph.states[returned.from_state],
    draft = report.game_drafts[0]!;
  if (returnState?.status !== "decoded")
    throw new Error("Missing original overwritten return");
  expect(returned).toMatchObject({
    target_address: frame.return_address,
    admission: "followed",
    frame_index: null,
    stack_reads: [],
  });
  expect(returnState.data_reads[0]).toMatchObject({
    source: "ram",
    cpu_address: 0x1fef,
    value: 10,
    write_index: 2,
  });
  expect(graph.ram_writes[2]).toMatchObject({
    value: 10,
    source: { kind: "stack", stack_index: 1 },
  });
  expect(
    graph.ram_writes.some(
      (write) =>
        write.state_index !== frame.call_state &&
        write.ram_offset === 0x1fef &&
        write.value === 10,
    ),
  ).toBe(true);
  expect(graph.frontiers).toContainEqual(
    expect.objectContaining({
      state_index: frame.call_state,
      reason: "call-return-context",
    }),
  );
  expect(read.data_reads[0]).toMatchObject({
    source: "ram",
    write_index: update.ram_writes[0],
  });
  expect(
    report.memory_flows.some((flow) => flow.read_ref === readRef(read.index)),
  ).toBe(false);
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
  "links original SFC input and callee WRAM updates through matched JSR/RTS and cross-bank JSL/RTL while same-value return-slot overwrites stay unproven through CLI and SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-gameplay-snes-calls-public-",
      ),
      client = await connectTestMcp("cartridge-gameplay-snes-calls"),
      delivery = await createToolDelivery(client, cli, workspace),
      context = { cli, client, delivery, workspace },
      short = await scenario(context, "jsr"),
      long = await scenario(context, "jsl"),
      overwritten = await scenario(context, "same-value-return-overwrite");
    assertMatched(short);
    assertMatched(long);
    assertOverwritten(overwritten);
  },
);
