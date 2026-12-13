import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { Evidence } from "../../../src/domain/evidence.js";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";
import {
  cartridgeGameplayReportSchema,
  type CartridgeGameplayReport,
} from "../../../src/domain/gameplay/cartridgeGameplay.js";
import { snesGameplayMemoryTestProgram } from "../../../src/domain/gameplay/snesGameplayMemoryTests.fixture.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
  invokeMcpEvidence,
} from "../../support/cliMcpDelivery.js";
import {
  assertGameplayDraftSections,
  assertSourceReferences,
} from "../../support/cartridgeGameplayDraftAssertions.js";

function assertDirectTest(
  report: CartridgeGameplayReport,
  parent: Evidence,
  stateIndex: number,
  branchAddress: number,
) {
  const record = report.value_provenance?.memory_tests?.find(
    (item) => item.point_id === `snes-state:${stateIndex}`,
  );
  expect(record).toBeDefined();
  if (record === undefined || "operand_sources" in record)
    throw new Error("Missing original TSB/TRB actual-read operands");
  expect(record!.width_bits).toBe(8);
  expect(record!.operand_reads).toEqual([
    {
      read_ref: `/discovery/states/${stateIndex}/data_reads/0`,
      byte_position: 0,
    },
  ]);
  expect(record!.flags_after).toEqual({
    z: {
      value: null,
      source_ref: `/discovery/states/${stateIndex}/facts_after/condition_flags/zero`,
    },
  });
  const rule = report.conditional_rules.find(
    (item) =>
      item.branch.address === branchAddress &&
      item.admission === "followed" &&
      item.condition.flag === "z" &&
      item.condition.value,
  );
  expect(rule).toBeDefined();
  expect(rule!.condition.memory_result).toBeUndefined();
  const root = report.value_provenance!.conditions!.find(
    (item) => item.point_id === rule!.branch.id && "memory_test_id" in item,
  );
  expect(root).toMatchObject({ flag: "z", memory_test_id: record!.id });
  expect(
    report.state_changes.find((item) => item.point.id === record!.point_id)
      ?.flags_after,
  ).toBeUndefined();
  const source = report.input_candidates.find(
    (item) => item.cpu_address === 0x4218,
  )!;
  expect(source).toBeDefined();
  const draft = report.game_drafts[0]!,
    block = draft.draft_text
      .split("原输入条件筛选分析：")
      .find((text) =>
        text.startsWith(`\n数学上下文：原出口 ${rule!.edge_ref}；`),
      );
  expect(block).toContain(
    `原输入读取 ${source.access_ref}：数学敏感位 $10；数学不敏感位 $EF；未知位 $00。`,
  );
  expect(block).toContain(
    "数学输入算例（位 4）：原输入形式字节 $00 时条件函数满足，仅该位改为 $10 时不满足",
  );
  assertGameplayDraftSections(report, parent.normalized_result);
  assertSourceReferences(parent.normalized_result, record!.source_refs);
  assertSourceReferences(parent.normalized_result, root!.source_refs);
  for (const statement of draft.statements)
    assertSourceReferences(parent.normalized_result, statement.source_refs);
  return { record: record!, rule: rule!, root: root!, source };
}

function assertTestSchema(
  output: (value: unknown) => boolean,
  evidence: Evidence,
  report: CartridgeGameplayReport,
  test: ReturnType<typeof assertDirectTest>,
) {
  const { record, root } = test;
  for (const malformed of [
    { ...record, width_bits: 16 },
    {
      ...record,
      flags_after: { ...record!.flags_after, c: record!.flags_after.z },
    },
    { ...record, result_write_refs: [] },
  ])
    expect(
      output({
        ...evidence,
        normalized_result: {
          ...report,
          value_provenance: {
            ...report.value_provenance,
            memory_tests: [malformed],
          },
        },
      }),
    ).toBe(false);
  expect(
    output({
      ...evidence,
      normalized_result: {
        ...report,
        value_provenance: {
          ...report.value_provenance,
          conditions: [{ ...root, flag: "n" }],
        },
      },
    }),
  ).toBe(false);
}

for (const kind of ["tsb", "trb"] as const)
  cliTest(
    `retains the original ${kind.toUpperCase()} old-memory/A zero test through CLI and default SDK after ROM deletion`,
    async ({ cli }) => {
      const workspace = await createTestTempDirectory("rea-memory-test-"),
        client = await connectTestMcp(`cartridge-memory-test-${kind}`),
        delivery = await createToolDelivery(client, cli, workspace),
        fixture = snesGameplayMemoryTestProgram(kind),
        path = join(workspace, `${kind}.sfc`),
        digest = createHash("sha256").update(fixture.bytes).digest("hex");
      await writeFile(path, fixture.bytes);
      const parent = await delivery.invoke("discover-snes-code", {
        path,
        roots: [
          {
            address: fixture.root,
            initial_cpu: { e: false, m: true, x: true, c: null },
            initial_stack_pointer: 0x1ff0,
            initial_data_bank: 0,
            initial_direct_page: 0,
            interrupt_events: [],
            hdma_events: [],
          },
        ],
        max_work_items: 128,
      });
      expect(
        createHash("sha256")
          .update(await readFile(path))
          .digest("hex"),
      ).toBe(digest);
      const snapshot = JSON.stringify(parent),
        raw = snesCodeDiscoveryReportSchema.parse(parent.normalized_result);
      if (raw.discovery.status !== "derived")
        throw new Error("Missing original native discovery");
      const state = raw.discovery.states.find(
        (item) => item.address === fixture.addresses.update,
      );
      if (state?.status !== "decoded") throw new Error("Missing original test");
      expect(state.instruction.mnemonic).toBe(kind.toUpperCase());
      expect(state.facts_after.condition_flags.zero).toBeNull();
      expect(state.data_reads[0]?.value).toBe(16);
      await unlink(path);
      const evidence = await delivery.invoke("analyze-cartridge-gameplay", {
          source: parent,
        }),
        report = cartridgeGameplayReportSchema.parse(
          evidence.normalized_result,
        );
      const { record, rule, root, source } = assertDirectTest(
        report,
        parent,
        state.index,
        fixture.addresses.branch,
      );
      assert.deepEqual(
        await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
          source: {
            kind: "retained-evidence",
            evidence_id: parent.evidence_id,
          },
        }),
        evidence,
      );
      const games = [
        {
          id: "caller-game",
          title: "Caller-selected game",
          entry_point_ids: report.entry_points.map((item) => item.point_id),
          controls: [
            {
              id: "control",
              access_ref: source.access_ref,
              mask: 16,
              button: "CallerButton",
              description: "Caller hypothesis",
            },
          ],
          variables: [
            {
              id: "state",
              space: "snes-wram",
              address: 0x900,
              label: "CallerState",
              description: "Caller hypothesis",
              at_point_ids: [record!.point_id],
            },
          ],
          outcomes: [
            {
              id: "candidate",
              edge_ref: rule!.edge_ref,
              kind: "win",
              description: "Caller candidate victory",
            },
          ],
          objective: null,
        },
      ];
      const described = await delivery.invoke("analyze-cartridge-gameplay", {
          source: parent,
          games,
        }),
        describedReport = cartridgeGameplayReportSchema.parse(
          described.normalized_result,
        ),
        caller = describedReport.game_drafts[0]!;
      expect(caller.meaning_verification).toBe("unverified");
      expect(caller.whole_game_rules_complete).toBe(false);
      for (const statement of caller.statements.filter(
        (item) => item.basis === "caller-interpretation",
      ))
        expect(statement.verification).toBe("unverified-meaning");
      expect(caller.draft_text).toContain("CallerButton");
      expect(caller.draft_text).toContain("候选胜利");
      assertGameplayDraftSections(describedReport, parent.normalized_result);
      expect(JSON.stringify(parent)).toBe(snapshot);
      expect(evidence.evidence_links).toEqual([parent.evidence_id]);
      expect(evidence.parameters).toEqual({
        source_evidence_id: parent.evidence_id,
      });
      expect(described.parameters).toEqual({
        source_evidence_id: parent.evidence_id,
        games,
      });
      assertTestSchema(
        delivery.contract("analyze_cartridge_gameplay").output,
        evidence,
        report,
        { record, rule, root, source },
      );
    },
  );
