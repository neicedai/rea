import type { Client } from "@modelcontextprotocol/client";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";

import { parseEvidence, type Evidence } from "../../../src/domain/evidence.js";
import { cartridgeGameplayReportSchema } from "../../../src/domain/gameplay/cartridgeGameplay.js";
import type { GameplayGameInput } from "../../../src/domain/gameplay/gameplayExplanation.js";
import {
  snesGameplayInputPairFixtureBytes,
  type SnesGameplayInputPairProfile,
} from "../../../src/domain/gameplay/snesGameplayInputPair.fixture.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { assertGameplayDraftSections } from "../../support/cartridgeGameplayDraftAssertions.js";
import { cliTest, type TestCli } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
  invokeMcpEvidence,
} from "../../support/cliMcpDelivery.js";

const point = (index: number) => `snes-state:${index}`,
  readRef = (index: number, byte = 0) =>
    `/discovery/states/${index}/data_reads/${byte}`,
  writeRef = (index: number) => `/discovery/ram_writes/${index}`;
function references(raw: unknown, refs: readonly string[]) {
  for (const ref of refs) {
    const value = ref
      .slice(1)
      .split("/")
      .reduce<unknown>((current, part) => {
        const key = part.replace(/~1/gu, "/").replace(/~0/gu, "~");
        return current !== null &&
          typeof current === "object" &&
          Object.hasOwn(current, key)
          ? (current as Record<string, unknown>)[key]
          : undefined;
      }, raw);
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
  const { cli, client, workspace, parent, name, games } = options,
    { contract } = await createToolDelivery(client, cli, workspace),
    wire = contract("analyze_cartridge_gameplay"),
    input = { source: parent, ...(games === undefined ? {} : { games }) },
    original = JSON.stringify(parent),
    path = join(workspace, `${name}.json`);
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
  expect(evidence.confidence).toBe("inferred");
  const report = cartridgeGameplayReportSchema.parse(
    evidence.normalized_result,
  );
  assertGameplayDraftSections(report, parent.normalized_result);
  expect(report.coverage.whole_game_rules_complete).toBe(false);
  return { evidence, wire, report };
}

async function discover(options: {
  cli: TestCli;
  client: Client;
  workspace: string;
}) {
  const { cli, client, workspace } = options,
    fixture = snesGameplayInputPairFixtureBytes("public"),
    path = join(workspace, "sfc-input-pair.sfc");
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
  const { contract } = await createToolDelivery(client, cli, workspace),
    wire = contract("discover_snes_code");
  expect(wire.input(request)).toBe(true);
  const run = await cli.run({
    arguments: ["discover-snes-code", JSON.stringify(request), "--json"],
  });
  expect(run.exitCode, run.stderr).toBe(0);
  expect(wire.output(run.json)).toBe(true);
  const parent = parseEvidence(run.json),
    source = snesCodeDiscoveryReportSchema.parse(parent.normalized_result),
    graph = source.discovery;
  if (graph.status !== "derived") throw new Error(graph.reason);
  const result = await project({
    ...options,
    parent,
    name: "sfc-input-pair-default",
  });
  // The inline source is retained before invoking its producer in this SDK session.
  assert.deepEqual(
    await invokeMcpEvidence(client, "discover_snes_code", request),
    parent,
  );
  expect(graph.termination).toBe("queue-exhausted");
  expect(graph.frontiers).toEqual([]);
  expect(graph.states.length).toBeLessThan(128);
  const at = (address: number) => {
    const states = graph.states.filter(
      (state) => state.status === "decoded" && state.address === address,
    );
    if (states.length !== 1 || states[0]?.status !== "decoded")
      throw new Error(`Expected one decoded state at ${address}`);
    return states[0];
  };
  return { ...result, parent, source, graph, fixture, path, at };
}
type Sample = Awaited<ReturnType<typeof discover>>;

function profileFacts(sample: Sample, profile: SnesGameplayInputPairProfile) {
  const earlier = sample.at(profile.earlier_input),
    later = sample.at(profile.later_input),
    writer = sample.at(profile.result_write),
    writes = writer.ram_writes.map((index) => sample.graph.ram_writes[index]!),
    refs = new Set(writes.map((write) => writeRef(write.index))),
    links = sample.report.input_pair_links.filter((link) =>
      refs.has(link.write_ref),
    );
  expect(links).toHaveLength(profile.width_bits);
  for (const state of [earlier, later])
    for (const read of state.data_reads)
      expect(read).toMatchObject({ source: "unavailable", value: null });
  expect(writes.every((write) => write.value === null)).toBe(true);
  for (const link of links) {
    const destinationByte = link.address - profile.result_offset,
      sourceByte = profile.kind === "word-xba" ? 1 - destinationByte : 0;
    expect(link).toMatchObject({
      earlier_input_ref: readRef(earlier.index, sourceByte),
      earlier_input_point_id: point(earlier.index),
      earlier_source_bit: link.target_bit,
      later_input_ref: readRef(later.index, sourceByte),
      later_input_point_id: point(later.index),
      later_source_bit: link.target_bit,
      space: "snes-wram",
      byte_position: destinationByte,
      truth_table: 2,
      relation: "local-path-bit-function",
    });
    expect(link.source_refs).toEqual(
      expect.arrayContaining([
        link.earlier_input_ref,
        link.later_input_ref,
        link.write_ref,
      ]),
    );
    references(sample.source, link.source_refs);
    for (const [operand, input] of [
      ["earlier", link.earlier_input_ref],
      ["later", link.later_input_ref],
    ] as const)
      expect(sample.report.mechanic_graph.links).toContainEqual(
        expect.objectContaining({
          from: `input:${input}`,
          to: `memory-write:${link.write_ref}`,
          kind: "input-pair-write",
          relation: "local-path-bit-function",
          byte_position: destinationByte,
          bit_mapping: {
            source_bit: link.target_bit,
            target_bit: link.target_bit,
          },
          input_pair: { operand, truth_table: 2 },
        }),
      );
  }
  return { earlier, later, writer, writes, links };
}

function assertSourceCoordinates(sample: Sample) {
  for (const profile of sample.fixture.profiles) {
    const { earlier, later, writes, links } = profileFacts(sample, profile);
    for (const state of [earlier, later])
      for (const [byte, read] of state.data_reads.entries()) {
        const input = sample.report.input_candidates.find(
          (candidate) => candidate.access_ref === readRef(state.index, byte),
        );
        expect(input?.button_mapping).toBeNull();
        expect(input?.layout_hypotheses).toContainEqual(
          expect.objectContaining({
            layout: "snes-standard-controller-auto",
            qualification: "standard-layout-hypothesis",
            byte: read.cpu_address === 0x4218 ? "low" : "high",
          }),
        );
      }
    if (profile.kind === "word-xba") {
      expect(
        writes.map((write) => [write.ram_offset, write.byte_index]),
      ).toEqual([
        [0x904, 0],
        [0x905, 1],
      ]);
      expect(
        links.find((link) => link.address === 0x904)?.earlier_input_ref,
      ).toBe(readRef(earlier.index, 1));
      expect(
        links.find((link) => link.address === 0x905)?.earlier_input_ref,
      ).toBe(readRef(earlier.index, 0));
    } else if (profile.kind === "port") {
      const operand = sample.at(profile.xor!);
      expect(operand.data_reads[0]).toMatchObject({
        source: "wram-port",
        cpu_address: 0x2180,
        ram_offset: 0x900,
        value: null,
      });
      expect(writes).toMatchObject([
        { cpu_address: 0x7e0901, ram_offset: 0x901, value: null },
      ]);
      expect(sample.report.memory_flows).toContainEqual(
        expect.objectContaining({
          address: 0x900,
          read_ref: readRef(operand.index),
          qualification: "local-path-last-writer",
        }),
      );
      for (const link of links)
        expect(link.source_refs).toContain(readRef(operand.index));
    }
  }
}

function mainCondition(sample: Sample) {
  const profile = sample.fixture.profiles[0]!,
    guard = sample.report.conditional_rules.find(
      (rule) =>
        rule.branch.address === profile.input_branch &&
        rule.admission === "followed" &&
        rule.effects.some(
          (effect) => effect.point.address === profile.increment,
        ),
    ),
    threshold = sample.report.conditional_rules.find(
      (rule) =>
        rule.branch.address === profile.threshold_branch &&
        rule.admission === "followed" &&
        rule.effects.some(
          (effect) => effect.point.address === profile.outcome_write,
        ),
    );
  if (guard === undefined || threshold === undefined)
    throw new Error("Missing actual guard/counter/threshold path");
  expect(guard.condition.predicate).toMatchObject({
    kind: "zero-test",
    width_bits: 8,
    operation_width_bits: 8,
    expression: "masked-result",
    mask: 128,
    equals_zero: false,
  });
  expect(threshold.condition.predicate).toMatchObject({
    kind: "comparison",
    operator: "eq",
    operand: { value: 1 },
  });
  return { profile, guard, threshold };
}

function callerGame(sample: Sample): GameplayGameInput {
  const { profile, threshold } = mainCondition(sample),
    { earlier, later, writer } = profileFacts(sample, profile);
  return {
    id: "sfc-pair",
    title: "Caller-described SFC action",
    objective: null,
    entry_point_ids: [point(sample.graph.roots[0]!.state_index)],
    controls: [
      {
        id: "earlier",
        access_ref: readRef(earlier.index),
        mask: 128,
        button: "ActionA",
        description: "Caller names the earlier read",
      },
      {
        id: "later",
        access_ref: readRef(later.index),
        mask: 128,
        button: "ActionA",
        description: "Caller names the later read",
      },
      {
        id: "earlier-other-mask",
        access_ref: readRef(earlier.index),
        mask: 64,
        button: "OtherMaskAction",
        description: "A different bit of the same earlier input byte",
      },
      {
        id: "later-whole-byte",
        access_ref: readRef(later.index),
        mask: null,
        button: "WholeByteAction",
        description: "The complete later byte has a separate caller label",
      },
    ],
    variables: [
      {
        id: "comparison",
        space: "snes-wram",
        address: 0x904,
        label: "InputComparison",
        description: "Caller describes this Boolean state",
        at_point_ids: [point(writer.index)],
      },
    ],
    outcomes: [
      {
        id: "finish",
        kind: "win",
        edge_ref: threshold.edge_ref,
        description: "Caller proposes victory at the actual counter threshold",
      },
    ],
  };
}

function assertChain(sample: Sample, result = sample.report, caller = false) {
  const { profile, guard, threshold } = mainCondition(sample),
    { earlier, later, writes } = profileFacts(sample, profile),
    draft = result.game_drafts[0]!,
    chain = draft.statements.find(
      (statement) =>
        statement.text.startsWith("输入来源与状态更新链") &&
        statement.source_refs.includes(threshold.edge_ref),
    );
  expect(chain).toMatchObject({
    basis: caller ? "caller-interpretation" : "static-derivation",
    verification: caller ? "unverified-meaning" : "machine-evidence",
  });
  expect(chain?.source_refs).toEqual(
    expect.arrayContaining([
      readRef(earlier.index),
      readRef(later.index),
      writeRef(writes[0]!.index),
      guard.edge_ref,
      threshold.edge_ref,
    ]),
  );
  expect(chain?.text).toContain("输入采样比较：");
  expect(chain?.text).toContain(
    "本次已选条件对较早→较晚原位接受的取值对为 0→1",
  );
  expect(chain?.text).not.toContain("按下变化候选");
  expect(chain?.text).not.toContain("同一标准手柄按钮");
  if (caller) {
    expect(chain?.annotation_ids).toEqual(
      expect.arrayContaining(["earlier", "later", "comparison", "finish"]),
    );
    expect(chain?.text).toContain("候选胜利");
    expect(chain?.text).toContain("ActionA");
    for (const other of sample.fixture.profiles.slice(1)) {
      const input = sample.at(other.earlier_input);
      expect(
        draft.statements.some((statement) =>
          statement.source_refs.includes(readRef(input.index)),
        ),
      ).toBe(false);
    }
  } else expect(chain?.text).not.toContain("候选胜利");
  references(sample.source, chain?.source_refs ?? []);
  assertRuleSummaryChain(sample, result, caller);
}

function assertRuleSummaryChain(
  sample: Sample,
  result: Sample["report"],
  caller: boolean,
) {
  const { profile, guard, threshold } = mainCondition(sample),
    { earlier, later } = profileFacts(sample, profile),
    draft = result.game_drafts[0]!;
  const direct = draft.rule_summaries.filter(
    (summary) =>
      summary.relation === "memory-flow" &&
      summary.condition_ref === guard.edge_ref,
  );
  expect(direct).toHaveLength(1);
  expect(
    direct[0]!.inputs_and_guards.flatMap((part) => part.source_refs),
  ).toEqual(
    expect.arrayContaining([readRef(earlier.index), readRef(later.index)]),
  );
  expect(
    direct[0]!.inputs_and_guards.map((part) => part.text).join(" "),
  ).toContain("0→1");
  const card = draft.rule_summaries.filter(
    (summary) =>
      summary.relation === "state-update-chain" &&
      summary.condition_ref === threshold.edge_ref,
  );
  expect(card).toHaveLength(1);
  expect(card[0]!.qualification).toBe("local-path-last-writer");
  expect(
    card[0]!.inputs_and_guards.flatMap((part) => part.source_refs),
  ).toEqual(
    expect.arrayContaining([
      readRef(earlier.index),
      readRef(later.index),
      guard.edge_ref,
    ]),
  );
  expect(
    card[0]!.inputs_and_guards.map((part) => part.text).join(" "),
  ).toContain("0→1");
  for (const summary of [direct[0]!, card[0]!]) {
    const inputText = summary.inputs_and_guards
        .map((part) => part.text)
        .join(" "),
      layouts = summary.inputs_and_guards.filter(
        (part) => part.basis === "hardware-layout-hypothesis",
      );
    expect(layouts).toHaveLength(2);
    for (const inputRef of [readRef(earlier.index), readRef(later.index)]) {
      const layout = layouts.filter(
        (part) =>
          part.input_layout?.access_ref === inputRef &&
          part.input_layout.mask === 0x80,
      );
      expect(layout).toHaveLength(1);
      expect(layout[0]!).toMatchObject({
        verification: "unverified-meaning",
        annotation_ids: [],
        input_layout: {
          layout: "snes-standard-controller-auto",
          access_ref: inputRef,
          mask: 0x80,
        },
      });
      expect(layout[0]!.text).toContain("自动读取通道 1 低字节");
      expect(layout[0]!.text).toContain("A（$80）");
      expect(layout[0]!.text).not.toContain("X（$40）");
      expect(layout[0]!.text).not.toContain("ActionA");
      for (const index of layout[0]!.statement_indices) {
        const canonical = draft.statements[index]!;
        expect(canonical.basis).toBe("hardware-layout-hypothesis");
        expect(canonical.source_refs).toEqual(
          expect.arrayContaining(layout[0]!.source_refs),
        );
      }
      references(sample.source, layout[0]!.source_refs);
    }
    if (caller) {
      expect(inputText).toContain("ActionA");
      expect(inputText).not.toMatch(/OtherMaskAction|WholeByteAction/u);
      for (const annotation of ["earlier-other-mask", "later-whole-byte"])
        expect(
          summary.inputs_and_guards.flatMap((part) => part.annotation_ids),
        ).not.toContain(annotation);
    }
    for (const foreign of sample.fixture.profiles.slice(1)) {
      const foreignInputs = [foreign.earlier_input, foreign.later_input].map(
        (address) => readRef(sample.at(address).index),
      );
      for (const layout of layouts) {
        for (const ref of foreignInputs) {
          expect(layout.source_refs).not.toContain(ref);
          expect(layout.mechanic_node_ids).not.toContain(`input:${ref}`);
        }
      }
    }
  }
  const increment = result.state_changes.find(
    (change) => change.point.address === profile.increment,
  );
  expect(increment).toBeDefined();
  expect(card[0]!.state_changes.flatMap((part) => part.source_refs)).toEqual(
    expect.arrayContaining(increment!.writes.map((write) => write.source_ref)),
  );
  expect(card[0]!.condition.source_refs).toContain(threshold.edge_ref);
  if (caller) {
    expect(card[0]!.candidate_results).toEqual([
      expect.objectContaining({
        basis: "caller-interpretation",
        verification: "unverified-meaning",
        annotation_ids: ["finish"],
      }),
    ]);
    expect(card[0]!.candidate_results[0]!.text).toContain("候选胜利");
  } else expect(card[0]!.candidate_results).toEqual([]);
  for (const summary of draft.rule_summaries)
    if (summary.condition_ref !== threshold.edge_ref)
      expect(summary.candidate_results).toEqual([]);
  assertVerificationTasks(sample, result, caller);
}

function assertVerificationTasks(
  sample: Sample,
  result: Sample["report"],
  caller: boolean,
) {
  const { profile, guard, threshold } = mainCondition(sample),
    { earlier, later } = profileFacts(sample, profile),
    draft = result.game_drafts[0]!,
    direct = draft.rule_summaries.findIndex(
      (summary) =>
        summary.relation === "memory-flow" &&
        summary.condition_ref === guard.edge_ref,
    ),
    chain = draft.rule_summaries.findIndex(
      (summary) =>
        summary.relation === "state-update-chain" &&
        summary.condition_ref === threshold.edge_ref,
    );
  for (const index of [direct, chain]) {
    expect(index).toBeGreaterThanOrEqual(0);
    const tasks = draft.verification_tasks.filter(
      (task) =>
        task.target.type === "rule-behavior" &&
        task.target.rule_summary_index === index,
    );
    expect(tasks.length).toBeGreaterThan(0);
    expect(
      tasks[0]!.statement_indices.some((index) =>
        draft.statements[index]!.text.includes("0→1"),
      ),
    ).toBe(true);
  }
  for (const ref of [readRef(earlier.index), readRef(later.index)]) {
    const layouts = draft.verification_tasks.filter(
      (task) =>
        task.target.type === "controller-layout" &&
        draft.statements[task.target.statement_index]!.input_layout
          ?.access_ref === ref &&
        draft.statements[task.target.statement_index]!.input_layout!.mask ===
          128,
    );
    expect(layouts).toHaveLength(1);
    expect(layouts[0]!.rule_summary_indices).toEqual(
      expect.arrayContaining([direct, chain]),
    );
  }
  if (!caller) {
    expect(
      draft.verification_tasks.some(
        (task) =>
          task.target.type === "control-meaning" ||
          task.target.type === "outcome-meaning" ||
          task.target.type === "state-meaning",
      ),
    ).toBe(false);
    return;
  }
  for (const [annotation, ref, mask] of [
    ["earlier", readRef(earlier.index), 128],
    ["later", readRef(later.index), 128],
    ["earlier-other-mask", readRef(earlier.index), 64],
    ["later-whole-byte", readRef(later.index), null],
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
      access_ref: ref,
      mask,
    });
    if (mask === 128)
      expect(tasks[0]!.rule_summary_indices).toEqual(
        expect.arrayContaining([direct, chain]),
      );
    else expect(tasks[0]!.rule_summary_indices).toEqual([]);
  }
  const outcomes = draft.verification_tasks.filter(
    (task) => task.target.type === "outcome-meaning",
  );
  expect(outcomes).toHaveLength(1);
  expect(outcomes[0]!.target).toEqual({
    type: "outcome-meaning",
    annotation_id: "finish",
    edge_ref: threshold.edge_ref,
    kind: "win",
  });
  expect(outcomes[0]!.rule_summary_indices).toContain(chain);
  expect(outcomes[0]!.rule_summary_indices).not.toContain(direct);
  for (const task of draft.verification_tasks)
    if (task.target.type === "controller-layout") {
      const layout =
        draft.statements[task.target.statement_index]!.input_layout!;
      expect([readRef(earlier.index), readRef(later.index)]).toContain(
        layout.access_ref,
      );
      if (layout.mask !== 128) {
        expect(task.rule_summary_indices).not.toContain(direct);
        expect(task.rule_summary_indices).not.toContain(chain);
      }
    }
}

function assertConditionRows(sample: Sample) {
  const profile = sample.fixture.profiles[0]!,
    guards = sample.report.conditional_rules.filter(
      (rule) =>
        rule.branch.address === profile.input_branch &&
        rule.admission === "followed",
    ),
    writer = sample.at(profile.result_write);
  expect(guards).toHaveLength(2);
  for (const rule of guards) {
    expect(rule.condition.predicate).toEqual({
      kind: "zero-test",
      width_bits: 8,
      operation_width_bits: 8,
      expression: "masked-result",
      mask: 128,
      equals_zero: rule.condition.value,
    });
    expect(rule.condition.predicate_refs).toEqual(
      expect.arrayContaining([
        `/discovery/states/${sample.at(profile.input_mask).index}/instruction`,
        readRef(sample.at(profile.result_read).index),
        writeRef(writer.ram_writes[0]!),
        readRef(sample.at(profile.earlier_input).index),
        readRef(sample.at(profile.later_input).index),
      ]),
    );
    references(sample.source, rule.condition.predicate_refs);
    const statement = sample.report.game_drafts[0]!.statements.find(
      (entry) =>
        entry.text.startsWith("输入采样比较：") &&
        entry.source_refs.includes(rule.edge_ref),
    );
    expect(statement).toBeDefined();
    expect(statement!.text).toContain(
      `本次已选条件对较早→较晚原位接受的取值对为 ${rule.condition.value ? "0→0、1→0、1→1" : "0→1"}`,
    );
    expect(statement!.text).not.toContain("仅确认这些位参与条件");
    references(sample.source, statement!.source_refs);
  }
}

function assertOutputSchema(sample: Sample) {
  const original = sample.report.input_pair_links[0];
  if (original === undefined)
    throw new Error("Missing SFC pair output schema case");
  for (const malformed of [
    { ...original, earlier_source_bit: 8 },
    { ...original, target_bit: 8 },
    { ...original, byte_position: 2 },
    { ...original, address: 0x20000 },
    { ...original, truth_table: 3 },
    { ...original, space: "nes-ram" },
    { ...original, relation: "conditional-trace-bit-function" },
  ])
    expect(
      sample.wire.output({
        ...sample.evidence,
        normalized_result: { ...sample.report, input_pair_links: [malformed] },
      }),
    ).toBe(false);
}

cliTest(
  "connects unknown SFC two-read bit functions through physical WRAM writes and guards to scoped candidate outcomes",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-gameplay-sfc-input-pair-",
      ),
      client = await connectTestMcp("cartridge-gameplay-sfc-input-pair"),
      sample = await discover({ cli, client, workspace });
    assertSourceCoordinates(sample);
    assertChain(sample);
    assertConditionRows(sample);
    assertOutputSchema(sample);
    const described = await project({
      cli,
      client,
      workspace,
      parent: sample.parent,
      name: "sfc-input-pair-caller",
      games: [callerGame(sample)],
    });
    assertChain(sample, described.report, true);
    const digest = (bytes: Uint8Array) =>
      createHash("sha256").update(bytes).digest("hex");
    expect(digest(await readFile(sample.path))).toBe(
      digest(sample.fixture.bytes),
    );
  },
);
