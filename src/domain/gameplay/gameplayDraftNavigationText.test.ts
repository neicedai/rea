import { expect, it } from "vitest";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayStateSummary } from "./gameplayStateSummaryContract.js";
import { gameplayStateSummariesText } from "./gameplayStateSummaryText.js";
import type { GameplayVerificationTask } from "./gameplayVerificationTaskContract.js";
import { gameplayVerificationTasksText } from "./gameplayVerificationTaskText.js";

function state(): GameplayStateSummary {
  return {
    space: "snes-wram",
    address: 0x900,
    semantic_role: null,
    read_refs: ["/states/4/data_reads/0"],
    write_refs: ["/states/1/ram_writes/0"],
    operation_point_ids: ["write"],
    condition_uses: [],
    statement_indices: [3, 1],
    meanings: [
      {
        annotation_id: "early-name",
        at_point_ids: ["write"],
        statement_index: 7,
      },
      {
        annotation_id: "late-name",
        at_point_ids: ["read"],
        statement_index: 9,
      },
    ],
    related_rules: [
      {
        rule_summary_index: 5,
        roles: ["tested-value", "value-source"],
      },
      {
        rule_summary_index: 2,
        roles: ["guard-value", "write-target", "update-operand"],
      },
    ],
    boundaries: [
      "游戏用途尚未确认。",
      "同一物理单元不单独证明不同分析点的因果关系。",
    ],
  };
}

function tasks(): GameplayVerificationTask[] {
  return [
    {
      status: "unverified",
      question: "当前分支是否对应候选胜利？",
      suggested_check: "核对实际画面及后续状态变化。",
      statement_indices: [7, 3],
      rule_summary_indices: [5, 2],
      state_summary_indices: [4],
      source_refs: ["/edges/2"],
      target: {
        type: "outcome-meaning",
        annotation_id: "candidate",
        edge_ref: "/edges/2",
        kind: "win",
      },
    },
    {
      status: "unverified",
      question: "这条调用者状态解释是否适用于所列分析点？",
      suggested_check: "在所列分析点核查该单元的用途。",
      statement_indices: [9],
      rule_summary_indices: [],
      state_summary_indices: [],
      source_refs: ["/states/4"],
      target: {
        type: "state-meaning",
        annotation_id: "late-name",
        space: "snes-wram",
        address: 0x900,
        at_point_ids: ["read"],
      },
    },
  ];
}

it("navigates each state machine record and point-specific caller meaning by its original statement index", () => {
  const original = state(),
    before = JSON.stringify(original),
    text = gameplayStateSummariesText([original]);
  expect(text).toContain("状态 1：WRAM[$900]");
  expect(text).toContain("【机器推导】见原始说明 4。");
  expect(text).toContain("【机器推导】见原始说明 2。");
  for (const index of [8, 10])
    expect(text).toContain(
      `【调用者解释（待验证）】见原始说明 ${index}（标签仅适用于所列分析点）。`,
    );
  expect(text).toContain("关联视图 6（被测试的状态、寄存器值来源的实际读取）");
  expect(text).toContain(
    "关联视图 3（路径条件中的状态、更新写入目标、更新的实际操作数）",
  );
  expect(text).not.toContain("关联视图 1（");
  for (const boundary of original.boundaries) expect(text).toContain(boundary);
  expect(text).not.toMatch(/early-name|late-name|得分|生命/u);
  expect(JSON.stringify(original)).toBe(before);
});

it("keeps missing state and rule associations explicit instead of inventing a gameplay role", () => {
  expect(gameplayStateSummariesText([])).toContain(
    "本范围尚无可归组的 RAM 状态用途证据。",
  );
  const original = state();
  original.meanings = [];
  original.related_rules = [];
  const text = gameplayStateSummariesText([original]);
  expect(text).toContain("关联视图：尚无已保留关联。");
  expect(text).toContain("游戏用途尚未确认。");
  expect(text).not.toContain("调用者解释");
});

it("retains every verification question and check while navigating the original relation, state and statement indices", () => {
  const original = tasks(),
    before = JSON.stringify(original),
    text = gameplayVerificationTasksText(original);
  expect(text).toContain("以下问题均未验证。");
  expect(text).toContain("对应关联视图：关联视图 6、关联视图 3");
  expect(text).toContain("对应状态：状态 5");
  expect(text).toContain("依据：原始说明 8、原始说明 4");
  expect(text).toContain("对应关联视图：尚无精确关联，需补充证据。");
  expect(text).toContain("对应状态：尚无已保留关联。");
  expect(text).not.toContain("对应规则：");
  for (const task of original) {
    expect(text.split(task.question)).toHaveLength(2);
    expect(text.split(task.suggested_check)).toHaveLength(2);
  }
  expect(text).toContain("核查结果尚未作为玩法事实写入");
  expect(JSON.stringify(original)).toBe(before);
});

it("admits navigation expansion before formatting without mutating caller-owned records on refusal", () => {
  const original = { states: [state()], tasks: tasks() },
    before = JSON.stringify(original);
  for (const [phase, render] of [
    [
      "draft-state-overview-card",
      (allocation: GameplayAllocation) =>
        gameplayStateSummariesText(original.states, allocation),
    ],
    [
      "draft-verification-navigation",
      (allocation: GameplayAllocation) =>
        gameplayVerificationTasksText(original.tasks, allocation),
    ],
  ] as const)
    expect(() =>
      render({
        reserve(_bytes, current) {
          if (current === phase) throw new Error("navigation capacity");
        },
      }),
    ).toThrow("navigation capacity");
  expect(JSON.stringify(original)).toBe(before);
});
