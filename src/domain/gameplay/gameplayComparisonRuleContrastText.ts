import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import type {
  CartridgeGameplayComparisonReport,
  GameplayComparisonPairedEvent,
} from "./gameplayComparison.js";
import type {
  GameplayComparisonGameDraft,
  GameplayComparisonGameSide,
} from "./gameplayComparisonGames.js";
import type { GameplayComparisonRuleContrast } from "./gameplayComparisonRuleContrasts.js";
import type {
  GameplayRuleSummary,
  GameplayRuleSummaryPart,
} from "./gameplayExplanation.js";
import { gameplayConditionText } from "./gameplayConditionText.js";
import { technicalName } from "./gameplayDraftLabels.js";
import { gameplayComparisonBasisText } from "./gameplayComparisonText.js";
import { gameplayMemoryFlowQualificationText } from "./gameplayMemoryFlow.js";

type Owner = {
  allocation?: GameplayAllocation | undefined;
  checkCancelled?: (() => void) | undefined;
};
type Link = NonNullable<GameplayComparisonRuleContrast["left"]>;
type Side = "left" | "right";
const basis = {
  "static-derivation": "机器推导",
  "caller-interpretation": "调用者解释（待验证）",
  "hardware-layout-hypothesis": "硬件布局假设（待验证）",
} as const;
const relation = {
  condition: "原始条件",
  "memory-flow": "实际写入与读取关联",
  "state-update-chain": "实际更新来源链",
} as const;
const roles = {
  "tested-value": "判断用值",
  "guard-value": "原路径条件用值",
  "write-target": "写入目标",
  "update-operand": "更新操作数",
  "value-source": "值来源实际读取",
  "address-source": "选址来源",
} as const;

function partsText(
  parts: readonly GameplayRuleSummaryPart[],
  missing: string,
  owner: Owner,
) {
  owner.allocation?.reserve(
    256 + parts.length * 128,
    "gameplay-comparison-rule-parts",
  );
  const text = gameplayText(
      owner.allocation,
      "gameplay-comparison-rule-part-text",
    ),
    lines: string[] = [];
  for (const part of parts) {
    owner.checkCancelled?.();
    lines.push(text`【${basis[part.basis]}】${part.text}`);
  }
  return lines.length === 0
    ? missing
    : gameplayJoin(
        owner.allocation,
        "gameplay-comparison-rule-parts-text",
        lines,
        "；",
      );
}

function ruleText(rule: GameplayRuleSummary, index: number, owner: Owner) {
  owner.checkCancelled?.();
  owner.allocation?.reserve(1024, "gameplay-comparison-rule-card");
  const text = gameplayText(
      owner.allocation,
      "gameplay-comparison-rule-card-text",
    ),
    qualification =
      rule.qualification === null
        ? "原规则范围"
        : `${gameplayMemoryFlowQualificationText(rule.qualification)}中的实际写入来源`,
    lines = [
      text`关联视图 ${index + 1}（${relation[rule.relation]}；${qualification}）`,
      text`输入与路径条件：${partsText(rule.inputs_and_guards, "本规则未保留具体输入或路径条件说明。", owner)}`,
      text`状态记录：${partsText(rule.state_changes, "本规则未保留状态变化说明；不能据此判定没有影响。", owner)}`,
      text`${rule.relation === "condition" ? "当前判断" : "后续判断"}：${partsText([rule.condition], "", owner)}`,
      text`候选结果：${partsText(rule.candidate_results, "本规则尚无候选结果解释。", owner)}`,
    ];
  if (rule.boundaries.length > 0)
    lines.push(
      text`原规则边界：${gameplayJoin(owner.allocation, "gameplay-comparison-rule-boundaries", rule.boundaries, "；")}`,
    );
  return gameplayJoin(
    owner.allocation,
    "gameplay-comparison-rule-card-body",
    lines,
    "\n",
  );
}

function navigationText(
  side: GameplayComparisonGameSide,
  link: Link,
  owner: Owner,
) {
  owner.allocation?.reserve(
    512 +
      (link.rule_summary_indices.length +
        link.state_summary_indices.length +
        link.verification_task_indices.length) *
        192,
    "gameplay-comparison-rule-navigation",
  );
  const selected = new Set(link.rule_summary_indices),
    text = gameplayText(
      owner.allocation,
      "gameplay-comparison-rule-navigation-text",
    ),
    lines: string[] = [];
  for (const index of link.state_summary_indices) {
    owner.checkCancelled?.();
    const state = side.draft.state_summaries[index];
    if (state === undefined)
      throw new TypeError("Missing original rule contrast state");
    owner.allocation?.reserve(
      256 + state.related_rules.length * 192,
      "gameplay-comparison-rule-state-roles",
    );
    const uses = state.related_rules.filter((use) =>
      selected.has(use.rule_summary_index),
    );
    if (uses.length === 0)
      throw new TypeError(
        "Rule contrast state has no original selected rule use",
      );
    const descriptions = uses.map(
      (use) =>
        text`关联视图 ${use.rule_summary_index + 1}：${gameplayJoin(
          owner.allocation,
          "gameplay-comparison-rule-state-role-names",
          use.roles.map((role) => roles[role]),
          "、",
        )}`,
    );
    lines.push(
      text`对应状态 ${index + 1}：${technicalName(state.space, state.address)}（${gameplayJoin(owner.allocation, "gameplay-comparison-rule-state-use-text", descriptions, "；")}）。这里只导航到原有物理单元记录，不额外解释其游戏用途。`,
    );
  }
  for (const index of link.verification_task_indices) {
    owner.checkCancelled?.();
    const task = side.draft.verification_tasks[index];
    if (
      task === undefined ||
      !task.rule_summary_indices.some((rule) => selected.has(rule))
    )
      throw new TypeError(
        "Rule contrast question has no original selected rule use",
      );
    lines.push(text`对应核查项 ${index + 1}（待验证）：${task.question}`);
  }
  return gameplayJoin(
    owner.allocation,
    "gameplay-comparison-rule-navigation-body",
    lines,
    "\n",
  );
}

function sideText(
  which: Side,
  query: {
    side: GameplayComparisonGameSide;
    link: Link | null;
    event: GameplayComparisonPairedEvent;
  },
  owner: Owner,
) {
  owner.checkCancelled?.();
  const text = gameplayText(
      owner.allocation,
      "gameplay-comparison-rule-side-text",
    ),
    name = which === "left" ? "左侧" : "右侧",
    { side, link, event } = query;
  if (link === null)
    return "另一侧未保留本范围内可关联的原条件；关系未知，不能据此判断条件不成立、操作无效或游戏失败。";
  const branch = event.branch?.[which];
  if (
    branch?.source_ref !== link.condition_ref ||
    branch.from !== link.point_id
  )
    throw new TypeError(
      "Rule contrast must retain its exact side branch identity",
    );
  owner.allocation?.reserve(
    1024 + link.rule_summary_indices.length * 128,
    "gameplay-comparison-rule-side-lines",
  );
  const lines = [
    text`${name}（来源 ${side.source_evidence_id}；条件 ${link.condition_ref}；分析点 ${link.point_id}）`,
    branch.condition === null
      ? "原分支的数值关系和结果依据未知。"
      : text`原分支：${gameplayConditionText(branch.condition)}，选择${branch.kind === "branch-taken" ? "跳转" : "顺序继续"}；依据为${branch.condition.outcome_basis === "source-condition" ? "源条件推导" : "调用者分支选择（假设）"}。`,
  ];
  for (const index of link.rule_summary_indices) {
    const rule = side.draft.rule_summaries[index];
    if (rule?.condition_ref !== link.condition_ref)
      throw new TypeError(
        "Rule contrast must reference the same original condition",
      );
    lines.push(ruleText(rule, index, owner));
  }
  if (link.rule_summary_indices.length === 0)
    lines.push("此原始条件尚无对应规则说明，其他行为仍未知。");
  lines.push(navigationText(side, link, owner));
  return gameplayJoin(
    owner.allocation,
    "gameplay-comparison-rule-side-body",
    lines,
    "\n\n",
  );
}

function outcomeText(
  outcome: GameplayComparisonRuleContrast["outcome_comparison"],
) {
  if (outcome === "same-selected-branch")
    return "两侧选择相同的分支方向；这不表示读取值、完整条件或玩法结果相同。";
  if (outcome === "different-selected-branch")
    return "两侧选择的分支方向不同；这里只保留所列模型与输入假设下的路径差异。";
  if (outcome === "unpaired")
    return "未保留完整的双侧分支选择对照；对应结果仍未知。";
  return "本游戏范围仅保留一侧条件关联，此处不作双侧分支结论。";
}

/** Reuse only the producer's exact paired-condition navigation; suffixes remain unpaired. */
export function gameplayComparisonRuleContrastText(
  draft: Pick<GameplayComparisonGameDraft, "left" | "right" | "rule_contrasts">,
  report: Pick<
    CartridgeGameplayComparisonReport,
    "paired_events" | "assumptions"
  >,
  owner: Owner = {},
): string {
  owner.checkCancelled?.();
  const contrasts = draft.rule_contrasts;
  if (contrasts === undefined || contrasts.length === 0) return "";
  owner.allocation?.reserve(
    1024 + contrasts.length * 256,
    "gameplay-comparison-rule-overview",
  );
  const text = gameplayText(
      owner.allocation,
      "gameplay-comparison-rule-overview-text",
    ),
    lines = [
      "玩法规则对照",
      text`对照基础：${gameplayComparisonBasisText[report.assumptions.basis]}。这里只导航原始共同前缀中已配对的条件，按各侧已有说明保留输入、更新和候选意义。`,
    ];
  for (const contrast of contrasts) {
    owner.checkCancelled?.();
    const event = report.paired_events[contrast.paired_event_index];
    if (event === undefined)
      throw new TypeError("Missing original paired condition event");
    lines.push(
      text`原始对照事件 ${contrast.paired_event_index + 1}：${outcomeText(contrast.outcome_comparison)}`,
      sideText("left", { side: draft.left, link: contrast.left, event }, owner),
      sideText(
        "right",
        { side: draft.right, link: contrast.right, event },
        owner,
      ),
    );
  }
  lines.push(
    "边界后的状态变化和候选结果继续分别见各侧原始记录；没有配对不表示另一侧没有影响或不能获胜，候选胜负仍未确认。",
  );
  return gameplayJoin(
    owner.allocation,
    "gameplay-comparison-rule-overview-body",
    lines,
    "\n\n",
  );
}
