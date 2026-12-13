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
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { gameplayEffectId } from "../../../src/domain/gameplay/gameplayMechanicGraph.js";
import {
  snesGameplayStoredGateConnectionCartridge,
  gameplayStoredGateConnectionGames,
} from "../../fixtures/cartridgeGameplayStoredGateConnectionCartridges.js";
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

type Fixture = ReturnType<typeof snesGameplayStoredGateConnectionCartridge>;
const footer = "以上为玩法线索草稿；原始导读与证据如下。";

function flowSection(text: string) {
  expect(text.match(/^玩法流程草稿$/gmu)).toHaveLength(1);
  expect(text.split(footer)).toHaveLength(2);
  const end = text.indexOf(footer),
    section = text.slice(text.indexOf("玩法流程草稿"), end),
    original = text.slice(end + footer.length).trimStart();
  expect(original.startsWith("玩法导读")).toBe(true);
  return section;
}

function assertDirectExitActions(
  section: string,
  report: CartridgeGameplayReport,
  covered: readonly CartridgeGameplayReport["conditional_rules"][number][],
) {
  const actionBlocks =
      section.match(/^原出口动作 (\d+)：\n[\s\S]*?^原出口动作 \1结束。$/gmu) ??
      [],
    directRules = report.conditional_rules.filter(
      (rule) =>
        rule.admission === "followed" &&
        !covered.includes(rule) &&
        (rule.effects.length > 0 ||
          report.guard_effect_controls!.some(
            (packet) => packet.guard_edge_ref === rule.edge_ref,
          )),
    );
  expect(actionBlocks.length).toBeGreaterThan(0);
  for (const rule of covered)
    expect(
      actionBlocks.some((block) =>
        block.includes(`（原出口 ${rule.edge_ref}）`),
      ),
    ).toBe(false);
  for (const rule of directRules) {
    const matches = actionBlocks.filter((block) =>
      block.includes(`（原出口 ${rule.edge_ref}）`),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]).toContain("不是已确认的玩家动作");
    for (const effect of rule.effects)
      expect(matches[0]).toContain(`原指令 ${effect.point.id}`);
  }
}

function assertConditionSensitivity(
  block: string | undefined,
  kind: Fixture["kind"],
  exits: number,
) {
  if (block === undefined) throw new Error("Missing original stored flow card");
  const sections =
    block.match(/^原条件筛选分析：\n[\s\S]*?^原条件筛选分析结束。$/gmu) ?? [];
  expect(sections).toHaveLength(exits);
  for (const section of sections) {
    expect(section).toContain(
      kind === "and0"
        ? "数学敏感位 $00；数学不敏感位 $FF；未知位 $00"
        : "数学敏感位 $0F；数学不敏感位 $F0；未知位 $00",
    );
    expect(section).toContain("各原读取是独立形式参数");
    expect(section).toContain("同一已证明来源保持同一参数");
    expect(section).toContain("实际读取值不是字面常量");
    expect(section).toContain("当前出口选择和原生标志不约束形式参数");
    expect(section).toContain("算例不是实机观察");
    const examples = section
      .split("\n")
      .filter((line) => line.startsWith("数学算例（位 "));
    expect(examples).toHaveLength(kind === "and0" ? 0 : 4);
    for (const example of examples) {
      expect(example).toContain("目标形式字节");
      expect(example).toContain("其余形式参数同值");
    }
  }
}

function assertExactInputRoles(
  section: string,
  report: CartridgeGameplayReport,
  output: CartridgeGameplayReport["state_changes"][number]["point"],
) {
  expect(section.match(/^按输入查看玩法线索$/gmu)).toHaveLength(1);
  expect(section.match(/^按输入查看玩法线索结束。$/gmu)).toHaveLength(1);
  const overview = section
      .split("按输入查看玩法线索\n")[1]!
      .split("\n按输入查看玩法线索结束。")[0]!,
    input = report.input_candidates.find(
      (candidate) => candidate.cpu_address === 0x4218,
    )!;
  const masked = overview
    .split(/(?=^输入线索 \d+：)/gmu)
    .slice(1)
    .filter(
      (block) =>
        block.split("\n")[0]!.includes(input.access_ref) &&
        block.split("\n")[0]!.includes("来源掩码 $80"),
    );
  expect(masked).toHaveLength(1);
  expect(masked[0]).toContain("局部门控证书");
  expect(masked[0]).toContain(output.id);
  expect(masked[0]).not.toContain("仅该原出口的调用者候选解释");
  expect(masked[0]).not.toContain("原数据关系");
  expect(overview).toContain("各角色资格独立");
  expect(overview).toContain("不证明当前按下");
  const gates = report.guard_effect_controls!.filter(
    (packet) =>
      packet.effect_point_id === output.id &&
      report.conditional_rules
        .find((rule) => rule.edge_ref === packet.guard_edge_ref)
        ?.condition.subjects.some(
          (subject) =>
            subject.kind === "input-read" &&
            subject.access_ref === input.access_ref &&
            subject.mask === 128,
        ),
  );
  expect(gates.length).toBeGreaterThan(0);
  for (const gate of gates) expect(masked[0]).toContain(gate.guard_edge_ref);
}

function originalFacts(
  parent: Evidence,
  report: CartridgeGameplayReport,
  fixture: Fixture,
) {
  const raw = snesCodeDiscoveryReportSchema.parse(
    parent.normalized_result,
  ).discovery;
  if (raw.status !== "derived") throw new Error("Missing original discovery");
  const at = (label: string) =>
      report.points.find(
        (point) => point.address === fixture.addresses[label],
      )!,
    output = at("output"),
    comparison = report.value_provenance!.comparisons!.find(
      (item) => item.point_id === at("compare").id,
    )!,
    native = raw.states.find(
      (state) => state.address === fixture.addresses.compare,
    )!,
    effect = report.state_changes.find((item) => item.point.id === output.id)!,
    rules = report.conditional_rules.filter(
      (rule) =>
        rule.branch.id === at("threshold").id && rule.admission === "followed",
    ),
    gates = report.guard_effect_controls!.filter(
      (packet) => packet.effect_point_id === output.id,
    );
  if (native.status !== "decoded") throw new Error("Missing original CMP");
  expect(native.data_reads).toEqual([]);
  expect(native.facts.a_low).toBe(fixture.kind === "and0" ? 0 : null);
  expect(native.facts_after.condition_flags.zero).toBe(
    fixture.kind === "and0" ? true : null,
  );
  expect(comparison.flags_after.z.value).toBe(
    fixture.kind === "and0" ? true : null,
  );
  expect(effect.writes).toMatchObject([{ address: fixture.cell, value: null }]);
  expect(effect.write_facts).toMatchObject([
    { phase: "store", certainty: "definite", byte_position: 0 },
  ]);
  expect(rules).toHaveLength(fixture.kind === "and0" ? 1 : 2);
  expect(rules.map((rule) => rule.condition.value)).toEqual(
    fixture.kind === "and0" ? [true] : [true, false],
  );
  for (const rule of rules) {
    expect(rule.condition.flag).toBe("z");
    expect(rule.condition.predicate).toMatchObject({
      kind: "comparison",
      width_bits: 8,
      operator: rule.condition.value ? "eq" : "ne",
    });
    expect(report.value_provenance!.conditions).toContainEqual(
      expect.objectContaining({
        point_id: rule.branch.id,
        flag: "z",
        comparison_id: comparison.id,
      }),
    );
  }
  expect(gates).toHaveLength(2);
  const records = report.comparison_stored_dependencies!.filter(
    (record) => record.comparison_id === comparison.id,
  );
  expect(records).toHaveLength(1);
  expect(records[0]).toMatchObject({
    effect_point_id: output.id,
    role: "lhs",
    operand_byte_position: 0,
    write_byte_position: 0,
  });
  for (const item of [...gates, ...records])
    assertSourceReferences(parent.normalized_result, item.source_refs);
  return { output, comparison, rules, gates };
}

function assertInputConditionMath(
  section: string,
  report: CartridgeGameplayReport,
  fixture: Fixture,
) {
  const blocks =
      section.match(
        /^原输入条件筛选分析：\n[\s\S]*?^原输入条件筛选分析结束。$/gmu,
      ) ?? [],
    input = report.input_candidates.find(
      (candidate) => candidate.cpu_address === 0x4218,
    )!,
    outer = report.conditional_rules.filter(
      (rule) =>
        rule.admission === "followed" &&
        rule.branch.address === fixture.addresses.outer,
    );
  expect(outer).toHaveLength(2);
  expect(blocks).toHaveLength(outer.length);
  for (const rule of outer) {
    const matching = blocks.filter((block) =>
      block.includes(`数学上下文：原出口 ${rule.edge_ref}；`),
    );
    expect(matching).toHaveLength(1);
    expect(matching[0]).toContain(
      `原输入读取 ${input.access_ref}：数学敏感位 $80；数学不敏感位 $7F；未知位 $00`,
    );
    expect(matching[0]).toContain(
      `本条件函数要求 ${rule.condition.flag.toUpperCase()}=${Number(rule.condition.value)}`,
    );
    expect(matching[0]).toContain("数学不敏感只针对本条件函数");
    expect(matching[0]).not.toContain("数学敏感位 $0F");
    expect(matching[0]).not.toContain("Caller candidate");
    expect(matching[0]).not.toContain("历史保存字节");
  }
}

function assertFlow(
  parent: Evidence,
  report: CartridgeGameplayReport,
  fixture: Fixture,
  caller: boolean,
) {
  const { output, comparison, rules, gates } = originalFacts(
    parent,
    report,
    fixture,
  );
  assertGameplayDraftSections(report, parent.normalized_result);
  const draft = report.game_drafts[0]!,
    section = flowSection(draft.draft_text),
    blocks = section.split(/(?=^线索卡 \d+\n)/gmu).slice(1),
    stored = blocks.filter((block) => block.includes("历史保存记录：")),
    lines = stored[0]?.split("\n") ?? [],
    cards = lines.filter((line) => /^线索卡 \d+/u.test(line)),
    exits = lines.filter((line) => /^原出口 \d+：/u.test(line)),
    explanations = lines.filter((line) => /^出口解释 \d+：/u.test(line)),
    controls = lines.filter((line) => /^局部门控线索 \d+：/u.test(line));
  expect(stored).toHaveLength(1);
  assertExactInputRoles(section, report, output);
  assertInputConditionMath(section, report, fixture);
  assertConditionSensitivity(stored[0], fixture.kind, rules.length);
  expect(stored[0]).toContain("原更新过程：");
  expect(stored[0]).toContain("保存值来源过程：");
  expect(stored[0]).toContain("ADC[8 位");
  expect(stored[0]).toContain("带进位加法");
  expect(stored[0]).toContain("目标原前值未知");
  expect(lines.filter((line) => line.startsWith("原判断依据："))).toHaveLength(
    rules.length,
  );
  expect(stored[0]).toContain("原生标志记录为 Z=");
  expect(stored[0]).toContain("出口代入 1：未知");
  expect(stored[0]).toContain("出口后续 1：");
  expect(stored[0]).toContain("出口后续 1结束。");
  expect(stored[0]).toContain("原区域边界：");
  expect(stored[0]).toContain("本次局部发现路径");
  expect(stored[0]).toContain("不将范围停止解释为没有后续更新");
  assertDirectExitActions(section, report, rules);
  const physical = new Set(
    report.comparison_memory_sources
      ?.filter(
        (packet) =>
          packet.comparison_id === comparison.id &&
          packet.effect_point_id !== output.id &&
          draft.rule_summaries.some((owner) =>
            owner.state_changes.some((part) =>
              part.mechanic_node_ids.includes(
                gameplayEffectId(packet.effect_point_id),
              ),
            ),
          ),
      )
      .map((packet) => packet.effect_point_id),
  );
  expect(blocks).toHaveLength(1 + physical.size);
  expect(cards).toHaveLength(1);
  expect(exits).toHaveLength(rules.length);
  expect(
    new Set(explanations.map((line) => /^出口解释 (\d+)：/u.exec(line)![1]))
      .size,
  ).toBe(rules.length);
  expect(controls).toHaveLength(gates.length);
  expect(
    lines.filter((line) => line.startsWith("历史保存记录：")),
  ).toHaveLength(1);
  expect(section).toContain("不表示实际执行次序");
  expect(section).toContain("不合并成同时必要条件");
  expect(section).toMatch(/历史保存值不是 ?RAM ?当前值/u);
  for (const gate of gates) {
    const positions = draft.rule_summaries.flatMap((summary, position) =>
      summary.inputs_and_guards.some(
        (part) =>
          part.effect_control?.guard_edge_ref === gate.guard_edge_ref &&
          part.effect_control.effect_point_id === output.id &&
          part.effect_control.qualification === gate.qualification,
      )
        ? [position]
        : [],
    );
    expect(positions.length).toBeGreaterThan(0);
    for (const position of positions)
      expect(section).toContain(`关联视图 ${position + 1}`);
  }
  const selected = new Map<boolean, { exit: string; explanation: string }>();
  for (const rule of rules) {
    const exit = exits.find((line) =>
      rule.condition.value
        ? line.includes("等于") && !line.includes("不等于")
        : line.includes("不等于"),
    );
    expect(exit).toBeDefined();
    const position = /^原出口 (\d+)：/u.exec(exit!)![1]!,
      matching = explanations.filter((line) =>
        line.startsWith(`出口解释 ${position}：`),
      ),
      explanation = matching.join("\n");
    expect(matching.length).toBeGreaterThan(0);
    selected.set(rule.condition.value, { exit: exit!, explanation });
  }
  if (fixture.kind === "and0") {
    expect(selected.has(false)).toBe(false);
    expect(selected.get(true)!.exit).toContain("历史保存字节");
    expect(selected.get(true)!.exit).toContain("按掩码 $00");
    expect(section).toContain("保留原掩码 $00 处理");
    expect(section).toContain("常量输出也不证明输入影响");
  } else {
    expect(selected.has(false)).toBe(true);
    expect(selected.get(false)!.explanation).toContain("未知");
    expect(selected.get(false)!.explanation).not.toContain("Caller candidate");
  }
  expect(
    draft.statements.some((statement) =>
      statement.text.startsWith("玩法流程草稿"),
    ),
  ).toBe(false);
  for (const current of report.game_drafts) {
    expect(current.meaning_verification).toBe("unverified");
    expect(current.whole_game_rules_complete).toBe(false);
  }
  if (!caller) {
    expect(section).not.toContain("Caller");
    expect(explanations.every((line) => line.includes("未知"))).toBe(true);
    return;
  }
  expect(section).toContain("CallerGateBit");
  expect(section).toContain("CallerMode");
  expect(section).toContain("CallerStoredResult");
  expect(section).not.toContain("CallerWholeOnly");
  expect(selected.get(true)!.explanation).toContain("Caller candidate victory");
  expect(selected.get(true)!.explanation).toContain(
    "Caller candidate progression",
  );
  expect(selected.get(true)!.explanation).toContain("待验证");
  const lateText = report.game_drafts[1]!.draft_text,
    late = lateText.includes("玩法流程草稿") ? flowSection(lateText) : lateText;
  expect(late).not.toContain("原输入条件筛选分析：");
  expect(late).not.toMatch(/^线索卡 \d+/gmu);
  expect(late).not.toMatch(
    /CallerGateBit|CallerMode|CallerStoredResult|Caller candidate/u,
  );
}

async function runScenario(cli: TestCli, fixture: Fixture) {
  const workspace = await createTestTempDirectory("rea-flow-drafts-"),
    client = await connectTestMcp("cartridge-flow-drafts"),
    delivery = await createToolDelivery(client, cli, workspace),
    path = join(workspace, `${fixture.kind}.sfc`),
    digest = createHash("sha256").update(fixture.bytes).digest("hex");
  await writeFile(path, fixture.bytes);
  const parent = await delivery.invoke("discover-snes-code", {
      path,
      ...fixture.request,
    }),
    snapshot = JSON.stringify(parent),
    plain = await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
      source: parent,
    }),
    plainReport = cartridgeGameplayReportSchema.parse(plain.normalized_result),
    games = gameplayStoredGateConnectionGames(plainReport, fixture),
    input = { source: parent, games },
    wire = delivery.contract("analyze_cartridge_gameplay");
  expect(plain.confidence).toBe("inferred");
  expect(
    createHash("sha256")
      .update(await readFile(path))
      .digest("hex"),
  ).toBe(digest);
  assertFlow(parent, plainReport, fixture, false);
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
    "state_changes",
    "memory_accesses",
    "memory_flows",
    "input_candidates",
    "conditional_rules",
    "guard_effect_controls",
    "value_provenance",
    "mechanic_graph",
    "comparison_memory_sources",
    "comparison_stored_results",
    "comparison_stored_dependencies",
  ] as const)
    assert.deepEqual(report[key], plainReport[key]);
  assertFlow(parent, report, fixture, true);
}

cliTest(
  "keeps both retained SFC exits and edge-specific caller meanings in a per-game flow draft",
  ({ cli }) =>
    runScenario(cli, snesGameplayStoredGateConnectionCartridge("main")),
);
cliTest(
  "keeps the sole AND0 exit without inventing an opposite outcome or input influence after ROM deletion",
  ({ cli }) =>
    runScenario(cli, snesGameplayStoredGateConnectionCartridge("and0")),
);
