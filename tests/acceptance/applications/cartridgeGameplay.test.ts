import type { Client } from "@modelcontextprotocol/client";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";

import { parseEvidence, type Evidence } from "../../../src/domain/evidence.js";
import {
  cartridgeGameplayReportSchema,
  type CartridgeGameplayReport,
} from "../../../src/domain/gameplay/cartridgeGameplay.js";
import type { GameplayGameInput } from "../../../src/domain/gameplay/gameplayExplanation.js";
import { snesGameplayFixtureBytes } from "../../../src/domain/gameplay/snesGameplay.fixture.js";
import { nesCodeDiscoveryReportSchema } from "../../../src/domain/nesCodeDiscovery.js";
import { nesCodeTraceReportSchema } from "../../../src/domain/nesCodeTrace.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { nesGameplayCartridge } from "../../fixtures/nesGameplayCartridge.js";
import { nesTraceGameplayCartridge } from "../../fixtures/nesTraceGameplayCartridge.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest, type TestCli } from "../../support/cli/cliFixture.js";
import { assertGameplayDraftSections } from "../../support/cartridgeGameplayDraftAssertions.js";
import { stateUpdateChainStatement } from "../../support/cartridgeGameplayChainAssertions.js";
import {
  connectTestMcp,
  createToolDelivery,
  invokeMcpEvidence,
} from "../../support/cliMcpDelivery.js";

const sha256 = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

function assertSourceReferences(
  source: unknown,
  references: readonly string[],
) {
  for (const reference of references) {
    const actual = reference
      .split("/")
      .slice(1)
      .reduce<unknown>((value, part) => {
        const key = part.replace(/~1/gu, "/").replace(/~0/gu, "~");
        return value !== null &&
          typeof value === "object" &&
          Object.hasOwn(value, key)
          ? (value as Record<string, unknown>)[key]
          : undefined;
      }, source);
    expect(actual, reference).not.toBeUndefined();
  }
}

async function projectThroughPublicAdapters(options: {
  cli: TestCli;
  client: Client;
  workspace: string;
  command: "discover-nes-code" | "discover-snes-code" | "trace-nes-code";
  request: Record<string, unknown>;
}) {
  const { cli, client, workspace, command, request } = options;
  const { contract } = await createToolDelivery(client, cli, workspace);
  const discoveryContract = contract(command.replaceAll("-", "_"));
  const gameplayContract = contract("analyze_cartridge_gameplay");
  expect(discoveryContract.input(request)).toBe(true);
  const discoveryRun = await cli.run({
    arguments: [command, JSON.stringify(request), "--json"],
  });
  expect(discoveryRun.exitCode, discoveryRun.stderr).toBe(0);
  expect(discoveryContract.output(discoveryRun.json)).toBe(true);
  const parent = parseEvidence(discoveryRun.json);
  const source =
    command === "discover-nes-code"
      ? nesCodeDiscoveryReportSchema.parse(parent.normalized_result)
      : command === "trace-nes-code"
        ? nesCodeTraceReportSchema.parse(parent.normalized_result)
        : snesCodeDiscoveryReportSchema.parse(parent.normalized_result);
  const input = { source: parent };
  expect(gameplayContract.input(input)).toBe(true);
  const workflowPath = join(workspace, `${command}-gameplay.json`);
  await writeFile(workflowPath, JSON.stringify(input));
  const gameplayRun = await cli.run({
    arguments: ["analyze-cartridge-gameplay", workflowPath, "--json"],
  });
  expect(gameplayRun.exitCode, gameplayRun.stderr).toBe(0);
  expect(gameplayContract.output(gameplayRun.json)).toBe(true);
  const gameplay = parseEvidence(gameplayRun.json);
  const inline = await invokeMcpEvidence(
    client,
    "analyze_cartridge_gameplay",
    input,
  );
  assert.deepEqual(inline, gameplay);
  // This source has not run in this session: inline projection must retain its parent.
  const retained = await invokeMcpEvidence(
    client,
    "analyze_cartridge_gameplay",
    {
      source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
    },
  );
  assert.deepEqual(retained, gameplay);
  assert.deepEqual(
    await invokeMcpEvidence(client, command.replaceAll("-", "_"), request),
    parent,
  );
  expect(gameplay.subject).toEqual(parent.subject);
  expect(gameplay.evidence_links).toEqual([parent.evidence_id]);
  expect(gameplay.parameters).toEqual({
    source_evidence_id: parent.evidence_id,
  });
  const report = cartridgeGameplayReportSchema.parse(
    gameplay.normalized_result,
  );
  assertGameplayDraftSections(report, source);
  const hasLayout = report.input_candidates.some(
    (candidate) => candidate.layout_hypotheses.length > 0,
  );
  expect(gameplay.confidence).toBe(hasLayout ? "inferred" : "derived");
  if (command !== "discover-snes-code") expect(hasLayout).toBe(false);
  if (command === "discover-nes-code") expect(report.memory_flows).toEqual([]);
  expect(report.coverage.whole_game_rules_complete).toBe(false);
  expect(report.game_drafts).toMatchObject([
    {
      game_id: null,
      identity: "unassigned",
      interpretation_origin:
        command === "discover-snes-code" &&
        report.game_drafts[0]?.statements.some(
          (statement) => statement.basis === "hardware-layout-hypothesis",
        )
          ? "hardware-layout-hypothesis"
          : "none",
    },
  ]);
  assertSourceReferences(
    source,
    report.memory_accesses.map((access) => access.source_ref),
  );
  return { gameplay, report, parent, source, gameplayContract, workflowPath };
}

function stateStatement(
  report: CartridgeGameplayReport,
  source: unknown,
  change: CartridgeGameplayReport["state_changes"][number],
) {
  const statement = report.game_drafts[0]?.statements.find((item) =>
    item.mechanic_node_ids.includes(`effect:${change.point.id}`),
  );
  expect(statement).toMatchObject({
    basis: "static-derivation",
    verification: "machine-evidence",
  });
  if (statement === undefined)
    throw new Error("Missing concrete state statement");
  expect(statement.source_refs).toEqual(
    expect.arrayContaining(change.source_refs),
  );
  expect(statement.text).not.toMatch(/重置|初始化|分数|生命/u);
  for (const operand of change.operand_reads ?? []) {
    expect(report.mechanic_graph.nodes).toContainEqual(
      expect.objectContaining({
        id: `memory-read:${operand.read_ref}`,
        kind: "memory-read",
        point_id: change.point.id,
      }),
    );
    expect(report.mechanic_graph.links).toContainEqual(
      expect.objectContaining({
        from: `memory-read:${operand.read_ref}`,
        to: `effect:${change.point.id}`,
        kind: "operand-effect",
        relation: "actual-operand",
        byte_position: operand.byte_position,
      }),
    );
  }
  assertSourceReferences(source, statement.source_refs);
  return statement;
}

function assertLiteralAssignment(
  report: CartridgeGameplayReport,
  source: unknown,
  expected: {
    instructionAddress: number;
    ramAddress: number;
    value: number;
    unconditional?: boolean;
  },
) {
  const {
    instructionAddress,
    ramAddress,
    value,
    unconditional = false,
  } = expected;
  const changes = report.state_changes.filter(
    (change) => change.point.address === instructionAddress,
  );
  expect(changes.length).toBeGreaterThan(0);
  for (const change of changes) {
    expect(change).toMatchObject({
      operation: "store",
      width_bits: 8,
      operand_reads: null,
      writes: [expect.objectContaining({ address: ramAddress, value })],
    });
    expect(change.write_facts).toEqual([
      {
        write_ref: change.writes[0]?.source_ref,
        byte_position: 0,
        phase: "store",
        certainty: "definite",
      },
    ]);
    const statement = stateStatement(report, source, change);
    expect(statement.text).toContain(
      `← $${value.toString(16).toUpperCase().padStart(2, "0")}`,
    );
    if (unconditional) {
      expect(statement.text.startsWith("状态写入：")).toBe(true);
      expect(
        report.mechanic_graph.links.some(
          (link) =>
            link.kind === "conditional-effect" &&
            link.to === `effect:${change.point.id}`,
        ),
      ).toBe(false);
    }
    assertSourceReferences(source, change.source_refs);
    expect(report.mechanic_graph.nodes).toContainEqual(
      expect.objectContaining({
        id: `effect:${change.point.id}`,
        kind: "effect",
        point_id: change.point.id,
      }),
    );
  }
}

function assertTraceIncrement(
  report: CartridgeGameplayReport,
  source: unknown,
  change: CartridgeGameplayReport["state_changes"][number],
) {
  const prefix = change.point.analysis_ref;
  expect(change).toMatchObject({
    operation: "increment",
    width_bits: 8,
    operand_reads: [{ read_ref: `${prefix}/data_reads/0`, byte_position: 0 }],
    write_facts: [
      {
        write_ref: `${prefix}/writes/0`,
        byte_position: 0,
        phase: "rmw-dummy",
        certainty: "definite",
      },
      {
        write_ref: `${prefix}/writes/1`,
        byte_position: 0,
        phase: "rmw-result",
        certainty: "definite",
      },
    ],
  });
  expect(report.state_changes).toContainEqual(change);
  expect(report.memory_accesses).toContainEqual(
    expect.objectContaining({
      source_ref: `${prefix}/data_reads/0`,
      kind: "read",
      address: 0,
      value: 2,
    }),
  );
  expect(change.writes.map((write) => write.value)).toEqual([2, 3]);
  const statement = stateStatement(report, source, change);
  expect(statement.text).toContain("8 位操作");
  expect(statement.text).toContain("实际操作前值 $02 → 写入值 $03");
  expect(statement.text).toContain("总线中间写入");
  const transitions = report.game_drafts.flatMap((draft) =>
    draft.rule_summaries.flatMap((summary) =>
      summary.state_changes.filter(
        (part) =>
          part.basis === "static-derivation" &&
          part.mechanic_node_ids.includes(`effect:${change.point.id}`),
      ),
    ),
  );
  expect(transitions.length).toBeGreaterThan(0);
  for (const part of transitions) {
    expect(part).toMatchObject({
      verification: "machine-evidence",
      annotation_ids: [],
    });
    expect(part.text).toContain("实际操作前值 $02 → 写入值 $03");
    expect(part.text).toContain("总线中间写入 RAM[$0] ← $02");
    expect(part.text).not.toMatch(/候选胜利|候选失败|分数|生命/u);
    assertSourceReferences(source, part.source_refs);
  }
  expect(
    report.state_changes.filter((item) => item.point.id === change.point.id),
  ).toHaveLength(1);
  assertSourceReferences(source, [
    ...change.source_refs,
    ...change.operand_reads!.map((read) => read.read_ref),
    ...change.write_facts.map((write) => write.write_ref),
  ]);
}

function assertNesDiscoveryExitActions(
  report: CartridgeGameplayReport,
  source: unknown,
  increment: CartridgeGameplayReport["state_changes"][number],
) {
  const inputRule = report.conditional_rules.find((rule) =>
      rule.effects.includes(increment),
    )!,
    plainText = report.game_drafts[0]!.draft_text,
    leading = plainText.slice(
      0,
      plainText.indexOf("以上为玩法线索草稿；原始导读与证据如下。"),
    ),
    actions =
      leading.match(/^原出口动作 (\d+)：\n[\s\S]*?^原出口动作 \1结束。$/gmu) ??
      [],
    direct = actions.filter((block) =>
      block.includes(`（原出口 ${inputRule.edge_ref}）`),
    );
  expect(plainText.startsWith("玩法流程草稿\n")).toBe(true);
  expect(leading.match(/^线索卡 \d+/gmu) ?? []).toEqual([]);
  expect(direct).toHaveLength(1);
  expect(direct[0]).toContain(`原指令 ${increment.point.id}`);
  expect(direct[0]).toContain("不是已确认的玩家动作");
  expect(direct[0]).toContain("原区域记录：本次局部发现路径");
  expect(direct[0]).toContain("未知");
  assertSourceReferences(
    source,
    inputRule.effects.flatMap((effect) => effect.source_refs),
  );
}

function assertNesInitialAssignments(
  report: CartridgeGameplayReport,
  source: unknown,
  addresses: ReturnType<typeof nesGameplayCartridge>["addresses"],
) {
  for (const [instructionAddress, ramAddress, value] of [
    [addresses.counter_initialization, 0, 2],
    [addresses.state_initialization, 1, 0],
  ] as const)
    assertLiteralAssignment(report, source, {
      instructionAddress,
      ramAddress,
      value,
      unconditional: true,
    });
}

function assertSnesThresholdStateChanges(
  report: CartridgeGameplayReport,
  source: unknown,
  low: CartridgeGameplayReport["conditional_rules"][number],
  highWrite: number,
) {
  assertLiteralAssignment(report, source, {
    instructionAddress: highWrite,
    ramAddress: 0x901,
    value: 1,
  });
  const unknownIncrement = low.effects.find(
    (effect) => effect.operation === "increment",
  );
  if (unknownIncrement === undefined)
    throw new Error("Missing unknown-value SFC increment");
  expect(report.state_changes).toContainEqual(unknownIncrement);
  expect(unknownIncrement.operand_reads).toHaveLength(1);
  expect(unknownIncrement.write_facts).toEqual([
    {
      write_ref: unknownIncrement.writes[0]?.source_ref,
      byte_position: 0,
      phase: "rmw-result",
      certainty: "definite",
    },
  ]);
  expect(unknownIncrement.writes[0]?.value).toBeNull();
  const unknownRead = report.memory_accesses.find(
    (access) =>
      access.source_ref === unknownIncrement.operand_reads?.[0]?.read_ref,
  );
  expect(unknownRead).toMatchObject({
    kind: "read",
    address: 0x900,
    value: null,
  });
  assertSourceReferences(source, unknownIncrement.source_refs);
  const unknownStatement = stateStatement(report, source, unknownIncrement);
  expect(unknownStatement.text).toContain("8 位操作");
  expect(unknownStatement.text).toContain("未知");
  expect(unknownStatement.text).not.toContain("→ 写入值 $00");
}

function assertInputStateLink(
  report: CartridgeGameplayReport,
  source: unknown,
  expected: {
    space: "nes-ram" | "snes-wram";
    address: number;
    input_ref: string;
    input_point_id: string;
    write_ref: string;
    write_point_id: string;
    relation: "local-copy" | "local-masked-copy";
    mask: number | null;
  },
) {
  const link = report.input_state_links.find(
    (item) =>
      item.input_ref === expected.input_ref &&
      item.write_ref === expected.write_ref,
  );
  expect(link).toMatchObject(expected);
  if (link === undefined)
    throw new Error("Missing actual input-to-state write");
  expect(link.source_refs).toEqual(
    expect.arrayContaining([expected.input_ref, expected.write_ref]),
  );
  assertSourceReferences(source, link.source_refs);
  const inputId = `input:${expected.input_ref}`,
    writeId = `memory-write:${expected.write_ref}`;
  expect(report.mechanic_graph.nodes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: inputId,
        kind: "input",
        point_id: expected.input_point_id,
      }),
      expect.objectContaining({
        id: writeId,
        kind: "memory-write",
        point_id: expected.write_point_id,
        space: expected.space,
        address: expected.address,
      }),
    ]),
  );
  expect(report.mechanic_graph.links).toContainEqual(
    expect.objectContaining({
      from: inputId,
      to: writeId,
      kind: "input-state-write",
      at_point_id: expected.write_point_id,
      relation: expected.relation,
      mask: expected.mask,
    }),
  );
  const statement = report.game_drafts[0]?.statements.find(
    (item) =>
      item.topic === "controls" &&
      item.source_refs.includes(expected.input_ref) &&
      item.source_refs.includes(expected.write_ref) &&
      item.mechanic_node_ids.includes(writeId),
  );
  expect(statement).toMatchObject({
    basis: "static-derivation",
    verification: "machine-evidence",
  });
  expect(statement?.mechanic_node_ids).toEqual(
    expect.arrayContaining([inputId, writeId]),
  );
  if (statement !== undefined)
    assertSourceReferences(source, statement.source_refs);
  return link;
}

function assertTraceMemoryFlow(
  report: CartridgeGameplayReport,
  source: unknown,
) {
  const write_ref = "/code_trace/instructions/10/writes/1",
    read_ref = "/code_trace/instructions/11/data_reads/0";
  const flow = report.memory_flows.find((item) => item.read_ref === read_ref);
  expect(flow).toMatchObject({
    space: "nes-ram",
    address: 0,
    write_ref,
    write_point_id: "nes-trace:10",
    read_ref,
    read_point_id: "nes-trace:11",
    qualification: "conditional-trace-last-writer",
  });
  if (flow === undefined)
    throw new Error("Missing actual final-write-to-read flow");
  expect(flow.source_refs).toEqual(
    expect.arrayContaining([write_ref, read_ref, `${read_ref}/ram_origins/0`]),
  );
  assertSourceReferences(source, flow.source_refs);
  const threshold = report.conditional_rules.find(
    (rule) =>
      rule.branch.address === 0x802d &&
      rule.condition.flag === "c" &&
      rule.condition.value,
  );
  expect(threshold?.condition.subjects).toContainEqual(
    expect.objectContaining({
      kind: "state-variable",
      address: 0,
      access_ref: read_ref,
      at_point_id: "nes-trace:11",
    }),
  );
  if (threshold === undefined)
    throw new Error("Missing actual threshold condition");
  expect(report.mechanic_graph.nodes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: `memory-write:${write_ref}`,
        kind: "memory-write",
        point_id: "nes-trace:10",
      }),
      expect.objectContaining({
        id: `memory-read:${read_ref}`,
        kind: "memory-read",
        point_id: "nes-trace:11",
      }),
    ]),
  );
  expect(report.mechanic_graph.links).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        from: `memory-write:${write_ref}`,
        to: `memory-read:${read_ref}`,
        kind: "reaching-write",
        relation: "conditional-trace-last-writer",
      }),
      expect.objectContaining({
        from: `memory-read:${read_ref}`,
        to: `condition:${threshold.edge_ref}`,
        kind: "read-condition",
        relation: "actual-read",
        role: "lhs",
      }),
    ]),
  );
  const { summary, statement: chain } = stateUpdateChainStatement(
    report.game_drafts[0]!,
    threshold.edge_ref,
  );
  expect(summary.qualification).toBe("conditional-trace-last-writer");
  expect(chain.text).toContain("本次条件化追踪");
  expect(chain.source_refs).toEqual(
    expect.arrayContaining([write_ref, read_ref]),
  );
  expect(chain).toMatchObject({
    basis: "static-derivation",
    verification: "machine-evidence",
  });
  if (chain === undefined)
    throw new Error("Missing source-linked state transfer draft");
  expect(chain.text).toContain("A");
  expect(chain.text).toContain("大于或等于 3");
  expect(chain.source_refs).toEqual(
    expect.arrayContaining([...flow.source_refs, threshold.edge_ref]),
  );
  expect(chain.mechanic_node_ids).toEqual(
    expect.arrayContaining([
      `effect:nes-trace:10`,
      `memory-read:/code_trace/instructions/10/data_reads/0`,
      `memory-write:${write_ref}`,
      `memory-read:${read_ref}`,
      `condition:${threshold.edge_ref}`,
    ]),
  );
  expect(chain.source_refs).toContain(
    "/code_trace/instructions/10/data_reads/0",
  );
  expect(chain.text).toContain("$02 → 写入值 $03");
  const draft = report.game_drafts[0]!.draft_text,
    leading = draft.slice(
      0,
      draft.indexOf("以上为玩法线索草稿；原始导读与证据如下。"),
    );
  expect(leading).toContain("原判断依据：本出口要求 C=1");
  expect(leading).toContain("原生标志记录为 C=1");
  expect(leading).toContain("出口代入");
  expect(leading).toContain("原操作前对应字节代入不满足");
  expect(leading).toContain("原结果字节代入满足");
  expect(leading).toContain("并非执行前后两次判断");
  const assigned = threshold.effects.find((effect) =>
    effect.writes.some((write) => write.address === 1 && write.value === 1),
  );
  expect(assigned).toBeDefined();
  expect(leading).toContain(`原指令 ${assigned!.point.id}`);
  expect(leading).toContain("原区域记录：本次条件化追踪");
  expect(leading).toContain("出口后续");
  expect(leading).toContain("不表示其他出口不能到达");
  assertSourceReferences(source, chain.source_refs);
}

function assertSnesThresholdFlow(
  report: CartridgeGameplayReport,
  source: unknown,
) {
  const inputOverview = report.game_drafts[0]!.draft_text.split(
    "\n按输入查看玩法线索\n",
  )[1]?.split("\n按输入查看玩法线索结束。")[0];
  expect(inputOverview).toBeDefined();
  expect(inputOverview).toContain("/discovery/states/0/data_reads/0");
  expect(inputOverview).toContain("原字节值经局部复制后写入");
  expect(inputOverview).toContain("来源掩码未限定");
  expect(inputOverview).not.toContain("原寄存器操作数来源");
  expect(
    report.state_changes.flatMap((effect) => effect.register_inputs),
  ).toEqual([]);
  expect(inputOverview).toContain("WRAM[$900]（原写入字节 0）");
  expect(inputOverview).toContain("各角色资格独立");
  assertInputStateLink(report, source, {
    space: "snes-wram",
    address: 0x900,
    input_ref: "/discovery/states/0/data_reads/0",
    input_point_id: "snes-state:0",
    write_ref: "/discovery/ram_writes/0",
    write_point_id: "snes-state:1",
    relation: "local-copy",
    mask: null,
  });
  const write_ref = "/discovery/ram_writes/0";
  const read_ref = "/discovery/states/2/data_reads/0";
  const flow = report.memory_flows.find((item) => item.read_ref === read_ref);
  expect(flow).toMatchObject({
    space: "snes-wram",
    address: 0x900,
    write_ref,
    write_point_id: "snes-state:1",
    read_ref,
    read_point_id: "snes-state:2",
    qualification: "local-path-last-writer",
  });
  if (flow === undefined)
    throw new Error("Missing actual local SFC write/read flow");
  assertSourceReferences(source, flow.source_refs);
  const inputMath =
      report.game_drafts[0]!.draft_text.match(
        /^原输入条件筛选分析：\n[\s\S]*?^原输入条件筛选分析结束。$/gmu,
      ) ?? [],
    comparisonRoots =
      report.value_provenance?.conditions?.filter(
        (root) => "comparison_id" in root,
      ) ?? [],
    comparedExits = report.conditional_rules.filter(
      (rule) =>
        rule.admission === "followed" &&
        comparisonRoots.some(
          (root) =>
            root.point_id === rule.branch.id &&
            root.flag === rule.condition.flag,
        ),
    );
  expect(comparedExits.length).toBeGreaterThan(0);
  for (const rule of comparedExits) {
    const blocks = inputMath.filter((block) =>
      block.includes(`数学上下文：原出口 ${rule.edge_ref}；`),
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toContain("原输入读取 /discovery/states/0/data_reads/0");
    expect(blocks[0]).toContain(`写入 ${write_ref}`);
    expect(blocks[0]).toContain(`原读取 ${read_ref}`);
    expect(blocks[0]).toContain("实际读取值不是字面常量");
    expect(blocks[0]).toContain("算例不证明真实按下");
  }
  expect(report.mechanic_graph.links).toContainEqual(
    expect.objectContaining({
      from: `memory-write:${write_ref}`,
      to: `memory-read:${read_ref}`,
      kind: "reaching-write",
      relation: "local-path-last-writer",
    }),
  );
}

function assertTypedThreshold(
  report: CartridgeGameplayReport,
  address: number,
  operand: number,
  operator: "unsigned-ge" | "unsigned-lt",
) {
  const rule = report.conditional_rules.find(
    (candidate) =>
      candidate.branch.address === address &&
      candidate.admission === "followed" &&
      candidate.condition.flag === "c" &&
      candidate.condition.value === (operator === "unsigned-ge"),
  );
  expect(rule?.condition.predicate).toEqual({
    kind: "comparison",
    width_bits: 8,
    operator,
    operand: { origin: "immediate", known_mask: 255, value: operand },
  });
  expect(rule?.condition.outcome_basis).toBe("source-condition");
  if (rule === undefined)
    throw new Error("Missing literal unsigned threshold rule");
  const relation = operator === "unsigned-ge" ? "大于或等于" : "小于";
  expect(
    report.game_drafts
      .flatMap((draft) => draft.statements)
      .some(
        (statement) =>
          statement.source_refs.includes(rule.edge_ref) &&
          statement.text.includes(`${relation} ${operand}`),
      ),
  ).toBe(true);
  return rule;
}

function assertCallerMeanings(report: CartridgeGameplayReport) {
  const nodeKinds = new Map(
    report.mechanic_graph.nodes.map((node) => [node.id, node.kind]),
  );
  expect(report.game_drafts.map((draft) => draft.game_id)).toEqual([
    "first-game",
    "second-game",
  ]);
  for (const draft of report.game_drafts) {
    expect(
      draft.sections.find((section) => section.topic === "objective")
        ?.statement_indices.length,
    ).toBeGreaterThan(0);
    expect(
      draft.sections.find((section) => section.topic === "progression")
        ?.statement_indices,
    ).toEqual([]);
    expect(draft.draft_text).toContain(
      `大于或等于 ${report.source.platform === "snes" ? 5 : 3}`,
    );
    expect(draft).toMatchObject({
      identity: "caller-defined",
      interpretation_origin:
        report.source.platform === "snes" &&
        draft.statements.some(
          (statement) => statement.basis === "hardware-layout-hypothesis",
        )
          ? "caller-and-hardware-layout-hypothesis"
          : "caller",
      meaning_verification: "unverified",
      whole_game_rules_complete: false,
    });
    for (const topic of ["controls", "win-loss"])
      expect(
        draft.statements.some(
          (statement) =>
            statement.topic === topic &&
            statement.basis === "caller-interpretation",
        ),
      ).toBe(true);
    for (const statement of draft.statements.filter(
      (item) => item.basis === "caller-interpretation",
    ))
      expect(statement.verification).toBe("unverified-meaning");
    if (report.source.operation === "trace_nes_code") {
      const finished = draft.rule_summaries.filter(
        (summary) =>
          summary.relation === "state-update-chain" &&
          summary.candidate_results.some((part) =>
            part.annotation_ids.includes("finish"),
          ),
      );
      expect(finished).toHaveLength(1);
      const { summary, statement: chain } = stateUpdateChainStatement(
        draft,
        finished[0]!.condition_ref,
      );
      expect(summary.qualification).toBe("conditional-trace-last-writer");
      expect(chain.text).toContain("本次条件化追踪");
      expect(chain.annotation_ids).toContain("finish");
      expect(chain).toMatchObject({
        basis: "caller-interpretation",
        verification: "unverified-meaning",
      });
      expect(chain?.text).toContain("A");
      expect(chain?.text).toContain("Score");
    }
    expect(
      draft.statements.some((statement) => {
        const kinds = statement.mechanic_node_ids.map((id) =>
          nodeKinds.get(id),
        );
        return (
          statement.annotation_ids.includes("activate") &&
          kinds.includes("condition") &&
          kinds.includes("effect")
        );
      }),
    ).toBe(true);
  }
}

async function deliverCallerGames(options: {
  cli: TestCli;
  client: Client;
  workspace: string;
  parent: Evidence;
  games: GameplayGameInput[];
  name: string;
}) {
  const { cli, client, workspace, parent, games, name } = options;
  const { contract } = await createToolDelivery(client, cli, workspace);
  const wire = contract("analyze_cartridge_gameplay");
  const input = { source: parent, games },
    path = join(workspace, `${name}.json`);
  await writeFile(path, JSON.stringify(input));
  expect(wire.input(input)).toBe(true);
  const compiled = await cli.run({
    arguments: ["analyze-cartridge-gameplay", path, "--json"],
  });
  expect(compiled.exitCode, compiled.stderr).toBe(0);
  expect(wire.output(compiled.json)).toBe(true);
  const inline = await invokeMcpEvidence(
    client,
    "analyze_cartridge_gameplay",
    input,
  );
  assert.deepEqual(inline, compiled.json);
  const retained = await invokeMcpEvidence(
    client,
    "analyze_cartridge_gameplay",
    {
      source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
      games,
    },
  );
  assert.deepEqual(retained, inline);
  expect(inline.parameters).toEqual({
    source_evidence_id: parent.evidence_id,
    games,
  });
  expect(inline.subject).toEqual(parent.subject);
  expect(inline.confidence).toBe("inferred");
  const report = cartridgeGameplayReportSchema.parse(inline.normalized_result);
  assertGameplayDraftSections(report, parent.normalized_result);
  return { evidence: inline, report, wire };
}

async function verifyCallerDrafts(options: {
  cli: TestCli;
  client: Client;
  workspace: string;
  parent: Evidence;
  report: CartridgeGameplayReport;
  counter: number;
  increment: number;
  threshold: number;
}) {
  const {
    cli,
    client,
    workspace,
    parent,
    report,
    counter,
    increment,
    threshold,
  } = options;
  const control = report.input_candidates[0],
    point = report.points.find((candidate) => candidate.address === increment);
  const outcome = report.conditional_rules.find(
    (rule) =>
      rule.branch.address === threshold &&
      rule.admission === "followed" &&
      rule.condition.flag === "c" &&
      rule.condition.value,
  );
  const subject = outcome?.condition.subjects.find(
    (candidate) =>
      candidate.kind === "state-variable" && candidate.address === counter,
  );
  const inputSubject = report.conditional_rules
    .flatMap((rule) => rule.condition.subjects)
    .find(
      (candidate) =>
        candidate.kind === "input-read" &&
        candidate.access_ref === control?.access_ref,
    );
  if (
    control === undefined ||
    point === undefined ||
    outcome === undefined ||
    subject === undefined ||
    inputSubject === undefined
  )
    throw new Error("Missing actual scoped gameplay anchors");
  const game: GameplayGameInput = {
    id: "first-game",
    title: "Caller-defined threshold game",
    entry_point_ids: [control.point_id],
    controls: [
      {
        id: "activate",
        access_ref: control.access_ref,
        button: "A",
        mask: inputSubject.mask,
        description: "Caller says A increases the score",
      },
    ],
    variables: [
      {
        id: "score",
        space: report.source.platform === "nes" ? "nes-ram" : "snes-wram",
        address: counter,
        label: "Score",
        description: "Caller-described score",
        at_point_ids: [...new Set([point.id, subject.at_point_id])],
      },
    ],
    outcomes: [
      {
        id: "finish",
        edge_ref: outcome.edge_ref,
        kind: "win",
        description: "Caller says this branch means victory",
      },
    ],
    objective: {
      text: "Reach the caller-described threshold",
      source_refs: [outcome.edge_ref],
    },
  };
  const second = structuredClone(game);
  second.id = "second-game";
  second.title = "Caller-defined shared-engine game";
  const { report: described, wire } = await deliverCallerGames({
    cli,
    client,
    workspace,
    parent,
    games: [game, second],
    name: `${report.source.platform}-described-games`,
  });
  assertCallerMeanings(described);
  const wrong = structuredClone(game);
  wrong.entry_point_ids = [outcome.branch.id];
  expect(wire.input({ source: parent, games: [wrong] })).toBe(true);
  expect(
    (
      await client.callTool({
        name: "analyze_cartridge_gameplay",
        arguments: { source: parent, games: [wrong] },
      })
    ).isError,
  ).toBe(true);
  const overclaim = { ...game, verified: true };
  expect(wire.input({ source: parent, games: [overclaim] })).toBe(false);
}

cliTest(
  "projects NES and SFC discovery into conditional RAM gameplay clues through CLI/default SDK with inline and retained sources",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory("rea-cartridge-gameplay-");
    const client = await connectTestMcp("cartridge-gameplay-literal-oracle");
    const nes = nesGameplayCartridge();
    const nesPath = join(workspace, "authored-gameplay.nes");
    await writeFile(nesPath, nes.bytes);
    const first = await projectThroughPublicAdapters({
      cli,
      client,
      workspace,
      command: "discover-nes-code",
      request: {
        path: nesPath,
        initial: nes.initial,
        roots: nes.roots,
        max_nodes: nes.max_nodes,
        max_work_items: nes.max_work_items,
      },
    });
    expect(first.report.source.artifact.sha256).toBe(sha256(nes.bytes));
    assertNesInitialAssignments(first.report, first.source, nes.addresses);
    assertTypedThreshold(
      first.report,
      nes.addresses.threshold_branch,
      3,
      "unsigned-ge",
    );
    expect(first.report.input_candidates).toContainEqual(
      expect.objectContaining({ cpu_address: 0x4016, button_mapping: null }),
    );
    expect(first.report.state_variables).toContainEqual(
      expect.objectContaining({
        space: "nes-ram",
        address: 0,
        semantic_role: null,
      }),
    );
    const increment = first.report.conditional_rules
      .flatMap((rule) =>
        rule.branch.address === nes.addresses.input_branch ? rule.effects : [],
      )
      .find((effect) => effect.operation === "increment");
    expect(increment?.point.address).toBe(nes.addresses.increment);
    expect(increment?.point.file_offsets).toEqual([
      nes.fileOffset(nes.addresses.increment),
      nes.fileOffset(nes.addresses.increment) + 1,
    ]);
    expect(increment?.writes).toContainEqual(
      expect.objectContaining({ space: "nes-ram", address: 0 }),
    );
    assertNesDiscoveryExitActions(first.report, first.source, increment!);
    await verifyCallerDrafts({
      cli,
      client,
      workspace,
      parent: first.parent,
      report: first.report,
      counter: 0,
      increment: nes.addresses.increment,
      threshold: nes.addresses.threshold_branch,
    });

    const snes = snesGameplayFixtureBytes("threshold");
    const snesPath = join(workspace, "authored-gameplay.smc");
    await writeFile(snesPath, snes.bytes);
    const second = await projectThroughPublicAdapters({
      cli,
      client,
      workspace,
      command: "discover-snes-code",
      request: {
        path: snesPath,
        max_work_items: 128,
        roots: [
          {
            address: snes.root,
            initial_cpu: { e: false, m: true, x: true },
            initial_stack_pointer: 0x1ff0,
            initial_data_bank: 0,
            initial_direct_page: 0,
            interrupt_events: [],
            hdma_events: [],
          },
        ],
      },
    });
    expect(second.report.source.artifact.sha256).toBe(sha256(snes.bytes));
    const low = assertTypedThreshold(
        second.report,
        snes.branch,
        5,
        "unsigned-lt",
      ),
      high = assertTypedThreshold(second.report, snes.branch, 5, "unsigned-ge");
    expect(low?.condition.summary).toMatch(/unsigned A input < (?:0x05|\$05)/u);
    expect(high?.condition.summary).toMatch(
      /unsigned A input >= (?:0x05|\$05)/u,
    );
    expect(low?.effects).toContainEqual(
      expect.objectContaining({
        operation: "increment",
        width_bits: 8,
        point: expect.objectContaining({
          address: snes.low_write,
          file_offsets: [512 + 19, 512 + 20, 512 + 21],
        }),
        writes: expect.arrayContaining([
          expect.objectContaining({ space: "snes-wram", address: 0x900 }),
        ]),
      }),
    );
    expect(high?.effects).toContainEqual(
      expect.objectContaining({
        operation: "store",
        width_bits: 8,
        point: expect.objectContaining({ address: snes.high_write }),
        writes: expect.arrayContaining([
          expect.objectContaining({
            space: "snes-wram",
            address: 0x901,
            value: 1,
          }),
        ]),
      }),
    );
    assertSnesThresholdStateChanges(
      second.report,
      second.source,
      low,
      snes.high_write,
    );
    expect(second.report.input_candidates).toContainEqual(
      expect.objectContaining({ cpu_address: 0x4218, button_mapping: null }),
    );
    assertSnesThresholdFlow(second.report, second.source);
    for (const variable of second.report.state_variables)
      expect(variable.semantic_role).toBeNull();
    await verifyCallerDrafts({
      cli,
      client,
      workspace,
      parent: second.parent,
      report: second.report,
      counter: 0x900,
      increment: snes.low_write,
      threshold: snes.branch,
    });
    expect(sha256(await readFile(nesPath))).toBe(sha256(nes.bytes));
    expect(sha256(await readFile(snesPath))).toBe(sha256(snes.bytes));
  },
);

cliTest(
  "projects one conditional standard-controller NES trace through CLI/default SDK without turning the sample into observed gameplay",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory("rea-trace-gameplay-");
    const client = await connectTestMcp("cartridge-gameplay-trace-sample");
    const fixture = nesTraceGameplayCartridge("held-a");
    const path = join(workspace, "conditional-controller-gameplay.nes");
    await writeFile(path, fixture.bytes);
    const { parent, gameplay, report, source, gameplayContract } =
      await projectThroughPublicAdapters({
        cli,
        client,
        workspace,
        command: "trace-nes-code",
        request: { ...fixture.request, path },
      });
    expect(report.source).toMatchObject({
      evidence_id: parent.evidence_id,
      operation: "trace_nes_code",
      artifact: { sha256: sha256(fixture.bytes) },
    });
    expect(gameplay.confidence).toBe("derived");
    expect(report.input_state_links).toEqual([]);
    expect(
      gameplayContract.output({
        ...gameplay,
        normalized_result: {
          ...report,
          source: { ...report.source, platform: "snes" },
        },
      }),
    ).toBe(false);
    const candidate = report.input_candidates.find(
      (input) => input.button_mapping?.button === "A",
    );
    expect(candidate).toMatchObject({
      cpu_address: 0x4016,
      button_mapping: {
        model: "standard-controllers",
        port: 1,
        button: "A",
        mask: 1,
        qualification: "conditional-trace-sample",
      },
    });
    if (candidate?.button_mapping === null || candidate === undefined)
      throw new Error("Missing actual standard-controller sample mapping");
    assertSourceReferences(source, candidate.button_mapping.source_refs);
    assertTraceMemoryFlow(report, source);
    const inputRule = report.conditional_rules.find(
      (rule) =>
        rule.branch.address === fixture.addresses.input_branch &&
        rule.condition.flag === "z" &&
        !rule.condition.value,
    );
    expect(inputRule).toMatchObject({
      admission: "followed",
      outcome: "branch-not-taken",
      condition: { outcome_basis: "source-condition" },
    });
    expect(inputRule?.condition.predicate).toEqual({
      kind: "zero-test",
      width_bits: 8,
      operation_width_bits: 8,
      expression: "masked-value",
      mask: 1,
      equals_zero: false,
    });
    expect(inputRule?.condition.subjects).toContainEqual(
      expect.objectContaining({
        kind: "input-read",
        access_ref: candidate.access_ref,
        mask: 1,
      }),
    );
    const increment = inputRule?.effects.find(
      (effect) => effect.operation === "increment",
    );
    expect(increment?.point.address).toBe(fixture.addresses.increment);
    if (increment === undefined)
      throw new Error("Missing witnessed NES increment");
    assertTraceIncrement(report, source, increment);
    expect(
      increment?.writes.map((write) => ({
        space: write.space,
        address: write.address,
        value: write.value,
      })),
    ).toEqual([
      { space: "nes-ram", address: 0, value: 2 },
      { space: "nes-ram", address: 0, value: 3 },
    ]);
    const threshold = assertTypedThreshold(
      report,
      fixture.addresses.threshold_branch,
      3,
      "unsigned-ge",
    );
    expect(threshold?.effects).toContainEqual(
      expect.objectContaining({
        operation: "store",
        point: expect.objectContaining({
          address: fixture.addresses.state_assignment,
        }),
        writes: expect.arrayContaining([
          expect.objectContaining({ space: "nes-ram", address: 1, value: 1 }),
        ]),
      }),
    );
    expect(report.game_drafts[0]?.draft_text).toContain("A");
    expect(report.coverage.whole_game_rules_complete).toBe(false);
    for (const variable of report.state_variables)
      expect(variable.semantic_role).toBeNull();
    await verifyCallerDrafts({
      cli,
      client,
      workspace,
      parent,
      report,
      counter: 0,
      increment: fixture.addresses.increment,
      threshold: fixture.addresses.threshold_branch,
    });
    expect(sha256(await readFile(path))).toBe(sha256(fixture.bytes));
  },
);

cliTest(
  "projects a masked input byte into RAM through CLI/default SDK without inventing a branch or game outcome",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-masked-input-gameplay-",
    );
    const client = await connectTestMcp("cartridge-gameplay-masked-input");
    const fixture = nesTraceGameplayCartridge("masked-store");
    const path = join(workspace, "masked-input-state.nes");
    await writeFile(path, fixture.bytes);
    const { parent, gameplay, report, source, gameplayContract } =
      await projectThroughPublicAdapters({
        cli,
        client,
        workspace,
        command: "trace-nes-code",
        request: { ...fixture.request, path },
      });
    const trace = nesCodeTraceReportSchema.parse(
      parent.normalized_result,
    ).code_trace;
    if (trace.status !== "derived") throw new Error(trace.reason);
    const input = trace.instructions.find(
        (instruction) => instruction.address === fixture.addresses.input_read,
      ),
      write = trace.instructions.find(
        (instruction) => instruction.address === fixture.addresses.masked_store,
      );
    if (input === undefined || write === undefined)
      throw new Error("Missing committed masked input/store instructions");
    expect(write.writes).toEqual([
      { address: 0x802, value: 1, preceded_by_cpu_write: false },
    ]);
    expect(report.input_state_links).toHaveLength(1);
    const link = assertInputStateLink(report, source, {
      space: "nes-ram",
      address: 2,
      input_ref: `/code_trace/instructions/${input.index}/data_reads/0`,
      input_point_id: `nes-trace:${input.index}`,
      write_ref: `/code_trace/instructions/${write.index}/writes/0`,
      write_point_id: `nes-trace:${write.index}`,
      relation: "local-masked-copy",
      mask: 1,
    });
    expect(report.conditional_rules).toEqual([]);
    expect(report.memory_flows).toEqual([]);
    for (const topic of ["objective", "mechanic", "progression", "win-loss"])
      expect(
        report.game_drafts[0]?.sections.find(
          (section) => section.topic === topic,
        )?.statement_indices,
      ).toEqual([]);
    expect(report.game_drafts[0]?.draft_text).toContain("本章尚无已保留说明");
    expect(report.game_drafts[0]?.unresolved_questions).toContain(
      "已证明输入写入状态，但尚未保留该来源被后续判断使用的实际读写链。",
    );
    expect(gameplay.confidence).toBe("derived");
    expect(
      gameplayContract.output({
        ...gameplay,
        normalized_result: {
          ...report,
          input_state_links: [{ ...link, relation: "local-copy" }],
        },
      }),
    ).toBe(false);
    const game: GameplayGameInput = {
      id: "input-state-game",
      title: "Caller-described input state",
      entry_point_ids: [link.input_point_id],
      controls: [
        {
          id: "action",
          access_ref: link.input_ref,
          button: "Action",
          mask: 1,
          description: "Caller describes the sampled input bit as an action",
        },
      ],
      variables: [
        {
          id: "action-state",
          space: "nes-ram",
          address: 2,
          label: "ActionState",
          description: "Caller-described input latch",
          at_point_ids: [link.write_point_id],
        },
      ],
      outcomes: [],
      objective: null,
    };
    const described = await deliverCallerGames({
      cli,
      client,
      workspace,
      parent,
      games: [game],
      name: "caller-input-state",
    });
    const draft = described.report.game_drafts[0],
      statement = draft?.statements.find(
        (item) =>
          item.topic === "controls" &&
          item.source_refs.includes(link.input_ref) &&
          item.source_refs.includes(link.write_ref),
      );
    expect(draft).toMatchObject({
      game_id: game.id,
      identity: "caller-defined",
      meaning_verification: "unverified",
    });
    for (const topic of ["objective", "mechanic", "progression", "win-loss"])
      expect(
        draft?.sections.find((section) => section.topic === topic)
          ?.statement_indices,
      ).toEqual([]);
    expect(statement).toMatchObject({
      basis: "caller-interpretation",
      verification: "unverified-meaning",
    });
    expect(statement?.annotation_ids).toEqual(
      expect.arrayContaining(["action", "action-state"]),
    );
    expect(statement?.text).toContain("ActionState");
    expect(draft?.statements.some((item) => item.topic === "win-loss")).toBe(
      false,
    );
    if (statement !== undefined)
      assertSourceReferences(source, statement.source_refs);
    expect(sha256(await readFile(path))).toBe(sha256(fixture.bytes));
  },
);

function assertDraftSchemaRejections({
  gameplay,
  report,
  gameplayContract,
}: Pick<
  Awaited<ReturnType<typeof projectThroughPublicAdapters>>,
  "gameplay" | "report" | "gameplayContract"
>) {
  const draft = report.game_drafts[0];
  if (draft === undefined)
    throw new Error("Missing draft for chapter validation");
  expect(
    gameplayContract.output({
      ...gameplay,
      normalized_result: {
        ...report,
        game_drafts: [
          {
            ...draft,
            sections: [
              draft.sections[1],
              draft.sections[0],
              ...draft.sections.slice(2),
            ],
          },
        ],
      },
    }),
  ).toBe(false);
  expect(
    cartridgeGameplayReportSchema.safeParse({
      ...report,
      game_drafts: [
        {
          ...draft,
          sections: draft.sections.map((section, index) =>
            index === 0
              ? { ...section, statement_indices: [draft.statements.length] }
              : section,
          ),
        },
      ],
    }).success,
  ).toBe(false);
  expect(
    gameplayContract.output({
      ...gameplay,
      normalized_result: {
        ...report,
        game_drafts: [
          {
            ...draft,
            coverage: { ...draft.coverage, source_status: "complete" },
          },
        ],
      },
    }),
  ).toBe(false);
}

cliTest(
  "rejects malformed, missing and overclaimed gameplay Evidence through advertised schemas and actual adapters",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-cartridge-gameplay-rejections-",
    );
    const client = await connectTestMcp("cartridge-gameplay-rejections");
    const fixture = nesGameplayCartridge();
    const path = join(workspace, "gameplay-rejections.nes");
    await writeFile(path, fixture.bytes);
    const { gameplay, report, parent, source, gameplayContract, workflowPath } =
      await projectThroughPublicAdapters({
        cli,
        client,
        workspace,
        command: "discover-nes-code",
        request: {
          path,
          initial: fixture.initial,
          roots: fixture.roots,
          max_nodes: fixture.max_nodes,
          max_work_items: fixture.max_work_items,
        },
      });
    for (const malformed of [{ source }, { source: parent, extra: true }]) {
      expect(gameplayContract.input(malformed)).toBe(false);
      expect(
        (
          await client.callTool({
            name: "analyze_cartridge_gameplay",
            arguments: malformed,
          })
        ).isError,
      ).toBe(true);
    }
    const missing = {
      source: {
        kind: "retained-evidence",
        evidence_id: `ev_${"0".repeat(64)}`,
      },
    };
    expect(gameplayContract.input(missing)).toBe(true);
    expect(
      (
        await client.callTool({
          name: "analyze_cartridge_gameplay",
          arguments: missing,
        })
      ).isError,
    ).toBe(true);
    expect(
      gameplayContract.output({
        ...gameplay,
        normalized_result: {
          ...report,
          coverage: { ...report.coverage, whole_game_rules_complete: true },
        },
      }),
    ).toBe(false);
    assertDraftSchemaRejections({ gameplay, report, gameplayContract });
    const comparison = report.conditional_rules.find(
      (rule) =>
        rule.branch.address === fixture.addresses.threshold_branch &&
        rule.condition.flag === "c" &&
        rule.condition.value,
    );
    const predicate = comparison?.condition.predicate;
    if (
      predicate?.kind !== "comparison" ||
      predicate.width_bits !== 8 ||
      predicate.operand === null
    )
      throw new Error(
        "Missing original byte comparison for schema range check",
      );
    expect(
      gameplayContract.output({
        ...gameplay,
        normalized_result: {
          ...report,
          conditional_rules: report.conditional_rules.map((rule) =>
            rule === comparison
              ? {
                  ...rule,
                  condition: {
                    ...rule.condition,
                    predicate: {
                      ...predicate,
                      operand: {
                        ...predicate.operand,
                        value: 256,
                      },
                    },
                  },
                }
              : rule,
          ),
        },
      }),
    ).toBe(false);
    await writeFile(
      workflowPath,
      JSON.stringify({
        source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
      }),
    );
    const unavailableCliReference = await cli.run({
      arguments: ["analyze-cartridge-gameplay", workflowPath, "--json"],
    });
    expect(unavailableCliReference.exitCode).not.toBe(0);
    await client.ping();
  },
);
