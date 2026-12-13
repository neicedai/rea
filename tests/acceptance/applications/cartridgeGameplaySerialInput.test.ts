import type { Client } from "@modelcontextprotocol/client";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";

import { parseEvidence, type Evidence } from "../../../src/domain/evidence.js";
import { cartridgeGameplayReportSchema } from "../../../src/domain/gameplay/cartridgeGameplay.js";
import type { GameplayGameInput } from "../../../src/domain/gameplay/gameplayExplanation.js";
import { nesGameplaySerialInputFixtureBytes } from "../../../src/domain/gameplay/nesGameplaySerialInput.fixture.js";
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
  kind: "packed" | "overwrite";
}) {
  const { cli, client, workspace, kind } = options;
  const fixture = nesGameplaySerialInputFixtureBytes(kind);
  const path = join(workspace, `serial-${kind}.nes`);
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
    name: `serial-${kind}`,
  });
  assert.deepEqual(
    await invokeMcpEvidence(client, "trace_nes_code", request),
    parent,
  );
  const at = (address: number) => {
    const instruction = trace.instructions.findLast(
      (item) => item.address === address,
    );
    if (instruction === undefined)
      throw new Error(`Missing committed instruction ${address}`);
    return instruction;
  };
  const inputs = trace.instructions.filter(
    (item) => item.address === fixture.addresses.input_read,
  );
  const rotations = trace.instructions.filter(
    (item) => item.address === fixture.addresses.rotate,
  );
  const final = at(fixture.addresses.rotate),
    packet = at(fixture.addresses.packet_read);
  const increment = at(fixture.addresses.increment),
    thresholdRead = at(fixture.addresses.threshold_read);
  const rule = (address: number) => {
    const found = result.report.conditional_rules.find(
      (item) =>
        item.branch.address === address && item.admission === "followed",
    );
    if (found === undefined)
      throw new Error(`Missing actual conditional rule ${address}`);
    return found;
  };
  const write_ref = `/code_trace/instructions/${final.index}/writes/1`;
  const read_ref = `/code_trace/instructions/${packet.index}/data_reads/0`;
  const digest = (bytes: Uint8Array) =>
    createHash("sha256").update(bytes).digest("hex");
  expect(digest(await readFile(path))).toBe(digest(fixture.bytes));
  expect(trace.instructions.length).toBeLessThan(128);
  expect(trace.stop.reason).toBe("unsupported-opcode");
  return {
    ...result,
    parent,
    source,
    trace,
    fixture,
    path,
    at,
    inputs,
    rotations,
    final,
    packet,
    increment,
    thresholdRead,
    write_ref,
    read_ref,
    guard: rule(fixture.addresses.input_branch),
    threshold: rule(fixture.addresses.threshold_branch),
    digest,
  };
}

type Sample = Awaited<ReturnType<typeof traceAndProject>>;

function assertPackedEvents(sample: Sample) {
  const { inputs, rotations, final, report, fixture } = sample;
  expect(inputs).toHaveLength(8);
  expect(rotations).toHaveLength(8);
  expect(new Set(inputs.map((input) => input.index)).size).toBe(8);
  for (const [position, input] of inputs.entries()) {
    expect(input.data_reads[0]).toMatchObject({
      address: 0x4016,
      value: null,
      file_offset: null,
      known_bits: { mask: 1, value: (0x69 >>> position) & 1 },
      mapper_origins: [
        {
          kind: "standard-controller",
          port: 1,
          strobe: false,
          serial_reports: [{ position, buttons: 0x69 }],
        },
      ],
    });
    expect(sample.trace.instructions[input.index + 1]).toMatchObject({
      address: fixture.addresses.shift,
      mnemonic: "LSR",
      addressing_mode: "acc",
      cpu_after: { c: ((0x69 >>> position) & 1) !== 0 },
    });
    expect(rotations[position]?.writes.map((write) => write.address)).toEqual([
      0, 0,
    ]);
  }
  expect(final.writes.map((write) => write.value)).toEqual([0xcb, 0x96]);
  const links = report.input_bit_links.filter(
    (link) => link.write_ref === sample.write_ref,
  );
  expect(links).toHaveLength(8);
  for (const [position, input] of inputs.entries()) {
    const input_ref = `/code_trace/instructions/${input.index}/data_reads/0`;
    const link = links.find((candidate) => candidate.input_ref === input_ref);
    expect(link).toMatchObject({
      input_ref,
      input_point_id: `nes-trace:${input.index}`,
      write_ref: sample.write_ref,
      write_point_id: `nes-trace:${final.index}`,
      space: "nes-ram",
      address: 0,
      source_bit: 0,
      target_bit: 7 - position,
      relation: "conditional-trace-bit-copy",
    });
    assertReferences(sample.source, link?.source_refs ?? []);
    expect(report.mechanic_graph.links).toContainEqual(
      expect.objectContaining({
        from: `input:${input_ref}`,
        to: `memory-write:${sample.write_ref}`,
        kind: "input-bit-write",
        relation: "conditional-trace-bit-copy",
        mask: 1 << (7 - position),
        bit_mapping: { source_bit: 0, target_bit: 7 - position },
      }),
    );
  }
  expect(
    report.input_candidates.map((input) => input.button_mapping?.button),
  ).toEqual(["A", "B", "Select", "Start", "Up", "Down", "Left", "Right"]);
  const effect = report.state_changes.find(
    (change) => change.point.id === `nes-trace:${final.index}`,
  );
  expect(effect?.write_facts).toContainEqual({
    write_ref: sample.write_ref,
    byte_position: 0,
    phase: "rmw-result",
    certainty: "definite",
  });
  expect(
    report.input_bit_links.some(
      (link) =>
        link.write_ref === `/code_trace/instructions/${final.index}/writes/0`,
    ),
  ).toBe(false);
  const branches = sample.trace.instructions.filter(
    (item) => item.address === fixture.addresses.loop_branch,
  );
  expect(branches.map((branch) => branch.cpu_after.c)).toEqual([
    false,
    false,
    false,
    false,
    false,
    false,
    false,
    true,
  ]);
  expect(branches.every((branch) => branch.branch_assumption === null)).toBe(
    true,
  );
  expect(sample.trace.branch_choices_used).toBe(0);
  expect(links.find((link) => link.target_bit === 7)?.source_refs).toEqual(
    expect.arrayContaining(
      branches
        .slice(0, 7)
        .map((branch) => `/code_trace/instructions/${branch.index}`),
    ),
  );
  const standalone = report.game_drafts[0]?.statements.find(
    (statement) =>
      statement.topic === "controls" &&
      statement.text.startsWith("输入位打包：") &&
      statement.mechanic_node_ids.includes(`memory-write:${sample.write_ref}`),
  );
  expect(standalone).toMatchObject({
    basis: "static-derivation",
    verification: "machine-evidence",
  });
  expect(
    standalone?.mechanic_node_ids
      .filter((id) => id.startsWith("input:"))
      .toSorted(),
  ).toEqual(
    inputs
      .map(
        (input) => `input:/code_trace/instructions/${input.index}/data_reads/0`,
      )
      .toSorted(),
  );
}

function assertPositiveCondition(sample: Sample) {
  const { report, guard, threshold, increment, thresholdRead } = sample;
  const input_ref = `/code_trace/instructions/${sample.inputs[0]!.index}/data_reads/0`;
  expect(report.memory_flows).toContainEqual(
    expect.objectContaining({
      write_ref: sample.write_ref,
      read_ref: sample.read_ref,
      qualification: "conditional-trace-last-writer",
    }),
  );
  expect(guard.condition).toMatchObject({
    outcome_basis: "source-condition",
    predicate: {
      kind: "zero-test",
      width_bits: 8,
      operation_width_bits: 8,
      expression: "masked-value",
      mask: 128,
      equals_zero: false,
    },
  });
  const selected = report.game_drafts[0]?.statements.find(
    (statement) =>
      statement.topic === "mechanic" &&
      statement.source_refs.includes(guard.edge_ref) &&
      statement.mechanic_node_ids.includes(`input:${input_ref}`) &&
      statement.mechanic_node_ids.includes(`memory-read:${sample.read_ref}`),
  );
  expect(selected).toBeDefined();
  expect(
    selected?.mechanic_node_ids.filter((id) => id.startsWith("input:")),
  ).toEqual([`input:${input_ref}`]);
  expect(selected?.text).toContain("A（标准手柄端口 1");
  expect(selected?.text).toContain("非实机观察");
  expect(
    guard.effects.some(
      (effect) => effect.point.id === `nes-trace:${increment.index}`,
    ),
  ).toBe(true);
  expect(increment.writes.map((write) => write.value)).toEqual([0, 1]);
  expect(report.memory_flows).toContainEqual(
    expect.objectContaining({
      write_ref: `/code_trace/instructions/${increment.index}/writes/1`,
      read_ref: `/code_trace/instructions/${thresholdRead.index}/data_reads/0`,
    }),
  );
  expect(threshold.condition.predicate).toEqual({
    kind: "comparison",
    width_bits: 8,
    operator: "eq",
    operand: { origin: "immediate", known_mask: 255, value: 1 },
  });
  expect(
    sample.at(sample.fixture.addresses.outcome_write).writes,
  ).toMatchObject([{ address: 0x11, value: 1 }]);
  if (selected !== undefined)
    assertReferences(sample.source, selected.source_refs);
}

function callerGame(sample: Sample): GameplayGameInput {
  return {
    id: "sampled-controller-loop",
    title: "Caller-described serial input rule",
    entry_point_ids: [`nes-trace:${sample.trace.instructions[0]!.index}`],
    controls: [
      {
        id: "activate",
        access_ref: `/code_trace/instructions/${sample.inputs[0]!.index}/data_reads/0`,
        mask: 1,
        button: "ActionA",
        description: "Caller describes this conditional A sample as an action",
      },
    ],
    variables: [
      {
        id: "packet",
        space: "nes-ram",
        address: 0,
        label: "InputPacket",
        description: "Caller describes this packed byte",
        at_point_ids: [
          `nes-trace:${sample.final.index}`,
          `nes-trace:${sample.packet.index}`,
        ],
      },
      {
        id: "counter",
        space: "nes-ram",
        address: 0x10,
        label: "Counter",
        description: "Caller describes this state",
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

function assertWholeChain(
  sample: Sample,
  result: Awaited<ReturnType<typeof project>> = sample,
  caller = false,
) {
  const draft = result.report.game_drafts[0];
  const input_ref = `/code_trace/instructions/${sample.inputs[0]!.index}/data_reads/0`;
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
      input_ref,
      sample.write_ref,
      sample.read_ref,
      sample.guard.edge_ref,
      sample.threshold.edge_ref,
      `/code_trace/instructions/${sample.increment.index}`,
    ]),
  );
  expect(chain?.mechanic_node_ids).toEqual(
    expect.arrayContaining([
      `input:${input_ref}`,
      `memory-write:${sample.write_ref}`,
      `memory-read:${sample.read_ref}`,
      `condition:${sample.guard.edge_ref}`,
      `condition:${sample.threshold.edge_ref}`,
      `effect:nes-trace:${sample.increment.index}`,
    ]),
  );
  expect(
    chain?.mechanic_node_ids.filter((id) => id.startsWith("input:")),
  ).toEqual([`input:${input_ref}`]);
  if (caller) {
    expect(chain?.annotation_ids).toEqual(
      expect.arrayContaining([
        "activate",
        "packet",
        "counter",
        "finish",
        "advance",
      ]),
    );
    for (const text of [
      "ActionA",
      "InputPacket",
      "Counter",
      "候选胜利",
      "候选进程推进",
    ])
      expect(chain?.text).toContain(text);
  } else expect(chain?.text).not.toContain("候选胜利");
  expect(draft?.whole_game_rules_complete).toBe(false);
  if (chain !== undefined) assertReferences(sample.source, chain.source_refs);
}

function assertOverwrite(sample: Sample) {
  const address = sample.fixture.addresses.overwrite;
  if (address === null) throw new Error("Missing overwrite coordinate");
  const overwrite = sample.at(address + 2);
  expect(overwrite.writes).toMatchObject([{ address: 0, value: 0x96 }]);
  const replacement = `/code_trace/instructions/${overwrite.index}/writes/0`;
  expect(
    sample.report.input_bit_links.some(
      (link) => link.write_ref === replacement,
    ),
  ).toBe(false);
  expect(sample.report.memory_flows).toContainEqual(
    expect.objectContaining({
      write_ref: replacement,
      read_ref: sample.read_ref,
    }),
  );
  const related =
    sample.report.game_drafts[0]?.statements.filter(
      (statement) =>
        statement.topic === "mechanic" &&
        statement.source_refs.includes(sample.guard.edge_ref),
    ) ?? [];
  expect(related.length).toBeGreaterThan(0);
  expect(
    related.every(
      (statement) =>
        !statement.text.includes("以上目标位经此后的实际读取用于条件"),
    ),
  ).toBe(true);
  expect(
    related.every(
      (statement) =>
        !statement.mechanic_node_ids.some((id) => id.startsWith("input:")),
    ),
  ).toBe(true);
}

function assertSchema(sample: Sample) {
  const original = sample.report.input_bit_links[0];
  if (original === undefined)
    throw new Error("Missing input-bit contract case");
  for (const malformed of [
    { ...original, source_bit: 8 },
    { ...original, target_bit: 8 },
    { ...original, space: "snes-wram" },
    { ...original, relation: "local-bit-copy" },
  ])
    expect(
      sample.wire.output({
        ...sample.evidence,
        normalized_result: { ...sample.report, input_bit_links: [malformed] },
      }),
    ).toBe(false);
  const incomplete: Record<string, unknown> = { ...sample.report };
  delete incomplete.input_bit_links;
  expect(
    sample.wire.output({ ...sample.evidence, normalized_result: incomplete }),
  ).toBe(false);
}

cliTest(
  "tracks eight committed controller samples through carry and RAM packing into one masked rule without borrowing a same-value overwrite",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-gameplay-serial-input-",
    );
    const client = await connectTestMcp("cartridge-gameplay-serial-input");
    const sample = await traceAndProject({
      cli,
      client,
      workspace,
      kind: "packed",
    });
    assertPackedEvents(sample);
    assertPositiveCondition(sample);
    assertWholeChain(sample);
    const described = await project({
      cli,
      client,
      workspace,
      parent: sample.parent,
      name: "serial-caller",
      games: [callerGame(sample)],
    });
    assertWholeChain(sample, described, true);
    assertSchema(sample);
    const overwritten = await traceAndProject({
      cli,
      client,
      workspace,
      kind: "overwrite",
    });
    assertPackedEvents(overwritten);
    assertOverwrite(overwritten);
    expect(sample.digest(await readFile(sample.path))).toBe(
      sample.digest(sample.fixture.bytes),
    );
    expect(overwritten.digest(await readFile(overwritten.path))).toBe(
      overwritten.digest(overwritten.fixture.bytes),
    );
  },
);
