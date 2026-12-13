import type {
  CartridgeGameplayReport,
  GameplayAccess,
  GameplayConditionSubject,
  GameplayEffect,
} from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import { gameplayConditionText } from "./gameplayConditionText.js";
import { technicalName } from "./gameplayDraftLabels.js";
import {
  gameplayAccessValueText,
  gameplayStateChangeOperationNames,
} from "./gameplayStateChangeStatements.js";
import type { GameplayStateSummary } from "./gameplayStateSummaryContract.js";

export type GameplayStateOperationUse = {
  effect: GameplayEffect;
  writes: GameplayAccess[];
  operands: { read: GameplayAccess; byte_position: 0 | 1 }[];
};
export type GameplayStateConditionUse = {
  rule: CartridgeGameplayReport["conditional_rules"][number];
  subject: Extract<GameplayConditionSubject, { kind: "state-variable" }>;
};

const hex = (value: number) => `$${value.toString(16).toUpperCase()}`;
const byteName = (position: number | null) =>
  position === null ? "字节位置未确定" : position === 0 ? "低字节" : "高字节";
const subjectRoles = {
  lhs: "比较左侧",
  rhs: "比较右侧操作数",
  result: "被测试的结果来源",
  "bit-input": "按位测试的输入",
  "bit-operand": "按位测试的操作数",
};

function operationText(
  use: GameplayStateOperationUse,
  allocation?: GameplayAllocation,
) {
  allocation?.reserve(
    256 + (use.writes.length + use.operands.length) * 128,
    "draft-state-operation-text",
  );
  const roles: string[] = [];
  for (const write of use.writes) {
    const fact = use.effect.write_facts.find(
      (item) => item.write_ref === write.source_ref,
    );
    if (fact === undefined)
      throw new TypeError("State overview write has no producing fact");
    roles.push(
      gameplayText(
        allocation,
        "draft-state-write-role",
      )`${use.effect.width_bits === 16 ? `${byteName(fact.byte_position)}的` : ""}写入目标：${fact.certainty === "definite" ? "确定写入" : fact.certainty === "possible" ? "可能写入" : "写入是否发生未知"} ${gameplayAccessValueText(write)}（${fact.phase === "rmw-dummy" ? "总线中间写入" : fact.phase === "rmw-result" ? "操作结果写入" : fact.phase === "store" ? "存储写入" : "物理写入阶段未分类"}）`,
    );
  }
  for (const operand of use.operands)
    roles.push(
      gameplayText(
        allocation,
        "draft-state-operand-role",
      )`实际${use.effect.width_bits === 16 ? byteName(operand.byte_position) : ""}操作数：读取值 ${gameplayAccessValueText(operand.read)}`,
    );
  return gameplayText(
    allocation,
    "draft-state-operation-description",
  )`在 ${hex(use.effect.point.address)} 的一次${use.effect.width_bits === null ? "字宽未知" : `${use.effect.width_bits} 位`}${gameplayStateChangeOperationNames[use.effect.operation]}操作中，${gameplayJoin(allocation, "draft-state-operation-roles", roles, "；")}。`;
}

function conditionText(
  use: GameplayStateConditionUse,
  allocation?: GameplayAllocation,
) {
  const { rule, subject } = use;
  return gameplayText(
    allocation,
    "draft-state-condition-description",
  )`在 ${hex(rule.branch.address)} 的已跟随条件中，作为${subjectRoles[subject.role]}（${subject.relation === "actual-read" ? "实际读取" : "该分析点同值引用"}；条件用值的逻辑${byteName(subject.byte_position)}；${subject.mask === null ? "掩码未限定" : `掩码 ${hex(subject.mask)}`}）参与判断：${gameplayConditionText(rule.condition)}。`;
}

export function gameplayStateUsageText(query: {
  space: string;
  address: number;
  reads: readonly GameplayAccess[];
  writes: readonly GameplayAccess[];
  operations: readonly GameplayStateOperationUse[];
  conditions: readonly GameplayStateConditionUse[];
  allocation?: GameplayAllocation | undefined;
}): string {
  const { allocation } = query;
  allocation?.reserve(
    256 + (query.operations.length + query.conditions.length) * 128,
    "draft-state-usage-text",
  );
  return gameplayJoin(
    allocation,
    "draft-state-usage-description",
    [
      gameplayText(
        allocation,
        "draft-state-inventory-description",
      )`${technicalName(query.space, query.address)}：本范围保留 ${query.reads.length} 个实际读取事件和 ${query.writes.length} 个写入事件。`,
      ...query.operations.map((use) => operationText(use, allocation)),
      ...query.conditions.map((use) => conditionText(use, allocation)),
      "此处说明机器用途；得分、生命、位置、计时或阶段等游戏含义尚未确认。",
    ],
    "\n",
  );
}

const ruleRoles = {
  "tested-value": "被测试的状态",
  "guard-value": "路径条件中的状态",
  "write-target": "更新写入目标",
  "update-operand": "更新的实际操作数",
  "value-source": "寄存器值来源的实际读取",
  "address-source": "ROM 选址来源的实际读取",
};

export function gameplayStateSummariesText(
  summaries: readonly GameplayStateSummary[],
  allocation?: GameplayAllocation,
): string {
  if (summaries.length === 0)
    return "状态变量速览\n本范围尚无可归组的 RAM 状态用途证据。";
  allocation?.reserve(
    256 + summaries.length * 128,
    "draft-state-overview-text",
  );
  const cards = summaries.map((summary, index) => {
    allocation?.reserve(
      256 +
        (summary.statement_indices.length +
          summary.meanings.length +
          summary.related_rules.length) *
          128,
      "draft-state-overview-card",
    );
    return gameplayJoin(
      allocation,
      "draft-state-overview-card-text",
      [
        gameplayText(
          allocation,
          "draft-state-overview-heading",
        )`状态 ${index + 1}：${technicalName(summary.space, summary.address)}`,
        ...summary.statement_indices.map(
          (index) =>
            gameplayText(
              allocation,
              "draft-state-overview-machine",
            )`【机器推导】见原始说明 ${index + 1}。`,
        ),
        ...summary.meanings.map(
          (meaning) =>
            gameplayText(
              allocation,
              "draft-state-overview-meaning",
            )`【调用者解释（待验证）】见原始说明 ${meaning.statement_index + 1}（标签仅适用于所列分析点）。`,
        ),
        summary.related_rules.length === 0
          ? "关联视图：尚无已保留关联。"
          : gameplayText(
              allocation,
              "draft-state-overview-rules",
            )`关联视图：${gameplayJoin(
              allocation,
              "draft-state-overview-rule-list",
              summary.related_rules.map(
                (use) =>
                  gameplayText(
                    allocation,
                    "draft-state-overview-rule",
                  )`关联视图 ${use.rule_summary_index + 1}（${gameplayJoin(
                    allocation,
                    "draft-state-overview-role-list",
                    use.roles.map((role) => ruleRoles[role]),
                    "、",
                  )}）`,
              ),
              "；",
            )}。按对应关联视图查看其输入、路径限定和候选结果。`,
        gameplayJoin(
          allocation,
          "draft-state-overview-boundaries",
          summary.boundaries,
          "；",
        ),
      ],
      "\n",
    );
  });
  return gameplayJoin(
    allocation,
    "draft-state-overview",
    ["状态变量速览", ...cards],
    "\n\n",
  );
}
