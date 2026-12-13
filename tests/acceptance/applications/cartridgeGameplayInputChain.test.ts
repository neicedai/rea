import type { Client } from "@modelcontextprotocol/client";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";

import { parseEvidence, type Evidence } from "../../../src/domain/evidence.js";
import { cartridgeGameplayReportSchema } from "../../../src/domain/gameplay/cartridgeGameplay.js";
import type { GameplayGameInput } from "../../../src/domain/gameplay/gameplayExplanation.js";
import { nesCodeTraceReportSchema } from "../../../src/domain/nesCodeTrace.js";
import { nesTraceGameplayCartridge } from "../../fixtures/nesTraceGameplayCartridge.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest, type TestCli } from "../../support/cli/cliFixture.js";
import { assertGameplayDraftSections } from "../../support/cartridgeGameplayDraftAssertions.js";
import {
  connectTestMcp,
  createToolDelivery,
  invokeMcpEvidence,
} from "../../support/cliMcpDelivery.js";

function assertReferences(source: unknown, references: readonly string[]) {
  for (const reference of references) {
    const value = reference
      .split("/")
      .slice(1)
      .reduce<unknown>((current, token) => {
        const key = token.replace(/~1/gu, "/").replace(/~0/gu, "~");
        return current !== null &&
          typeof current === "object" &&
          Object.hasOwn(current, key)
          ? (current as Record<string, unknown>)[key]
          : undefined;
      }, source);
    expect(value, reference).not.toBeUndefined();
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
  const schema = contract("analyze_cartridge_gameplay");
  const input = {
    source: parent,
    ...(games === undefined ? {} : { games }),
  };
  const path = join(workspace, `${name}-gameplay.json`);
  await writeFile(path, JSON.stringify(input));
  expect(schema.input(input)).toBe(true);
  const compiled = await cli.run({
    arguments: ["analyze-cartridge-gameplay", path, "--json"],
  });
  expect(compiled.exitCode, compiled.stderr).toBe(0);
  expect(schema.output(compiled.json)).toBe(true);
  const evidence = parseEvidence(compiled.json);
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
  expect(evidence.confidence).toBe(games?.length ? "inferred" : "derived");
  const report = cartridgeGameplayReportSchema.parse(
    evidence.normalized_result,
  );
  assertGameplayDraftSections(report, parent.normalized_result);
  return { evidence, report };
}

async function traceAndProject(options: {
  cli: TestCli;
  client: Client;
  workspace: string;
  kind: "stored-input-condition" | "stored-input-overwritten";
}) {
  const { cli, client, workspace, kind } = options;
  const fixture = nesTraceGameplayCartridge(kind);
  const coordinates = fixture.stored_input_condition;
  if (coordinates === null) throw new Error("Missing input-chain coordinates");
  const path = join(workspace, `${kind}.nes`);
  await writeFile(path, fixture.bytes);
  const request = { ...fixture.request, path };
  const { contract } = await createToolDelivery(client, cli, workspace);
  const schema = contract("trace_nes_code");
  expect(schema.input(request)).toBe(true);
  const run = await cli.run({
    arguments: ["trace-nes-code", JSON.stringify(request), "--json"],
  });
  expect(run.exitCode, run.stderr).toBe(0);
  expect(schema.output(run.json)).toBe(true);
  const parent = parseEvidence(run.json);
  const source = nesCodeTraceReportSchema.parse(parent.normalized_result);
  const trace = source.code_trace;
  if (trace.status !== "derived") throw new Error(trace.reason);
  const instruction = (address: number) => {
    const found = trace.instructions.find((item) => item.address === address);
    if (found === undefined)
      throw new Error(`Missing committed instruction at ${address}`);
    return found;
  };
  const input = instruction(fixture.addresses.input_read);
  const input_ref = `/code_trace/instructions/${input.index}/data_reads/0`;
  const games: GameplayGameInput[] | undefined =
    kind === "stored-input-overwritten"
      ? [
          {
            id: "overwritten-input",
            title:
              "Caller names the original input before its state is overwritten",
            entry_point_ids: [`nes-trace:${input.index}`],
            objective: null,
            controls: [
              {
                id: "retired-control",
                access_ref: input_ref,
                mask: 1,
                button: "RetiredAction",
                description:
                  "Caller labels the original input whose stored value was replaced",
              },
            ],
            variables: [],
            outcomes: [],
          },
        ]
      : undefined;
  // Inline projection must retain this source before its producer runs in the SDK session.
  const result = await project({
    cli,
    client,
    workspace,
    parent,
    name: kind,
    ...(games === undefined ? {} : { games }),
  });
  assert.deepEqual(
    await invokeMcpEvidence(client, "trace_nes_code", request),
    parent,
  );
  const write = instruction(coordinates.input_store);
  const read = instruction(coordinates.reload);
  const outcome = instruction(coordinates.outcome_write);
  const write_ref = `/code_trace/instructions/${write.index}/writes/0`;
  const read_ref = `/code_trace/instructions/${read.index}/data_reads/0`;
  const rule = result.report.conditional_rules.find(
    (item) => item.branch.address === coordinates.branch,
  );
  if (rule === undefined) throw new Error("Missing sampled input-state rule");
  expect(rule).toMatchObject({
    admission: "followed",
    condition: {
      flag: "z",
      value: true,
      outcome_basis: "source-condition",
      predicate: {
        kind: "comparison",
        width_bits: 8,
        operator: "eq",
        operand: { origin: "immediate", known_mask: 255, value: 1 },
      },
    },
  });
  expect(write.writes).toEqual([
    { address: 0x802, value: 1, preceded_by_cpu_write: false },
  ]);
  expect(read.data_reads[0]).toMatchObject({ address: 2, value: 1 });
  expect(outcome.writes).toEqual([
    { address: 3, value: 1, preceded_by_cpu_write: false },
  ]);
  const digest = (bytes: Uint8Array) =>
    createHash("sha256").update(bytes).digest("hex");
  expect(digest(await readFile(path))).toBe(digest(fixture.bytes));
  return {
    ...result,
    parent,
    source,
    coordinates,
    instruction,
    input_ref,
    write_ref,
    read_ref,
    input,
    write,
    read,
    outcome,
    rule,
  };
}

type Sample = Awaited<ReturnType<typeof traceAndProject>>;

function assertInputChain(sample: Sample) {
  const { report, source, input_ref, write_ref, read_ref, rule } = sample;
  expect(report.game_drafts[0]?.unresolved_questions).not.toContain(
    "已证明输入写入状态，但尚未保留该来源被后续判断使用的实际读写链。",
  );
  expect(report.game_drafts[0]?.unresolved_questions).not.toContain(
    "尚未证明输入读取与本范围后续判断之间的局部来源链。",
  );
  expect(report.input_state_links).toContainEqual(
    expect.objectContaining({
      input_ref,
      write_ref,
      space: "nes-ram",
      address: 2,
      relation: "local-masked-copy",
      mask: 1,
    }),
  );
  expect(report.memory_flows).toContainEqual(
    expect.objectContaining({
      write_ref,
      read_ref,
      space: "nes-ram",
      address: 2,
      qualification: "conditional-trace-last-writer",
    }),
  );
  const inputId = `input:${input_ref}`;
  const writeId = `memory-write:${write_ref}`;
  const readId = `memory-read:${read_ref}`;
  const conditionId = `condition:${rule.edge_ref}`;
  expect(report.mechanic_graph.nodes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: inputId,
        kind: "input",
        point_id: `nes-trace:${sample.input.index}`,
      }),
      expect.objectContaining({
        id: writeId,
        kind: "memory-write",
        point_id: `nes-trace:${sample.write.index}`,
        space: "nes-ram",
        address: 2,
      }),
      expect.objectContaining({
        id: readId,
        kind: "memory-read",
        point_id: `nes-trace:${sample.read.index}`,
        space: "nes-ram",
        address: 2,
      }),
      expect.objectContaining({
        id: conditionId,
        kind: "condition",
        point_id: rule.branch.id,
      }),
    ]),
  );
  for (const [from, to, kind] of [
    [inputId, writeId, "input-state-write"],
    [writeId, readId, "reaching-write"],
    [readId, conditionId, "read-condition"],
  ])
    expect(report.mechanic_graph.links).toContainEqual(
      expect.objectContaining({ from, to, kind }),
    );
  const chain = report.game_drafts[0]?.statements.find(
    (item) =>
      item.topic === "mechanic" &&
      item.mechanic_node_ids.includes(readId) &&
      item.mechanic_node_ids.includes(conditionId),
  );
  expect(chain).toMatchObject({
    basis: "static-derivation",
    verification: "machine-evidence",
  });
  expect(chain?.source_refs).toEqual(
    expect.arrayContaining([input_ref, write_ref, read_ref, rule.edge_ref]),
  );
  expect(chain?.mechanic_node_ids).toEqual(
    expect.arrayContaining([inputId, writeId, readId, conditionId]),
  );
  expect(chain?.text).toContain("等于 1");
  expect(chain?.text.startsWith("输入状态传递链（本次条件化追踪）")).toBe(true);
  expect(chain?.text).not.toContain("候选胜利");
  expect(
    report.game_drafts[0]?.statements.some((item) => item.topic === "win-loss"),
  ).toBe(false);
  if (chain !== undefined) assertReferences(source, chain.source_refs);
}

function callerGame(sample: Sample): GameplayGameInput {
  const { report, input_ref, rule } = sample;
  const inputCandidate = report.input_candidates.find(
    (item) => item.access_ref === input_ref,
  );
  if (inputCandidate === undefined)
    throw new Error("Missing original input candidate");
  const game: GameplayGameInput = {
    id: "sampled-input-rule",
    title: "Caller-described sampled input rule",
    entry_point_ids: [inputCandidate.point_id],
    controls: [
      {
        id: "activate",
        access_ref: input_ref,
        mask: 1,
        button: "ActionA",
        description: "Caller describes this exact sampled bit as an action",
      },
    ],
    variables: [
      {
        id: "latched-state",
        space: "nes-ram",
        address: 2,
        label: "ActionState",
        description: "Caller-described action state",
        at_point_ids: [
          `nes-trace:${sample.write.index}`,
          `nes-trace:${sample.read.index}`,
        ],
      },
    ],
    outcomes: [
      {
        id: "finish",
        edge_ref: rule.edge_ref,
        kind: "win",
        description: "Caller proposes this condition as a win condition",
      },
      {
        id: "advance",
        edge_ref: rule.edge_ref,
        kind: "progression",
        description: "Caller also proposes progression at the same condition",
      },
    ],
    objective: null,
  };
  return game;
}

function assertCallerChain(
  sample: Sample,
  described: Awaited<ReturnType<typeof project>>,
) {
  const { input_ref, write_ref, read_ref, rule, source } = sample;
  const readId = `memory-read:${read_ref}`;
  const conditionId = `condition:${rule.edge_ref}`;
  const explained = described.report.game_drafts[0]?.statements.find(
    (item) =>
      item.topic === "mechanic" &&
      item.mechanic_node_ids.includes(readId) &&
      item.mechanic_node_ids.includes(conditionId),
  );
  expect(explained).toMatchObject({
    basis: "caller-interpretation",
    verification: "unverified-meaning",
  });
  expect(explained?.annotation_ids).toEqual(
    expect.arrayContaining(["activate", "latched-state", "finish", "advance"]),
  );
  expect(explained?.text).toContain("ActionA");
  expect(explained?.text).toContain("ActionState");
  expect(explained?.text).toContain("候选胜利");
  expect(explained?.text).toContain("候选进程推进");
  expect(explained?.text.startsWith("输入状态传递链（本次条件化追踪）")).toBe(
    true,
  );
  expect(explained?.source_refs).toEqual(
    expect.arrayContaining([input_ref, write_ref, read_ref, rule.edge_ref]),
  );
  if (explained !== undefined) assertReferences(source, explained.source_refs);
}

function assertOverwriteChain(overwritten: Sample) {
  expect(overwritten.report.game_drafts[0]?.unresolved_questions).toContain(
    "已证明输入写入状态，但尚未保留该来源被后续判断使用的实际读写链。",
  );
  if (overwritten.coordinates.overwrite === null)
    throw new Error("Missing overwrite coordinates");
  const newer = overwritten.instruction(overwritten.coordinates.overwrite);
  const newer_ref = `/code_trace/instructions/${newer.index}/writes/0`;
  expect(newer.writes).toEqual([
    { address: 0x1002, value: 1, preceded_by_cpu_write: false },
  ]);
  expect(overwritten.report.memory_flows).toContainEqual(
    expect.objectContaining({
      write_ref: newer_ref,
      read_ref: overwritten.read_ref,
    }),
  );
  expect(overwritten.report.input_state_links).not.toContainEqual(
    expect.objectContaining({ write_ref: newer_ref }),
  );
  const later = overwritten.report.game_drafts[0]?.statements.find(
    (item) =>
      item.topic === "mechanic" &&
      item.mechanic_node_ids.includes(`memory-read:${overwritten.read_ref}`) &&
      item.mechanic_node_ids.includes(`condition:${overwritten.rule.edge_ref}`),
  );
  expect(later).toMatchObject({
    basis: "static-derivation",
    verification: "machine-evidence",
  });
  expect(later?.source_refs).toEqual(
    expect.arrayContaining([
      newer_ref,
      overwritten.read_ref,
      overwritten.rule.edge_ref,
    ]),
  );
  expect(later?.mechanic_node_ids).toContain(`memory-write:${newer_ref}`);
  expect(later?.mechanic_node_ids).not.toContain(
    `memory-write:${overwritten.write_ref}`,
  );
  expect(later?.mechanic_node_ids).not.toContain(
    `input:${overwritten.input_ref}`,
  );
  expect(later?.text.startsWith("输入状态传递链（本次条件化追踪）")).toBe(
    false,
  );
  if (later !== undefined)
    assertReferences(overwritten.source, later.source_refs);
}

function assertStateSummary(
  sample: Sample,
  report = sample.report,
  caller = false,
) {
  const draft = report.game_drafts[0]!,
    summaries = draft.state_summaries.filter(
      (summary) => summary.space === "nes-ram" && summary.address === 2,
    );
  expect(summaries).toHaveLength(1);
  const summary = summaries[0]!;
  expect(summary.semantic_role).toBeNull();
  expect(summary.write_refs).toContain(sample.write_ref);
  expect(summary.read_refs).toContain(sample.read_ref);
  expect(summary.operation_point_ids).toContain(
    `nes-trace:${sample.write.index}`,
  );
  expect(summary.condition_uses).toContainEqual(
    expect.objectContaining({
      condition_ref: sample.rule.edge_ref,
      access_ref: sample.read_ref,
      at_point_id: `nes-trace:${sample.read.index}`,
      relation: "actual-read",
      role: "lhs",
    }),
  );
  const related = summary.related_rules.map(
    (related) => draft.rule_summaries[related.rule_summary_index]!,
  );
  expect(
    related.some((rule) => rule.condition_ref === sample.rule.edge_ref),
  ).toBe(true);
  expect(
    summary.related_rules.some((related) => {
      const card = draft.rule_summaries[related.rule_summary_index]!;
      return (
        card.relation === "memory-flow" &&
        card.condition_ref === sample.rule.edge_ref &&
        related.roles.includes("tested-value") &&
        related.roles.includes("write-target")
      );
    }),
  ).toBe(true);
  for (const ref of [...summary.read_refs, ...summary.write_refs]) {
    const access = report.memory_accesses.find(
      (access) => access.source_ref === ref,
    )!;
    expect(access).toMatchObject({
      space: "nes-ram",
      address: 2,
      purpose: "data",
    });
    expect(draft.scope_point_ids).toContain(access.point_id);
  }
  assertReferences(sample.source, [
    ...summary.read_refs,
    ...summary.write_refs,
  ]);
  expect(summary.statement_indices.length).toBeGreaterThan(0);
  for (const index of summary.statement_indices) {
    const statement = draft.statements[index]!;
    expect(statement).toMatchObject({
      topic: "state",
      basis: "static-derivation",
      verification: "machine-evidence",
      annotation_ids: [],
    });
    expect(statement.text).not.toContain("ActionState");
    assertReferences(sample.source, statement.source_refs);
  }
  if (caller) {
    expect(summary.meanings).toEqual([
      {
        annotation_id: "latched-state",
        at_point_ids: [
          `nes-trace:${sample.write.index}`,
          `nes-trace:${sample.read.index}`,
        ],
        statement_index: expect.any(Number),
      },
    ]);
    const meaning = draft.statements[summary.meanings[0]!.statement_index]!;
    expect(meaning).toMatchObject({
      basis: "caller-interpretation",
      verification: "unverified-meaning",
      annotation_ids: ["latched-state"],
    });
    expect(meaning.text).toContain("ActionState");
    expect(
      related
        .flatMap((rule) => rule.candidate_results)
        .flatMap((part) => part.annotation_ids),
    ).toEqual(expect.arrayContaining(["finish", "advance"]));
  } else expect(summary.meanings).toEqual([]);
  if (sample.coordinates.overwrite !== null) {
    const newer = sample.instruction(sample.coordinates.overwrite),
      newerRef = `/code_trace/instructions/${newer.index}/writes/0`;
    expect(summary.write_refs).toContain(newerRef);
    const flows = related.filter(
      (card) =>
        card.relation === "memory-flow" &&
        card.condition_ref === sample.rule.edge_ref,
    );
    expect(flows.length).toBeGreaterThan(0);
    for (const card of flows) {
      expect(card.state_changes.flatMap((part) => part.source_refs)).toContain(
        newerRef,
      );
      expect(
        card.state_changes.flatMap((part) => part.source_refs),
      ).not.toContain(sample.write_ref);
      expect(
        card.inputs_and_guards.flatMap((part) => part.source_refs),
      ).not.toContain(sample.input_ref);
    }
  }
  assertVerificationTasks(sample, report, caller);
}

function assertVerificationTasks(
  sample: Sample,
  report: Sample["report"],
  caller: boolean,
) {
  const draft = report.game_drafts[0]!,
    index = draft.rule_summaries.findIndex(
      (summary) =>
        summary.relation === "memory-flow" &&
        summary.condition_ref === sample.rule.edge_ref,
    );
  expect(index).toBeGreaterThanOrEqual(0);
  const rules = draft.verification_tasks.filter(
    (task) =>
      task.target.type === "rule-behavior" &&
      task.target.rule_summary_index === index,
  );
  expect(rules.length).toBeGreaterThan(0);
  expect(rules[0]!.rule_summary_indices).toEqual([index]);
  if (sample.coordinates.overwrite !== null) {
    const controls = draft.verification_tasks.filter(
      (task) => task.target.type === "control-meaning",
    );
    expect(controls).toHaveLength(1);
    expect(controls[0]!.target).toEqual({
      type: "control-meaning",
      annotation_id: "retired-control",
      access_ref: sample.input_ref,
      mask: 1,
    });
    expect(controls[0]!.question).toContain("RetiredAction");
    expect(controls[0]!.rule_summary_indices).toEqual([]);
    expect(controls[0]!.state_summary_indices).toEqual([]);
    return;
  }
  if (!caller) {
    expect(
      draft.verification_tasks.some(
        (task) =>
          task.target.type === "control-meaning" ||
          task.target.type === "state-meaning" ||
          task.target.type === "outcome-meaning",
      ),
    ).toBe(false);
    return;
  }
  const control = draft.verification_tasks.filter(
    (task) =>
      task.target.type === "control-meaning" &&
      task.target.annotation_id === "activate",
  );
  expect(control).toHaveLength(1);
  expect(control[0]!.target).toEqual({
    type: "control-meaning",
    annotation_id: "activate",
    access_ref: sample.input_ref,
    mask: 1,
  });
  expect(control[0]!.rule_summary_indices).toContain(index);
  const state = draft.verification_tasks.filter(
    (task) =>
      task.target.type === "state-meaning" &&
      task.target.annotation_id === "latched-state",
  );
  expect(state).toHaveLength(1);
  expect(state[0]!.target).toEqual({
    type: "state-meaning",
    annotation_id: "latched-state",
    space: "nes-ram",
    address: 2,
    at_point_ids: [
      `nes-trace:${sample.write.index}`,
      `nes-trace:${sample.read.index}`,
    ],
  });
  expect(state[0]!.rule_summary_indices).toContain(index);
  for (const [annotation, kind] of [
    ["finish", "win"],
    ["advance", "progression"],
  ] as const) {
    const outcomes = draft.verification_tasks.filter(
      (task) =>
        task.target.type === "outcome-meaning" &&
        task.target.annotation_id === annotation,
    );
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]!.target).toEqual({
      type: "outcome-meaning",
      annotation_id: annotation,
      edge_ref: sample.rule.edge_ref,
      kind,
    });
    expect(outcomes[0]!.rule_summary_indices).toContain(index);
  }
}

cliTest(
  "explains exact input-write-read-condition events through CLI/default SDK while rejecting a same-value writer substitution",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-gameplay-input-chain-",
    );
    const client = await connectTestMcp("cartridge-gameplay-input-chain");
    const sample = await traceAndProject({
      cli,
      client,
      workspace,
      kind: "stored-input-condition",
    });
    assertInputChain(sample);
    assertStateSummary(sample);
    const described = await project({
      cli,
      client,
      workspace,
      parent: sample.parent,
      name: "caller-input-chain",
      games: [callerGame(sample)],
    });
    assertCallerChain(sample, described);
    assertStateSummary(sample, described.report, true);
    const overwritten = await traceAndProject({
      cli,
      client,
      workspace,
      kind: "stored-input-overwritten",
    });
    assertOverwriteChain(overwritten);
    assertStateSummary(overwritten);
  },
);
