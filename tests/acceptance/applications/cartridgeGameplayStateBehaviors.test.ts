import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";
import type { Evidence } from "../../../src/domain/evidence.js";
import {
  cartridgeGameplayReportSchema,
  type CartridgeGameplayReport,
} from "../../../src/domain/gameplay/cartridgeGameplay.js";
import {
  gameplayStateBehaviorProgram,
  gameplayStateBehaviorRequest,
  type GameplayStateBehaviorKind,
} from "../../../src/domain/gameplay/gameplayStateBehaviors.fixture.js";
import { nesCodeTraceReportSchema } from "../../../src/domain/nesCodeTrace.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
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

const cases = [
  "nes-unknown-adc",
  "snes-known-adc16",
  "snes-read-then-stz",
  "snes-common-read-join",
] as const satisfies readonly GameplayStateBehaviorKind[];
type Fixture = ReturnType<typeof gameplayStateBehaviorProgram>;

function nativeStore(parent: Evidence, fixture: Fixture) {
  if (fixture.platform === "nes") {
    const trace = nesCodeTraceReportSchema.parse(
      parent.normalized_result,
    ).code_trace;
    if (trace.status !== "derived")
      throw new Error("Missing original NES trace");
    const store = trace.instructions.find(
      (item) => item.address === fixture.addresses.store,
    );
    expect(store?.mnemonic).toBe("STA");
    expect(store?.data_reads).toEqual([]);
    expect(store?.writes).toHaveLength(1);
    expect(store?.writes[0]?.value).toBeNull();
    return;
  }
  const graph = snesCodeDiscoveryReportSchema.parse(
    parent.normalized_result,
  ).discovery;
  if (graph.status !== "derived")
    throw new Error("Missing original SFC discovery");
  const stores = graph.states.filter(
    (item) => item.address === fixture.addresses.store,
  );
  expect(stores.length).toBeGreaterThan(0);
  for (const store of stores) {
    if (store.status !== "decoded")
      throw new Error("Missing original native store");
    expect(store.instruction.mnemonic).toBe(
      fixture.kind === "snes-read-then-stz" ? "STZ" : "STA",
    );
    expect(store.data_reads).toEqual([]);
    expect(store.ram_writes).toHaveLength(fixture.width_bits / 8);
  }
}

function assertBefore(
  report: CartridgeGameplayReport,
  parent: Evidence,
  fixture: Fixture,
) {
  const effects = report.state_changes.filter(
      (effect) => effect.point.address === fixture.addresses.store,
    ),
    packets =
      report.store_before_reads?.filter((packet) =>
        effects.some((effect) => effect.point.id === packet.effect_point_id),
      ) ?? [];
  expect(effects.length).toBeGreaterThan(0);
  expect(packets).toHaveLength((effects.length * fixture.width_bits) / 8);
  for (const effect of effects) {
    expect(effect.operand_reads ?? []).toEqual([]);
    expect(
      effect.write_facts.every(
        (fact) => fact.phase === "store" && fact.certainty === "definite",
      ),
    ).toBe(true);
    const parts = packets
      .filter((packet) => packet.effect_point_id === effect.point.id)
      .sort((a, b) => a.write_byte_position - b.write_byte_position);
    expect(parts.map((packet) => packet.write_byte_position)).toEqual(
      fixture.width_bits === 16 ? [0, 1] : [0],
    );
    for (const packet of parts) {
      const read = report.memory_accesses.find(
          (access) => access.source_ref === packet.read_ref,
        ),
        write = effect.writes.find(
          (access) => access.source_ref === packet.write_ref,
        );
      expect(read).toMatchObject({
        kind: "read",
        purpose: "data",
        point_id: packet.read_point_id,
      });
      expect(write).toBeDefined();
      expect(read!.point_id).not.toBe(effect.point.id);
      expect(read!.space).toBe(write!.space);
      expect(read!.address).toBe(write!.address);
      expect(read!.address).not.toBeNull();
      expect(packet.qualification).toBe(
        fixture.platform === "nes"
          ? "conditional-trace-store-before"
          : "local-discovery-store-before",
      );
      expect(packet.history.point_ids).toEqual(
        expect.arrayContaining([packet.read_point_id, effect.point.id]),
      );
      expect(packet.history.point_ids.length).toBeGreaterThan(1);
      expect(packet.history.transfer_refs.length).toBeGreaterThan(0);
      expect(packet.source_refs).toEqual(
        expect.arrayContaining([
          packet.read_ref,
          packet.write_ref,
          ...packet.history.transfer_refs,
        ]),
      );
      for (const point of packet.history.point_ids)
        expect(report.points.some((entry) => entry.id === point)).toBe(true);
      assertSourceReferences(parent.normalized_result, packet.source_refs);
      if (fixture.kind === "snes-known-adc16") {
        expect(read!.value).toBe(packet.write_byte_position === 0 ? 255 : 1);
        expect(write!.value).toBe(packet.write_byte_position === 0 ? 0 : 2);
        const flow = report.memory_flows.find(
            (flow) => flow.read_ref === packet.read_ref,
          ),
          seed = report.state_changes.find(
            (effect) => effect.point.address === fixture.addresses.seed,
          );
        expect(flow).toBeDefined();
        expect(
          seed!.writes.some((write) => write.source_ref === flow!.write_ref),
        ).toBe(true);
      } else {
        expect(read!.value).toBeNull();
        expect(write!.value).toBe(
          fixture.kind === "snes-read-then-stz" ? 0 : null,
        );
      }
    }
  }
  const draft = report.game_drafts[0]!;
  expect(draft.draft_text).toContain("状态行为路线\n");
  expect(draft.draft_text).toContain("目标前值补证：");
  expect(draft.draft_text).toContain("普通存储原字段仍未记录目标旧值");
  expect(draft.draft_text).toContain("保存值来源与目标旧值分开");
  if (
    fixture.kind === "nes-unknown-adc" ||
    fixture.kind === "snes-known-adc16"
  ) {
    expect(draft.draft_text).toContain("保存值来源：");
    expect(draft.draft_text).toContain("原保存值自源：");
  }
  expect(draft.draft_text).toContain(
    fixture.kind === "snes-known-adc16" ? "先前供值：原指令" : "先前供值：未知",
  );
  if (fixture.kind === "snes-read-then-stz") {
    const zero = report.value_provenance?.stores.find((store) =>
      effects.some((effect) => effect.point.id === store.point_id),
    );
    expect(zero).toHaveProperty("source_kind", "literal-zero");
    expect(zero).not.toHaveProperty("register");
  }
  assertGameplayDraftSections(report, parent.normalized_result);
  return { effects, packets };
}

async function runStateBehavior(cli: TestCli, kind: (typeof cases)[number]) {
  const workspace = await createTestTempDirectory("rea-state-behavior-"),
    client = await connectTestMcp(`cartridge-state-behavior-${kind}`),
    delivery = await createToolDelivery(client, cli, workspace),
    fixture = gameplayStateBehaviorProgram(kind),
    path = join(
      workspace,
      `${kind}.${fixture.platform === "nes" ? "nes" : "sfc"}`,
    ),
    digest = createHash("sha256").update(fixture.bytes).digest("hex");
  await writeFile(path, fixture.bytes);
  const parent = await delivery.invoke(
      fixture.platform === "nes" ? "trace-nes-code" : "discover-snes-code",
      gameplayStateBehaviorRequest(kind, path),
    ),
    snapshot = JSON.stringify(parent);
  expect(
    createHash("sha256")
      .update(await readFile(path))
      .digest("hex"),
  ).toBe(digest);
  nativeStore(parent, fixture);
  await unlink(path);
  const evidence = await delivery.invoke("analyze-cartridge-gameplay", {
      source: parent,
    }),
    report = cartridgeGameplayReportSchema.parse(evidence.normalized_result),
    bound = assertBefore(report, parent, fixture);
  assert.deepEqual(
    await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
      source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
    }),
    evidence,
  );
  const rule = report.conditional_rules.find(
    (rule) =>
      rule.branch.address === fixture.addresses.branch &&
      rule.admission === "followed" &&
      rule.condition.flag === "z" &&
      rule.condition.value,
  );
  if (rule === undefined)
    throw new Error("Missing retained original threshold exit");
  const games = [
      {
        id: "caller-game",
        title: "Caller state behavior hypothesis",
        objective: null,
        entry_point_ids: report.entry_points.map((entry) => entry.point_id),
        controls: [],
        variables: bound.effects.map((effect, index) => ({
          id: `saved-${index}`,
          space: fixture.platform === "nes" ? "nes-ram" : "snes-wram",
          address: fixture.platform === "nes" ? 0x10 : 0x900,
          at_point_ids: [effect.point.id],
          label: `CallerSavedState${index}`,
          description: "Caller hypothesis only at this original save",
        })),
        outcomes: [
          {
            id: "candidate",
            edge_ref: rule.edge_ref,
            kind: "win",
            description: "Caller candidate victory",
          },
        ],
      },
    ],
    described = await delivery.invoke("analyze-cartridge-gameplay", {
      source: parent,
      games,
    }),
    callerReport = cartridgeGameplayReportSchema.parse(
      described.normalized_result,
    ),
    caller = callerReport.game_drafts[0]!;
  assert.deepEqual(
    await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
      source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
      games,
    }),
    described,
  );
  expect(callerReport.value_provenance).toEqual(report.value_provenance);
  expect(callerReport.state_changes).toEqual(report.state_changes);
  expect(callerReport.memory_flows).toEqual(report.memory_flows);
  expect(callerReport.store_before_reads).toEqual(report.store_before_reads);
  expect(caller.meaning_verification).toBe("unverified");
  expect(caller.whole_game_rules_complete).toBe(false);
  expect(caller.draft_text).toContain("CallerSavedState0");
  expect(caller.draft_text).toContain("候选胜利");
  expect(
    caller.rule_summaries.some(
      (summary) =>
        summary.condition_ref === rule.edge_ref &&
        summary.candidate_results.some(
          (part) =>
            part.annotation_ids.includes("candidate") &&
            part.verification === "unverified-meaning",
        ),
    ),
  ).toBe(true);
  for (const statement of caller.statements) {
    assertSourceReferences(parent.normalized_result, statement.source_refs);
    if (statement.basis === "caller-interpretation")
      expect(statement.verification).toBe("unverified-meaning");
  }
  assertGameplayDraftSections(callerReport, parent.normalized_result);
  expect(delivery.contract("analyze_cartridge_gameplay").output(evidence)).toBe(
    true,
  );
  expect(JSON.stringify(parent)).toBe(snapshot);
  expect(evidence.evidence_links).toEqual([parent.evidence_id]);
  expect(evidence.parameters).toEqual({
    source_evidence_id: parent.evidence_id,
  });
  expect(described.parameters).toEqual({
    source_evidence_id: parent.evidence_id,
    games,
  });
}

for (const kind of cases)
  cliTest(
    `retains ${kind} state-before and source routes through CLI/default SDK after ROM deletion`,
    async ({ cli }) => runStateBehavior(cli, kind),
  );
