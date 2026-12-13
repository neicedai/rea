import { expect, it } from "vitest";
import {
  cartridgeGameplayReportSchema,
  type GameplaySource,
  type CartridgeGameplayReport,
  type GameplayNode,
  type GameplayTransfer,
} from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import {
  gameplayDraftSchema,
  type GameplayGameInput,
} from "./gameplayExplanation.js";
import { gameplayDraftCoverageIndex } from "./gameplayDraftCoverage.js";
import { gameplayScopedDraftFacts } from "./gameplayDraftOrganization.js";
import { gameplayUpdateChainFixture } from "./gameplayUpdateChain.fixture.js";
import { nesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { snesGameplayFixture } from "./snesGameplay.fixture.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";

const evidence = `ev_${"a".repeat(64)}`;
const topics = [
  "objective",
  "controls",
  "state",
  "mechanic",
  "progression",
  "win-loss",
];
function node(id: string, mnemonic = "STP"): GameplayNode {
  return {
    point: {
      id,
      kind: "instruction",
      address: 0x808000,
      mnemonic,
      file_offsets: [512],
      analysis_ref: `/states/${id}`,
      context_ref: `/states/${id}/context`,
      instruction_ref: `/states/${id}/instruction`,
    },
    accesses: [],
    width_bits: 8,
    input_candidates: [],
  };
}
function transfer(from: string, to: string | null): GameplayTransfer {
  return {
    id: `${from}-edge`,
    from,
    to,
    target_address: 0x808000,
    kind: "sequential",
    indirect: false,
    admission: to === null ? "unresolved" : "followed",
    condition: null,
    source_ref: `/edges/${from}`,
    unresolved_reason: to === null ? "Unresolved literal target" : null,
  };
}
function source(): GameplaySource {
  return {
    platform: "snes",
    status: "derived",
    artifact: { path: "/literal.smc", sha256: "b".repeat(64) },
    termination: "queue-exhausted",
    entries: [
      { address: 0x808000, point_id: "selected", source_ref: "/roots/0" },
      { address: 0x808000, point_id: "other", source_ref: "/roots/1" },
    ],
    nodes: [node("selected"), node("other")],
    transfers: [],
    frontier_refs: [],
    pending_refs: [],
    limitations: [],
  };
}
function game(entry = "selected"): GameplayGameInput {
  return {
    id: entry,
    title: `Caller ${entry}`,
    entry_point_ids: [entry],
    controls: [],
    variables: [],
    outcomes: [],
    objective: null,
  };
}
function project(original: GameplaySource, games?: GameplayGameInput[]) {
  return cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(original, evidence, games),
  );
}

it("partitions every unchanged canonical statement and question into six fixed chapters with explicit interpretation bases", async () => {
  const fixture = await gameplayUpdateChainFixture("sfc-two-updates"),
    initial = project(fixture.source),
    input = initial.input_candidates[0]!,
    rule = initial.conditional_rules.find(
      (rule) => rule.admission === "followed",
    )!,
    selected = game(fixture.source.entries[0]!.point_id!);
  selected.objective = { text: "Candidate goal", source_refs: [rule.edge_ref] };
  selected.controls.push({
    id: "candidate-control",
    access_ref: input.access_ref,
    mask: 128,
    button: "Candidate button",
    description: "Unverified action",
  });
  selected.outcomes.push({
    id: "candidate-win",
    edge_ref: rule.edge_ref,
    kind: "win",
    description: "Unverified finish",
  });
  const report = project(fixture.source, [selected]),
    draft = report.game_drafts[0]!;
  expect(draft.sections.map((section) => section.topic)).toEqual(topics);
  expect(draft.sections.map((section) => section.title)).toEqual([
    "目标",
    "按键与输入",
    "状态变量与变化",
    "关联规则",
    "推进与重开",
    "胜负",
  ]);
  const statementIndices = draft.sections.flatMap(
      (section) => section.statement_indices,
    ),
    questionIndices = draft.sections.flatMap(
      (section) => section.question_indices,
    );
  expect([...statementIndices].sort((a, b) => a - b)).toEqual(
    draft.statements.map((_, index) => index),
  );
  expect([...questionIndices].sort((a, b) => a - b)).toEqual(
    draft.unresolved_questions.map((_, index) => index),
  );
  const labels = {
    "static-derivation": "机器推导",
    "caller-interpretation": "调用者解释（待验证）",
    "hardware-layout-hypothesis": "硬件布局假设（待验证）",
  };
  for (const section of draft.sections) {
    for (const index of section.statement_indices) {
      const statement = draft.statements[index]!;
      expect(statement.topic).toBe(section.topic);
      expect(draft.draft_text).toContain(
        `【${labels[statement.basis]}】${statement.text}`,
      );
      expect(statement.source_refs.length).toBeGreaterThan(0);
    }
    expect(section.question_indices.length).toBeGreaterThan(0);
  }
  expect(draft.draft_text).toContain(
    "本章尚无已保留说明；不代表对应玩法不存在。",
  );
  expect(draft.draft_text).toContain("调用者候选");
  expect(draft.meaning_verification).toBe("unverified");
  expect(draft.whole_game_rules_complete).toBe(false);
});

it("rejects malformed chapter partitions instead of silently dropping or reassigning canonical facts", () => {
  const selected = game();
  selected.objective = {
    text: "Candidate objective",
    source_refs: ["/roots/0"],
  };
  const draft = project(source(), [selected]).game_drafts[0]!;
  for (const mutate of [
    (candidate: typeof draft) =>
      candidate.sections[0].statement_indices.push(0),
    (candidate: typeof draft) => {
      candidate.sections[0].statement_indices = [];
    },
    (candidate: typeof draft) => {
      candidate.sections[0].statement_indices = [99];
    },
    (candidate: typeof draft) => {
      candidate.sections[0].statement_indices = [];
      candidate.sections[1].statement_indices = [0];
    },
    (candidate: typeof draft) =>
      candidate.sections[1].question_indices.push(
        candidate.sections[0].question_indices[0]!,
      ),
    (candidate: typeof draft) => {
      candidate.sections[0].question_indices = [];
    },
    (candidate: typeof draft) =>
      candidate.sections[0].question_indices.push(999),
  ]) {
    const candidate = structuredClone(draft);
    mutate(candidate);
    expect(gameplayDraftSchema.safeParse(candidate).success).toBe(false);
  }
  expect(gameplayDraftSchema.safeParse({ ...draft, extra: true }).success).toBe(
    false,
  );
});

it("uses admitted noncyclic update ancestry for missing questions without calling the result a copied or influential input", async () => {
  const fixture = await gameplayUpdateChainFixture("sfc-two-updates"),
    draft = project(fixture.source).game_drafts[0]!;
  expect(
    draft.statements.some((statement) =>
      statement.text.startsWith("输入来源与状态更新链"),
    ),
  ).toBe(true);
  expect(draft.unresolved_questions.join(" ")).not.toContain(
    "尚未证明输入读取",
  );
  expect(draft.unresolved_questions.join(" ")).not.toContain(
    "尚未保留该来源被后续判断使用",
  );
  expect(draft.unresolved_questions.join(" ")).toContain("更新后的具体位贡献");
  expect(draft.unresolved_questions.join(" ")).toContain(
    "玩家反复进行的核心操作",
  );
  expect(draft.unresolved_questions.join(" ")).toContain("胜负");
});

it("counts each scoped input's admitted direct and copy proof without letting an unrelated input hide missing provenance", () => {
  const reads: CartridgeGameplayReport["input_candidates"] = [
    "/input/linked",
    "/input/unlinked",
  ].map((access_ref, index) => ({
    id: `input${index}`,
    access_ref,
    point_id: `p${index}`,
    cpu_address: 0x4016,
    address: 0x4016,
    value: null,
    bits: null,
    button_mapping: null,
    layout_hypotheses: [],
    interpretation: "controller-register-read-candidate" as const,
  }));
  const facts = gameplayScopedDraftFacts({
    clues: {
      input_candidates: reads,
      memory_accesses: [],
      input_result_links: [],
      input_bit_links: [],
      input_pair_links: [],
    },
    rules: [],
    scope: new Set(["p0", "p1"]),
    input_write_refs: reads.map((read) => read.access_ref),
    copied_input_refs: [reads[0]!.access_ref],
    updated_input_refs: [],
    layout_statements: 0,
    update_boundaries: [],
  });
  expect(facts.copied_input_conditions).toBe(true);
  expect(facts.unlinked_input_reads).toBe(1);
  expect(facts.unlinked_input_writes).toBe(1);
  const disjoint = gameplayScopedDraftFacts({
    clues: {
      input_candidates: [reads[0]!],
      memory_accesses: [],
      input_result_links: [],
      input_bit_links: [],
      input_pair_links: [],
    },
    rules: [],
    scope: new Set(["p0"]),
    input_write_refs: [reads[0]!.access_ref],
    copied_input_refs: [],
    updated_input_refs: [],
    layout_statements: 0,
    update_boundaries: [],
  });
  expect(disjoint.unlinked_input_reads).toBe(1);
});

it("retains independent machine overviews and meaning questions alongside caller-labelled state statements", async () => {
  const fixture = await nesStateChangeFixture(
      [0xa9, 0, 0x85, 0, 0x02],
      "trace",
    ),
    selected = game(fixture.source.entries[0]!.point_id!),
    write = fixture.source.nodes.find((node) =>
      node.accesses.some(
        (access) => access.kind === "write" && access.purpose === "data",
      ),
    )!;
  selected.variables.push({
    id: "state",
    space: "nes-ram",
    address: 0,
    label: "Caller resource",
    description: "Unverified",
    at_point_ids: [write.point.id],
  });
  const draft = project(fixture.source, [selected]).game_drafts[0]!;
  expect(draft.statements).not.toEqual([]);
  const overviewIndices = new Set(
      draft.state_summaries.flatMap((state) => state.statement_indices),
    ),
    originalStatements = draft.statements.filter(
      (_statement, index) => !overviewIndices.has(index),
    );
  expect(overviewIndices.size).toBeGreaterThan(0);
  expect(originalStatements.length).toBeGreaterThan(0);
  expect(
    originalStatements.every(
      (statement) => statement.basis === "caller-interpretation",
    ),
  ).toBe(true);
  for (const index of overviewIndices)
    expect(draft.statements[index]).toMatchObject({
      topic: "state",
      basis: "static-derivation",
      verification: "machine-evidence",
      annotation_ids: [],
    });
  expect(draft.unresolved_questions.join(" ")).not.toContain(
    "尚无输入、RAM 状态变化或条件规则等独立机器线索",
  );
  expect(draft.unresolved_questions.join(" ")).toContain(
    "游戏用途仍待独立验证",
  );
  expect(draft.unresolved_questions.join(" ")).toContain(
    "本范围尚无可确认的目标说明",
  );
});

it("does not let a caller-only objective create machine clues or suppress empty chapters", async () => {
  const fixture = await nesStateChangeFixture([0x02], "trace"),
    selected = game(fixture.source.nodes[0]!.point.id);
  selected.objective = {
    text: "Only a caller goal",
    source_refs: [fixture.source.nodes[0]!.point.analysis_ref],
  };
  const report = project(fixture.source, [selected]),
    draft = report.game_drafts[0]!;
  expect(report.state_changes).toEqual([]);
  expect(report.conditional_rules).toEqual([]);
  expect(draft.statements).toHaveLength(1);
  expect(draft.unresolved_questions.join(" ")).toContain(
    "尚无输入、RAM 状态变化或条件规则等独立机器线索",
  );
  expect(draft.unresolved_questions.join(" ")).toContain(
    "调用者给出的目标解释",
  );
  expect(draft.unresolved_questions.join(" ")).toContain(
    "尚无可解释为游戏状态的 RAM",
  );
  for (const section of draft.sections.slice(1))
    expect(section.statement_indices).toEqual([]);
  expect(draft.draft_text).not.toContain("需继续覆盖这些相关路径");
});

it("assigns gaps only through explicit point ownership and keeps unlocated source gaps separate from game scope", () => {
  const original: GameplaySource = {
    ...source(),
    frontier_refs: [
      "/frontiers/other",
      "/frontiers/shared",
      "/frontiers/unlocated",
      "/stop",
    ],
    pending_refs: ["/pending/other", "/pending/omitted", "/stop"],
    transfers: [transfer("selected", null), transfer("other", null)],
    coverage_ownership: [
      { source_ref: "/frontiers/other", point_ids: ["other"] },
      { source_ref: "/frontiers/shared", point_ids: ["selected", "other"] },
      { source_ref: "/frontiers/unlocated", point_ids: [] },
      { source_ref: "/pending/other", point_ids: ["other"] },
      { source_ref: "/stop", point_ids: ["other"] },
    ],
  };
  const report = project(original, [game()]),
    draft = report.game_drafts[0]!;
  expect(draft.scope_point_ids).toEqual(["selected"]);
  expect(draft.coverage).toEqual({
    source_status: "derived",
    frontier_refs: ["/frontiers/shared"],
    pending_refs: [],
    unresolved_transfer_refs: ["/edges/selected"],
    unassigned_frontier_refs: ["/frontiers/unlocated"],
    unassigned_pending_refs: ["/pending/omitted"],
  });
  expect(draft.unresolved_questions.join(" ")).toContain("归属未确定");
  expect(draft.unresolved_questions.join(" ")).toContain("停止或边界记录");
  const foreignOnly = project(
    {
      ...original,
      transfers: [],
      frontier_refs: ["/stop"],
      pending_refs: [],
      coverage_ownership: [{ source_ref: "/stop", point_ids: ["other"] }],
    },
    [game()],
  ).game_drafts[0]!;
  expect(foreignOnly.coverage.frontier_refs).toEqual([]);
  expect(foreignOnly.coverage.unassigned_frontier_refs).toEqual([]);
  expect(foreignOnly.unresolved_questions.join(" ")).not.toContain(
    "停止或边界记录",
  );
  const omitted = gameplayDraftCoverageIndex({
    ...source(),
    frontier_refs: ["/gap"],
  })(new Set(["selected"]));
  expect(omitted.frontier_refs).toEqual([]);
  expect(omitted.unassigned_frontier_refs).toEqual(["/gap"]);
});

it("rejects foreign, duplicate and nonexistent coverage owners without treating matching CPU addresses as point identity", () => {
  for (const coverage_ownership of [
    [{ source_ref: "/foreign", point_ids: ["selected"] }],
    [
      { source_ref: "/gap", point_ids: [] },
      { source_ref: "/gap", point_ids: ["selected"] },
    ],
    [{ source_ref: "/gap", point_ids: ["same-address-different-analysis"] }],
  ])
    expect(() =>
      project({ ...source(), frontier_refs: ["/gap"], coverage_ownership }),
    ).toThrow(/coverage ownership/u);
});

it("retains real DMA WRAM evidence in missing questions without promoting its transfer writes to CPU state effects", async () => {
  const fixture = await snesGameplayFixture("dma-byte"),
    original = adaptSnesGameplaySource(fixture.report),
    report = project(original),
    draft = report.game_drafts[0]!,
    write = report.memory_accesses.find(
      (access) =>
        access.purpose === "transfer" &&
        access.space === "snes-wram" &&
        access.kind === "write",
    )!;
  expect(write).toMatchObject({
    address: 0x905,
    value: 7,
    purpose: "transfer",
  });
  const facts = gameplayScopedDraftFacts({
    clues: report,
    rules: report.conditional_rules,
    scope: new Set(draft.scope_point_ids),
    input_write_refs: [],
    copied_input_refs: [],
    updated_input_refs: [],
    layout_statements: 0,
    update_boundaries: [],
  });
  expect(report.input_candidates).toEqual([]);
  expect(report.conditional_rules).toEqual([]);
  expect(facts.state_accesses).toBe(0);
  expect(facts.retained_nonstack_ram_accesses).toBeGreaterThan(0);
  expect(draft.unresolved_questions.join(" ")).not.toContain(
    "尚无输入、RAM 状态变化或条件规则等独立机器线索",
  );
  expect(draft.unresolved_questions.join(" ")).not.toContain(
    "尚无可解释为游戏状态的 RAM",
  );
  expect(draft.unresolved_questions.join(" ")).toContain(
    "已保留非栈 RAM 访问记录",
  );
  expect(
    report.state_changes.some((change) => change.point.id === write.point_id),
  ).toBe(false);
  expect(report.state_variables).toMatchObject([
    {
      address: 0x905,
      semantic_role: null,
      condition_refs: [],
      write_refs: [write.source_ref],
    },
  ]);
  expect(
    report.points.find((point) => point.id === write.point_id),
  ).toMatchObject({ kind: "transfer", mnemonic: null, instruction_ref: null });
});
