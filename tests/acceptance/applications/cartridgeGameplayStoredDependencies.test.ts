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
import { gameplayComparisonStoredDependencySchema } from "../../../src/domain/gameplay/gameplayComparisonStoredDependency.js";
import { gameplayValueByteInputs } from "../../../src/domain/gameplay/gameplayValueByteInputs.js";
import { nesCodeTraceReportSchema } from "../../../src/domain/nesCodeTrace.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import {
  nesGameplayStoredDependencyCartridge,
  snesGameplayStoredDependencyCartridge,
  gameplayStoredDependencyGames,
  type GameplayStoredDependencyCartridge,
} from "../../fixtures/cartridgeGameplayStoredDependencyCartridges.js";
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
  fixture: GameplayStoredDependencyCartridge,
) {
  if (fixture.platform === "nes") {
    const trace = nesCodeTraceReportSchema.parse(
      parent.normalized_result,
    ).code_trace;
    if (trace.status !== "derived") throw new Error("Missing native trace");
    const compare = trace.instructions.find(
        (instruction) => instruction.address === fixture.addresses.compare,
      )!,
      output = trace.instructions.find(
        (instruction) => instruction.address === fixture.addresses.output,
      )!,
      annihilator = trace.instructions.find(
        (instruction) => instruction.address === fixture.addresses.annihilator,
      )!;
    expect(output.writes).toMatchObject([
      { address: fixture.cell, value: 0x12 },
    ]);
    expect(annihilator.cpu_after.a).toBe(0);
    expect(compare.cpu_after.a).toBe(0);
    expect(compare.cpu_after.z).toBe(true);
    expect(compare.data_reads).toEqual([]);
    return;
  }
  const discovery = snesCodeDiscoveryReportSchema.parse(
    parent.normalized_result,
  ).discovery;
  if (discovery.status !== "derived")
    throw new Error("Missing native discovery");
  const compare = discovery.states.find(
      (state) => state.address === fixture.addresses.compare,
    )!,
    output = discovery.states.find(
      (state) => state.address === fixture.addresses.output,
    )!;
  if (compare.status !== "decoded") throw new Error("Missing native CMP");
  expect(compare.facts.a_low).toBe(2);
  expect(compare.facts.a_high).toBe(4);
  expect(compare.facts_after.condition_flags.zero).toBe(true);
  expect(compare.data_reads).toEqual([]);
  expect(
    discovery.ram_writes
      .filter((write) => write.state_index === output.index)
      .map((write) => [write.byte_index, write.ram_offset, write.value]),
  ).toEqual([
    [0, fixture.cell, 2],
    [1, fixture.cell + 1, 1],
  ]);
}

function assertRecords(
  parent: Evidence,
  report: CartridgeGameplayReport,
  fixture: GameplayStoredDependencyCartridge,
) {
  const records = report.comparison_stored_dependencies!,
    values = report.value_provenance!,
    nodes = new Map(values.nodes.map((node) => [node.id, node])),
    at = (label: string) =>
      report.points.find(
        (point) => point.address === fixture.addresses[label],
      )!,
    comparison = values.comparisons!.find(
      (comparison) => comparison.point_id === at("compare").id,
    )!,
    original = values.nodes.find(
      (node) =>
        node.kind === "arithmetic" && node.point_id === at("beforeAdd").id,
    )!;
  expect(records).toHaveLength(fixture.platform === "nes" ? 1 : 3);
  expect(report.comparison_stored_results).toBeUndefined();
  expect(comparison.before.map((fact) => fact.value)).toEqual(
    fixture.platform === "nes" ? [0] : [2, 4],
  );
  for (const record of records) {
    expect(
      gameplayComparisonStoredDependencySchema.safeParse(record).success,
    ).toBe(true);
    expect(record).toMatchObject({
      comparison_id: comparison.id,
      comparison_point_id: comparison.point_id,
      role: "lhs",
      effect_point_id: at("output").id,
      operand_source: comparison.left[record.operand_byte_position],
      shared_source: {
        node_id: original.id,
        byte_position: record.write_byte_position,
      },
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
    expect(record.store_path[0]).toEqual(record.stored_source);
    expect(record.operand_path[0]).toEqual(record.operand_source);
    expect(record.store_path.at(-1)).toEqual(record.shared_source);
    expect(record.operand_path.at(-1)).toEqual(record.shared_source);
    const operationIndices: number[] = [];
    for (const [index, source] of record.operand_path.entries()) {
      if (index === record.operand_path.length - 1) continue;
      const node = nodes.get(source.node_id)!;
      expect([
        ...gameplayValueByteInputs(node, source.byte_position),
      ]).toContainEqual(record.operand_path[index + 1]);
      if (node.kind !== "transport") {
        operationIndices.push(index);
        expect(["arithmetic", "logical", "unary"]).toContain(node.kind);
        expect(record.history.point_ids.indexOf(node.point_id)).toBeGreaterThan(
          0,
        );
      }
    }
    expect(record.transformation_path_indices).toEqual(operationIndices);
    expect(operationIndices.length).toBeGreaterThan(0);
    for (const [index, source] of record.store_path.entries())
      if (index < record.store_path.length - 1)
        expect(nodes.get(source.node_id)).toMatchObject({
          kind: "transport",
          source: record.store_path[index + 1],
        });
    expect(record.history.point_ids[0]).toBe(record.effect_point_id);
    expect(record.history.point_ids.at(-1)).toBe(comparison.point_id);
    expect(record.history.transfer_refs).toHaveLength(
      record.history.point_ids.length - 1,
    );
    assertSourceReferences(parent.normalized_result, record.source_refs);
  }
  if (fixture.platform === "nes") {
    const operators = records[0]!.transformation_path_indices.map((index) =>
      nodes.get(records[0]!.operand_path[index]!.node_id)!,
    );
    expect(operators).toHaveLength(2);
    expect(operators[0]).toMatchObject({
      operator: "AND",
      operand: [{ value: 0 }],
      result: [{ value: 0 }],
    });
    expect(operators[1]).toMatchObject({
      operator: "AND",
      operand: [{ value: 15 }],
      result: [{ value: 2 }],
    });
  } else
    expect(
      records
        .map(
          (record) =>
            `${record.operand_byte_position}:${record.write_byte_position}`,
        )
        .sort(),
    ).toEqual(["0:1", "1:0", "1:1"]);
  assertNative(parent, fixture);
  return records;
}

function assertDraft(
  parent: Evidence,
  report: CartridgeGameplayReport,
  fixture: GameplayStoredDependencyCartridge,
  caller: boolean,
) {
  const records = assertRecords(parent, report, fixture);
  assertGameplayDraftSections(report, parent.normalized_result);
  const draft = report.game_drafts[0]!,
    text = draft.draft_text,
    lines = text
      .split("\n")
      .filter((line) => line.startsWith("已存结果参与运算："));
  expect(lines).toHaveLength(records.length);
  for (const record of records) {
    const line = lines.find(
      (line) =>
        line.includes(`原写入 ${record.effect_point_id} `) &&
        line.includes(`写入字节 ${record.write_byte_position}`) &&
        line.includes(`输入字节 ${record.operand_byte_position}`),
    )!;
    expect(line).toBeDefined();
    expect(line).toContain("仅结构性消费，不表示比较输入仍等于 RAM 写值");
    expect(line).toContain("也不证明输出受输入影响");
    expect(line).toContain("AND #0 的常量输出亦可消费输入");
    expect(line).toContain("非 RAM 重载，目标原前值未知");
  }
  for (const current of report.game_drafts) {
    expect(current.whole_game_rules_complete).toBe(false);
    expect(current.meaning_verification).toBe("unverified");
  }
  if (!caller) {
    expect(text).not.toMatch(/Caller|调用者候选胜利/u);
    return;
  }
  expect(text).toContain("CallerStoredOperand");
  expect(text).toContain("调用者候选胜利（待验证）");
  expect(text).toContain("调用者候选进程推进（待验证）");
  expect(report.game_drafts[1]!.draft_text).not.toMatch(
    /已存结果参与运算：|CallerStoredOperand/u,
  );
  for (const statement of draft.statements.filter(
    (statement) => statement.annotation_ids.length > 0,
  ))
    expect(statement).toMatchObject({
      basis: "caller-interpretation",
      verification: "unverified-meaning",
    });
}

async function runScenario(
  cli: TestCli,
  fixture: GameplayStoredDependencyCartridge,
) {
  const workspace = await createTestTempDirectory("rea-stored-dependencies-"),
    client = await connectTestMcp("cartridge-stored-dependencies"),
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
    games = gameplayStoredDependencyGames(plainReport, fixture),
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
  malformed.comparison_stored_dependencies![0]!.transformation_path_indices =
    [];
  expect(wire.output({ ...evidence, normalized_result: malformed })).toBe(
    false,
  );
}

cliTest(
  "retains structural FC AND0 consumption without claiming result equality or influence",
  ({ cli }) => runScenario(cli, nesGameplayStoredDependencyCartridge()),
);
cliTest(
  "preserves SFC selected-byte directions through XBA and a later word shift",
  ({ cli }) => runScenario(cli, snesGameplayStoredDependencyCartridge()),
);
