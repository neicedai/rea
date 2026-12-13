import { expect, it } from "vitest";
import { cartridgeGameplayReportSchema } from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { GameplayCausalIndex } from "./gameplayCausalSlice.js";
import { gameplayConditionText } from "./gameplayConditionText.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import { labelIndex } from "./gameplayDraftLabels.js";
import { gameplayUpdateChainStatements } from "./gameplayUpdateChainStatements.js";
import {
  nesStateChangeFixture,
  snesStateChangeFixture,
} from "./gameplayStateChanges.fixture.js";

const evidence = `ev_${"b".repeat(64)}`;
async function sample(
  platform: "nes" | "snes",
  program: readonly number[],
  flag: "n" | "v",
  m = true,
) {
  const fixture =
      platform === "nes"
        ? await nesStateChangeFixture(program, "trace")
        : await snesStateChangeFixture(program, { m }),
    report = cartridgeGameplayReportSchema.parse(
      projectCartridgeGameplay(fixture.source, evidence),
    ),
    rule = report.conditional_rules.find(
      (rule) =>
        rule.admission === "followed" &&
        rule.condition.flag === flag &&
        rule.condition.value &&
        rule.condition.predicate?.kind === "bit-test" &&
        rule.condition.predicate.expression === "operand",
    );
  if (rule === undefined)
    throw new Error("Missing native memory BIT condition");
  const bit = report.points.find((point) => point.mnemonic === "BIT")!,
    read = report.memory_accesses.find(
      (access) =>
        access.point_id === bit.id &&
        access.kind === "read" &&
        access.purpose === "data" &&
        rule.condition.subjects.some(
          (subject) => subject.access_ref === access.source_ref,
        ),
    )!,
    scope = new Set(report.points.map((point) => point.id)),
    index = new GameplayCausalIndex(report),
    slice = index.slice(rule, scope);
  return { ...fixture, report, rule, bit, read, scope, index, slice };
}
function statements(fixture: Awaited<ReturnType<typeof sample>>) {
  return gameplayUpdateChainStatements({
    index: fixture.index,
    rules: [fixture.rule],
    scope: fixture.scope,
    labels: labelIndex(undefined, new Map()),
    game: undefined,
    outcome_supports: new Map(),
    inputWrites: new Map(),
  });
}
function game(entry: string): GameplayGameInput {
  return {
    id: "selected",
    title: "Caller BIT candidate",
    entry_point_ids: [entry],
    objective: null,
    controls: [],
    variables: [],
    outcomes: [],
  };
}
function wordProgram() {
  const program: number[] = [],
    addresses: Record<string, number> = {},
    base = 0x808000;
  const emit = (name: string, ...bytes: number[]) => {
    addresses[name] = base + program.length;
    program.push(...bytes);
    return addresses[name]!;
  };
  emit("initial", 0xa9, 0xff, 0x7f);
  emit("seed", 0x8d, 0, 9);
  emit("byte", 0xe2, 0x20);
  emit("input", 0xad, 0x18, 0x42);
  emit("mask", 0x29, 0x80);
  emit("inputStore", 0x8d, 2, 9);
  emit("inputRead", 0xad, 2, 9);
  const guard = emit("guard", 0xf0, 0);
  emit("word", 0xc2, 0x20);
  emit("update", 0xee, 0, 9);
  emit("bit", 0x2c, 0, 9);
  emit("later", 0x9c, 0, 9);
  emit("branch", 0x30, 1);
  emit("fallthrough", 0xdb);
  emit("result", 0xa9, 1, 0);
  emit("candidate", 0x8d, 4, 9);
  const stop = emit("stop", 0xdb);
  program[guard - base + 1] = stop - guard - 2;
  return { program, addresses };
}

it.each([
  { platform: "nes", flag: "v", initial: 0x3f, branch: 0x70, bit: 6 },
  { platform: "snes", flag: "n", initial: 0x7f, branch: 0x30, bit: 7 },
] as const)(
  "renders the $platform BIT $flag operand and follows only its actual RAM read to an earlier update",
  async ({ platform, flag, initial, branch, bit }) => {
    const stop = platform === "nes" ? 2 : 0xdb,
      fixture = await sample(
        platform,
        [
          0xa9,
          initial,
          0x8d,
          0,
          9,
          0xee,
          0,
          9,
          0x2c,
          0,
          9,
          branch,
          1,
          stop,
          stop,
        ],
        flag,
      ),
      result = statements(fixture),
      text = gameplayConditionText(fixture.rule.condition);
    expect(text).toBe(`8 位操作数的第 ${bit} 位已设置`);
    expect(text).not.toMatch(/溢出|结果/u);
    expect(fixture.rule.condition.subjects).toEqual([
      expect.objectContaining({
        kind: "state-variable",
        relation: "actual-read",
        access_ref: fixture.read.source_ref,
        at_point_id: fixture.bit.id,
        role: "bit-operand",
        byte_position: 0,
        mask: 1 << bit,
      }),
    ]);
    expect(fixture.slice.has_update).toBe(true);
    expect(fixture.slice.terminal_flows).toHaveLength(1);
    expect(fixture.slice.terminal_flows[0]!.read_ref).toBe(
      fixture.read.source_ref,
    );
    expect(
      fixture.slice.changes.filter(
        (change) => change.operation === "increment",
      ),
    ).toHaveLength(1);
    expect(fixture.slice.memory_result).toBeNull();
    expect(fixture.slice.value_conditions).toEqual([]);
    expect(
      fixture.report.state_changes.some(
        (change) => change.point.id === fixture.bit.id,
      ),
    ).toBe(false);
    expect(
      fixture.report.mechanic_graph.nodes.some(
        (node) => node.kind === "effect" && node.point_id === fixture.bit.id,
      ),
    ).toBe(false);
    expect(fixture.report.mechanic_graph.links).toContainEqual(
      expect.objectContaining({
        kind: "read-condition",
        from: `memory-read:${fixture.read.source_ref}`,
        to: `condition:${fixture.rule.edge_ref}`,
        role: "bit-operand",
        mask: 1 << bit,
      }),
    );
    expect(result.statements[0]!.text).toContain("包含 1 次更新");
    expect(result.summaries[0]!.condition.text).toContain(text);
    expect(result.coveredReads.get(fixture.rule.edge_ref)).toEqual(
      new Set([fixture.read.source_ref]),
    );
  },
);

it("retains only the high-byte BIT sign subject while tracing both operands of its original word update", async () => {
  const literal = wordProgram(),
    fixture = await sample("snes", literal.program, "n", false),
    update = fixture.slice.changes.find(
      (change) => change.operation === "increment",
    )!;
  expect(fixture.rule.condition.predicate).toEqual({
    kind: "bit-test",
    expression: "operand",
    width_bits: 16,
    bit_index: 15,
    is_set: true,
  });
  expect(fixture.rule.condition.subjects).toEqual([
    expect.objectContaining({
      access_ref: `${fixture.bit.analysis_ref}/data_reads/1`,
      at_point_id: fixture.bit.id,
      address: 0x901,
      role: "bit-operand",
      byte_position: 1,
      mask: 128,
    }),
  ]);
  expect(update.operand_reads).toHaveLength(2);
  expect(
    fixture.slice.flows.filter(
      (flow) => flow.read_point_id === update.point.id,
    ),
  ).toHaveLength(2);
  expect(fixture.slice.terminal_flows.map((flow) => flow.address)).toEqual([
    0x901,
  ]);
  expect(statements(fixture).statements[0]!.text).toContain("包含 1 次更新");
  const high = fixture.report.game_drafts[0]!.state_summaries.find(
    (state) => state.address === 0x901,
  )!;
  expect(high.condition_uses).toContainEqual(
    expect.objectContaining({
      condition_ref: fixture.rule.edge_ref,
      at_point_id: fixture.bit.id,
      role: "bit-operand",
      mask: 128,
      byte_position: 1,
    }),
  );
  const clippedScope = new Set(fixture.scope);
  clippedScope.delete(update.point.id);
  expect(fixture.index.slice(fixture.rule, clippedScope).has_update).toBe(
    false,
  );
  const readScope = new Set(fixture.scope);
  readScope.delete(fixture.bit.id);
  expect(fixture.index.slice(fixture.rule, readScope).has_update).toBe(false);
});

it("keeps a pure BIT read as a condition and independent RAM association with zero updates or invented effects", async () => {
  const fixture = await sample(
      "snes",
      [0xa9, 0x80, 0x8d, 0, 9, 0x2c, 0, 9, 0x30, 1, 0xdb, 0xdb],
      "n",
    ),
    summaries = fixture.report.game_drafts[0]!.rule_summaries.filter(
      (summary) => summary.condition_ref === fixture.rule.edge_ref,
    );
  expect(fixture.slice.has_update).toBe(false);
  expect(fixture.slice.changes).toEqual([]);
  expect(fixture.slice.memory_result).toBeNull();
  expect(
    summaries.some((summary) => summary.relation === "state-update-chain"),
  ).toBe(false);
  expect(summaries.some((summary) => summary.relation === "memory-flow")).toBe(
    true,
  );
  expect(
    fixture.report.state_changes.map((change) => change.operation),
  ).toEqual(["store"]);
  expect(
    fixture.report.mechanic_graph.nodes.some(
      (node) => node.kind === "effect" && node.point_id === fixture.bit.id,
    ),
  ).toBe(false);
  expect(
    fixture.report.value_provenance?.conditions?.some(
      (root) => root.point_id === fixture.rule.branch.id,
    ) ?? false,
  ).toBe(false);
});

it("keeps an unknown direct BIT input V distinct from its chosen conditional branch and exact caller input meaning", async () => {
  const fixture = await sample(
      "snes",
      [0x2c, 0x18, 0x42, 0x70, 1, 0xdb, 0xdb],
      "v",
    ),
    raw = fixture.raw;
  if (!("discovery" in raw) || raw.discovery.status !== "derived")
    throw new Error("Missing original SFC discovery");
  const producer = raw.discovery.states.find(
    (state) => `/discovery/states/${state.index}` === fixture.bit.analysis_ref,
  );
  expect(producer).toMatchObject({
    status: "decoded",
    facts_after: { condition_flags: { overflow: null } },
  });
  expect(fixture.rule.condition.predicate_refs).toContain(
    `${fixture.bit.analysis_ref}/facts_after/condition_flags/overflow`,
  );
  expect(fixture.rule.condition.outcome_basis).toBe("source-condition");
  expect(fixture.rule.condition.subjects).toEqual([
    expect.objectContaining({
      kind: "input-read",
      relation: "actual-read",
      access_ref: fixture.read.source_ref,
      at_point_id: fixture.bit.id,
      role: "bit-operand",
      mask: 64,
    }),
  ]);
  expect(fixture.read.value).toBeNull();
  expect(fixture.report.state_changes).toEqual([]);
  expect(fixture.slice.has_update).toBe(false);
  const selected = game(fixture.source.entries[0]!.point_id!);
  for (const [id, mask, button] of [
    ["exact", 64, "OperandBitCandidate"],
    ["other", 1, "OtherBit"],
    ["whole", null, "WholeInput"],
  ] as const)
    selected.controls.push({
      id,
      access_ref: fixture.read.source_ref,
      mask,
      button,
      description: "Caller hypothesis only",
    });
  selected.outcomes.push({
    id: "candidate",
    edge_ref: fixture.rule.edge_ref,
    kind: "win",
    description: "Candidate on this exact V branch",
  });
  const late = {
      ...selected,
      id: "late",
      entry_point_ids: [fixture.rule.branch.id],
      controls: [],
      variables: [],
    },
    report = cartridgeGameplayReportSchema.parse(
      projectCartridgeGameplay(fixture.source, evidence, [selected, late]),
    ),
    draft = report.game_drafts[0]!,
    summary = draft.rule_summaries.find(
      (summary) =>
        summary.condition_ref === fixture.rule.edge_ref &&
        summary.relation === "condition",
    )!;
  const inputs = summary.inputs_and_guards.map((part) => part.text).join("\n");
  expect(inputs).toContain("OperandBitCandidate");
  expect(inputs).not.toMatch(/OtherBit|WholeInput/u);
  expect(summary.condition.text).toContain("8 位操作数的第 6 位已设置");
  expect(summary.condition.text).not.toContain("溢出");
  expect(summary.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  for (const id of ["other", "whole"])
    expect(
      draft.verification_tasks.find(
        (task) =>
          task.target.type === "control-meaning" &&
          task.target.annotation_id === id,
      )!.rule_summary_indices,
    ).toEqual([]);
  expect(draft.draft_text.split("玩法规则速览")[0]).toContain(
    "OperandBitCandidate",
  );
  expect(report.game_drafts[1]!.draft_text).not.toContain(
    "OperandBitCandidate",
  );
  expect(
    draft.rule_summaries
      .filter((summary) => summary.condition_ref !== fixture.rule.edge_ref)
      .flatMap((summary) => summary.candidate_results),
  ).toEqual([]);
});

it("preserves the input guard RAM card, original BIT-read labels and candidate edge across a later same-cell overwrite", async () => {
  const literal = wordProgram(),
    fixture = await sample("snes", literal.program, "n", false),
    update = fixture.slice.changes.find(
      (change) => change.operation === "increment",
    )!,
    later = fixture.report.points.find(
      (point) => point.address === literal.addresses.later,
    )!,
    selected = game(fixture.source.entries[0]!.point_id!);
  for (const [id, point, label] of [
    ["update", update.point.id, "OriginalWordUpdate"],
    ["read", fixture.bit.id, "OriginalBitRead"],
    ["later", later.id, "LaterOverwrite"],
  ] as const)
    selected.variables.push({
      id,
      space: "snes-wram",
      address: 0x901,
      at_point_ids: [point],
      label,
      description: "Caller meaning at one exact point",
    });
  const input = fixture.report.input_candidates[0]!;
  selected.controls.push({
    id: "action",
    access_ref: input.access_ref,
    mask: 128,
    button: "GuardAction",
    description: "Only the original guard bit",
  });
  selected.outcomes.push({
    id: "candidate",
    edge_ref: fixture.rule.edge_ref,
    kind: "win",
    description: "Caller word BIT candidate",
  });
  const report = cartridgeGameplayReportSchema.parse(
      projectCartridgeGameplay(fixture.source, evidence, [selected]),
    ),
    draft = report.game_drafts[0]!,
    chain = draft.rule_summaries.find(
      (summary) =>
        summary.condition_ref === fixture.rule.edge_ref &&
        summary.relation === "state-update-chain",
    )!,
    [statementIndex] = chain.condition.statement_indices,
    statement = draft.statements[statementIndex!]!;
  expect(statement.text).toContain("OriginalBitRead");
  expect(statement.text).toContain("OriginalWordUpdate");
  expect(statement.text).not.toContain("LaterOverwrite");
  expect(chain.inputs_and_guards.map((part) => part.text).join("\n")).toContain(
    "GuardAction",
  );
  expect(chain.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  const guard = report.conditional_rules.find((rule) =>
    rule.effects.some((effect) => effect.point.id === update.point.id),
  )!;
  expect(
    draft.rule_summaries.some(
      (summary) =>
        summary.condition_ref === guard.edge_ref &&
        summary.relation === "memory-flow",
    ),
  ).toBe(true);
  expect(
    chain.state_changes.some((part) =>
      part.mechanic_node_ids.includes(`effect:${later.id}`),
    ),
  ).toBe(false);
});
