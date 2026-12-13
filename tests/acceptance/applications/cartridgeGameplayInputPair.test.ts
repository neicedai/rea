import type { Client } from "@modelcontextprotocol/client";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";

import { parseEvidence, type Evidence } from "../../../src/domain/evidence.js";
import { cartridgeGameplayReportSchema } from "../../../src/domain/gameplay/cartridgeGameplay.js";
import type { GameplayGameInput } from "../../../src/domain/gameplay/gameplayExplanation.js";
import { nesGameplayInputPairFixtureBytes } from "../../../src/domain/gameplay/nesGameplayInputPair.fixture.js";
import { nesCodeTraceReportSchema } from "../../../src/domain/nesCodeTrace.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { assertGameplayDraftSections } from "../../support/cartridgeGameplayDraftAssertions.js";
import { cliTest, type TestCli } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
  invokeMcpEvidence,
} from "../../support/cliMcpDelivery.js";

function assertReferences(source: unknown, refs: readonly string[]) {
  for (const ref of refs) {
    const value = ref
      .split("/")
      .slice(1)
      .reduce<unknown>((current, part) => {
        const key = part.replace(/~1/gu, "/").replace(/~0/gu, "~");
        return current !== null &&
          typeof current === "object" &&
          Object.hasOwn(current, key)
          ? (current as Record<string, unknown>)[key]
          : undefined;
      }, source);
    expect(value, ref).not.toBeUndefined();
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
  const original = JSON.stringify(parent);
  const path = join(workspace, `${name}.json`);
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
  expect(JSON.stringify(parent)).toBe(original);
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
  expect(evidence.confidence).toBe(games?.length ? "inferred" : "derived");
  expect(report.coverage.whole_game_rules_complete).toBe(false);
  return { evidence, wire, report };
}

async function traceAndProject(options: {
  cli: TestCli;
  client: Client;
  workspace: string;
}) {
  const { cli, client, workspace } = options;
  const fixture = nesGameplayInputPairFixtureBytes("public");
  const path = join(workspace, "input-pair.nes");
  await writeFile(path, fixture.bytes);
  const request = { ...fixture.request, path };
  const { contract } = await createToolDelivery(client, cli, workspace);
  const wire = contract("trace_nes_code");
  expect(wire.input(request)).toBe(true);
  const run = await cli.run({
    arguments: ["trace-nes-code", JSON.stringify(request), "--json"],
  });
  expect(run.exitCode, run.stderr).toBe(0);
  expect(wire.output(run.json)).toBe(true);
  const parent = parseEvidence(run.json);
  const source = nesCodeTraceReportSchema.parse(parent.normalized_result);
  const trace = source.code_trace;
  if (trace.status !== "derived") throw new Error(trace.reason);
  const result = await project({
    cli,
    client,
    workspace,
    parent,
    name: "input-pair",
  });
  assert.deepEqual(
    await invokeMcpEvidence(client, "trace_nes_code", request),
    parent,
  );
  const at = (address: number) => {
    const instruction = trace.instructions.find(
      (item) => item.address === address,
    );
    if (instruction === undefined)
      throw new Error(`Missing committed instruction ${address}`);
    return instruction;
  };
  const rule = (address: number) => {
    const found = result.report.conditional_rules.find(
      (item) =>
        item.branch.address === address && item.admission === "followed",
    );
    if (found === undefined)
      throw new Error(`Missing followed condition ${address}`);
    return found;
  };
  expect(trace.instructions.length).toBeLessThan(128);
  expect(trace.stop.reason).toBe("unsupported-opcode");
  expect(trace.branch_choices_used).toBe(0);
  return {
    ...result,
    parent,
    source,
    trace,
    fixture,
    path,
    at,
    earlier: at(fixture.addresses.earlier_input),
    later: at(fixture.addresses.later_input),
    resultRead: at(fixture.addresses.result_read),
    increment: at(fixture.addresses.increment),
    thresholdRead: at(fixture.addresses.threshold_read),
    guard: rule(fixture.addresses.input_branch),
    threshold: rule(fixture.addresses.threshold_branch),
  };
}

type Sample = Awaited<ReturnType<typeof traceAndProject>>;
const inputRef = (index: number) =>
  `/code_trace/instructions/${index}/data_reads/0`;
const writeRef = (index: number) =>
  `/code_trace/instructions/${index}/writes/0`;

function assertInputSamples(sample: Sample) {
  const { earlier, later, report } = sample;
  expect(earlier.index).toBeLessThan(later.index);
  expect(earlier.data_reads[0]).toMatchObject({
    address: 0x4016,
    value: null,
    known_bits: { mask: 1, value: 0 },
    mapper_origins: [
      {
        kind: "standard-controller",
        port: 1,
        strobe: false,
        serial_reports: [
          {
            position: 0,
            buttons: 0,
            origin: { kind: "initial-report", port: 1 },
          },
        ],
      },
    ],
  });
  expect(later.data_reads[0]).toMatchObject({
    address: 0x4016,
    value: null,
    known_bits: { mask: 1, value: 1 },
    mapper_origins: [
      {
        kind: "standard-controller",
        port: 1,
        strobe: true,
        live: { value: 1, origin: { kind: "initial-buttons", port: 1 } },
      },
    ],
  });
  for (const instruction of [earlier, later]) {
    const binding = report.input_candidates.find(
      (candidate) => candidate.access_ref === inputRef(instruction.index),
    )?.button_mapping;
    expect(binding).toMatchObject({
      model: "standard-controllers",
      port: 1,
      button: "A",
      mask: 1,
      qualification: "conditional-trace-sample",
    });
    assertReferences(sample.source, binding?.source_refs ?? []);
  }
}

function assertPairFunctions(sample: Sample) {
  const expected = new Map([
    ["press", { table: 2, value: 1 }],
    ["release", { table: 4, value: 0 }],
    ["both", { table: 8, value: 0 }],
    ["changed", { table: 6, value: 1 }],
    ["port-mismatch", { table: 2, value: 1 }],
  ]);
  for (const profile of sample.fixture.profiles) {
    const result = sample.at(profile.write_address),
      target = writeRef(result.index),
      links = sample.report.input_pair_links.filter(
        (link) => link.write_ref === target,
      ),
      fact = expected.get(profile.kind);
    if (profile.kind === "overwrite-current") {
      expect(links).toEqual([]);
      expect(result.writes).toMatchObject([
        { address: profile.result_address, value: 1 },
      ]);
      continue;
    }
    if (fact === undefined)
      throw new Error(`Missing function oracle ${profile.kind}`);
    expect(result.writes).toMatchObject([
      { address: profile.result_address, value: fact.value },
    ]);
    expect(links).toHaveLength(1);
    const earlier = sample.at(profile.earlier_input_address),
      later = sample.at(profile.later_input_address),
      link = links[0]!;
    expect(link).toMatchObject({
      earlier_input_ref: inputRef(earlier.index),
      earlier_input_point_id: `nes-trace:${earlier.index}`,
      earlier_source_bit: 0,
      later_input_ref: inputRef(later.index),
      later_input_point_id: `nes-trace:${later.index}`,
      later_source_bit: 0,
      write_ref: target,
      write_point_id: `nes-trace:${result.index}`,
      space: "nes-ram",
      address: profile.result_address,
      target_bit: 0,
      truth_table: fact.table,
      relation: "conditional-trace-bit-function",
    });
    expect(link.source_refs).toEqual(
      expect.arrayContaining([
        inputRef(earlier.index),
        inputRef(later.index),
        target,
      ]),
    );
    assertReferences(sample.source, link.source_refs);
    for (const [operand, instruction] of [
      ["earlier", earlier],
      ["later", later],
    ] as const)
      expect(sample.report.mechanic_graph.links).toContainEqual(
        expect.objectContaining({
          from: `input:${inputRef(instruction.index)}`,
          to: `memory-write:${target}`,
          kind: "input-pair-write",
          relation: "conditional-trace-bit-function",
          mask: 1,
          bit_mapping: { source_bit: 0, target_bit: 0 },
          input_pair: { operand, truth_table: fact.table },
        }),
      );
    const effect = sample.report.state_changes.find(
      (change) => change.point.id === `nes-trace:${result.index}`,
    );
    expect(effect?.write_facts).toContainEqual({
      write_ref: target,
      byte_position: 0,
      phase: "store",
      certainty: "definite",
    });
  }
}

function assertOverwrite(sample: Sample) {
  const address = sample.fixture.addresses.overwrite;
  if (address === null) throw new Error("Missing same-value overwrite");
  const original = sample.at(sample.fixture.addresses.later_store),
    replacement = sample.at(address),
    profile = sample.fixture.profiles.find(
      (profile) => profile.kind === "overwrite-current",
    );
  if (profile === undefined) throw new Error("Missing overwritten formula");
  expect(original.writes).toMatchObject([{ address: 0x21, value: 1 }]);
  expect(replacement.writes).toMatchObject([{ address: 0x21, value: 1 }]);
  const read = sample.at(profile.formula_address);
  expect(read.data_reads[0]?.ram_origins).toMatchObject([
    { instruction_index: replacement.index, write_index: 0 },
  ]);
  expect(sample.report.memory_flows).toContainEqual(
    expect.objectContaining({
      write_ref: writeRef(replacement.index),
      read_ref: inputRef(read.index),
      qualification: "conditional-trace-last-writer",
    }),
  );
  expect(
    sample.report.input_pair_links.some(
      (link) =>
        link.write_ref === writeRef(sample.at(profile.write_address).index),
    ),
  ).toBe(false);
}

function assertQualifiedDescriptions(sample: Sample) {
  const descriptions = new Map([
    ["press", "按下变化候选"],
    ["release", "松开变化候选"],
    ["both", "两次读取样本均为按下态"],
    ["changed", "两次读取样本的按下态不同"],
  ]);
  for (const profile of sample.fixture.profiles) {
    const target = writeRef(sample.at(profile.write_address).index),
      statement = sample.report.game_drafts[0]?.statements.find(
        (statement) =>
          statement.topic === "controls" &&
          statement.text.startsWith("输入采样比较：") &&
          statement.mechanic_node_ids.includes(`memory-write:${target}`),
      );
    if (profile.kind === "overwrite-current") {
      expect(statement).toBeUndefined();
      continue;
    }
    expect(statement).toMatchObject({
      basis: "static-derivation",
      verification: "machine-evidence",
    });
    expect(statement?.text).toContain("本次写入的位 0 为 1 的条件");
    expect(statement?.text).toContain(
      "不证明两次独立硬件采样、帧边界、真实按下或两次读取之间持续按住",
    );
    expect(
      statement?.mechanic_node_ids
        .filter((id) => id.startsWith("input:"))
        .toSorted(),
    ).toEqual(
      [
        `input:${inputRef(sample.at(profile.earlier_input_address).index)}`,
        `input:${inputRef(sample.at(profile.later_input_address).index)}`,
      ].toSorted(),
    );
    if (profile.kind === "port-mismatch") {
      expect(statement?.text).toContain("较早→较晚的原始位取值对为 0→1");
      expect(statement?.text).not.toContain("同一标准手柄按钮");
      expect(statement?.text).not.toContain("按下变化候选");
      const input = sample.report.input_candidates.find(
        (input) =>
          input.access_ref ===
          inputRef(sample.at(profile.later_input_address).index),
      );
      expect(input?.button_mapping).toMatchObject({
        port: 2,
        button: "A",
        mask: 1,
      });
    } else {
      expect(statement?.text).toContain("同一标准手柄按钮按下态为 1 的模型下");
      const description = descriptions.get(profile.kind);
      if (description === undefined)
        throw new Error(`Missing qualified description ${profile.kind}`);
      expect(statement?.text).toContain(description);
    }
    if (statement !== undefined)
      assertReferences(sample.source, statement.source_refs);
  }
}

function callerGame(sample: Sample): GameplayGameInput {
  const result = sample.at(sample.fixture.addresses.result_write);
  return {
    id: "two-read-action",
    title: "Caller-described input-pair action",
    entry_point_ids: [`nes-trace:${sample.trace.instructions[0]!.index}`],
    controls: [
      {
        id: "earlier-action",
        access_ref: inputRef(sample.earlier.index),
        mask: 1,
        button: "ActionA",
        description: "Caller names the earlier conditional sample",
      },
      {
        id: "later-action",
        access_ref: inputRef(sample.later.index),
        mask: 1,
        button: "ActionA",
        description: "Caller names the later conditional sample",
      },
    ],
    variables: [
      {
        id: "comparison-state",
        space: "nes-ram",
        address: 0x22,
        label: "InputComparison",
        description: "Caller describes this Boolean result",
        at_point_ids: [
          `nes-trace:${result.index}`,
          `nes-trace:${sample.resultRead.index}`,
        ],
      },
      {
        id: "counter",
        space: "nes-ram",
        address: 0x10,
        label: "Counter",
        description: "Caller describes the affected state",
        at_point_ids: [
          `nes-trace:${sample.increment.index}`,
          `nes-trace:${sample.thresholdRead.index}`,
        ],
      },
    ],
    outcomes: [
      {
        id: "finish",
        edge_ref: sample.threshold.edge_ref,
        kind: "win",
        description: "Caller proposes victory at the actual counter condition",
      },
      {
        id: "advance",
        edge_ref: sample.threshold.edge_ref,
        kind: "progression",
        description: "Caller also proposes progression",
      },
    ],
    objective: null,
  };
}

function assertConditionChain(
  sample: Sample,
  result: Awaited<ReturnType<typeof project>> = sample,
  caller = false,
) {
  const sourceWrite = writeRef(
      sample.at(sample.fixture.addresses.result_write).index,
    ),
    sourceRead = inputRef(sample.resultRead.index),
    incrementWrite = `/code_trace/instructions/${sample.increment.index}/writes/1`,
    draft = result.report.game_drafts[0];
  expect(result.report.memory_flows).toContainEqual(
    expect.objectContaining({ write_ref: sourceWrite, read_ref: sourceRead }),
  );
  expect(result.report.memory_flows).toContainEqual(
    expect.objectContaining({
      write_ref: incrementWrite,
      read_ref: inputRef(sample.thresholdRead.index),
    }),
  );
  expect(sample.guard.condition.outcome_basis).toBe("source-condition");
  expect(sample.guard.condition.predicate).toEqual({
    kind: "zero-test",
    width_bits: 8,
    operation_width_bits: 8,
    expression: "masked-value",
    mask: 1,
    equals_zero: false,
  });
  expect(sample.increment.writes.map((write) => write.value)).toEqual([0, 1]);
  expect(sample.threshold.condition.predicate).toEqual({
    kind: "comparison",
    width_bits: 8,
    operator: "eq",
    operand: { origin: "immediate", known_mask: 255, value: 1 },
  });
  expect(
    sample.at(sample.fixture.addresses.outcome_write).writes,
  ).toMatchObject([{ address: 0x11, value: 1 }]);
  const chain = draft?.statements.find(
    (statement) =>
      statement.text.startsWith("输入来源与状态更新链") &&
      statement.source_refs.includes(sample.threshold.edge_ref),
  );
  expect(chain).toMatchObject({
    basis: caller ? "caller-interpretation" : "static-derivation",
    verification: caller ? "unverified-meaning" : "machine-evidence",
  });
  expect(chain?.source_refs).toEqual(
    expect.arrayContaining([
      inputRef(sample.earlier.index),
      inputRef(sample.later.index),
      sourceWrite,
      sourceRead,
      sample.guard.edge_ref,
      sample.threshold.edge_ref,
      `/code_trace/instructions/${sample.increment.index}`,
    ]),
  );
  expect(chain?.mechanic_node_ids).toEqual(
    expect.arrayContaining([
      `input:${inputRef(sample.earlier.index)}`,
      `input:${inputRef(sample.later.index)}`,
      `memory-write:${sourceWrite}`,
      `memory-read:${sourceRead}`,
      `condition:${sample.guard.edge_ref}`,
      `condition:${sample.threshold.edge_ref}`,
      `effect:nes-trace:${sample.increment.index}`,
    ]),
  );
  expect(
    chain?.mechanic_node_ids.filter((id) => id.startsWith("input:")).toSorted(),
  ).toEqual(
    [
      `input:${inputRef(sample.earlier.index)}`,
      `input:${inputRef(sample.later.index)}`,
    ].toSorted(),
  );
  expect(chain?.text).toContain("输入采样比较：");
  expect(chain?.text).toContain("按下变化候选");
  expect(chain?.text).toContain(
    "本次已选条件对较早→较晚原位接受的取值对为 0→1",
  );
  expect(chain?.text).toContain("不证明两次独立硬件采样");
  if (caller) {
    expect(chain?.annotation_ids).toEqual(
      expect.arrayContaining([
        "earlier-action",
        "later-action",
        "comparison-state",
        "counter",
        "finish",
        "advance",
      ]),
    );
    for (const text of [
      "ActionA",
      "InputComparison",
      "Counter",
      "候选胜利",
      "候选进程推进",
    ])
      expect(chain?.text).toContain(text);
  } else expect(chain?.text).not.toContain("候选胜利");
  if (chain !== undefined) assertReferences(sample.source, chain.source_refs);
}

function assertOutputSchema(sample: Sample) {
  const original = sample.report.input_pair_links[0];
  if (original === undefined) throw new Error("Missing input-pair schema case");
  for (const malformed of [
    { ...original, earlier_source_bit: 8 },
    { ...original, later_source_bit: 8 },
    { ...original, target_bit: 8 },
    { ...original, truth_table: 0 },
    { ...original, truth_table: 3 },
    { ...original, truth_table: 15 },
    { ...original, space: "snes-wram" },
    { ...original, relation: "conditional-trace-bit-copy" },
  ])
    expect(
      sample.wire.output({
        ...sample.evidence,
        normalized_result: { ...sample.report, input_pair_links: [malformed] },
      }),
    ).toBe(false);
  const incomplete: Record<string, unknown> = { ...sample.report };
  delete incomplete.input_pair_links;
  expect(
    sample.wire.output({ ...sample.evidence, normalized_result: incomplete }),
  ).toBe(false);
}

cliTest(
  "retains exact two-read input functions and qualified button patterns without borrowing a same-value replacement or another port",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory("rea-gameplay-input-pair-"),
      client = await connectTestMcp("cartridge-gameplay-input-pair"),
      sample = await traceAndProject({ cli, client, workspace });
    assertInputSamples(sample);
    assertPairFunctions(sample);
    assertOverwrite(sample);
    assertQualifiedDescriptions(sample);
    assertConditionChain(sample);
    assertOutputSchema(sample);
    const described = await project({
      cli,
      client,
      workspace,
      parent: sample.parent,
      name: "input-pair-caller",
      games: [callerGame(sample)],
    });
    assertConditionChain(sample, described, true);
    const digest = (bytes: Uint8Array) =>
      createHash("sha256").update(bytes).digest("hex");
    expect(digest(await readFile(sample.path))).toBe(
      digest(sample.fixture.bytes),
    );
  },
);
