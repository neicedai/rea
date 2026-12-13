import { isDeepStrictEqual } from "node:util";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import type {
  GameplayRuleSummary,
  GameplayRuleSummaryPart,
  GameplayStatement,
} from "./gameplayExplanation.js";
import { gameplayMemoryFlowQualificationText } from "./gameplayMemoryFlow.js";

const basisLabels: Record<GameplayStatement["basis"], string> = {
  "static-derivation": "机器推导",
  "caller-interpretation": "调用者解释（待验证）",
  "hardware-layout-hypothesis": "硬件布局假设（待验证）",
};
const relationLabels: Record<GameplayRuleSummary["relation"], string> = {
  condition: "原始条件",
  "memory-flow": "实际写入与读取关联",
  "state-update-chain": "实际更新来源链",
};
const relationOrder: Record<GameplayRuleSummary["relation"], number> = {
  "state-update-chain": 0,
  "memory-flow": 1,
  condition: 2,
};

function paragraphSize(
  record: GameplayRuleSummaryPart | GameplayStatement,
): number {
  let size = 768 + record.text.length * 2;
  for (const values of [
    record.source_refs,
    record.annotation_ids,
    record.mechanic_node_ids,
  ])
    for (const value of values) size += 128 + value.length * 2;
  if (record.input_layout !== undefined)
    size += 256 + record.input_layout.access_ref.length * 2;
  if (record.guard_path !== undefined)
    size +=
      256 +
      (record.guard_path.from_edge_ref.length +
        record.guard_path.to_edge_ref.length) *
        2;
  return size;
}

/** Only a complete paragraph and its explicitly selected canonical owner can share text. */
class RulePartsText {
  constructor(
    private readonly statements: readonly GameplayStatement[],
    private readonly allocation: GameplayAllocation | undefined,
  ) {}
  private reference(part: GameplayRuleSummaryPart): number | undefined {
    this.allocation?.reserve(
      paragraphSize(part) + part.statement_indices.length * 64,
      "draft-rule-summary-paragraph-identity",
    );
    const { statement_indices, ...facts } = part;
    for (const index of statement_indices) {
      const statement = this.statements[index];
      if (statement === undefined) continue;
      this.allocation?.reserve(
        paragraphSize(statement),
        "draft-rule-summary-canonical-identity",
      );
      const { topic: _topic, ...canonical } = statement;
      if (isDeepStrictEqual(facts, canonical)) return index;
    }
    return undefined;
  }
  parts(values: readonly GameplayRuleSummaryPart[], missing: string): string {
    if (values.length === 0) return missing;
    this.allocation?.reserve(
      256 + values.length * 128,
      "draft-rule-summary-part-lines",
    );
    const text = gameplayText(this.allocation, "draft-rule-summary-text"),
      lines: string[] = [];
    for (const part of values) {
      const index = this.reference(part);
      lines.push(
        index === undefined
          ? text`【${basisLabels[part.basis]}】${part.text}`
          : text`【${basisLabels[part.basis]}】见原始说明 ${index + 1}`,
      );
    }
    return gameplayJoin(
      this.allocation,
      "draft-rule-summary-parts-text",
      lines,
      "；",
    );
  }
}

function viewText(
  summary: GameplayRuleSummary,
  index: number,
  owner: { parts: RulePartsText; allocation: GameplayAllocation | undefined },
) {
  owner.allocation?.reserve(1024, "draft-rule-summary-view");
  const text = gameplayText(owner.allocation, "draft-rule-summary-text"),
    qualification =
      summary.qualification === null
        ? "原规则范围"
        : text`${gameplayMemoryFlowQualificationText(summary.qualification)}中的实际写入来源`;
  return gameplayJoin(
    owner.allocation,
    "draft-rule-summary-lines-text",
    [
      text`关联视图 ${index + 1}（${relationLabels[summary.relation]}；${qualification}）`,
      text`输入与路径条件：${owner.parts.parts(summary.inputs_and_guards, "未知：尚无已保留的输入或路径条件关联。")}`,
      text`状态变化：${owner.parts.parts(summary.state_changes, "未知：尚无已保留的状态变化关联。")}`,
      text`${summary.relation === "condition" ? "当前判断" : "后续判断"}：${owner.parts.parts([summary.condition], "未知：尚无已保留的判断说明。")}`,
      text`候选结果：${owner.parts.parts(summary.candidate_results, "未知：当前判断尚无候选结果解释。")}`,
      text`关联边界：${summary.boundaries.length === 0 ? "未知：尚未保留关联边界说明。" : gameplayJoin(owner.allocation, "draft-rule-summary-boundaries-text", summary.boundaries, "；")}`,
    ],
    "\n",
  );
}

/** Group exact original conditions for reading while keeping every source view independent. */
export function gameplayRuleReadingText(
  summaries: readonly GameplayRuleSummary[],
  statements: readonly GameplayStatement[],
  allocation?: GameplayAllocation,
): string {
  allocation?.reserve(512, "draft-rule-summary-reading");
  const groups = new Map<string, number[]>();
  for (const [index, summary] of summaries.entries()) {
    let group = groups.get(summary.condition_ref);
    if (group === undefined) {
      allocation?.reserve(
        256 + summary.condition_ref.length * 2,
        "draft-rule-summary-condition-group",
      );
      group = [];
      groups.set(summary.condition_ref, group);
    }
    allocation?.reserve(64, "draft-rule-summary-view-index");
    group.push(index);
  }
  allocation?.reserve(
    512 + groups.size * 128,
    "draft-rule-summary-reading-lines",
  );
  const text = gameplayText(allocation, "draft-rule-summary-text"),
    parts = new RulePartsText(statements, allocation),
    lines = [
      "玩法规则速览",
      "以下按同一原始判断归组，分别保留各关联视图；展示顺序不代表执行顺序或证据强弱。",
    ];
  let number = 0;
  for (const indices of groups.values()) {
    allocation?.reserve(
      256 + indices.length * 128,
      "draft-rule-summary-view-order",
    );
    indices.sort(
      (left, right) =>
        relationOrder[summaries[left]!.relation] -
          relationOrder[summaries[right]!.relation] || left - right,
    );
    lines.push(
      gameplayJoin(
        allocation,
        "draft-rule-summary-condition-text",
        [
          text`判断 ${++number}`,
          ...indices.map((index) =>
            viewText(summaries[index]!, index, { parts, allocation }),
          ),
        ],
        "\n\n",
      ),
    );
  }
  if (groups.size === 0) lines.push("本范围尚无足以生成规则速览的关联证据。");
  return gameplayJoin(allocation, "draft-rule-summaries-text", lines, "\n\n");
}
