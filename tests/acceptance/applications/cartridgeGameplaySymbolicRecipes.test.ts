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
import { nesCodeTraceReportSchema } from "../../../src/domain/nesCodeTrace.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import {
  gameplaySymbolicRecipeGames,
  nesGameplaySymbolicRecipeCartridge,
  snesGameplaySymbolicRecipeCartridge,
  type GameplaySymbolicRecipeCartridge,
} from "../../fixtures/cartridgeGameplaySymbolicRecipeCartridges.js";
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
  fixture: GameplaySymbolicRecipeCartridge,
) {
  if (fixture.platform === "nes") {
    const trace = nesCodeTraceReportSchema.parse(
      parent.normalized_result,
    ).code_trace;
    if (trace.status !== "derived") throw new Error("Missing native trace");
    const comparison = trace.instructions.find(
        (instruction) => instruction.address === fixture.addresses.compare,
      )!,
      output = trace.instructions.find(
        (instruction) => instruction.address === fixture.addresses.output,
      )!;
    expect(output.writes).toMatchObject([
      {
        address: fixture.cell,
        value: fixture.kind === "logical" ? 0x12 : 0x40,
      },
    ]);
    expect(comparison.data_reads).toEqual([]);
    expect(comparison.cpu_after.a).toBe(fixture.kind === "logical" ? 0 : null);
    expect(comparison.cpu_after.z).toBe(
      fixture.kind === "logical" ? true : null,
    );
    if (fixture.kind === "unknown-carry") {
      const branch = trace.instructions.find(
        (instruction) => instruction.address === fixture.addresses.branch,
      )!;
      expect(branch.branch_assumption).toMatchObject({ taken: true });
    }
    return;
  }
  const discovery = snesCodeDiscoveryReportSchema.parse(
    parent.normalized_result,
  ).discovery;
  if (discovery.status !== "derived")
    throw new Error("Missing native discovery");
  const comparison = discovery.states.find(
      (state) => state.address === fixture.addresses.compare,
    )!,
    output = discovery.states.find(
      (state) => state.address === fixture.addresses.output,
    )!;
  if (comparison.status !== "decoded") throw new Error("Missing native CMP");
  expect(comparison.data_reads).toEqual([]);
  expect(comparison.facts.a_low).toBe(
    fixture.kind === "decimal-true" ? 16 : 19,
  );
  expect(comparison.facts_after.condition_flags.zero).toBe(
    fixture.kind === "decimal-true" ? true : null,
  );
  if (fixture.kind === "opaque-high-sibling") {
    expect(comparison.context.m).toBe(false);
    expect(comparison.facts.a_high).toBeNull();
  }
  expect(
    discovery.ram_writes
      .filter((write) => write.state_index === output.index)
      .map((write) => [write.byte_index, write.ram_offset, write.value]),
  ).toEqual([[0, fixture.cell, fixture.kind === "decimal-true" ? 9 : 0x12]]);
}

function assertRecords(
  parent: Evidence,
  report: CartridgeGameplayReport,
  fixture: GameplaySymbolicRecipeCartridge,
) {
  const output = report.points.find(
      (point) => point.address === fixture.addresses.output,
    )!,
    compare = report.points.find(
      (point) => point.address === fixture.addresses.compare,
    )!,
    values = report.value_provenance!,
    comparison = values.comparisons!.find(
      (item) => item.point_id === compare.id,
    )!,
    records = report.comparison_stored_dependencies!;
  expect(records.length).toBeGreaterThan(0);
  expect(report.comparison_stored_results).toBeUndefined();
  expect(comparison.width_bits).toBe(
    fixture.kind === "opaque-high-sibling" ? 16 : 8,
  );
  for (const record of records) {
    expect(record.comparison_id).toBe(comparison.id);
    expect(record.effect_point_id).toBe(output.id);
    expect(record.history.point_ids[0]).toBe(output.id);
    expect(record.history.point_ids.at(-1)).toBe(compare.id);
    const effect = report.state_changes.find(
      (item) => item.point.id === output.id,
    )!;
    expect(effect.operation).toBe("store");
    expect(
      effect.write_facts.find((fact) => fact.write_ref === record.write_ref),
    ).toMatchObject({
      phase: "store",
      certainty: "definite",
      byte_position: record.write_byte_position,
    });
    expect(
      report.memory_accesses.filter(
        (access) =>
          access.kind === "read" &&
          access.purpose === "data" &&
          record.history.point_ids.includes(access.point_id),
      ),
    ).toEqual([]);
    assertSourceReferences(parent.normalized_result, record.source_refs);
  }
  for (const node of values.nodes)
    assertSourceReferences(parent.normalized_result, node.source_refs);
  if (fixture.kind === "unknown-carry") {
    const rotate = values.nodes.find(
      (node) => node.kind === "unary" && node.operator === "ROL",
    )!;
    expect(rotate).toMatchObject({
      width_bits: 8,
      carry_in: null,
      result: [{ value: null, bits: { known_mask: 254, value: 128 } }],
    });
    expect(
      report.conditional_rules.find(
        (rule) => rule.branch.address === fixture.addresses.branch,
      )!.condition,
    ).toMatchObject({
      flag: "z",
      value: false,
      outcome_basis: "caller-branch-choice",
      predicate: { kind: "comparison", operator: "ne", width_bits: 8 },
    });
  }
  if (fixture.kind === "decimal-true")
    expect(
      values.nodes.find(
        (node) =>
          node.kind === "arithmetic" &&
          node.point_id ===
            report.points.find(
              (point) => point.address === fixture.addresses.operation,
            )!.id,
      ),
    ).toMatchObject({
      model: "snes-65c816",
      width_bits: 8,
      decimal_mode: true,
      carry_in: false,
      before: [{ value: 9 }],
      operand: [{ value: 1 }],
      result: [{ value: 16 }],
    });
  if (fixture.kind === "opaque-high-sibling")
    expect(
      values.nodes.find(
        (node) => node.kind === "arithmetic" && node.width_bits === 16,
      ),
    ).toMatchObject({
      decimal_mode: false,
      before: [{ value: 18 }, { value: null }],
      result: [{ value: 19 }, { value: null }],
    });
  assertNative(parent, fixture);
  return output;
}

function assertDefinitions(line: string) {
  const definitions = line.split("。本出口条件：")[0]!,
    matches = [...definitions.matchAll(/式(\d+) := /gu)];
  expect(matches.length).toBeGreaterThan(0);
  for (const [index, match] of matches.entries()) {
    expect(Number(match[1])).toBe(index + 1);
    const body = definitions.slice(
      match.index + match[0].length,
      matches[index + 1]?.index,
    );
    for (const ref of body.matchAll(/式(\d+)/gu))
      expect(Number(ref[1])).toBeLessThan(index + 1);
  }
}

function assertDraft(
  parent: Evidence,
  report: CartridgeGameplayReport,
  fixture: GameplaySymbolicRecipeCartridge,
  caller: boolean,
) {
  const output = assertRecords(parent, report, fixture);
  assertGameplayDraftSections(report, parent.normalized_result);
  const draft = report.game_drafts[0]!,
    lines = draft.draft_text
      .split("\n")
      .filter((line) => line.startsWith("已存结果条件："));
  expect(lines.length).toBeGreaterThan(0);
  for (const line of lines) {
    expect(line).toContain(`原写入 ${output.id}；`);
    expect(line).toContain("历史原已存字节");
    expect(line).toContain("历史原已存字节不是 RAM 当前值");
    expect(line).toContain("非 RAM 重载，目标原前值未知");
    expect(line).toContain("不化简或重算");
    expect(line).toContain("不证明输入影响、必然执行或游戏结果");
    expect(line).toContain("本出口条件：");
    assertDefinitions(line);
    if (fixture.kind === "logical") {
      expect(line.match(/AND\[8 位\]/gu)).toHaveLength(2);
      expect(line).toContain("原字面常量 15");
      expect(line).toContain("原字面常量 0");
    }
    if (fixture.kind === "unknown-carry") {
      expect(line).toContain("ROL[8 位");
      expect(line).toContain("进位输入 C=未知");
      expect(line).toContain("此分支由调用者显式选择，按该假设分析");
    }
    if (fixture.kind === "decimal-true") {
      expect(line).toContain("ADC[8 位，snes-65c816，C=0，D=开启");
      expect(line).toContain("SFC 65C816 按原 D 模式执行");
      expect(line).toContain("原字面常量 1");
      expect(line).toContain("原字面常量 16");
    }
    if (fixture.kind === "opaque-high-sibling") {
      expect(line).toContain("ADC[16 位");
      expect(line).toContain("pack16(低：");
      expect(line).toContain("低字节(式");
      expect(line).toContain("高字节(式");
      expect(line).toContain("未知 8 位来源（原来源未知）");
    }
  }
  expect(
    draft.statements.some((statement) =>
      statement.text.startsWith("已存结果条件："),
    ),
  ).toBe(false);
  for (const current of report.game_drafts) {
    expect(current.whole_game_rules_complete).toBe(false);
    expect(current.meaning_verification).toBe("unverified");
  }
  if (!caller) {
    expect(draft.draft_text).not.toContain("CallerHistoricalByte");
    return;
  }
  expect(lines.some((line) => line.includes("CallerHistoricalByte"))).toBe(
    true,
  );
  expect(draft.draft_text).toContain("Caller candidate victory（待验证）");
  expect(report.game_drafts[1]!.draft_text).not.toMatch(
    /已存结果条件：|CallerHistoricalByte/u,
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
  fixture: GameplaySymbolicRecipeCartridge,
) {
  const workspace = await createTestTempDirectory("rea-symbolic-recipes-"),
    client = await connectTestMcp("cartridge-symbolic-recipes"),
    delivery = await createToolDelivery(client, cli, workspace),
    path = join(workspace, `${fixture.platform}-${fixture.kind}.rom`),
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
    games = gameplaySymbolicRecipeGames(plainReport, fixture),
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
  const workflow = join(workspace, "gameplay.json");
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
  for (const key of [
    "value_provenance",
    "state_changes",
    "memory_accesses",
    "comparison_stored_dependencies",
  ] as const)
    assert.deepEqual(report[key], plainReport[key]);
  assertDraft(parent, report, fixture, true);
}

cliTest(
  "retains complete FC AND0 and unknown-carry recipes through CLI and the default SDK",
  async ({ cli }) => {
    for (const kind of ["logical", "unknown-carry"] as const)
      await runScenario(cli, nesGameplaySymbolicRecipeCartridge(kind));
  },
);

cliTest(
  "retains SFC decimal mode and unknown word siblings after ROM deletion",
  async ({ cli }) => {
    for (const kind of ["decimal-true", "opaque-high-sibling"] as const)
      await runScenario(cli, snesGameplaySymbolicRecipeCartridge(kind));
  },
);
