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
import {
  snesGameplayFixtureBytes,
  snesGameplayFlowFixtureCases,
} from "../../../src/domain/gameplay/snesGameplay.fixture.js";
import { snesGameplayStateChangeFixtureBytes } from "../../../src/domain/gameplay/snesGameplayStateChange.fixture.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest, type TestCli } from "../../support/cli/cliFixture.js";
import { assertGameplayDraftSections } from "../../support/cartridgeGameplayDraftAssertions.js";
import { stateUpdateChainStatement } from "../../support/cartridgeGameplayChainAssertions.js";
import {
  connectTestMcp,
  createToolDelivery,
  invokeMcpEvidence,
} from "../../support/cliMcpDelivery.js";

const buttonAName = /(?:^|[^A-Za-z0-9$])A(?:[^A-Za-z0-9]|$)/u;

function assertReferences(source: unknown, references: readonly string[]) {
  for (const reference of references) {
    const actual = reference
      .split("/")
      .slice(1)
      .reduce<unknown>((value, token) => {
        const key = token.replace(/~1/gu, "/").replace(/~0/gu, "~");
        return value !== null &&
          typeof value === "object" &&
          Object.hasOwn(value, key)
          ? (value as Record<string, unknown>)[key]
          : undefined;
      }, source);
    expect(actual, reference).not.toBeUndefined();
  }
}

async function project(options: {
  cli: TestCli;
  client: Client;
  workspace: string;
  parent: Evidence;
  name: string;
  games?: GameplayGameInput[];
}) {
  const { cli, client, workspace, parent, name, games } = options;
  const { contract } = await createToolDelivery(client, cli, workspace);
  const wire = contract("analyze_cartridge_gameplay");
  const input = { source: parent, ...(games === undefined ? {} : { games }) };
  const path = join(workspace, `${name}-gameplay.json`);
  await writeFile(path, JSON.stringify(input));
  expect(wire.input(input)).toBe(true);
  const run = await cli.run({
    arguments: ["analyze-cartridge-gameplay", path, "--json"],
  });
  expect(run.exitCode, run.stderr).toBe(0);
  expect(wire.output(run.json)).toBe(true);
  const evidence = parseEvidence(run.json);
  assert.deepEqual(
    await invokeMcpEvidence(client, "analyze_cartridge_gameplay", input),
    evidence,
  );
  assert.deepEqual(
    await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
      source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
      ...(games === undefined ? {} : { games }),
    }),
    evidence,
  );
  expect(evidence.subject).toEqual(parent.subject);
  expect(evidence.evidence_links).toEqual([parent.evidence_id]);
  expect(evidence.parameters).toEqual({
    source_evidence_id: parent.evidence_id,
    ...(games === undefined ? {} : { games }),
  });
  const report = cartridgeGameplayReportSchema.parse(
    evidence.normalized_result,
  );
  assertGameplayDraftSections(report, parent.normalized_result);
  const hasLayout = report.input_candidates.some(
    (candidate) => candidate.layout_hypotheses.length > 0,
  );
  expect(evidence.confidence).toBe(
    games?.length || hasLayout ? "inferred" : "derived",
  );
  return { evidence, wire, report };
}

async function discoverAndProject(options: {
  cli: TestCli;
  client: Client;
  workspace: string;
  kind: "flow-button" | "flow-constant-overwrite";
}) {
  const { cli, client, workspace, kind } = options;
  const stateChangeFixture =
    kind === "flow-button" ? snesGameplayStateChangeFixtureBytes() : null;
  const fixture = stateChangeFixture ?? snesGameplayFixtureBytes(kind);
  const coordinates = snesGameplayFlowFixtureCases[kind];
  const path = join(workspace, `${kind}.sfc`);
  await writeFile(path, fixture.bytes);
  const request = {
    path,
    roots: [fixture.root, ...(stateChangeFixture?.extra_roots ?? [])].map(
      (address) => ({
        address,
        initial_cpu: { e: false, m: true, x: true, c: null },
        initial_stack_pointer: 0x1ff0,
        initial_data_bank: 0,
        initial_direct_page: 0,
        interrupt_events: [],
        hdma_events: [],
      }),
    ),
    max_work_items: 128,
  };
  const { contract } = await createToolDelivery(client, cli, workspace);
  const wire = contract("discover_snes_code");
  expect(wire.input(request)).toBe(true);
  const run = await cli.run({
    arguments: ["discover-snes-code", JSON.stringify(request), "--json"],
  });
  expect(run.exitCode, run.stderr).toBe(0);
  expect(wire.output(run.json)).toBe(true);
  const parent = parseEvidence(run.json);
  const source = snesCodeDiscoveryReportSchema.parse(parent.normalized_result);
  const graph = source.discovery;
  if (graph.status !== "derived") throw new Error(graph.reason);
  // Recover the parent from an inline workflow before running discovery in this SDK session.
  const result = await project({ cli, client, workspace, parent, name: kind });
  assert.deepEqual(
    await invokeMcpEvidence(client, "discover_snes_code", request),
    parent,
  );
  const stateAt = (address: number) => {
    const state = graph.states.find(
      (item) => item.address === address && item.status === "decoded",
    );
    if (state?.status !== "decoded")
      throw new Error(`Missing decoded state at ${address}`);
    return state;
  };
  const input = stateAt(coordinates.input_address);
  const copied = stateAt(coordinates.input_write_address);
  const read = stateAt(coordinates.read_address);
  const latest = stateAt(coordinates.write_address);
  const comparison = stateAt(coordinates.branch_address - 2);
  expect(comparison.instruction.mnemonic).toBe("CMP");
  const write = graph.ram_writes.find(
    (item) => item.state_index === latest.index && item.ram_offset === 0x900,
  );
  if (write === undefined)
    throw new Error("Missing physical latest WRAM write");
  const input_ref = `/discovery/states/${input.index}/data_reads/0`;
  const write_ref = `/discovery/ram_writes/${write.index}`;
  const read_ref = `/discovery/states/${read.index}/data_reads/0`;
  const rule = result.report.conditional_rules.find(
    (item) =>
      item.branch.address === coordinates.branch_address &&
      item.admission === "followed" &&
      item.condition.flag === "z" &&
      item.condition.value,
  );
  if (rule === undefined)
    throw new Error("Missing followed local equality condition");
  expect(rule.condition.outcome_basis).toBe("source-condition");
  expect(rule.condition.predicate).toEqual({
    kind: "comparison",
    width_bits: 8,
    operator: "eq",
    operand: {
      origin: "immediate",
      known_mask: 255,
      value: kind === "flow-button" ? 128 : 1,
    },
  });
  expect(rule.condition.producer_refs).toContain(
    `/discovery/states/${comparison.index}/instruction`,
  );
  assertReferences(source, rule.condition.producer_refs);
  const digest = (bytes: Uint8Array) =>
    createHash("sha256").update(bytes).digest("hex");
  expect(digest(await readFile(path))).toBe(digest(fixture.bytes));
  expect(result.report.input_candidates).toContainEqual(
    expect.objectContaining({ access_ref: input_ref, button_mapping: null }),
  );
  return {
    ...result,
    state_change_fixture: stateChangeFixture?.state_changes ?? null,
    parent,
    source,
    graph,
    input,
    copied,
    comparison,
    latest,
    write,
    read,
    input_ref,
    write_ref,
    read_ref,
    rule,
  };
}

type Sample = Awaited<ReturnType<typeof discoverAndProject>>;

function assertLocalFlow(sample: Sample) {
  const { report, source, write_ref, read_ref, latest, read } = sample;
  const flow = report.memory_flows.find((item) => item.read_ref === read_ref);
  expect(flow).toMatchObject({
    space: "snes-wram",
    address: 0x900,
    write_ref,
    read_ref,
    write_point_id: `snes-state:${latest.index}`,
    read_point_id: `snes-state:${read.index}`,
    qualification: "local-path-last-writer",
  });
  if (flow === undefined) throw new Error("Missing qualified local WRAM flow");
  expect(flow.source_refs).toEqual(
    expect.arrayContaining([write_ref, read_ref]),
  );
  assertReferences(source, flow.source_refs);
  expect(report.mechanic_graph.links).toContainEqual(
    expect.objectContaining({
      from: `memory-write:${write_ref}`,
      to: `memory-read:${read_ref}`,
      kind: "reaching-write",
      relation: "local-path-last-writer",
    }),
  );
  return flow;
}

function chainFor(sample: Sample) {
  const chain = sample.report.game_drafts[0]?.statements.find(
    (item) =>
      item.topic === "mechanic" &&
      item.mechanic_node_ids.includes(`memory-read:${sample.read_ref}`) &&
      item.mechanic_node_ids.includes(`condition:${sample.rule.edge_ref}`),
  );
  expect(chain).toMatchObject({
    basis: "static-derivation",
    verification: "machine-evidence",
  });
  if (chain === undefined) throw new Error("Missing local state chain");
  expect(chain.text).toContain("本次局部发现路径");
  expect(chain.text).not.toContain("本次条件化追踪");
  expect(chain.text).not.toContain("候选胜利");
  expect(chain.text).not.toContain("标准手柄");
  expect(chain.text).not.toMatch(buttonAName);
  assertReferences(sample.source, chain.source_refs);
  return chain;
}

function assertLayoutHypothesis(sample: Sample, used: boolean) {
  const candidate = sample.report.input_candidates.find(
    (item) => item.access_ref === sample.input_ref,
  );
  if (candidate === undefined)
    throw new Error("Missing input layout candidate");
  expect(candidate.button_mapping).toBeNull();
  expect(candidate.layout_hypotheses).toEqual([
    {
      access_ref: sample.input_ref,
      layout: "snes-standard-controller-auto",
      qualification: "standard-layout-hypothesis",
      channel: 1,
      byte: "low",
      connector: 1,
      data_line: 0,
      buttons: [
        { mask: 128, button: "A" },
        { mask: 64, button: "X" },
        { mask: 32, button: "L" },
        { mask: 16, button: "R" },
      ],
      prerequisites: [
        "standard-controller-data-format",
        "completed-automatic-read",
        "valid-serial-protocol",
      ],
      source_refs: [
        sample.input_ref,
        `${sample.input_ref}/cpu_address`,
        `/discovery/states/${sample.input.index}/instruction`,
      ],
    },
  ]);
  for (const hypothesis of candidate.layout_hypotheses) {
    assertReferences(sample.source, hypothesis.source_refs);
    expect(hypothesis.buttons.every((button) => (button.mask & 15) === 0)).toBe(
      true,
    );
  }
  const draft = sample.report.game_drafts[0];
  if (draft === undefined) throw new Error("Missing scoped gameplay draft");
  const statements = draft.statements.filter(
    (statement) => statement.basis === "hardware-layout-hypothesis",
  );
  expect(draft.interpretation_origin).toBe(
    used ? "hardware-layout-hypothesis" : "none",
  );
  if (!used) {
    expect(statements).toEqual([]);
    for (const statement of draft.statements) {
      expect(statement.text).not.toContain("标准手柄");
      expect(statement.text).not.toMatch(buttonAName);
    }
    return;
  }
  expect(statements.length).toBeGreaterThan(0);
  expect(
    statements.some((statement) =>
      [sample.write_ref, sample.read_ref, sample.rule.edge_ref].every(
        (reference) => statement.source_refs.includes(reference),
      ),
    ),
  ).toBe(true);
  for (const statement of statements) {
    expect(statement).toMatchObject({
      topic: "controls",
      verification: "unverified-meaning",
      annotation_ids: [],
    });
    expect(statement.text).toMatch(buttonAName);
    expect(statement.text).not.toMatch(/候选胜利|观察到按/u);
    expect(statement.text).toContain("不表示这些键同时被按下或任何键已按下");
    expect(statement.text).not.toMatch(/(?:X|L|R)（\$/u);
    expect(statement.source_refs).toContain(sample.input_ref);
    expect(
      statement.mechanic_node_ids.filter((id) => id.startsWith("input:")),
    ).toEqual([`input:${sample.input_ref}`]);
    expect(draft.scope_point_ids).toContain(`snes-state:${sample.input.index}`);
    for (const id of statement.mechanic_node_ids) {
      const node = sample.report.mechanic_graph.nodes.find(
        (item) => item.id === id,
      );
      expect(node, id).toBeDefined();
      if (node?.point_id !== null)
        expect(draft.scope_point_ids).toContain(node?.point_id);
    }
    assertReferences(sample.source, statement.source_refs);
  }
}

function assertInputChain(sample: Sample) {
  const {
    report,
    source,
    input_ref,
    write_ref,
    read_ref,
    rule,
    input,
    latest,
    read,
  } = sample;
  const flow = assertLocalFlow(sample);
  assertLayoutHypothesis(sample, true);
  expect(sample.write.value).toBeNull();
  expect(read.data_reads[0]).toMatchObject({
    source: "ram",
    ram_offset: 0x900,
    value: null,
  });
  expect(report.input_state_links).toContainEqual(
    expect.objectContaining({
      input_ref,
      write_ref,
      space: "snes-wram",
      address: 0x900,
      relation: "local-masked-copy",
      mask: 128,
    }),
  );
  const ids = [
    `input:${input_ref}`,
    `memory-write:${write_ref}`,
    `memory-read:${read_ref}`,
    `condition:${rule.edge_ref}`,
  ];
  const points = [
    `snes-state:${input.index}`,
    `snes-state:${latest.index}`,
    `snes-state:${read.index}`,
    rule.branch.id,
  ];
  for (const [index, id] of ids.entries())
    expect(report.mechanic_graph.nodes).toContainEqual(
      expect.objectContaining({ id, point_id: points[index] }),
    );
  for (const [from, to, kind] of [
    [ids[0], ids[1], "input-state-write"],
    [ids[2], ids[3], "read-condition"],
  ])
    expect(report.mechanic_graph.links).toContainEqual(
      expect.objectContaining({ from, to, kind }),
    );
  const chain = chainFor(sample);
  expect(report.game_drafts[0]?.unresolved_questions).not.toContain(
    "已证明输入写入状态，但尚未保留该来源被后续判断使用的实际读写链。",
  );
  expect(report.game_drafts[0]?.unresolved_questions).not.toContain(
    "尚未证明输入读取与本范围后续判断之间的局部来源链。",
  );
  expect(chain.text.startsWith("输入状态传递链（本次局部发现路径）")).toBe(
    true,
  );
  expect(chain.text).toContain("等于 128");
  expect(chain.source_refs).toEqual(
    expect.arrayContaining([input_ref, write_ref, read_ref, rule.edge_ref]),
  );
  expect(chain.mechanic_node_ids).toEqual(expect.arrayContaining(ids));
  expect(
    report.game_drafts[0]?.statements.some((item) => item.topic === "win-loss"),
  ).toBe(false);
  for (const malformed of [
    { ...flow, qualification: "conditional-trace-last-writer" },
    { ...flow, space: "nes-ram" },
  ])
    expect(
      sample.wire.output({
        ...sample.evidence,
        normalized_result: { ...report, memory_flows: [malformed] },
      }),
    ).toBe(false);
  const candidate = report.input_candidates.find(
    (item) => item.access_ref === input_ref,
  );
  const hypothesis = candidate?.layout_hypotheses[0];
  if (hypothesis === undefined)
    throw new Error("Missing SFC layout hypothesis");
  expect(
    sample.wire.output({
      ...sample.evidence,
      normalized_result: {
        ...report,
        input_candidates: report.input_candidates.map((item) =>
          item === candidate
            ? {
                ...item,
                layout_hypotheses: [
                  { ...hypothesis, qualification: "conditional-trace-sample" },
                ],
              }
            : item,
        ),
      },
    }),
  ).toBe(false);
  assertReferences(source, chain.source_refs);
}

function assertStateChangeOperands(
  sample: Sample,
  change: CartridgeGameplayReport["state_changes"][number],
  before: readonly number[],
  afterInPhysicalOrder: readonly number[],
) {
  expect(change.operand_reads?.map((read) => read.byte_position)).toEqual(
    before.map((_, index) => index),
  );
  expect(
    change.operand_reads?.map(
      (read) =>
        sample.report.memory_accesses.find(
          (access) => access.source_ref === read.read_ref,
        )?.value,
    ),
  ).toEqual(before);
  expect(
    change.operand_reads?.map(
      (read) =>
        sample.report.memory_accesses.find(
          (access) => access.source_ref === read.read_ref,
        )?.address,
    ),
  ).toEqual(
    before.length === 2
      ? [...change.writes].reverse().map((write) => write.address)
      : change.writes.map((write) => write.address),
  );
  expect(
    change.operand_reads?.every((read) =>
      sample.report.memory_accesses.some(
        (access) =>
          access.source_ref === read.read_ref &&
          access.kind === "read" &&
          access.space === "snes-wram" &&
          access.point_id === change.point.id,
      ),
    ),
  ).toBe(true);
  expect(change.writes.map((write) => write.value)).toEqual(
    afterInPhysicalOrder,
  );
  expect(change.write_facts).toEqual(
    change.writes.map((write, index) => ({
      write_ref: write.source_ref,
      byte_position: before.length === 2 ? 1 - index : 0,
      phase: "rmw-result",
      certainty: "definite",
    })),
  );
  assertReferences(sample.source, [
    ...change.source_refs,
    ...change.operand_reads!.map((read) => read.read_ref),
    ...change.write_facts.map((write) => write.write_ref),
  ]);
  const statement = sample.report.game_drafts[0]?.statements.find((item) =>
    item.mechanic_node_ids.includes(`effect:${change.point.id}`),
  );
  expect(statement).toMatchObject({
    basis: "static-derivation",
    verification: "machine-evidence",
  });
  expect(statement?.text.startsWith("状态写入：")).toBe(true);
  expect(statement?.source_refs).toEqual(
    expect.arrayContaining(change.source_refs),
  );
  if (statement !== undefined)
    assertReferences(sample.source, statement.source_refs);
  for (const operand of change.operand_reads ?? []) {
    expect(sample.report.mechanic_graph.nodes).toContainEqual(
      expect.objectContaining({
        id: `memory-read:${operand.read_ref}`,
        kind: "memory-read",
        point_id: change.point.id,
      }),
    );
    expect(sample.report.mechanic_graph.links).toContainEqual(
      expect.objectContaining({
        from: `memory-read:${operand.read_ref}`,
        to: `effect:${change.point.id}`,
        kind: "operand-effect",
        relation: "actual-operand",
        byte_position: operand.byte_position,
      }),
    );
  }
  for (const fact of change.write_facts)
    expect(sample.report.mechanic_graph.links).toContainEqual(
      expect.objectContaining({
        from: `effect:${change.point.id}`,
        to: `memory-write:${fact.write_ref}`,
        kind: "effect-memory-write",
        relation: "physical-write",
        byte_position: fact.byte_position,
      }),
    );
}

function assertIndependentStateChanges(sample: Sample) {
  const fixture = sample.state_change_fixture;
  if (fixture === null)
    throw new Error("Missing independent state-change root");
  const changeAt = (address: number) => {
    const changes = sample.report.state_changes.filter(
      (change) => change.point.address === address,
    );
    expect(changes).toHaveLength(1);
    return changes[0]!;
  };
  const word = changeAt(fixture.word_increment);
  expect(word).toMatchObject({ operation: "increment", width_bits: 16 });
  expect(word.writes.map((write) => write.address)).toEqual([
    fixture.word_high,
    fixture.word_low,
  ]);
  assertStateChangeOperands(sample, word, [0x34, 0x12], [0x12, 0x35]);
  const wordText = sample.report.game_drafts[0]?.statements.find((item) =>
    item.mechanic_node_ids.includes(`effect:${word.point.id}`),
  )?.text;
  expect(wordText).toContain("16 位操作");
  expect(wordText).toContain("写入结果为 $1235");
  expect(wordText).toContain("高字节");
  expect(wordText).toContain("低字节");
  expect(wordText).toContain("$34 → 写入值 $35");
  const set = changeAt(fixture.bit_set),
    clear = changeAt(fixture.bit_clear);
  expect(set).toMatchObject({ operation: "bit-set", width_bits: 8 });
  expect(clear).toMatchObject({ operation: "bit-clear", width_bits: 8 });
  assertStateChangeOperands(sample, set, [0x0f], [0x8f]);
  assertStateChangeOperands(sample, clear, [0x8f], [0x8b]);
  for (const [change, before, after] of [
    [set, "$0F", "$8F"],
    [clear, "$8F", "$8B"],
  ] as const) {
    const text = sample.report.game_drafts[0]?.statements.find((item) =>
      item.mechanic_node_ids.includes(`effect:${change.point.id}`),
    )?.text;
    expect(text).toContain(`${before} → 写入值 ${after}`);
  }
  const zero = changeAt(fixture.zero_store);
  expect(zero).toMatchObject({
    operation: "store",
    width_bits: 8,
    operand_reads: null,
    writes: [expect.objectContaining({ address: fixture.cleared, value: 0 })],
  });
  expect(zero.write_facts).toEqual([
    {
      write_ref: zero.writes[0]?.source_ref,
      byte_position: 0,
      phase: "store",
      certainty: "definite",
    },
  ]);
  assertReferences(sample.source, zero.source_refs);
  const zeroText = sample.report.game_drafts[0]?.statements.find((item) =>
    item.mechanic_node_ids.includes(`effect:${zero.point.id}`),
  )?.text;
  expect(zeroText).toContain("← $00");
  expect(zeroText).not.toMatch(/重置|初始化|分数|生命/u);
  expect(sample.report.game_drafts[0]?.identity).toBe("unassigned");
}

function independentUpdatePath(sample: Sample) {
  const fixture = sample.state_change_fixture;
  if (fixture === null) throw new Error("Missing independent update fixture");
  const changeAt = (address: number) => {
    const change = sample.report.state_changes.find(
      (item) => item.point.address === address,
    );
    if (change === undefined)
      throw new Error(`Missing update operation at ${address}`);
    return change;
  };
  const initial = changeAt(fixture.byte_store),
    set = changeAt(fixture.bit_set),
    clear = changeAt(fixture.bit_clear);
  const readPoint = sample.report.points.find(
    (point) => point.address === fixture.reload,
  );
  const entry = sample.report.points.find(
    (point) => point.address === fixture.root,
  );
  const rule = sample.report.conditional_rules.find(
    (item) =>
      item.branch.address === fixture.branch && item.admission === "followed",
  );
  if (readPoint === undefined || entry === undefined || rule === undefined)
    throw new Error("Missing independent update condition or entry");
  const readRef = `${readPoint.analysis_ref}/data_reads/0`;
  expect(rule).toMatchObject({
    outcome: "branch-taken",
    condition: {
      flag: "z",
      value: true,
      outcome_basis: "source-condition",
      predicate: {
        kind: "comparison",
        width_bits: 8,
        operator: "eq",
        operand: {
          origin: "immediate",
          known_mask: 255,
          value: fixture.threshold,
        },
      },
    },
  });
  expect(rule.condition.subjects).toContainEqual(
    expect.objectContaining({
      kind: "state-variable",
      space: "snes-wram",
      address: fixture.flags,
      access_ref: readRef,
      at_point_id: readPoint.id,
      relation: "actual-read",
      role: "lhs",
      byte_position: 0,
      mask: null,
    }),
  );
  const steps = [initial, set, clear];
  const writers = steps.map((change) => change.writes[0]!.source_ref);
  const reads = [
    set.operand_reads![0]!.read_ref,
    clear.operand_reads![0]!.read_ref,
    readRef,
  ];
  for (const [index, writeRef] of writers.entries()) {
    expect(sample.report.memory_flows).toContainEqual(
      expect.objectContaining({
        write_ref: writeRef,
        read_ref: reads[index],
        write_point_id: steps[index]!.point.id,
        space: "snes-wram",
        address: fixture.flags,
        qualification: "local-path-last-writer",
      }),
    );
    expect(sample.report.mechanic_graph.links).toContainEqual(
      expect.objectContaining({
        from: `memory-write:${writeRef}`,
        to: `memory-read:${reads[index]}`,
        kind: "reaching-write",
        relation: "local-path-last-writer",
      }),
    );
  }
  expect(sample.report.mechanic_graph.links).toContainEqual(
    expect.objectContaining({
      from: `memory-read:${readRef}`,
      to: `condition:${rule.edge_ref}`,
      kind: "read-condition",
      relation: "actual-read",
      role: "lhs",
      byte_position: 0,
    }),
  );
  const refs = [
    ...writers,
    ...reads,
    rule.edge_ref,
    ...rule.condition.producer_refs,
    ...rule.condition.predicate_refs,
    ...steps.flatMap((change) => change.source_refs),
  ];
  assertReferences(sample.source, refs);
  const nodes = [
    ...steps.map((change) => `effect:${change.point.id}`),
    ...writers.map((ref) => `memory-write:${ref}`),
    ...reads.map((ref) => `memory-read:${ref}`),
    `condition:${rule.edge_ref}`,
  ];
  return { fixture, initial, set, clear, readPoint, entry, rule, refs, nodes };
}

type UpdatePath = ReturnType<typeof independentUpdatePath>;

function callerUpdateGame(path: UpdatePath): GameplayGameInput {
  return {
    id: "independent-update-rule",
    title: "Caller-described independent update path",
    entry_point_ids: [path.entry.id],
    controls: [],
    variables: [
      {
        id: "updated-state",
        space: "snes-wram",
        address: path.fixture.flags,
        label: "FlagState",
        description: "Caller describes this updated byte",
        at_point_ids: [
          path.initial.point.id,
          path.set.point.id,
          path.clear.point.id,
          path.readPoint.id,
        ],
      },
    ],
    outcomes: [
      {
        id: "update-win",
        edge_ref: path.rule.edge_ref,
        kind: "win",
        description: "Caller proposes victory at this update condition",
      },
      {
        id: "update-advance",
        edge_ref: path.rule.edge_ref,
        kind: "progression",
        description:
          "Caller also proposes progression at this update condition",
      },
    ],
    objective: null,
  };
}

function assertUpdateSlice(
  sample: Sample,
  path: UpdatePath,
  projected: Awaited<ReturnType<typeof project>> = sample,
  caller = false,
) {
  const draft = projected.report.game_drafts.find(
    (item) => item.game_id === (caller ? "independent-update-rule" : null),
  );
  if (draft === undefined) throw new Error("Missing state-update draft");
  const { summary, statement } = stateUpdateChainStatement(
    draft,
    path.rule.edge_ref,
  );
  expect(summary.qualification).toBe("local-path-last-writer");
  expect(statement.text).toContain("本次局部发现路径");
  assertRuleTransitionValues(sample, path, draft, caller);
  expect(statement).toMatchObject({
    topic: "mechanic",
    basis: caller ? "caller-interpretation" : "static-derivation",
    verification: caller ? "unverified-meaning" : "machine-evidence",
  });
  expect(statement.source_refs).toEqual(expect.arrayContaining(path.refs));
  expect(statement.mechanic_node_ids).toEqual(
    expect.arrayContaining(path.nodes),
  );
  expect(
    statement.mechanic_node_ids.filter((id) => id.startsWith("effect:")).sort(),
  ).toEqual(
    [path.initial, path.set, path.clear]
      .map((change) => `effect:${change.point.id}`)
      .sort(),
  );
  expect(
    statement.mechanic_node_ids.some((id) => id.startsWith("input:")),
  ).toBe(false);
  for (const id of statement.mechanic_node_ids) {
    const node = projected.report.mechanic_graph.nodes.find(
      (item) => item.id === id,
    );
    expect(node, id).toBeDefined();
    if (node?.point_id !== null)
      expect(draft.scope_point_ids).toContain(node?.point_id);
  }
  for (const text of ["$0F", "$8F", "$8B", "等于 139"])
    expect(statement.text).toContain(text);
  expect(statement.text).toContain("包含 2 次更新（按分析点去重）");
  expect(statement.text).toContain("寄存器、进位等其他运算输入未在此展开");
  expect(statement.text).not.toContain("标准手柄");
  expect(statement.annotation_ids).not.toContain("activate");
  expect(statement.annotation_ids).not.toContain("state");
  if (caller) {
    expect(draft).toMatchObject({
      identity: "caller-defined",
      interpretation_origin: "caller",
      meaning_verification: "unverified",
    });
    expect(statement.annotation_ids).toEqual(
      expect.arrayContaining(["updated-state", "update-win", "update-advance"]),
    );
    for (const text of ["FlagState", "候选胜利", "候选进程推进"])
      expect(statement.text).toContain(text);
  } else {
    expect(statement.annotation_ids).toEqual([]);
    expect(statement.text).not.toContain("候选胜利");
    expect(projected.report.game_drafts).toHaveLength(1);
  }
  expect(projected.report.coverage.whole_game_rules_complete).toBe(false);
  assertReferences(sample.source, statement.source_refs);
}

function assertRuleTransitionValues(
  sample: Sample,
  path: UpdatePath,
  draft: CartridgeGameplayReport["game_drafts"][number],
  caller: boolean,
) {
  const summaries = draft.rule_summaries.filter(
    (summary) =>
      summary.relation === "state-update-chain" &&
      summary.condition_ref === path.rule.edge_ref,
  );
  expect(summaries).toHaveLength(1);
  const summary = summaries[0]!;
  for (const [change, description] of [
    [path.initial, "写入 WRAM[$912] ← $0F"],
    [path.set, "实际操作前值 $0F → 写入值 $8F"],
    [path.clear, "实际操作前值 $8F → 写入值 $8B"],
  ] as const) {
    const machine = summary.state_changes.filter(
      (part) =>
        part.basis === "static-derivation" &&
        part.mechanic_node_ids.includes(`effect:${change.point.id}`),
    );
    expect(machine).toHaveLength(1);
    expect(machine[0]!).toMatchObject({
      verification: "machine-evidence",
      annotation_ids: [],
    });
    expect(machine[0]!.text).toContain(description);
    expect(machine[0]!.text).not.toMatch(/FlagState|候选胜利|候选进程推进/u);
    expect(machine[0]!.source_refs).toEqual(
      expect.arrayContaining(change.source_refs),
    );
    assertReferences(sample.source, machine[0]!.source_refs);
    const meanings = summary.state_changes.filter(
      (part) =>
        part.basis === "caller-interpretation" &&
        part.mechanic_node_ids.includes(`effect:${change.point.id}`),
    );
    if (caller) {
      expect(meanings.length).toBeGreaterThan(0);
      for (const meaning of meanings) {
        expect(meaning.verification).toBe("unverified-meaning");
        expect(meaning.annotation_ids).toContain("updated-state");
        expect(meaning.text).toContain("FlagState");
        assertReferences(sample.source, meaning.source_refs);
      }
    } else expect(meanings).toEqual([]);
  }
}

function callerGame(sample: Sample): GameplayGameInput {
  return {
    id: "local-sfc-rule",
    title: "Caller-described local SFC rule",
    entry_point_ids: [`snes-state:${sample.input.index}`],
    controls: [
      {
        id: "activate",
        access_ref: sample.input_ref,
        mask: 128,
        button: "Action",
        description: "Caller proposes this sampled bit as an action",
      },
    ],
    variables: [
      {
        id: "state",
        space: "snes-wram",
        address: 0x900,
        label: "ActionState",
        description: "Caller describes this local state",
        at_point_ids: [
          `snes-state:${sample.latest.index}`,
          `snes-state:${sample.read.index}`,
        ],
      },
    ],
    outcomes: [
      {
        id: "finish",
        edge_ref: sample.rule.edge_ref,
        kind: "win",
        description: "Caller proposes victory at this condition",
      },
      {
        id: "advance",
        edge_ref: sample.rule.edge_ref,
        kind: "progression",
        description: "Caller also proposes progression here",
      },
    ],
    objective: null,
  };
}

function assertCallerChain(
  sample: Sample,
  described: Awaited<ReturnType<typeof project>>,
) {
  expect(described.report.game_drafts[0]?.unresolved_questions).not.toContain(
    "已证明输入写入状态，但尚未保留该来源被后续判断使用的实际读写链。",
  );
  const chain = described.report.game_drafts[0]?.statements.find(
    (item) =>
      item.topic === "mechanic" &&
      item.mechanic_node_ids.includes(`memory-read:${sample.read_ref}`) &&
      item.mechanic_node_ids.includes(`condition:${sample.rule.edge_ref}`),
  );
  expect(chain).toMatchObject({
    basis: "caller-interpretation",
    verification: "unverified-meaning",
  });
  expect(chain?.text.startsWith("输入状态传递链（本次局部发现路径）")).toBe(
    true,
  );
  for (const text of ["Action", "ActionState", "候选胜利", "候选进程推进"])
    expect(chain?.text).toContain(text);
  expect(chain?.annotation_ids).toEqual(
    expect.arrayContaining(["activate", "state", "finish", "advance"]),
  );
  expect(chain?.source_refs).toEqual(
    expect.arrayContaining([
      sample.input_ref,
      sample.write_ref,
      sample.read_ref,
      sample.rule.edge_ref,
    ]),
  );
  expect(
    described.report.input_candidates.every(
      (item) => item.button_mapping === null,
    ),
  ).toBe(true);
  expect(described.report.game_drafts[0]?.interpretation_origin).toBe(
    "caller-and-hardware-layout-hypothesis",
  );
  for (const statement of described.report.game_drafts[0]?.statements.filter(
    (item) => item.basis === "hardware-layout-hypothesis",
  ) ?? []) {
    expect(statement.verification).toBe("unverified-meaning");
    expect(statement.source_refs).toContain(sample.input_ref);
    expect(statement.mechanic_node_ids).toContain(`input:${sample.input_ref}`);
    assertReferences(sample.source, statement.source_refs);
  }
  const additional = new Set(
    sample.report.state_changes
      .filter(
        (change) =>
          sample.state_change_fixture !== null &&
          change.point.address >= sample.state_change_fixture.root &&
          change.point.address <
            sample.state_change_fixture.root +
              sample.state_change_fixture.program.length,
      )
      .map((change) => `effect:${change.point.id}`),
  );
  expect(additional.size).toBeGreaterThan(0);
  const draft = described.report.game_drafts[0];
  for (const change of described.report.state_changes)
    if (additional.has(`effect:${change.point.id}`))
      expect(draft?.scope_point_ids).not.toContain(change.point.id);
  expect(
    draft?.statements.every((statement) =>
      statement.mechanic_node_ids.every((id) => !additional.has(id)),
    ),
  ).toBe(true);
  if (chain !== undefined) assertReferences(sample.source, chain.source_refs);
}

function assertOverwrite(sample: Sample) {
  assertLocalFlow(sample);
  assertLayoutHypothesis(sample, false);
  expect(sample.write.index).toBe(2);
  expect(sample.graph.ram_writes.slice(1).map((item) => item.value)).toEqual([
    1, 1,
  ]);
  expect(sample.read.data_reads[0]).toMatchObject({
    source: "ram",
    ram_offset: 0x900,
    value: 1,
    write_index: 1,
  });
  expect(sample.report.input_state_links).not.toContainEqual(
    expect.objectContaining({ write_ref: sample.write_ref }),
  );
  expect(sample.report.input_state_links).toContainEqual(
    expect.objectContaining({
      input_ref: sample.input_ref,
      write_ref: "/discovery/ram_writes/0",
      relation: "local-masked-copy",
      mask: 1,
    }),
  );
  expect(sample.rule.condition.subjects).toContainEqual(
    expect.objectContaining({
      kind: "state-variable",
      space: "snes-wram",
      address: 0x900,
      access_ref: sample.read_ref,
      at_point_id: `snes-state:${sample.read.index}`,
      relation: "actual-read",
      role: "lhs",
      byte_position: 0,
      mask: null,
    }),
  );
  expect(
    sample.rule.condition.subjects.some(
      (subject) => subject.kind === "input-read",
    ),
  ).toBe(false);
  expect(sample.rule.effects).toEqual([]);
  const conditionId = `condition:${sample.rule.edge_ref}`;
  const condition = sample.report.mechanic_graph.nodes.find(
    (node) => node.id === conditionId,
  );
  expect(condition).toMatchObject({
    kind: "condition",
    point_id: sample.rule.branch.id,
  });
  expect(condition?.source_refs).toEqual(
    expect.arrayContaining([
      sample.rule.edge_ref,
      ...sample.rule.condition.producer_refs,
      ...sample.rule.condition.predicate_refs,
    ]),
  );
  if (condition !== undefined)
    assertReferences(sample.source, condition.source_refs);
  expect(sample.report.mechanic_graph.links).toContainEqual(
    expect.objectContaining({
      from: `input:${sample.input_ref}`,
      to: "memory-write:/discovery/ram_writes/0",
      kind: "input-state-write",
      relation: "local-masked-copy",
      mask: 1,
    }),
  );
  expect(sample.report.mechanic_graph.links).toContainEqual(
    expect.objectContaining({
      from: `memory-read:${sample.read_ref}`,
      to: conditionId,
      kind: "read-condition",
      relation: "actual-read",
      role: "lhs",
      byte_position: 0,
      mask: null,
    }),
  );
  const chain = chainFor(sample);
  expect(chain.text.startsWith("状态传递链（本次局部发现路径）")).toBe(true);
  expect(chain.text).toContain("等于 1");
  expect(chain.source_refs).toEqual(
    expect.arrayContaining([
      sample.write_ref,
      sample.read_ref,
      sample.rule.edge_ref,
      `/discovery/states/${sample.comparison.index}/instruction`,
    ]),
  );
  expect(chain.mechanic_node_ids).toEqual(
    expect.arrayContaining([
      `memory-write:${sample.write_ref}`,
      `memory-read:${sample.read_ref}`,
      conditionId,
    ]),
  );
  expect(chain.mechanic_node_ids).not.toContain(`input:${sample.input_ref}`);
  expect(chain.mechanic_node_ids).not.toContain(
    "memory-write:/discovery/ram_writes/0",
  );
  expect(
    sample.report.game_drafts
      .flatMap((draft) => draft.statements)
      .some((statement) => statement.text.startsWith("输入状态传递链")),
  ).toBe(false);
}

function assertScopedCoverage(
  sample: Sample,
  described: Awaited<ReturnType<typeof project>>,
) {
  const fixture = sample.state_change_fixture;
  if (fixture === null) throw new Error("Missing scoped-boundary fixture");
  const jump = sample.graph.states.find(
    (state) =>
      state.address === fixture.main_unresolved_jump &&
      state.status === "decoded",
  );
  if (jump?.status !== "decoded") throw new Error("Missing main-scope JMP");
  expect(jump.instruction.mnemonic).toBe("JMP");
  const point = `snes-state:${jump.index}`;
  const pointer = sample.graph.indirect_pointers.find(
    (item) => item.state_index === jump.index,
  );
  expect(pointer?.target_address).toBeNull();
  expect(pointer?.source_bytes.map((byte) => byte.value)).toEqual([null, null]);
  expect(pointer?.reason).not.toBeNull();
  expect(sample.graph.frontiers.length).toBeGreaterThan(0);
  const frontiers = sample.graph.frontiers.map((frontier, index) => {
    expect(frontier.state_index).toBe(jump.index);
    return `/discovery/frontiers/${index}`;
  });
  expect(sample.report.coverage.frontier_refs).toEqual(frontiers);
  expect(sample.report.coverage.pending_refs).toEqual([]);
  const unresolved = sample.report.dispatch_candidates.filter(
    (candidate) =>
      candidate.point_id === point && candidate.admission === "unresolved",
  );
  expect(unresolved).toHaveLength(1);
  const main = described.report.game_drafts.find(
    (draft) => draft.game_id === "local-sfc-rule",
  );
  const independent = described.report.game_drafts.find(
    (draft) => draft.game_id === "independent-update-rule",
  );
  if (main === undefined || independent === undefined)
    throw new Error("Missing independently scoped caller games");
  expect(main.scope_point_ids).toContain(point);
  expect(independent.scope_point_ids).not.toContain(point);
  expect(main.coverage).toEqual({
    source_status: "derived",
    frontier_refs: frontiers,
    pending_refs: [],
    unresolved_transfer_refs: unresolved.map(
      (candidate) => candidate.source_ref,
    ),
    unassigned_frontier_refs: [],
    unassigned_pending_refs: [],
  });
  expect(independent.coverage).toEqual({
    source_status: "derived",
    frontier_refs: [],
    pending_refs: [],
    unresolved_transfer_refs: [],
    unassigned_frontier_refs: [],
    unassigned_pending_refs: [],
  });
  expect(
    main.unresolved_questions.some((question) =>
      question.includes("未解析转移"),
    ),
  ).toBe(true);
  expect(
    independent.unresolved_questions.some(
      (question) =>
        question.includes("项停止或边界记录") ||
        question.includes("未解析转移") ||
        question.includes("归属未确定"),
    ),
  ).toBe(false);
  for (const topic of ["objective", "controls"])
    expect(
      independent.sections.find((section) => section.topic === topic)
        ?.statement_indices,
    ).toEqual([]);
  for (const topic of ["state", "mechanic", "progression", "win-loss"])
    expect(
      independent.sections.find((section) => section.topic === topic)
        ?.statement_indices.length,
    ).toBeGreaterThan(0);
  expect(
    independent.statements.some(
      (statement) => statement.basis === "hardware-layout-hypothesis",
    ),
  ).toBe(false);
  expect(independent.unresolved_questions).toContain(
    "本范围尚未保留输入读取证据，需要核查相关入口与路径。",
  );
  expect(independent.whole_game_rules_complete).toBe(false);
}

function assertPhysicalStateSummaries(
  sample: Sample,
  report: CartridgeGameplayReport,
) {
  for (const draft of report.game_drafts) {
    const scope = new Set(draft.scope_point_ids);
    for (const summary of draft.state_summaries) {
      expect(summary.semantic_role).toBeNull();
      for (const [kind, refs] of [
        ["read", summary.read_refs],
        ["write", summary.write_refs],
      ] as const) {
        const expected = report.memory_accesses.filter(
          (access) =>
            scope.has(access.point_id) &&
            access.purpose === "data" &&
            access.kind === kind &&
            access.space === summary.space &&
            access.address === summary.address,
        );
        expect([...refs].sort()).toEqual(
          expected.map((access) => access.source_ref).sort(),
        );
        assertReferences(sample.source, refs);
      }
      for (const use of summary.condition_uses) {
        const condition = report.conditional_rules.find(
          (rule) => rule.edge_ref === use.condition_ref,
        )!;
        expect(condition.admission).toBe("followed");
        expect(scope.has(condition.branch.id)).toBe(true);
        expect(scope.has(use.at_point_id)).toBe(true);
        assertReferences(sample.source, use.source_refs);
      }
      for (const related of summary.related_rules)
        expect(draft.rule_summaries[related.rule_summary_index]).toBeDefined();
      expect(summary.statement_indices.length).toBeGreaterThan(0);
      for (const index of summary.statement_indices) {
        const statement = draft.statements[index]!;
        expect(statement).toMatchObject({
          topic: "state",
          basis: "static-derivation",
          verification: "machine-evidence",
          annotation_ids: [],
        });
        expect(statement.text).not.toMatch(/ActionState|FlagState/u);
        assertReferences(sample.source, statement.source_refs);
      }
    }
  }
}

function assertStateSummaryMeanings(
  sample: Sample,
  report: CartridgeGameplayReport,
  games: GameplayGameInput[],
) {
  for (const game of games) {
    const draft = report.game_drafts.find(
      (draft) => draft.game_id === game.id,
    )!;
    for (const variable of game.variables) {
      const summary = draft.state_summaries.find(
        (summary) =>
          summary.space === variable.space &&
          summary.address === variable.address,
      )!;
      expect(summary.meanings).toContainEqual({
        annotation_id: variable.id,
        at_point_ids: variable.at_point_ids,
        statement_index: expect.any(Number),
      });
      const meaning = summary.meanings.find(
        (meaning) => meaning.annotation_id === variable.id,
      )!;
      const statement = draft.statements[meaning.statement_index]!;
      expect(statement).toMatchObject({
        basis: "caller-interpretation",
        verification: "unverified-meaning",
        annotation_ids: [variable.id],
      });
      expect(statement.text).toContain(variable.label);
      assertReferences(sample.source, statement.source_refs);
      const related = summary.related_rules.map(
        (related) => draft.rule_summaries[related.rule_summary_index]!,
      );
      expect(
        related
          .flatMap((rule) => rule.candidate_results)
          .flatMap((part) => part.annotation_ids),
      ).toEqual(
        expect.arrayContaining(game.outcomes.map((outcome) => outcome.id)),
      );
      for (const other of games.filter((other) => other.id !== game.id)) {
        for (const foreign of other.variables)
          expect(
            summary.meanings.map((meaning) => meaning.annotation_id),
          ).not.toContain(foreign.id);
        for (const foreign of other.outcomes)
          expect(
            related
              .flatMap((rule) => rule.candidate_results)
              .flatMap((part) => part.annotation_ids),
          ).not.toContain(foreign.id);
      }
    }
  }
}

function assertStateSummaries(
  sample: Sample,
  report = sample.report,
  games?: GameplayGameInput[],
) {
  assertPhysicalStateSummaries(sample, report);
  const draft = report.game_drafts.find(
      (draft) =>
        draft.game_id === (games === undefined ? null : "local-sfc-rule"),
    )!,
    main = draft.state_summaries.find(
      (summary) => summary.space === "snes-wram" && summary.address === 0x900,
    )!;
  expect(main.write_refs).toContain(sample.write_ref);
  expect(main.read_refs).toContain(sample.read_ref);
  expect(main.condition_uses).toContainEqual(
    expect.objectContaining({
      condition_ref: sample.rule.edge_ref,
      at_point_id: `snes-state:${sample.read.index}`,
      access_ref: sample.read_ref,
      relation: "actual-read",
      role: "lhs",
    }),
  );
  if (games === undefined) expect(main.meanings).toEqual([]);
  else assertStateSummaryMeanings(sample, report, games);
  const fixture = sample.state_change_fixture;
  if (fixture === null) return;
  const independent = report.game_drafts.find(
      (draft) =>
        draft.game_id ===
        (games === undefined ? null : "independent-update-rule"),
    )!,
    flags = independent.state_summaries.find(
      (summary) =>
        summary.space === "snes-wram" && summary.address === fixture.flags,
    )!,
    updates = report.state_changes.filter((change) =>
      [fixture.byte_store, fixture.bit_set, fixture.bit_clear].some(
        (address) => address === change.point.address,
      ),
    );
  expect(flags.operation_point_ids).toEqual(
    expect.arrayContaining(updates.map((change) => change.point.id)),
  );
  expect(flags.condition_uses.map((use) => use.condition_ref)).toContain(
    independentUpdatePath(sample).rule.edge_ref,
  );
  for (const [address, position] of [
    [fixture.word_low, "低字节"],
    [fixture.word_high, "高字节"],
  ] as const) {
    const summary = independent.state_summaries.find(
      (summary) => summary.space === "snes-wram" && summary.address === address,
    )!;
    const text = summary.statement_indices
      .map((index) => independent.statements[index]!.text)
      .join(" ");
    expect(text).toContain("16 位");
    expect(text).toContain(position);
  }
  const cleared = independent.state_summaries.find(
    (summary) =>
      summary.space === "snes-wram" && summary.address === fixture.cleared,
  )!;
  expect(cleared.semantic_role).toBeNull();
  expect(cleared.meanings).toEqual([]);
  expect(cleared.condition_uses).toEqual([]);
}

cliTest(
  "explains local SFC input/write/read conditions through CLI/default SDK without borrowing a same-value writer or button name",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory("rea-gameplay-snes-chain-");
    const client = await connectTestMcp("cartridge-gameplay-snes-chain");
    const sample = await discoverAndProject({
      cli,
      client,
      workspace,
      kind: "flow-button",
    });
    assertInputChain(sample);
    assertStateSummaries(sample);
    assertIndependentStateChanges(sample);
    const updatePath = independentUpdatePath(sample);
    assertUpdateSlice(sample, updatePath);
    const games = [callerGame(sample), callerUpdateGame(updatePath)],
      described = await project({
        cli,
        client,
        workspace,
        parent: sample.parent,
        name: "caller-local-sfc-rule",
        games,
      });
    assertCallerChain(sample, described);
    assertUpdateSlice(sample, updatePath, described, true);
    assertScopedCoverage(sample, described);
    assertStateSummaries(sample, described.report, games);
    const overwritten = await discoverAndProject({
      cli,
      client,
      workspace,
      kind: "flow-constant-overwrite",
    });
    assertOverwrite(overwritten);
    assertStateSummaries(overwritten);
  },
);
