import { expect, it } from "vitest";
import type {
  CartridgeGameplayReport,
  GameplayAccess,
} from "./cartridgeGameplay.js";
import type {
  GameplayGameInput,
  GameplayStatement,
} from "./gameplayExplanation.js";
import type {
  PendingGameplayRuleSummary,
  PendingGameplayRuleSummaryPart,
} from "./gameplayRuleSummaries.js";
import type { GameplayPlayGuideQuery } from "./gameplayPlayGuideTypes.js";
import { labelIndex } from "./gameplayDraftLabels.js";
import { gameplayPlayGuideText } from "./gameplayPlayGuide.js";
import { gameplayPlayGuideInputs } from "./gameplayPlayGuideInputs.js";
import { indexGameplayPlayGuideFacts } from "./gameplayPlayGuideFacts.js";

type Rule = CartridgeGameplayReport["conditional_rules"][number];
function rule(id: string, operand: number): Rule {
  return {
    branch: {
      id,
      kind: "instruction",
      address: 0x8000,
      mnemonic: "BCS",
      file_offsets: [],
      analysis_ref: `/points/${id}`,
      context_ref: `/points/${id}/context`,
      instruction_ref: `/points/${id}/instruction`,
    },
    edge_ref: `/edges/${id}`,
    outcome: "branch-taken",
    admission: "followed",
    unresolved_reason: null,
    condition: {
      flag: "c",
      value: true,
      summary: "Diagnostic is not a renderer input",
      predicate: {
        kind: "comparison",
        width_bits: 8,
        operator: "unsigned-ge",
        operand: { origin: "immediate", known_mask: 255, value: operand },
      },
      outcome_basis: "source-condition",
      producer_refs: [],
      predicate_refs: [],
      subjects: [],
    },
    effects: [],
    region: { point_ids: [], stop_reason: "end" },
    interpretation: "conditional-machine-state-candidate",
  };
}
function statement(): GameplayStatement {
  return {
    topic: "mechanic",
    text: "Identical display text must not select an owner.",
    basis: "static-derivation",
    verification: "machine-evidence",
    source_refs: ["/broad/shared"],
    annotation_ids: [],
    mechanic_node_ids: [],
  };
}
function part(original: GameplayStatement): PendingGameplayRuleSummaryPart {
  const { topic: _topic, ...facts } = original;
  return { ...facts, statement: original };
}
function owner(
  rule: Rule,
  relation: PendingGameplayRuleSummary["relation"],
): PendingGameplayRuleSummary {
  return {
    condition_ref: rule.edge_ref,
    relation,
    qualification: null,
    inputs_and_guards: [],
    state_changes: [],
    condition: part(statement()),
    candidate_results: [],
    boundaries: ["Keep the exact original boundary."],
    input_uses: [],
    state_uses: [],
    context_rules: [],
  };
}
function read(point_id: string): GameplayAccess {
  return {
    id: point_id,
    point_id,
    kind: "read",
    space: "io",
    address: 0x4016,
    cpu_address: 0x4016,
    value: null,
    bits: null,
    purpose: "data",
    source_ref: `/reads/${point_id}`,
  };
}
function fixture(): GameplayPlayGuideQuery {
  const rules = [rule("early", 4), rule("middle", 7), rule("later", 9)],
    reads = [read("first-input"), read("second-input")],
    owners = [
      owner(rules[0]!, "condition"),
      owner(rules[1]!, "memory-flow"),
      owner(rules[2]!, "state-update-chain"),
    ],
    game: GameplayGameInput = {
      id: "game",
      title: "Caller title",
      entry_point_ids: ["early"],
      objective: null,
      variables: [],
      outcomes: [],
      controls: [
        {
          id: "bit",
          access_ref: reads[0]!.source_ref,
          mask: 1,
          button: "CallerBit",
          description: "Only this exact bit",
        },
      ],
    };
  return {
    clues: {
      state_changes: [],
      memory_accesses: reads,
      input_candidates: reads.map((input) => ({
        point_id: input.point_id,
        access_ref: input.source_ref,
        cpu_address: input.cpu_address,
        interpretation: "controller-register-read-candidate",
        layout_hypotheses: [],
        button_mapping: {
          access_ref: input.source_ref,
          model: "standard-controllers",
          port: 1,
          button: "A",
          mask: 1,
          qualification: "conditional-trace-sample",
          source_refs: [input.source_ref],
        },
      })),
      conditional_rules: rules,
    },
    owners,
    statements: owners.map((owner) => owner.condition.statement),
    game,
    scope: new Set([
      ...rules.map((rule) => rule.branch.id),
      ...reads.map((read) => read.point_id),
    ]),
    labels: labelIndex(game, new Map()),
  };
}
function inputs(query: GameplayPlayGuideQuery, position = 2) {
  return gameplayPlayGuideInputs({
    owner: query.owners[position]!,
    index: indexGameplayPlayGuideFacts(query),
    scope: query.scope,
    labels: query.labels,
    allocation: query.allocation,
  });
}

it("orders independent relation owners for reading while retaining original view numbers and exact same-PC predicates", () => {
  const query = fixture(),
    before = JSON.stringify(query),
    text = gameplayPlayGuideText(query);
  expect(text.indexOf("见关联视图 3")).toBeLessThan(
    text.indexOf("见关联视图 2"),
  );
  expect(text.indexOf("见关联视图 2")).toBeLessThan(
    text.indexOf("见关联视图 1"),
  );
  for (const value of [4, 7, 9]) expect(text).toContain(`大于或等于 ${value}`);
  expect(text).not.toContain("Diagnostic is not a renderer input");
  expect(text).toContain("不代表执行次序或证据强弱");
  expect(text).not.toMatch(/^判断 \d+$|^关联视图 \d+（|原始说明 \d+【/gmu);
  expect(JSON.stringify(query)).toBe(before);
});

it("keeps a whole-byte input dependency independent of bit-specific caller names and conditional samples", () => {
  const query = fixture();
  query.owners[2]!.input_uses = [
    {
      access_ref: "/reads/first-input",
      mask: null,
      source_refs: ["/broad/shared"],
      mechanic_node_ids: [],
    },
  ];
  const rendered = inputs(query).inputs.join("\n");
  expect(rendered).toContain("整字节，掩码未限定");
  expect(rendered).not.toContain("CallerBit");
  expect(rendered).not.toContain("标准手柄端口");
});

it("separates an exact conditional sample and caller action while rejecting a same-address different-read label", () => {
  const query = fixture();
  query.owners[2]!.input_uses = [
    {
      access_ref: "/reads/first-input",
      mask: 1,
      source_refs: [],
      mechanic_node_ids: [],
    },
  ];
  const rendered = inputs(query).inputs.join("\n");
  expect(rendered).toContain("条件化样本：标准手柄端口 1 的 A");
  expect(rendered).toContain("非实机观察");
  expect(rendered).toContain("调用者按键解释（待验证）：CallerBit");
  query.owners[2]!.input_uses = [
    {
      access_ref: "/reads/second-input",
      mask: 1,
      source_refs: ["/reads/first-input"],
      mechanic_node_ids: [],
    },
  ];
  expect(inputs(query).inputs.join("\n")).not.toContain("CallerBit");
  query.scope = new Set(
    [...query.scope].filter((point) => point !== "second-input"),
  );
  expect(inputs(query).inputs).toEqual([]);
});

it("shows only an exact owner's typed hardware-layout hypothesis without promoting it to a button sample", () => {
  const query = fixture(),
    layout = part(query.owners[2]!.condition.statement);
  layout.input_layout = {
    layout: "snes-standard-controller-auto",
    access_ref: "/reads/first-input",
    mask: 128,
  };
  layout.basis = "hardware-layout-hypothesis";
  layout.verification = "unverified-meaning";
  query.owners[2]!.inputs_and_guards = [layout];
  query.owners[2]!.input_uses = [
    {
      access_ref: "/reads/first-input",
      mask: 128,
      source_refs: [],
      mechanic_node_ids: [],
    },
  ];
  const rendered = inputs(query).inputs.join("\n");
  expect(rendered).toContain("硬件布局假设（待验证）");
  expect(rendered).toContain("设备、采样完成及协议未知");
  expect(rendered).not.toContain("条件化样本");
  query.owners[2]!.input_uses = [
    {
      access_ref: "/reads/first-input",
      mask: null,
      source_refs: [],
      mechanic_node_ids: [],
    },
  ];
  expect(inputs(query).inputs.join("\n")).not.toContain("硬件布局假设");
});

it("retains historical conditions as separate original records and clips their exact points", () => {
  const query = fixture(),
    early = query.clues.conditional_rules[0]!,
    later = query.clues.conditional_rules[2]!,
    path = part(query.owners[2]!.condition.statement);
  path.guard_path = {
    from_edge_ref: early.edge_ref,
    to_edge_ref: later.edge_ref,
    qualification: "local-discovery-path-order",
  };
  query.owners[2]!.context_rules = [early];
  query.owners[2]!.inputs_and_guards = [path];
  const rendered = inputs(query).history.join("\n");
  expect(rendered).toContain("原路径（局部发现）：先前 early");
  expect(rendered).toContain("early 的 比较用值（8 位，无符号）大于或等于 4");
  expect(rendered).toContain("随后到 本判断");
  expect(rendered.match(/大于或等于 4/gu)).toHaveLength(1);
  expect(gameplayPlayGuideText(query)).toContain(
    "历史条件不表示同时成立或为操作必需条件",
  );
  query.scope = new Set([...query.scope].filter((point) => point !== "early"));
  expect(inputs(query).history).toEqual([]);
});

it("keeps exact candidate outcomes independent between views and identifies caller branch choice", () => {
  const query = fixture(),
    current = query.owners[2]!,
    candidate = part(current.condition.statement);
  candidate.basis = "caller-interpretation";
  candidate.verification = "unverified-meaning";
  candidate.annotation_ids = ["candidate"];
  current.candidate_results = [candidate];
  query.game!.outcomes = [
    {
      id: "candidate",
      edge_ref: current.condition_ref,
      kind: "win",
      description: "Current outcome meaning",
    },
    {
      id: "other",
      edge_ref: query.owners[0]!.condition_ref,
      kind: "loss",
      description: "Other view meaning",
    },
  ];
  query.clues.conditional_rules[2]!.condition.outcome_basis =
    "caller-branch-choice";
  const text = gameplayPlayGuideText(query),
    first = text.split("线索 · 见关联视图 2 /")[0]!;
  expect(first).toContain("调用者候选胜利（待验证）：Current outcome meaning");
  expect(first).toContain("选路条件（调用者显式选路假设）");
  expect(first).not.toContain("Other view meaning");
  expect(text).not.toContain("调用者候选失败");
  expect(text).toContain("见关联视图 3");
});

it("navigates only original canonical statement object identities even when other statements have equal text", () => {
  const query = fixture(),
    original = query.owners[2]!.condition.statement;
  query.owners = [query.owners[2]!];
  query.statements = [{ ...original }, original, original];
  const text = gameplayPlayGuideText(query);
  expect(text).toContain("依据 原始说明 2、原始说明 3");
  expect(text).not.toContain("依据 原始说明 1");
  query.statements = [{ ...original }];
  expect(() => gameplayPlayGuideText(query)).toThrow(
    /canonical statement identity/u,
  );
});

it("retains unbounded caller text and refuses view growth before mutating original records", () => {
  const query = fixture(),
    long = "调用者保留的完整文字".repeat(2000);
  query.game!.controls[0]!.button = long;
  query.owners[2]!.input_uses = [
    {
      access_ref: "/reads/first-input",
      mask: 1,
      source_refs: [],
      mechanic_node_ids: [],
    },
  ];
  expect(gameplayPlayGuideText(query)).toContain(long);
  const before = JSON.stringify(query);
  for (const phase of [
    "draft-play-guide",
    "draft-play-guide-input-key",
    "draft-play-guide-navigation",
  ])
    expect(() =>
      gameplayPlayGuideText({
        ...query,
        allocation: {
          reserve(_bytes, current) {
            if (current === phase) throw new Error(phase);
          },
        },
      }),
    ).toThrow(phase);
  expect(JSON.stringify(query)).toBe(before);
});

it("keeps an empty scope and missing original rules explicitly unknown instead of borrowing same-PC views", () => {
  const query = fixture();
  query.scope = new Set(["early"]);
  const text = gameplayPlayGuideText(query);
  expect(text).toContain("选路条件：未知；未借用同地址的其他分析点");
  query.owners = [];
  query.statements = [];
  const empty = gameplayPlayGuideText(query);
  expect(empty).toContain("本范围尚无可生成导读的原规则视图");
  expect(empty).toContain("按键作用、状态用途、推进及胜负仍未知");
});

it("chooses one allocation owner at the guide boundary with explicit query policy taking precedence", () => {
  const query = fixture(),
    before = JSON.stringify(query);
  const blocked = {
    reserve() {
      throw new Error("labels policy");
    },
  };
  expect(() =>
    gameplayPlayGuideText({
      ...query,
      labels: { ...query.labels, allocation: blocked },
    }),
  ).toThrow("labels policy");
  expect(() =>
    gameplayPlayGuideText({
      ...query,
      labels: { ...query.labels, allocation: blocked },
      allocation: { reserve() {} },
    }),
  ).not.toThrow();
  expect(JSON.stringify(query)).toBe(before);
});

it("keeps the caller objective explicitly unverified and an omitted objective unknown", () => {
  const query = fixture();
  expect(gameplayPlayGuideText(query)).toContain("目标：未知。");
  query.game!.objective = {
    text: "Caller proposes an exact objective",
    source_refs: ["/broad/shared"],
  };
  const text = gameplayPlayGuideText(query);
  expect(text).toContain(
    "目标（调用者解释，待验证）：Caller proposes an exact objective",
  );
  expect(text).toContain("状态用途及实际游戏结果仍待核查");
});
