import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";
import { parseEvidence, type Evidence } from "../../../src/domain/evidence.js";
import {
  cartridgeGameplayReportSchema,
  type CartridgeGameplayReport,
} from "../../../src/domain/gameplay/cartridgeGameplay.js";
import { gameplayComparisonStoredResultSchema } from "../../../src/domain/gameplay/gameplayComparisonStoredResult.js";
import { nesCodeTraceReportSchema } from "../../../src/domain/nesCodeTrace.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import {
  nesGameplayStoredResultCartridge,
  snesGameplayStoredResultCartridge,
  gameplayStoredResultGames,
  type GameplayStoredResultCartridge,
} from "../../fixtures/cartridgeGameplayStoredResultCartridges.js";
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

function assertNative(
  parent: Evidence,
  fixture: GameplayStoredResultCartridge,
  refs: string[],
) {
  if (fixture.platform === "nes") {
    const trace = nesCodeTraceReportSchema.parse(
      parent.normalized_result,
    ).code_trace;
    if (trace.status !== "derived")
      throw new Error("Missing original conditional trace");
    const comparison = trace.instructions.find(
      (instruction) => instruction.address === fixture.addresses.compare,
    )!;
    expect(comparison.mnemonic).toBe("CMP");
    expect(comparison.cpu_after.z).toBe(true);
    expect(comparison.cpu_after.a).toBe(2);
    expect(
      trace.instructions.filter(
        (instruction) =>
          instruction.mnemonic === "STA" &&
          refs.includes(
            `/code_trace/instructions/${instruction.index}/writes/0`,
          ),
      ),
    ).toHaveLength(2);
    expect(comparison.data_reads).toEqual([]);
    return;
  }
  const discovery = snesCodeDiscoveryReportSchema.parse(
    parent.normalized_result,
  ).discovery;
  if (discovery.status !== "derived")
    throw new Error("Missing original discovery");
  const comparison = discovery.states.find(
    (state) => state.address === fixture.addresses.compare,
  )!;
  if (comparison.status !== "decoded") throw new Error("Missing decoded CMP");
  expect(comparison.facts.a_low).toBe(2);
  expect(comparison.facts.a_high).toBe(2);
  expect(comparison.facts_after.condition_flags.zero).toBe(true);
  expect(comparison.data_reads).toEqual([]);
  const stateIndex = discovery.states.find(
      (state) => state.address === fixture.addresses.output,
    )!.index,
    writes = discovery.ram_writes.filter(
      (write) => write.state_index === stateIndex,
    );
  expect(
    writes.map((write) => [write.byte_index, write.ram_offset, write.value]),
  ).toEqual([
    [0, fixture.cell, 2],
    [1, fixture.cell + 1, 2],
  ]);
}

function assertRecords(
  parent: Evidence,
  report: CartridgeGameplayReport,
  fixture: GameplayStoredResultCartridge,
) {
  const records = report.comparison_stored_results!,
    values = report.value_provenance!,
    at = (label: string) =>
      report.points.find(
        (point) => point.address === fixture.addresses[label],
      )!,
    comparison = values.comparisons!.find(
      (comparison) => comparison.point_id === at("compare").id,
    )!,
    node = values.nodes.find(
      (node) => node.kind === "arithmetic" && node.point_id === at("add").id,
    )!;
  expect(records).toHaveLength(2);
  expect(node).toMatchObject({
    kind: "arithmetic",
    operator: "ADC",
    width_bits: fixture.word ? 16 : 8,
  });
  expect(comparison.before.map((fact) => fact.value)).toEqual(
    fixture.word ? [2, 2] : [2],
  );
  for (const record of records) {
    expect(gameplayComparisonStoredResultSchema.safeParse(record).success).toBe(
      true,
    );
    expect(record).toMatchObject({
      comparison_id: comparison.id,
      comparison_point_id: comparison.point_id,
      role: "lhs",
      operand_source: comparison.left[record.operand_byte_position],
      shared_source: {
        node_id: node.id,
        byte_position: record.operand_byte_position,
      },
      order_qualification:
        fixture.platform === "nes"
          ? "conditional-trace-path-order"
          : "local-discovery-path-order",
    });
    const store = values.stores!.find(
        (store) => store.point_id === record.effect_point_id,
      )!,
      write = store.writes.find(
        (write) => write.write_ref === record.write_ref,
      )!,
      effect = report.state_changes.find(
        (effect) => effect.point.id === record.effect_point_id,
      )!;
    expect(effect.operation).toBe("store");
    expect(
      effect.write_facts.find((fact) => fact.write_ref === record.write_ref),
    ).toMatchObject({
      phase: "store",
      certainty: "definite",
      byte_position: record.write_byte_position,
    });
    expect(record.stored_source).toEqual(write.source);
    expect(record.write_byte_position).toBe(write.byte_position);
    expect(record.store_path[0]).toEqual(write.source);
    expect(record.operand_path[0]).toEqual(record.operand_source);
    expect(record.store_path.at(-1)).toEqual(record.shared_source);
    expect(record.operand_path.at(-1)).toEqual(record.shared_source);
    expect(record.history.point_ids[0]).toBe(record.effect_point_id);
    expect(record.history.point_ids.at(-1)).toBe(comparison.point_id);
    expect(record.history.transfer_refs).toHaveLength(
      record.history.point_ids.length - 1,
    );
    for (const path of [record.store_path, record.operand_path])
      for (const [index, source] of path.entries()) {
        const value = values.nodes.find(
          (value) => value.id === source.node_id,
        )!;
        if (index < path.length - 1)
          expect(value).toMatchObject({
            kind: "transport",
            source: path[index + 1],
          });
      }
    assertSourceReferences(parent.normalized_result, record.source_refs);
    expect(record.effect_point_id).not.toBe(at("seed").id);
  }
  if (fixture.platform === "nes") {
    expect(records.map((record) => record.effect_point_id)).toEqual([
      at("output").id,
      at("secondOutput").id,
    ]);
    expect(records[0]!.shared_source).toEqual(records[1]!.shared_source);
    expect(records[0]!.history.point_ids).toContain(at("secondOutput").id);
  } else {
    expect(
      records.map((record) => [
        record.operand_byte_position,
        record.write_byte_position,
        record.shared_source.byte_position,
      ]),
    ).toEqual([
      [0, 0, 0],
      [1, 1, 1],
    ]);
    expect(records[0]!.effect_point_id).toBe(records[1]!.effect_point_id);
  }
  expect(records[0]!.write_ref).not.toBe(records[1]!.write_ref);
  assertNative(
    parent,
    fixture,
    records.map((record) => record.write_ref),
  );
  return records;
}

function assertDraft(
  parent: Evidence,
  report: CartridgeGameplayReport,
  fixture: GameplayStoredResultCartridge,
  caller: boolean,
) {
  const records = assertRecords(parent, report, fixture);
  assertGameplayDraftSections(report, parent.normalized_result);
  expect(report.input_state_links).toEqual([]);
  expect(report.input_bit_links).toEqual([]);
  expect(report.input_pair_links).toEqual([]);
  for (const draft of report.game_drafts) {
    expect(draft.meaning_verification).toBe("unverified");
    expect(draft.whole_game_rules_complete).toBe(false);
  }
  const text = report.game_drafts[0]!.draft_text;
  const lines = text
    .split("\n")
    .filter((line) => line.startsWith("已存结果比较："));
  expect(lines).toHaveLength(records.length);
  for (const record of records) {
    const line = lines.find(
      (line) =>
        line.includes(`原写入 ${record.effect_point_id} `) &&
        line.includes(`写入字节 ${record.write_byte_position}`) &&
        line.includes(`输入字节 ${record.operand_byte_position}`),
    )!;
    expect(line).toBeDefined();
    expect(line).toContain("同一原寄存器结果字节");
    expect(line).toContain("非 RAM 重载，目标原前值未知");
    if (caller && record.effect_point_id !== records[0]!.effect_point_id)
      expect(line).not.toContain("CallerStoredValue");
  }
  if (caller) {
    expect(text).toContain("调用者候选胜利（待验证）");
    expect(text).toContain("调用者候选进程推进（待验证）");
    expect(report.game_drafts[1]!.draft_text).not.toContain(
      "CallerStoredValue",
    );
    expect(report.game_drafts[1]!.draft_text).not.toContain("已存结果比较：");
    for (const statement of report.game_drafts[0]!.statements.filter(
      (statement) => statement.annotation_ids.length > 0,
    ))
      expect(statement).toMatchObject({
        basis: "caller-interpretation",
        verification: "unverified-meaning",
      });
  } else expect(text).not.toMatch(/Caller|调用者候选胜利/u);
  return records;
}

async function runScenario(
  cli: TestCli,
  fixture: GameplayStoredResultCartridge,
) {
  const workspace = await createTestTempDirectory("rea-stored-results-"),
    client = await connectTestMcp("cartridge-stored-results"),
    delivery = await createToolDelivery(client, cli, workspace),
    path = join(workspace, `${fixture.platform}.rom`),
    digest = createHash("sha256").update(fixture.bytes).digest("hex");
  await writeFile(path, fixture.bytes);
  const parent = await delivery.invoke(
      fixture.platform === "nes" ? "trace-nes-code" : "discover-snes-code",
      { path, ...fixture.request },
    ),
    snapshot = JSON.stringify(parent),
    plain = await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
      source: parent,
    }),
    plainReport = cartridgeGameplayReportSchema.parse(plain.normalized_result),
    games = gameplayStoredResultGames(plainReport, fixture),
    input = { source: parent, games },
    wire = delivery.contract("analyze_cartridge_gameplay");
  expect(
    createHash("sha256")
      .update(await readFile(path))
      .digest("hex"),
  ).toBe(digest);
  expect(plain.confidence).toBe("derived");
  assertDraft(parent, plainReport, fixture, false);
  expect(wire.input(input), JSON.stringify(wire.input.errors)).toBe(true);
  await unlink(path);
  const workflow = join(workspace, `${fixture.platform}.json`);
  await writeFile(workflow, JSON.stringify(input));
  const run = await cli.run({
    arguments: ["analyze-cartridge-gameplay", workflow, "--json"],
  });
  expect(run.exitCode, run.stderr).toBe(0);
  expect(wire.output(run.json), JSON.stringify(wire.output.errors)).toBe(true);
  const evidence = parseEvidence(run.json);
  assert.deepEqual(
    await invokeMcpEvidence(client, "analyze_cartridge_gameplay", input),
    evidence,
  );
  assert.deepEqual(
    await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
      source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
      games,
    }),
    evidence,
  );
  expect(evidence.subject).toEqual(parent.subject);
  expect(evidence.evidence_links).toEqual([parent.evidence_id]);
  expect(evidence.parameters).toEqual({
    source_evidence_id: parent.evidence_id,
    games,
  });
  expect(evidence.confidence).toBe("inferred");
  expect(JSON.stringify(parent)).toBe(snapshot);
  const report = cartridgeGameplayReportSchema.parse(
    evidence.normalized_result,
  );
  assertDraft(parent, report, fixture, true);
  const malformed = structuredClone(report);
  malformed.comparison_stored_results![0]!.history.point_ids = [];
  expect(wire.output({ ...evidence, normalized_result: malformed })).toBe(
    false,
  );
}

cliTest(
  "retains both FC same-cell store events of a result directly consumed by CMP",
  ({ cli }) => runScenario(cli, nesGameplayStoredResultCartridge()),
);
cliTest(
  "keeps separate SFC word slots even when the stored and compared byte values are equal",
  ({ cli }) => runScenario(cli, snesGameplayStoredResultCartridge()),
);
