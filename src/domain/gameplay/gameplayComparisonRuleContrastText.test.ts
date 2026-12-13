import { createHash } from "node:crypto";
import { beforeAll, expect, it } from "vitest";
import { nesTraceGameplayCartridge } from "../../../tests/fixtures/nesTraceGameplayCartridge.js";
import { createEvidence } from "../evidence.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import type {
  CartridgeGameplayComparisonReport,
  GameplayComparisonScenario,
} from "./gameplayComparison.js";
import type {
  GameplayComparisonGameDraft,
  GameplayComparisonGameInput,
} from "./gameplayComparisonGames.js";
import { projectCartridgeGameplayComparison } from "./gameplayComparisonProjection.js";
import { gameplayComparisonRuleContrastText } from "./gameplayComparisonRuleContrastText.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";

let left: GameplayComparisonScenario,
  right: GameplayComparisonScenario,
  assumed: GameplayComparisonScenario,
  report: CartridgeGameplayComparisonReport,
  draft: GameplayComparisonGameDraft;
async function scenario(
  buttons: number | null,
): Promise<GameplayComparisonScenario> {
  const fixture = nesTraceGameplayCartridge("held-a"),
    derived = await deriveNesFixtureTrace(
      fixture.bytes,
      fixture.bytes.subarray(16, 16 + 16384),
      {
        ...fixture.request,
        path: "/literal/rule-contrast-text.nes",
        initial_controllers: {
          ...fixture.request.initial_controllers,
          buttons: [buttons, null],
        },
        branch_choices:
          buttons === null
            ? [{ address: fixture.addresses.input_branch, taken: false }]
            : [],
      },
    ),
    parsed = nesCodeTraceReportSchema.parse({
      artifact: {
        path: derived.input.path,
        bytes: fixture.bytes.length,
        sha256: createHash("sha256").update(fixture.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: [
        "Literal conditional source; gameplay meanings are unverified.",
      ],
    }),
    parent = createEvidence(
      { ...parsed.artifact, format: "nes", architecture: "6502" },
      { id: "literal-rule-text", name: "Literal source", version: "1" },
      {
        operation: "trace_nes_code",
        parameters: derived.input,
        result: parsed,
        confidence: "derived",
      },
    );
  return {
    parent,
    report: parsed,
    source: adaptNesTraceGameplaySource(parsed),
  };
}
function game(a = left, b = right): GameplayComparisonGameInput {
  const side = (source: GameplayComparisonScenario, name: string) => {
    const input = source.source.nodes.find(
        (node) => node.point.address === 0x8020,
      )!,
      branch = source.source.nodes.find(
        (node) => node.point.address === 0x8025,
      )!;
    return {
      entry_point_ids: [source.source.nodes[0]!.point.id],
      controls: [
        {
          id: "shared-action",
          access_ref: input.accesses[0]!.source_ref,
          mask: 1,
          button: `${name}Action`,
          description: `${name} caller action`,
        },
      ],
      variables: [],
      outcomes: [
        {
          id: "shared-result",
          edge_ref: branch.point.instruction_ref!,
          kind: "win" as const,
          description: `${name}Candidate`,
        },
      ],
      objective: null,
    };
  };
  return {
    id: "caller-game",
    title: "Caller scope",
    left: side(a, "Left"),
    right: side(b, "Right"),
  };
}
beforeAll(async () => {
  [left, right, assumed] = await Promise.all([
    scenario(1),
    scenario(0),
    scenario(null),
  ]);
  report = projectCartridgeGameplayComparison({ left, right, games: [game()] });
  draft = report.game_drafts![0]!;
  expect(draft.rule_contrasts).toHaveLength(1);
});

it("bridges each original paired condition to exact side rule parts, state records and unverified questions without changing canonical drafts", () => {
  const snapshot = JSON.stringify([report, draft]),
    text = gameplayComparisonRuleContrastText(draft, report),
    row = draft.rule_contrasts![0]!;
  expect(text).toContain("两侧选择的分支方向不同");
  expect(text).toContain("机器模型参数中仅手柄按键数值不同");
  expect(text).toContain("LeftAction");
  expect(text).toContain("RightAction");
  expect(text).toContain("【调用者解释（待验证）】");
  expect(text).toContain("候选胜负仍未确认");
  for (const which of ["left", "right"] as const) {
    const side = draft[which],
      link = row[which]!;
    expect(text).toContain(side.source_evidence_id);
    expect(text).toContain(link.condition_ref);
    expect(text).toContain(link.point_id);
    for (const index of link.rule_summary_indices) {
      const rule = side.draft.rule_summaries[index]!;
      for (const part of [
        ...rule.inputs_and_guards,
        ...rule.state_changes,
        rule.condition,
        ...rule.candidate_results,
      ])
        expect(text).toContain(part.text);
    }
    for (const index of link.state_summary_indices)
      expect(text).toContain(`对应状态 ${index + 1}`);
    for (const index of link.verification_task_indices)
      expect(text).toContain(side.draft.verification_tasks[index]!.question);
  }
  expect(text).not.toContain("已确认胜利");
  expect(JSON.stringify([report, draft])).toBe(snapshot);
  expect(draft.draft_text.indexOf("玩法规则对照")).toBeLessThan(
    draft.draft_text.indexOf("两侧均在本游戏范围内"),
  );
});

it("distinguishes caller-selected equal branch directions from source-condition evidence and controlled button-only assumptions", () => {
  const mixed = projectCartridgeGameplayComparison({
      left,
      right: assumed,
      games: [game(left, assumed)],
    }),
    text = gameplayComparisonRuleContrastText(mixed.game_drafts![0]!, mixed);
  expect(mixed.assumptions.basis).toBe("mixed-assumptions");
  expect(text).toContain("多项假设同时变化，不能将差异只归于按键");
  expect(text).toContain("调用者分支选择（假设）");
  expect(text).toContain("源条件推导");
  expect(text).toContain("此分支由调用者显式选择，按该假设分析");
  expect(text).toContain(
    "两侧选择相同的分支方向；这不表示读取值、完整条件或玩法结果相同",
  );
});

it("suppresses an out-of-scope counterpart and keeps unrelated meanings outside state navigation", () => {
  const selected = game(),
    returned = right.source.nodes.find(
      (node) => node.point.mnemonic === "RTS",
    )!;
  selected.right = {
    entry_point_ids: [returned.point.id],
    controls: [],
    variables: [],
    outcomes: [],
    objective: null,
  };
  const scoped = projectCartridgeGameplayComparison({
      left,
      right,
      games: [selected],
    }),
    row = scoped.game_drafts![0]!,
    snapshot = structuredClone(row);
  for (const state of row.left.draft.state_summaries) {
    const statement_index = row.left.draft.statements.length;
    row.left.draft.statements.push({
      topic: "state",
      text: "ForeignCellMeaningAtAnotherPoint",
      basis: "caller-interpretation",
      verification: "unverified-meaning",
      source_refs: [...state.read_refs, ...state.write_refs],
      annotation_ids: ["unrelated"],
      mechanic_node_ids: [`variable:${state.space}:${state.address}`],
    });
    state.meanings.push({
      annotation_id: "unrelated",
      at_point_ids: [returned.point.id],
      statement_index,
    });
  }
  const text = gameplayComparisonRuleContrastText(row, scoped);
  expect(row.rule_contrasts![0]!.right).toBeNull();
  expect(text).toContain("此处不作双侧分支结论");
  expect(text).toContain("不能据此判断条件不成立、操作无效或游戏失败");
  expect(text).not.toContain("RightAction");
  expect(text).not.toContain("RightCandidate");
  expect(text).not.toContain("unrelated");
  expect(text).not.toContain("ForeignCellMeaningAtAnotherPoint");
  expect(
    snapshot.left.draft.state_summaries.some(
      (state) => state.meanings.length > 0,
    ),
  ).toBe(false);
});

it("renders explicit missing rule coverage and unknown branch comparisons without inventing results", () => {
  const selected = structuredClone(draft),
    row = selected.rule_contrasts![0]!;
  row.outcome_comparison = "unpaired";
  row.left!.rule_summary_indices = [];
  row.left!.state_summary_indices = [];
  row.left!.verification_task_indices = [];
  const text = gameplayComparisonRuleContrastText(selected, report);
  expect(text).toContain("未保留完整的双侧分支选择对照；对应结果仍未知");
  expect(text).toContain("此原始条件尚无对应规则说明，其他行为仍未知");
  expect(text).not.toContain("LeftCandidate");
  expect(text).toContain("RightCandidate");
});

it("keeps a later unpaired threshold candidate in its side draft without importing it into an earlier paired condition", () => {
  const selected = game(),
    address = nesTraceGameplayCartridge("held-a").addresses.threshold_branch,
    threshold = left.source.nodes.find(
      (node) => node.point.address === address,
    )!;
  selected.left.outcomes.push({
    id: "later-result",
    edge_ref: threshold.point.instruction_ref!,
    kind: "win",
    description: "LaterSuffixCandidate",
  });
  const compared = projectCartridgeGameplayComparison({
      left,
      right,
      games: [selected],
    }),
    row = compared.game_drafts![0]!,
    text = gameplayComparisonRuleContrastText(row, compared);
  expect(row.left.draft.draft_text).toContain("LaterSuffixCandidate");
  expect(text).not.toContain("LaterSuffixCandidate");
  expect(text).toContain("LeftCandidate");
  expect(text).toContain("边界后的状态变化和候选结果继续分别见各侧原始记录");
});

it("omits the overview when no qualifying branch contrasts exist and never selects a rule through broad proof membership", () => {
  const absent = { left: draft.left, right: draft.right };
  expect(
    gameplayComparisonRuleContrastText(absent, report, {
      allocation: {
        reserve() {
          throw new Error("absent overview must not allocate");
        },
      },
    }),
  ).toBe("");
  expect(
    gameplayComparisonRuleContrastText(
      { ...absent, rule_contrasts: [] },
      report,
    ),
  ).toBe("");
  const substituted = structuredClone(draft),
    link = substituted.rule_contrasts![0]!.left!;
  link.condition_ref = "/code_trace/instructions/0";
  expect(() => gameplayComparisonRuleContrastText(substituted, report)).toThrow(
    /exact side branch identity/u,
  );
});

it("admits nested rule text before expansion and supports cancellation before rendering the next card", () => {
  const failure = new Error("rule text capacity"),
    phases: string[] = [];
  expect(() =>
    gameplayComparisonRuleContrastText(draft, report, {
      allocation: {
        reserve(_bytes, phase) {
          phases.push(phase);
          if (phase === "gameplay-comparison-rule-parts") throw failure;
        },
      },
    }),
  ).toThrow(failure);
  expect(phases.at(-1)).toBe("gameplay-comparison-rule-parts");
  let cancelled = false;
  const snapshot = JSON.stringify(draft);
  expect(() =>
    gameplayComparisonRuleContrastText(draft, report, {
      allocation: {
        reserve(_bytes, phase) {
          if (phase === "gameplay-comparison-rule-side-lines") cancelled = true;
        },
      },
      checkCancelled() {
        if (cancelled) throw new Error("rule text cancelled");
      },
    }),
  ).toThrow("rule text cancelled");
  expect(JSON.stringify(draft)).toBe(snapshot);
});
