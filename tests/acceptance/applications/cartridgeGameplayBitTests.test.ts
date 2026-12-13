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
  gameplayBitTestProgram,
  gameplayBitTestRequest,
  type GameplayBitTestKind,
} from "../../../src/domain/gameplay/gameplayBitTests.fixture.js";
import { gameplayEffectId } from "../../../src/domain/gameplay/gameplayMechanicGraph.js";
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

type Fixture = ReturnType<typeof gameplayBitTestProgram>;
type Delivery = Awaited<ReturnType<typeof createToolDelivery>>;
const cases = [
  "nes-abs",
  "snes-memory8",
  "snes-immediate8",
  "snes-immediate16",
] as const satisfies readonly GameplayBitTestKind[];

function originalNative(parent: Evidence, fixture: Fixture) {
  if (fixture.platform === "nes") {
    const trace = nesCodeTraceReportSchema.parse(
      parent.normalized_result,
    ).code_trace;
    if (trace.status !== "derived")
      throw new Error("Missing original NES trace");
    const bit = trace.instructions.find(
      (item) => item.address === fixture.addresses.bit,
    );
    if (bit === undefined) throw new Error("Missing original NES BIT");
    expect(bit.mnemonic).toBe("BIT");
    expect(bit.writes).toEqual([]);
    return { zero: bit.cpu_after.z, reads: bit.data_reads, literal: [] };
  }
  const graph = snesCodeDiscoveryReportSchema.parse(
    parent.normalized_result,
  ).discovery;
  if (graph.status !== "derived")
    throw new Error("Missing original SFC discovery");
  const bit = graph.states.find(
    (item) => item.address === fixture.addresses.bit,
  );
  if (bit?.status !== "decoded") throw new Error("Missing original SFC BIT");
  expect(bit.instruction.mnemonic).toBe("BIT");
  expect(bit.ram_writes).toEqual([]);
  expect(bit.io_writes).toEqual([]);
  expect(bit.other_writes).toEqual([]);
  return {
    zero: bit.facts_after.condition_flags.zero,
    reads: bit.data_reads,
    literal: bit.instruction.source_bytes.slice(1).map((byte) => byte.value),
  };
}

function assertBitTest(
  report: CartridgeGameplayReport,
  parent: Evidence,
  fixture: Fixture,
) {
  const point = report.points.find(
    (item) => item.address === fixture.addresses.bit && item.mnemonic === "BIT",
  )!;
  expect(point).toBeDefined();
  const test = report.value_provenance!.memory_tests!.find(
    (item) => item.point_id === point.id,
  )!;
  expect(test).toBeDefined();
  expect("operator" in test && test.operator).toBe("BIT");
  expect(test.width_bits).toBe(fixture.kind === "snes-immediate16" ? 16 : 8);
  const native = originalNative(parent, fixture);
  expect(native.zero).toBeNull();
  expect(test.flags_after).toEqual({
    z: {
      value: native.zero,
      source_ref: `${point.analysis_ref}/${fixture.platform === "nes" ? "cpu_after/z" : "facts_after/condition_flags/zero"}`,
    },
  });
  if (fixture.kind.startsWith("snes-immediate")) {
    if (!("operand_sources" in test))
      throw new Error("Missing encoded BIT literals");
    expect(test).not.toHaveProperty("operand_reads");
    expect(native.reads).toEqual([]);
    expect(test.operand_sources).toHaveLength(test.width_bits / 8);
    for (const [slot, source] of test.operand_sources.entries()) {
      const node = report.value_provenance!.nodes.find(
        (node) => node.id === source.node_id,
      )!;
      expect(source.byte_position).toBe(0);
      expect(node).toMatchObject({
        kind: "constant",
        point_id: point.id,
        width_bits: 8,
        value: native.literal[slot],
      });
      expect(node.source_refs).toContain(
        `${point.analysis_ref}/instruction/source_bytes/${slot + 1}`,
      );
    }
  } else {
    if (!("operand_reads" in test)) throw new Error("Missing actual BIT reads");
    expect(test).not.toHaveProperty("operand_sources");
    expect(test.operand_reads).toEqual(
      native.reads.map((_, slot) => ({
        read_ref: `${point.analysis_ref}/data_reads/${slot}`,
        byte_position: slot,
      })),
    );
  }
  const rule = report.conditional_rules.find(
    (item) =>
      item.branch.address === fixture.addresses.branch &&
      item.admission === "followed" &&
      item.condition.flag === "z" &&
      item.condition.value,
  )!;
  expect(rule).toBeDefined();
  expect(rule.condition.memory_result).toBeUndefined();
  const root = report.value_provenance!.conditions!.find(
    (item) => item.point_id === rule.branch.id && "memory_test_id" in item,
  )!;
  expect(root).toMatchObject({ flag: "z", memory_test_id: test.id });
  expect(
    report.state_changes.some((effect) => effect.point.id === point.id),
  ).toBe(false);
  expect(
    report.mechanic_graph.nodes.some(
      (node) => node.id === gameplayEffectId(point.id),
    ),
  ).toBe(false);
  expect(
    report.value_provenance!.stores.some(
      (store) => store.point_id === point.id,
    ),
  ).toBe(false);
  expect(
    report.value_provenance!.nodes.some(
      (node) =>
        node.point_id === point.id &&
        ["logical", "arithmetic", "unary"].includes(node.kind),
    ),
  ).toBe(false);
  assertSourceReferences(parent.normalized_result, test.source_refs);
  assertSourceReferences(parent.normalized_result, root.source_refs);
  assertGameplayDraftSections(report, parent.normalized_result);
  return { test, root, rule };
}

function assertInputMath(
  report: CartridgeGameplayReport,
  rule: ReturnType<typeof assertBitTest>["rule"],
  fixture: Fixture,
) {
  const inputs = report.input_candidates.filter((input) =>
      fixture.platform === "nes"
        ? input.cpu_address === 0x4016
        : input.cpu_address === 0x4218 || input.cpu_address === 0x4219,
    ),
    block = report.game_drafts[0]!.draft_text.split(
      "原输入条件筛选分析：",
    ).find((text) =>
      text.startsWith(`\n数学上下文：原出口 ${rule.edge_ref}；`),
    );
  expect(inputs.length).toBeGreaterThan(0);
  expect(block).toContain("原 BIT 的 A 与测试操作数相交条件");
  for (const input of inputs) {
    const mask =
        fixture.platform === "nes"
          ? 1
          : input.cpu_address === 0x4219
            ? 16
            : 128,
      hex = (byte: number) => byte.toString(16).toUpperCase().padStart(2, "0");
    expect(block).toContain(
      `原输入读取 ${input.access_ref}：数学敏感位 $${hex(mask)}；数学不敏感位 $${hex(255 ^ mask)}；未知位 $00。`,
    );
  }
  return inputs;
}

function assertStrictArms(
  delivery: Delivery,
  evidence: Evidence,
  report: CartridgeGameplayReport,
  bound: ReturnType<typeof assertBitTest>,
) {
  const output = delivery.contract("analyze_cartridge_gameplay").output,
    otherArm =
      "operand_sources" in bound.test
        ? { operand_reads: [] }
        : { operand_sources: [] };
  for (const malformed of [
    { ...bound.test, ...otherArm },
    { ...bound.test, width_bits: bound.test.width_bits === 8 ? 16 : 8 },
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
          conditions: [{ ...bound.root, flag: "n" }],
        },
      },
    }),
  ).toBe(false);
}

async function runBitTest(cli: TestCli, kind: (typeof cases)[number]) {
  const workspace = await createTestTempDirectory("rea-bit-test-"),
    client = await connectTestMcp(`cartridge-bit-test-${kind}`),
    delivery = await createToolDelivery(client, cli, workspace),
    fixture = gameplayBitTestProgram(kind),
    path = join(
      workspace,
      `${kind}.${fixture.platform === "nes" ? "nes" : "sfc"}`,
    ),
    digest = createHash("sha256").update(fixture.bytes).digest("hex");
  await writeFile(path, fixture.bytes);
  const parent = await delivery.invoke(
      fixture.platform === "nes" ? "trace-nes-code" : "discover-snes-code",
      gameplayBitTestRequest(kind, path),
    ),
    snapshot = JSON.stringify(parent);
  expect(
    createHash("sha256")
      .update(await readFile(path))
      .digest("hex"),
  ).toBe(digest);
  await unlink(path);
  const evidence = await delivery.invoke("analyze-cartridge-gameplay", {
      source: parent,
    }),
    report = cartridgeGameplayReportSchema.parse(evidence.normalized_result),
    bound = assertBitTest(report, parent, fixture),
    inputs = assertInputMath(report, bound.rule, fixture);
  assert.deepEqual(
    await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
      source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
    }),
    evidence,
  );
  const games = [
      {
        id: "caller-game",
        title: "Caller BIT hypothesis",
        entry_point_ids: report.entry_points.map((entry) => entry.point_id),
        objective: null,
        controls: inputs.map((input, index) => ({
          id: `input-${index}`,
          access_ref: input.access_ref,
          mask:
            fixture.platform === "nes"
              ? 1
              : input.cpu_address === 0x4219
                ? 16
                : 128,
          button: `CallerBITInput${index}`,
          description: "Caller hypothesis only",
        })),
        variables: [],
        outcomes: [
          {
            id: "candidate",
            edge_ref: bound.rule.edge_ref,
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
    caller = cartridgeGameplayReportSchema.parse(described.normalized_result)
      .game_drafts[0]!;
  expect(caller.meaning_verification).toBe("unverified");
  expect(caller.whole_game_rules_complete).toBe(false);
  expect(caller.draft_text).toContain("CallerBITInput0");
  expect(caller.draft_text).toContain("候选胜利");
  for (const statement of caller.statements) {
    assertSourceReferences(parent.normalized_result, statement.source_refs);
    if (statement.basis === "caller-interpretation")
      expect(statement.verification).toBe("unverified-meaning");
  }
  expect(
    caller.rule_summaries.some(
      (summary) =>
        summary.condition_ref === bound.rule.edge_ref &&
        summary.candidate_results.some(
          (part) =>
            part.annotation_ids.includes("candidate") &&
            part.verification === "unverified-meaning",
        ),
    ),
  ).toBe(true);
  expect(JSON.stringify(parent)).toBe(snapshot);
  expect(evidence.evidence_links).toEqual([parent.evidence_id]);
  expect(evidence.parameters).toEqual({
    source_evidence_id: parent.evidence_id,
  });
  expect(described.parameters).toEqual({
    source_evidence_id: parent.evidence_id,
    games,
  });
  assertStrictArms(delivery, evidence, report, bound);
}

for (const kind of cases)
  cliTest(
    `retains ${kind} BIT Z inputs through CLI/default SDK after ROM deletion`,
    async ({ cli }) => runBitTest(cli, kind),
  );
