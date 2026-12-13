import type { Client } from "@modelcontextprotocol/client";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";

import { parseEvidence, type Evidence } from "../../../src/domain/evidence.js";
import { cartridgeGameplayReportSchema } from "../../../src/domain/gameplay/cartridgeGameplay.js";
import type { GameplayGameInput } from "../../../src/domain/gameplay/gameplayExplanation.js";
import { snesGameplayRegisterInputFixtureBytes } from "../../../src/domain/gameplay/snesGameplayRegisterInput.fixture.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { assertGameplayDraftSections } from "../../support/cartridgeGameplayDraftAssertions.js";
import { stateUpdateChainStatement } from "../../support/cartridgeGameplayChainAssertions.js";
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
  expect(evidence.confidence).toBe("inferred");
  expect(report.coverage.whole_game_rules_complete).toBe(false);
  return { evidence, wire, report };
}

async function discover(options: {
  cli: TestCli;
  client: Client;
  workspace: string;
}) {
  const { cli, client, workspace } = options;
  const fixture = snesGameplayRegisterInputFixtureBytes("public");
  const path = join(workspace, "register-input.sfc");
  await writeFile(path, fixture.bytes);
  const request = {
    path,
    roots: [fixture.root, ...fixture.extra_roots].map((address) => ({
      address,
      initial_cpu: { e: false, m: true, x: true, c: null },
      initial_stack_pointer: 0x1ff0,
      initial_data_bank: 0,
      initial_direct_page: 0,
      interrupt_events: [],
      hdma_events: [],
    })),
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
  const result = await project({
    ...options,
    parent,
    name: "register-input-source",
  });
  // Inline projection retains the immutable source before its producer runs in this session.
  assert.deepEqual(
    await invokeMcpEvidence(client, "discover_snes_code", request),
    parent,
  );
  expect(graph.termination).toBe("queue-exhausted");
  const digest = (bytes: Uint8Array) =>
    createHash("sha256").update(bytes).digest("hex");
  expect(digest(await readFile(path))).toBe(digest(fixture.bytes));
  return { ...result, parent, source, graph, fixture, path, digest };
}

type Sample = Awaited<ReturnType<typeof discover>>;
type Profile = Sample["fixture"]["profiles"][number];

function profileFacts(sample: Sample, profile: Profile) {
  const stateAt = (address: number) => {
    const state = sample.graph.states.find(
      (item) => item.address === address && item.status === "decoded",
    );
    if (state?.status !== "decoded")
      throw new Error(`Missing decoded state at ${address}`);
    return state;
  };
  if (profile.input_address === null)
    throw new Error("Public profile must retain a controller read");
  const input = stateAt(profile.input_address),
    update = stateAt(profile.update_address),
    read = stateAt(profile.reload_address);
  const inputPosition = input.data_reads.findIndex(
    (access) => access.cpu_address === 0x4218,
  );
  expect(inputPosition).toBeGreaterThanOrEqual(0);
  expect(input.data_reads[inputPosition]?.value).toBeNull();
  const write = sample.graph.ram_writes.find(
    (item) =>
      item.state_index === update.index &&
      item.ram_offset === profile.ram_offset,
  );
  if (write === undefined)
    throw new Error("Missing actual register-consuming result write");
  const readPosition = read.data_reads.findIndex(
    (access) =>
      access.source === "ram" && access.ram_offset === profile.ram_offset,
  );
  expect(readPosition).toBeGreaterThanOrEqual(0);
  const input_ref = `/discovery/states/${input.index}/data_reads/${inputPosition}`;
  const write_ref = `/discovery/ram_writes/${write.index}`;
  const read_ref = `/discovery/states/${read.index}/data_reads/${readPosition}`;
  const change = sample.report.state_changes.find(
    (item) => item.point.id === `snes-state:${update.index}`,
  );
  if (change === undefined)
    throw new Error("Missing register-consuming operation");
  const rule = sample.report.conditional_rules.find(
    (item) =>
      item.branch.address === profile.branch_address &&
      item.admission === "followed" &&
      item.condition.predicate?.kind === "comparison" &&
      item.condition.predicate.operator === "eq",
  );
  if (rule === undefined) throw new Error("Missing actual equality condition");
  const entry = sample.report.entry_points.find(
    (item) => item.address === profile.root,
  )?.point_id;
  if (entry == null) throw new Error("Missing distinct original root point");
  return {
    profile,
    input,
    update,
    read,
    write,
    input_ref,
    write_ref,
    read_ref,
    change,
    rule,
    entry,
  };
}

type Facts = ReturnType<typeof profileFacts>;

function assertConsumption(sample: Sample, facts: Facts) {
  const { report } = sample;
  const { profile, change, input_ref, write_ref, read_ref, rule } = facts;
  expect(change).toMatchObject({
    operation: profile.operation === "TSB" ? "bit-set" : "bit-clear",
    width_bits: 8,
  });
  expect(change.register_inputs).toHaveLength(1);
  const registerInput = change.register_inputs[0];
  expect(registerInput).toMatchObject({
    input_ref,
    input_point_id: `snes-state:${facts.input.index}`,
    register: "a",
    byte_position: 0,
    mask: 128,
    relation: "local-register-input",
  });
  expect(registerInput?.source_refs).toContain(input_ref);
  assertReferences(sample.source, registerInput?.source_refs ?? []);
  expect(
    report.memory_accesses.find((access) => access.source_ref === input_ref),
  ).toMatchObject({
    value: null,
    bits: null,
  });
  expect(change.operand_reads).toHaveLength(1);
  expect(change.write_facts).toContainEqual({
    write_ref,
    byte_position: 0,
    phase: "rmw-result",
    certainty: "definite",
  });
  expect(report.input_state_links).toEqual([]);
  expect(report.memory_flows).toContainEqual(
    expect.objectContaining({
      write_ref,
      read_ref,
      space: "snes-wram",
      address: profile.ram_offset,
      write_point_id: change.point.id,
      read_point_id: `snes-state:${facts.read.index}`,
      qualification: "local-path-last-writer",
    }),
  );
  expect(rule.condition.predicate).toEqual({
    kind: "comparison",
    width_bits: 8,
    operator: "eq",
    operand: { origin: "immediate", known_mask: 255, value: profile.threshold },
  });
  expect(rule.condition.subjects).toContainEqual(
    expect.objectContaining({
      kind: "state-variable",
      access_ref: read_ref,
      relation: "actual-read",
      at_point_id: `snes-state:${facts.read.index}`,
      space: "snes-wram",
      address: profile.ram_offset,
    }),
  );
  expect(report.mechanic_graph.links).toContainEqual(
    expect.objectContaining({
      from: `input:${input_ref}`,
      to: `effect:${change.point.id}`,
      kind: "input-effect",
      relation: "local-register-input",
      role: "bit-operand",
      byte_position: 0,
      mask: 128,
    }),
  );
  for (const [from, to, kind] of [
    [
      `effect:${change.point.id}`,
      `memory-write:${write_ref}`,
      "effect-memory-write",
    ],
    [`memory-write:${write_ref}`, `memory-read:${read_ref}`, "reaching-write"],
    [`memory-read:${read_ref}`, `condition:${rule.edge_ref}`, "read-condition"],
  ])
    expect(report.mechanic_graph.links).toContainEqual(
      expect.objectContaining({ from, to, kind }),
    );
  if (profile.kind === "trb-constant") {
    expect(facts.write.value).toBe(0);
    expect(
      facts.read.data_reads.find(
        (access) =>
          access.source === "ram" && access.ram_offset === profile.ram_offset,
      )?.value,
    ).toBe(0);
  }
  const operand = report.value_provenance?.memory_register_operands?.find(
    (item) => item.point_id === change.point.id,
  );
  expect(operand).toMatchObject({
    register: "a",
    width_bits: 8,
  });
  expect(operand?.sources).toHaveLength(1);
  const source = operand!.sources[0],
    node = report.value_provenance!.nodes.find(
      (item) => item.id === source.node_id,
    );
  expect(node).toMatchObject({
    kind: "transport",
    point_id: change.point.id,
    width_bits: 8,
  });
  expect(report.mechanic_graph.links).toContainEqual({
    from: `value:${source.node_id}`,
    to: `effect:${change.point.id}`,
    kind: "memory-register-operand",
    at_point_id: change.point.id,
    relation: report.value_provenance!.qualification,
    register: "a",
    role: null,
    byte_position: null,
    mask: null,
    operand_mapping: {
      source_byte_position: source.byte_position,
      register_byte_position: 0,
    },
    source_refs: operand!.source_refs,
  });
  assertReferences(sample.source, operand!.source_refs);
  assertReferences(sample.source, node!.source_refs);
  // Whole-byte comparison uses the original equation, including the zeroed low bits.
  const block = report.game_drafts[0]!.draft_text.split(
    "原输入条件筛选分析：",
  ).find((text) => text.startsWith(`\n数学上下文：原出口 ${rule.edge_ref}；`));
  expect(block).toBeDefined();
  expect(block).toContain(
    `原输入读取 ${input_ref}：数学敏感位 ${profile.kind === "trb-constant" ? "$00；数学不敏感位 $FF" : "$80；数学不敏感位 $7F"}；未知位 $00。`,
  );
}

function callerGame(facts: Facts): GameplayGameInput {
  const { profile } = facts;
  return {
    id: profile.kind,
    title: `Caller-described ${profile.kind}`,
    entry_point_ids: [facts.entry],
    controls: [
      {
        id: "consume",
        access_ref: facts.input_ref,
        mask: 128,
        button: "Action",
        description: "Caller labels this input source as an action",
      },
      {
        id: "other-mask",
        access_ref: facts.input_ref,
        mask: 64,
        button: "OtherMaskAction",
        description: "A distinct bit of the same input byte",
      },
      {
        id: "whole-byte",
        access_ref: facts.input_ref,
        mask: null,
        button: "WholeByteAction",
        description: "A distinct description of the complete input byte",
      },
    ],
    variables: [
      {
        id: "state",
        space: "snes-wram",
        address: profile.ram_offset,
        label: "ActionState",
        description: "Caller-described local state",
        at_point_ids: [facts.change.point.id, `snes-state:${facts.read.index}`],
      },
    ],
    outcomes: [
      {
        id: "finish",
        edge_ref: facts.rule.edge_ref,
        kind: "win",
        description: "Caller proposes victory at this followed condition",
      },
      {
        id: "advance",
        edge_ref: facts.rule.edge_ref,
        kind: "progression",
        description: "Caller also proposes progression",
      },
    ],
    objective: null,
  };
}

function assertDraft(
  sample: Sample,
  facts: Facts,
  result: Awaited<ReturnType<typeof project>>,
  caller = false,
) {
  const draft = result.report.game_drafts.find(
    (item) => item.game_id === (caller ? facts.profile.kind : null),
  );
  if (draft === undefined) throw new Error("Missing register-input draft");
  const nodes = [
    `input:${facts.input_ref}`,
    `effect:${facts.change.point.id}`,
    `memory-write:${facts.write_ref}`,
    `memory-read:${facts.read_ref}`,
    `condition:${facts.rule.edge_ref}`,
  ];
  const { summary, statement: chain } = stateUpdateChainStatement(
    draft,
    facts.rule.edge_ref,
  );
  expect(chain.topic).toBe("mechanic");
  expect(nodes.every((id) => chain.mechanic_node_ids.includes(id))).toBe(true);
  expect(summary.qualification).toBe("local-path-last-writer");
  expect(chain.text).toMatch(/^输入来源与状态更新链（/u);
  expect(chain.text).toContain("本次局部发现路径");
  expect(chain.text).toContain("寄存器操作数来源");
  expect(chain.text).toContain("该来源说明本身不单独证明");
  expect(chain.text).toContain(
    "未证明输入位对最终判断的贡献或按键的反事实作用",
  );
  expect(chain).toMatchObject({
    basis: caller ? "caller-interpretation" : "static-derivation",
    verification: caller ? "unverified-meaning" : "machine-evidence",
  });
  expect(chain.source_refs).toEqual(
    expect.arrayContaining([
      facts.input_ref,
      facts.write_ref,
      facts.read_ref,
      facts.rule.edge_ref,
      ...facts.change.source_refs,
    ]),
  );
  assertReferences(sample.source, chain.source_refs);
  for (const id of nodes) {
    const node = result.report.mechanic_graph.nodes.find(
      (item) => item.id === id,
    );
    expect(node).toBeDefined();
    if (node?.point_id !== null)
      expect(draft.scope_point_ids).toContain(node?.point_id);
  }
  if (caller) {
    expect(chain.annotation_ids).toEqual(
      expect.arrayContaining(["consume", "state", "finish", "advance"]),
    );
    for (const text of ["Action", "ActionState", "候选胜利", "候选进程推进"])
      expect(chain.text).toContain(text);
  } else {
    expect(chain.annotation_ids).toEqual([]);
    expect(chain.text).not.toContain("候选胜利");
    expect(chain.text).not.toContain("标准手柄");
  }
  const layout = draft.statements.find(
    (statement) =>
      statement.basis === "hardware-layout-hypothesis" &&
      statement.input_layout?.access_ref === facts.input_ref &&
      statement.input_layout.mask === 128 &&
      statement.mechanic_node_ids.includes(`effect:${facts.change.point.id}`),
  );
  expect(layout).toMatchObject({ verification: "unverified-meaning" });
  expect(layout?.text).toContain("A（$80）");
  expect(layout?.text).toContain("不表示这些键同时被按下或任何键已按下");
  expect(layout?.source_refs).toContain(facts.change.point.instruction_ref);
  expect(layout?.mechanic_node_ids).toEqual(
    expect.arrayContaining([
      `input:${facts.input_ref}`,
      `effect:${facts.change.point.id}`,
    ]),
  );
  assertRuleSummaryInputs(sample, facts, draft, caller);
  assertVerificationTasks(facts, draft, caller);
  expect(draft.whole_game_rules_complete).toBe(false);
  expect(draft.unresolved_questions).not.toContain(
    "尚未证明输入读取与本范围后续判断之间的局部来源链。",
  );
}

function assertVerificationTasks(
  facts: Facts,
  draft: Sample["report"]["game_drafts"][number],
  caller: boolean,
) {
  const chainIndex = draft.rule_summaries.findIndex(
    (summary) =>
      summary.relation === "state-update-chain" &&
      summary.condition_ref === facts.rule.edge_ref,
  );
  expect(chainIndex).toBeGreaterThanOrEqual(0);
  expect(
    draft.verification_tasks.some(
      (task) =>
        task.target.type === "rule-behavior" &&
        task.target.rule_summary_index === chainIndex,
    ),
  ).toBe(true);
  if (!caller) {
    expect(
      draft.verification_tasks.some((task) =>
        ["control-meaning", "state-meaning", "outcome-meaning"].includes(
          task.target.type,
        ),
      ),
    ).toBe(false);
    return;
  }
  for (const [annotation, mask] of [
    ["consume", 128],
    ["other-mask", 64],
    ["whole-byte", null],
  ] as const) {
    const tasks = draft.verification_tasks.filter(
      (task) =>
        task.target.type === "control-meaning" &&
        task.target.annotation_id === annotation,
    );
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.target).toEqual({
      type: "control-meaning",
      annotation_id: annotation,
      access_ref: facts.input_ref,
      mask,
    });
    // The exact whole-byte use belongs to the new numeric source equation.
    if (mask === 128 || mask === null)
      expect(tasks[0]!.rule_summary_indices).toContain(chainIndex);
    else expect(tasks[0]!.rule_summary_indices).toEqual([]);
  }
  const state = draft.verification_tasks.filter(
    (task) =>
      task.target.type === "state-meaning" &&
      task.target.annotation_id === "state",
  );
  expect(state).toHaveLength(1);
  expect(state[0]!.target).toEqual({
    type: "state-meaning",
    annotation_id: "state",
    space: "snes-wram",
    address: facts.profile.ram_offset,
    at_point_ids: [facts.change.point.id, `snes-state:${facts.read.index}`],
  });
  expect(state[0]!.rule_summary_indices).toContain(chainIndex);
  for (const [annotation, kind] of [
    ["finish", "win"],
    ["advance", "progression"],
  ] as const) {
    const tasks = draft.verification_tasks.filter(
      (task) =>
        task.target.type === "outcome-meaning" &&
        task.target.annotation_id === annotation,
    );
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.target).toEqual({
      type: "outcome-meaning",
      annotation_id: annotation,
      edge_ref: facts.rule.edge_ref,
      kind,
    });
    expect(tasks[0]!.rule_summary_indices).toContain(chainIndex);
  }
  for (const task of draft.verification_tasks) {
    if (task.target.type === "control-meaning")
      expect(task.target.access_ref).toBe(facts.input_ref);
    if (task.target.type === "outcome-meaning")
      expect(task.target.edge_ref).toBe(facts.rule.edge_ref);
    if (task.target.type === "controller-layout")
      expect(
        draft.statements[task.target.statement_index]!.input_layout!.access_ref,
      ).toBe(facts.input_ref);
  }
}

function assertRuleSummaryInputs(
  sample: Sample,
  facts: Facts,
  draft: Sample["report"]["game_drafts"][number],
  caller: boolean,
) {
  const summaries = draft.rule_summaries.filter(
    (summary) =>
      summary.relation === "state-update-chain" &&
      summary.condition_ref === facts.rule.edge_ref,
  );
  expect(summaries).toHaveLength(1);
  const summary = summaries[0]!,
    originalParts = summary.inputs_and_guards.filter((part) =>
      part.mechanic_node_ids.includes(`effect:${facts.change.point.id}`),
    ),
    inputText = originalParts.map((part) => part.text).join(" "),
    register = summary.inputs_and_guards.filter((part) =>
      part.text.startsWith("寄存器操作数来源"),
    ),
    layouts = originalParts.filter(
      (part) => part.basis === "hardware-layout-hypothesis",
    );
  const fullSources = summary.inputs_and_guards.filter(
    (part) =>
      part.input_layout === undefined &&
      part.mechanic_node_ids.length === 1 &&
      part.mechanic_node_ids[0] === `input:${facts.input_ref}`,
  );
  expect(fullSources).toHaveLength(1);
  expect(fullSources[0]!.text).toContain("这里只证明来源依赖");
  expect(fullSources[0]!.text).toContain("不证明输入位对结果的贡献");
  expect(fullSources[0]!.source_refs).toContain(facts.input_ref);
  assertReferences(sample.source, fullSources[0]!.source_refs);
  const fullLayouts = summary.inputs_and_guards.filter(
    (part) =>
      part.input_layout?.access_ref === facts.input_ref &&
      part.input_layout.mask === null,
  );
  expect(fullLayouts).toHaveLength(1);
  expect(fullLayouts[0]).toMatchObject({
    basis: "hardware-layout-hypothesis",
    verification: "unverified-meaning",
    annotation_ids: [],
  });
  expect(register).toHaveLength(1);
  expect(register[0]!.text).toContain("A 逻辑低字节");
  expect(register[0]!.source_refs).toContain(facts.input_ref);
  expect(
    layouts.filter((part) => part.mechanic_node_ids.length === 2),
  ).toHaveLength(1);
  for (const part of layouts) {
    expect(part).toMatchObject({
      verification: "unverified-meaning",
      annotation_ids: [],
    });
    expect(part.text).toContain("自动读取通道 1 低字节");
    expect(part.text).toContain("A（$80）");
    expect(part.text).not.toContain("X（$40）");
    expect(part.source_refs).toEqual(
      expect.arrayContaining([
        facts.input_ref,
        facts.change.point.instruction_ref,
      ]),
    );
    for (const index of part.statement_indices) {
      const canonical = draft.statements[index]!;
      expect(canonical.basis).toBe("hardware-layout-hypothesis");
      expect(canonical.source_refs).toEqual(
        expect.arrayContaining(part.source_refs),
      );
    }
    assertReferences(sample.source, part.source_refs);
  }
  if (caller) {
    expect(inputText).toContain("Action");
    expect(inputText).not.toMatch(/OtherMaskAction|WholeByteAction/u);
    expect(register[0]!.annotation_ids).toEqual(["consume"]);
    for (const annotation of ["other-mask", "whole-byte"])
      expect(
        originalParts.flatMap((part) => part.annotation_ids),
      ).not.toContain(annotation);
    expect(fullSources[0]!.annotation_ids).toEqual(["whole-byte"]);
    expect(fullSources[0]!.text).toContain("WholeByteAction");
    expect(fullSources[0]!.verification).toBe("unverified-meaning");
    expect(
      summary.inputs_and_guards.flatMap((part) => part.annotation_ids),
    ).not.toContain("other-mask");
    expect(
      summary.candidate_results.map((part) => part.annotation_ids),
    ).toEqual([["finish"], ["advance"]]);
  } else expect(summary.candidate_results).toEqual([]);
  for (const other of sample.fixture.profiles.filter(
    (profile) => profile !== facts.profile,
  )) {
    const otherFacts = profileFacts(sample, other);
    for (const part of layouts) {
      expect(part.source_refs).not.toContain(otherFacts.input_ref);
      expect(part.source_refs).not.toContain(otherFacts.rule.edge_ref);
      expect(part.mechanic_node_ids).not.toContain(
        `effect:${otherFacts.change.point.id}`,
      );
    }
  }
}

function assertOutputSchema(sample: Sample, facts: Facts) {
  for (const registerInput of [
    { ...facts.change.register_inputs[0], mask: 0 },
    { ...facts.change.register_inputs[0], register: "x" },
    { ...facts.change.register_inputs[0], byte_position: 2 },
  ])
    expect(
      sample.wire.output({
        ...sample.evidence,
        normalized_result: {
          ...sample.report,
          state_changes: [
            { ...facts.change, register_inputs: [registerInput] },
          ],
        },
      }),
    ).toBe(false);
  const incomplete: Record<string, unknown> = { ...facts.change };
  delete incomplete.register_inputs;
  expect(
    sample.wire.output({
      ...sample.evidence,
      normalized_result: { ...sample.report, state_changes: [incomplete] },
    }),
  ).toBe(false);
  const provenance = sample.report.value_provenance!,
    operand = provenance.memory_register_operands!.find(
      (item) => item.point_id === facts.change.point.id,
    )!;
  for (const malformed of [
    { ...operand, sources: [null] },
    { ...operand, width_bits: 16 },
    { ...operand, register: "x" },
    { ...operand, before_value: 128 },
  ])
    expect(
      sample.wire.output({
        ...sample.evidence,
        normalized_result: {
          ...sample.report,
          value_provenance: {
            ...provenance,
            memory_register_operands: [malformed],
          },
        },
      }),
    ).toBe(false);
}

cliTest(
  "preserves direct SFC A-input consumption into TSB/TRB through CLI/default SDK without claiming copied bits or counterfactual influence",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-gameplay-register-input-",
    );
    const client = await connectTestMcp("cartridge-gameplay-register-input");
    const sample = await discover({ cli, client, workspace });
    expect(sample.fixture.profiles).toHaveLength(2);
    const facts = sample.fixture.profiles.map((profile) =>
      profileFacts(sample, profile),
    );
    expect(facts.map((item) => item.profile.operation)).toEqual(["TSB", "TRB"]);
    expect(sample.report.game_drafts).toHaveLength(1);
    const updates = new Set(facts.map((item) => item.change.point.id));
    for (const change of sample.report.state_changes)
      if (!updates.has(change.point.id))
        expect(change.register_inputs).toEqual([]);
    for (const item of facts) {
      assertConsumption(sample, item);
      assertDraft(sample, item, sample);
    }
    const described = await project({
      cli,
      client,
      workspace,
      parent: sample.parent,
      name: "register-input-caller",
      games: facts.map(callerGame),
    });
    expect(described.report.game_drafts).toHaveLength(2);
    for (const item of facts) {
      assertDraft(sample, item, described, true);
      const draft = described.report.game_drafts.find(
        (candidate) => candidate.game_id === item.profile.kind,
      );
      for (const other of facts.filter((candidate) => candidate !== item)) {
        expect(draft?.scope_point_ids).not.toContain(other.change.point.id);
        expect(
          draft?.statements.some((statement) =>
            statement.mechanic_node_ids.includes(`input:${other.input_ref}`),
          ),
        ).toBe(false);
      }
    }
    assertOutputSchema(sample, facts[0]!);
    expect(sample.digest(await readFile(sample.path))).toBe(
      sample.digest(sample.fixture.bytes),
    );
  },
);
