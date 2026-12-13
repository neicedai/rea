import { expect, it } from "vitest";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import {
  gameplayDraftSchema,
  gameplayMechanicGraphSchema,
  type GameplayDraft,
  type GameplayGameInput,
  type GameplayRuleSummary,
  type GameplayRuleSummaryPart,
  type GameplayStatement,
} from "./gameplayExplanation.js";
import {
  organizeGameplayDraft,
  type GameplayDraftFacts,
} from "./gameplayDraftOrganization.js";
import { gameplayRuleReadingText } from "./gameplayRuleReadingText.js";

const game: GameplayGameInput = {
  id: "example-game",
  title: "候选游戏",
  entry_point_ids: ["entry"],
  controls: [],
  variables: [],
  outcomes: [],
  objective: null,
};
const coverage: GameplayDraft["coverage"] = {
  source_status: "derived",
  frontier_refs: [],
  pending_refs: [],
  unresolved_transfer_refs: [],
  unassigned_frontier_refs: [],
  unassigned_pending_refs: [],
};
const facts: GameplayDraftFacts = {
  input_reads: 1,
  input_writes: 1,
  unlinked_input_reads: 0,
  unlinked_input_writes: 0,
  direct_input_conditions: true,
  copied_input_conditions: false,
  updated_input_conditions: false,
  result_bit_relations: 0,
  trusted_samples: 0,
  layout_statements: 1,
  state_accesses: 1,
  retained_nonstack_ram_accesses: 1,
  rule_count: 1,
  update_boundaries: [],
};
type Provenance = [string[], string[], string[]];
function statement(
  topic: GameplayStatement["topic"],
  basis: GameplayStatement["basis"],
  text: string,
  [source_refs, annotation_ids, mechanic_node_ids]: Provenance,
): GameplayStatement {
  return {
    topic,
    basis,
    text,
    verification:
      basis === "static-derivation" ? "machine-evidence" : "unverified-meaning",
    source_refs,
    annotation_ids,
    mechanic_node_ids,
  };
}
const statements: GameplayStatement[] = [
  statement(
    "mechanic",
    "caller-interpretation",
    "原始混合段落：输入位参与判断；调用者将动作称为跳跃。",
    [["/condition/0", "/input/0"], ["control"], ["input", "condition"]],
  ),
  statement(
    "state",
    "caller-interpretation",
    "原始混合段落：RAM 被写入；调用者将变量称为分数。",
    [["/write/0"], ["variable"], ["variable"]],
  ),
  statement("controls", "hardware-layout-hypothesis", "原始布局候选。", [
    ["/input/0"],
    [],
    ["input"],
  ]),
  statement("win-loss", "caller-interpretation", "原始调用者胜负候选。", [
    ["/condition/0"],
    ["outcome"],
    ["condition"],
  ]),
];
function part(
  index: number,
  text: string,
  basis: GameplayRuleSummaryPart["basis"],
  [source_refs, annotation_ids, mechanic_node_ids]: Provenance,
): GameplayRuleSummaryPart {
  return {
    statement_indices: [index],
    text,
    basis,
    verification:
      basis === "static-derivation" ? "machine-evidence" : "unverified-meaning",
    source_refs,
    annotation_ids,
    mechanic_node_ids,
  };
}
function summary(): GameplayRuleSummary {
  return {
    condition_ref: "/condition/0",
    relation: "state-update-chain",
    qualification: "local-path-last-writer",
    inputs_and_guards: [
      part(0, "调用者动作候选：跳跃。", "caller-interpretation", [
        ["/input/0"],
        ["control"],
        ["input"],
      ]),
      part(2, "标准布局中的按键候选。", "hardware-layout-hypothesis", [
        ["/input/0"],
        [],
        ["input"],
      ]),
    ],
    state_changes: [
      part(1, "局部代码写入 RAM。", "static-derivation", [
        ["/write/0"],
        [],
        ["variable"],
      ]),
      part(1, "调用者状态候选：分数。", "caller-interpretation", [
        ["/write/0"],
        ["variable"],
        ["variable"],
      ]),
    ],
    condition: part(0, "保留的输入位参与当前比较。", "static-derivation", [
      ["/condition/0"],
      [],
      ["condition"],
    ]),
    candidate_results: [
      part(3, "调用者胜利候选，尚待验证。", "caller-interpretation", [
        ["/condition/0"],
        ["outcome"],
        ["condition"],
      ]),
    ],
    boundaries: ["只证明保留的局部路径；未验证实际玩家动作。"],
  };
}
function draft(
  rule_summaries: GameplayRuleSummary[] = [summary()],
  allocation?: GameplayAllocation,
): GameplayDraft {
  return {
    game_id: game.id,
    title: game.title,
    identity: "caller-defined",
    interpretation_origin: "caller-and-hardware-layout-hypothesis",
    meaning_verification: "unverified",
    entry_point_ids: game.entry_point_ids,
    scope_point_ids: ["entry"],
    statements,
    rule_summaries,
    state_summaries: [],
    verification_tasks: [],
    coverage,
    ...organizeGameplayDraft({
      title: game.title,
      game,
      statements,
      rule_summaries,
      coverage,
      facts,
      allocation,
    }),
    whole_game_rules_complete: false,
  };
}

it("keeps summary part provenance distinct from mixed canonical paragraphs", () => {
  const value = draft();
  expect(gameplayDraftSchema.parse(value)).toEqual(value);
  const rule = value.rule_summaries[0]!;
  expect(value.statements[rule.condition.statement_indices[0]!]?.basis).toBe(
    "caller-interpretation",
  );
  expect(rule.condition).toMatchObject({
    basis: "static-derivation",
    verification: "machine-evidence",
    annotation_ids: [],
  });
  expect(rule.state_changes.map((part) => part.basis)).toEqual([
    "static-derivation",
    "caller-interpretation",
  ]);
  expect(rule.inputs_and_guards[1]?.verification).toBe("unverified-meaning");
});

it("rejects unsupported summary provenance and malformed statement ownership", () => {
  const mutations: ((value: GameplayDraft) => void)[] = [
    (value) => value.rule_summaries[0]!.condition.statement_indices.push(0),
    (value) => {
      value.rule_summaries[0]!.condition.statement_indices = [999];
    },
    (value) => {
      value.rule_summaries[0]!.condition.statement_indices = [];
    },
    (value) => value.rule_summaries[0]!.condition.source_refs.push("/foreign"),
    (value) => {
      value.rule_summaries[0]!.inputs_and_guards[0]!.annotation_ids = [
        "outcome",
      ];
    },
    (value) => {
      value.rule_summaries[0]!.condition.mechanic_node_ids = ["variable"];
    },
    (value) => {
      value.rule_summaries[0]!.condition_ref = "/different-condition";
    },
  ];
  for (const mutate of mutations) {
    const value = structuredClone(draft());
    mutate(value);
    const result = gameplayDraftSchema.safeParse(value);
    expect(result.success).toBe(false);
    if (!result.success)
      expect(
        result.error.issues.some((issue) => issue.path[0] === "rule_summaries"),
      ).toBe(true);
  }
  const value = draft(),
    { rule_summaries: _summaries, ...missing } = value;
  expect(gameplayDraftSchema.safeParse(missing).success).toBe(false);
  expect(
    gameplayDraftSchema.safeParse({
      ...value,
      rule_summaries: [
        {
          ...value.rule_summaries[0],
          condition: { ...summary().condition, topic: "mechanic" },
        },
      ],
    }).success,
  ).toBe(false);
});

it("rejects machine promotion of interpretations and caller annotations on machine parts", () => {
  const mutations: ((rule: GameplayRuleSummary) => void)[] = [
    (rule) => {
      rule.condition.verification = "unverified-meaning";
    },
    (rule) => {
      rule.condition.annotation_ids = ["control"];
    },
    (rule) => {
      rule.inputs_and_guards[0]!.verification = "machine-evidence";
    },
    (rule) => {
      rule.inputs_and_guards[1]!.verification = "machine-evidence";
    },
  ];
  for (const mutate of mutations) {
    const rule = summary();
    mutate(rule);
    expect(gameplayDraftSchema.safeParse(draft([rule])).success).toBe(false);
  }
});

it("groups independent views of one exact judgment before the unchanged six chapters", () => {
  const rule = summary(),
    direct: GameplayRuleSummary = {
      ...summary(),
      relation: "condition",
      qualification: null,
      inputs_and_guards: [],
      state_changes: [],
      candidate_results: [],
      boundaries: [],
    },
    value = draft([rule, direct]),
    overview = value.draft_text.slice(0, value.draft_text.indexOf("\n目标\n"));
  expect(overview).toContain("玩法规则速览");
  expect(overview.match(/^判断 \d+$/gmu)).toEqual(["判断 1"]);
  expect(overview).toContain(
    "关联视图 1（实际更新来源链；本次局部发现路径中的实际写入来源）\n输入与路径条件：",
  );
  expect(overview).toContain("【调用者解释（待验证）】调用者动作候选：跳跃。");
  expect(overview).toContain(
    "【硬件布局假设（待验证）】标准布局中的按键候选。",
  );
  expect(overview).toContain("状态变化：【机器推导】局部代码写入 RAM。");
  expect(overview).toContain(
    "后续判断：【机器推导】保留的输入位参与当前比较。",
  );
  expect(overview).toContain(
    "候选结果：【调用者解释（待验证）】调用者胜利候选",
  );
  expect(overview).toContain("关联边界：只证明保留的局部路径");
  expect(overview).toContain(
    "关联视图 2（原始条件；原规则范围）\n输入与路径条件：未知",
  );
  expect(overview).toContain("状态变化：未知");
  expect(overview).toContain(
    "当前判断：【机器推导】保留的输入位参与当前比较。",
  );
  expect(overview).toContain("候选结果：未知");
  expect(overview).toContain("关联边界：未知");
  expect(overview).not.toMatch(/→|然后|依次|同时满足/u);
  expect(value.statements).toEqual(statements);
  expect(value.sections.map((section) => section.topic)).toEqual([
    "objective",
    "controls",
    "state",
    "mechanic",
    "progression",
    "win-loss",
  ]);
  for (const statement of statements)
    expect(value.draft_text).toContain(statement.text);
  const without = draft([]);
  expect(value.sections).toEqual(without.sections);
  expect(value.unresolved_questions).toEqual(without.unresolved_questions);
  expect(without.draft_text).toContain(
    "本范围尚无足以生成规则速览的关联证据。",
  );
});

it("references only complete matching paragraphs from a part's explicitly selected canonical owners", () => {
  const canonical = statement(
      "mechanic",
      "static-derivation",
      "完整机器段落。",
      [["/condition/0"], [], ["condition"]],
    ),
    { topic: _topic, ...facts } = canonical,
    identical: GameplayRuleSummaryPart = {
      ...facts,
      statement_indices: [0],
    },
    differentProof = {
      ...identical,
      source_refs: ["/condition/0", "/other-proof"],
    },
    differentBasis: GameplayRuleSummaryPart = {
      ...identical,
      basis: "caller-interpretation",
      verification: "unverified-meaning",
    },
    foreignOwner = { ...identical, statement_indices: [1] },
    rule = { ...summary(), condition: identical };
  const owners = [canonical, statements[0]!],
    snapshot = structuredClone({ owners, rule });
  expect(gameplayRuleReadingText([rule], owners)).toContain(
    "后续判断：【机器推导】见原始说明 1",
  );
  for (const condition of [differentProof, differentBasis, foreignOwner]) {
    const rendered = gameplayRuleReadingText([{ ...rule, condition }], owners);
    expect(rendered).toContain(
      `判断：【${condition.basis === "static-derivation" ? "机器推导" : "调用者解释（待验证）"}】完整机器段落。`,
    );
    expect(rendered).not.toContain("见原始说明 1");
  }
  expect({ owners, rule }).toEqual(snapshot);
});

it("admits new summary strings before joining and preserves caller-owned facts after refusal", () => {
  const original = structuredClone({ statements, rules: [summary()] }),
    phases: string[] = [];
  expect(() =>
    draft(original.rules, {
      reserve(_bytes, phase) {
        phases.push(phase);
        if (phase === "draft-rule-summary-parts-text")
          throw new Error("capacity");
      },
    }),
  ).toThrow("capacity");
  expect(phases).toContain("draft-rule-summary-text");
  expect(original).toEqual({ statements, rules: [summary()] });
  expect(gameplayDraftSchema.safeParse(draft(original.rules)).success).toBe(
    true,
  );
});

function pathDraft(): GameplayDraft {
  const value = structuredClone(draft()),
    guard_path = {
      from_edge_ref: "/condition/0",
      to_edge_ref: "/condition/1",
      qualification: "conditional-trace-path-order" as const,
    },
    source_refs = ["/condition/0", "/condition/1", "/transfer/0"],
    index = value.statements.length;
  value.statements.push({
    ...statement(
      "mechanic",
      "static-derivation",
      "先检查状态，随后检查输入。",
      [source_refs, [], ["condition:0", "condition:1"]],
    ),
    guard_path,
  });
  value.sections[3].statement_indices.push(index);
  value.rule_summaries[0]!.inputs_and_guards.push({
    ...part(index, "保留的相邻判断顺序。", "static-derivation", [
      source_refs,
      [],
      ["condition:0", "condition:1"],
    ]),
    guard_path,
  });
  return value;
}

it("keeps an adjacent path packet identity through canonical and summary contracts", () => {
  const value = pathDraft();
  expect(gameplayDraftSchema.parse(value)).toEqual(value);
  const guard_path = value.statements.at(-1)!.guard_path!,
    graph = {
      nodes: [],
      links: [
        {
          from: "condition:0",
          to: "condition:1",
          kind: "guard-continuation",
          at_point_id: "later",
          role: null,
          byte_position: null,
          mask: null,
          relation: guard_path.qualification,
          guard_path,
          source_refs: [guard_path.from_edge_ref, guard_path.to_edge_ref],
        },
      ],
      limitations: [],
    };
  expect(gameplayMechanicGraphSchema.parse(graph)).toEqual(graph);
  expect(
    gameplayMechanicGraphSchema.safeParse({
      ...graph,
      links: graph.links.map((link) => ({
        ...link,
        relation: "local-discovery-path-order",
      })),
    }).success,
  ).toBe(false);
});

it("rejects a substituted or stripped path identity even when proof references overlap", () => {
  const mutations: ((part: GameplayRuleSummaryPart) => void)[] = [
    (part) => {
      part.guard_path!.from_edge_ref = "/transfer/0";
    },
    (part) => {
      part.guard_path!.to_edge_ref = "/transfer/0";
    },
    (part) => {
      part.guard_path!.qualification = "local-discovery-path-order";
    },
    (part) => {
      delete part.guard_path;
    },
  ];
  for (const mutate of mutations) {
    const value = structuredClone(pathDraft());
    // Keep identities independently owned while retaining identical source proofs.
    value.rule_summaries[0]!.inputs_and_guards.at(-1)!.guard_path = {
      ...value.statements.at(-1)!.guard_path!,
    };
    mutate(value.rule_summaries[0]!.inputs_and_guards.at(-1)!);
    expect(gameplayDraftSchema.safeParse(value).success).toBe(false);
  }
});

it("requires both original path condition references and rejects hardware promotion", () => {
  for (const field of ["from_edge_ref", "to_edge_ref"] as const) {
    const value = pathDraft(),
      last = value.statements.at(-1)!;
    last.source_refs = last.source_refs.filter(
      (ref) => ref !== last.guard_path![field],
    );
    expect(gameplayDraftSchema.safeParse(value).success).toBe(false);
  }
  const value = pathDraft();
  value.statements.at(-1)!.basis = "hardware-layout-hypothesis";
  value.statements.at(-1)!.verification = "unverified-meaning";
  expect(gameplayDraftSchema.safeParse(value).success).toBe(false);
});
