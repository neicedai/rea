import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import type { CartridgeGameplayComparisonReport } from "./gameplayComparison.js";
import type { GameplayComparisonIndex } from "./gameplayComparisonFacts.js";
import type {
  GameplayComparisonGameDraft,
  GameplayComparisonGameSide,
} from "./gameplayComparisonGames.js";
import {
  gameplayComparisonBasisText,
  gameplayComparisonEventsText,
} from "./gameplayComparisonText.js";
import { gameplayConditionText } from "./gameplayConditionText.js";
import {
  gameplayAccessValueText,
  gameplayStateChangeDescription,
} from "./gameplayStateChangeStatements.js";
import { gameplayComparisonRuleContrastText } from "./gameplayComparisonRuleContrastText.js";
import { gameplayComparisonVerificationPlanText } from "./gameplayComparisonVerificationPlanText.js";
import type { GameplayComparisonVerificationPlan } from "./gameplayComparisonVerificationPlans.js";

type Report = Pick<
  CartridgeGameplayComparisonReport,
  "assumptions" | "alignment" | "paired_events" | "suffixes"
>;
type Draft = Omit<GameplayComparisonGameDraft, "draft_text">;
type Indices = {
  left: GameplayComparisonIndex;
  right: GameplayComparisonIndex;
};
type Owner = {
  allocation?: GameplayAllocation | undefined;
  checkCancelled?: (() => void) | undefined;
  plans?: readonly GameplayComparisonVerificationPlan[];
};

function pairedText(draft: Draft, report: Report, owner: Owner) {
  const { allocation, checkCancelled } = owner;
  allocation?.reserve(
    512 +
      (draft.left.comparison.paired_event_indices.length +
        draft.right.comparison.paired_event_indices.length) *
        192,
    "gameplay-comparison-game-event-selection",
  );
  const left = new Set(draft.left.comparison.paired_event_indices),
    right = new Set(draft.right.comparison.paired_event_indices),
    text = gameplayText(allocation, "gameplay-comparison-game-event-text"),
    lines: string[] = [];
  for (const [index, event] of report.paired_events.entries()) {
    checkCancelled?.();
    const sides = { left: left.has(index), right: right.has(index) };
    if (!sides.left && !sides.right) continue;
    allocation?.reserve(384, "gameplay-comparison-game-event-line");
    lines.push(
      text`原始对照事件 ${index + 1}：${sides.left && sides.right ? "两侧均在本游戏范围内" : sides.left ? "仅左侧在本游戏范围内" : "仅右侧在本游戏范围内"}。`,
      gameplayComparisonEventsText(
        { paired_events: [event] },
        allocation,
        sides,
      ),
    );
  }
  if (lines.length === 0)
    return "所选范围内没有保留已配对的输入、RAM 访问或条件事件；后续相同地址不重新建立配对。";
  return gameplayJoin(
    allocation,
    "gameplay-comparison-game-events",
    lines,
    "\n\n",
  );
}

function suffixText(
  side: "left" | "right",
  query: {
    selected: GameplayComparisonGameSide;
    report: Report;
    index: GameplayComparisonIndex;
  },
  owner: Owner,
) {
  const { selected, report, index } = query,
    { allocation, checkCancelled } = owner,
    selectors = selected.comparison,
    suffix = report.suffixes[side],
    text = gameplayText(allocation, "gameplay-comparison-game-tail-text");
  allocation?.reserve(
    512 +
      (selectors.suffix_effect_indices.length +
        selectors.suffix_input_indices.length +
        selectors.suffix_branch_indices.length) *
        128,
    "gameplay-comparison-game-tail-lines",
  );
  const lines = [
    text`${side === "left" ? "左侧" : "右侧"}范围内未配对的记录：${selectors.suffix_point_indices.length} 个分析点，${selectors.suffix_effect_indices.length} 项 RAM 状态操作，${selectors.suffix_input_indices.length} 次输入读取，${selectors.suffix_branch_indices.length} 个条件分支。`,
  ];
  for (const position of selectors.suffix_effect_indices) {
    checkCancelled?.();
    lines.push(
      gameplayStateChangeDescription(suffix.effects[position]!, {
        accesses: index.accesses,
        allocation,
      }).text,
    );
  }
  for (const position of selectors.suffix_input_indices) {
    checkCancelled?.();
    const input = suffix.inputs[position]!;
    lines.push(
      text`原始输入读取 ${input.access.source_ref}：${gameplayAccessValueText(input.access)}${input.binding === null ? "，按键身份未知" : text`，原控制器模型中的 ${input.binding.button} 样本`}。`,
    );
  }
  for (const position of selectors.suffix_branch_indices) {
    checkCancelled?.();
    const branch = suffix.branches[position]!;
    lines.push(
      text`原始条件 ${branch.source_ref}：${branch.condition === null ? "条件值关系未知" : gameplayConditionText(branch.condition)}；选择${branch.kind === "branch-taken" ? "跳转" : "顺序继续"}（${branch.condition === null ? "结果依据未知" : branch.condition.outcome_basis === "source-condition" ? "源条件推导" : "调用者分支选择"}）。`,
    );
  }
  lines.push(
    "未配对记录只说明该侧选定路径保留的事件；另一侧没有对应记录不证明没有影响、不能获胜或已经失败。",
  );
  return gameplayJoin(allocation, "gameplay-comparison-game-tail", lines, "\n");
}

/** The comparison supplies a contrast; each unchanged side draft owns its gameplay interpretation. */
export function gameplayComparisonGameText(
  draft: Draft,
  report: Report,
  indices: Indices,
  owner: Owner = {},
): string {
  owner.checkCancelled?.();
  owner.allocation?.reserve(1024, "gameplay-comparison-game-text-lines");
  const text = gameplayText(owner.allocation, "gameplay-comparison-game-text");
  const contrast = gameplayComparisonRuleContrastText(draft, report, owner);
  const verification = gameplayComparisonVerificationPlanText(
    owner.plans ?? [],
    owner,
  );
  return gameplayJoin(
    owner.allocation,
    "gameplay-comparison-game-draft-text",
    [
      text`调用者指定的游戏：${draft.title}`,
      "两侧归入同一游戏是调用者的选择，游戏身份和玩法含义仍待验证。",
      text`模型对照基础：${gameplayComparisonBasisText[report.assumptions.basis]}。未知值没有跨场景自动绑定为相同值。`,
      text`沿用原始全局共同前缀及 ${report.alignment.boundary.reason} 边界；不在游戏范围内重新对齐。`,
      ...(contrast.length === 0 ? [] : [contrast]),
      ...(verification.length === 0 ? [] : [verification]),
      pairedText(draft, report, owner),
      suffixText(
        "left",
        { selected: draft.left, report, index: indices.left },
        owner,
      ),
      suffixText(
        "right",
        { selected: draft.right, report, index: indices.right },
        owner,
      ),
      text`左侧玩法说明（来源 ${draft.left.source_evidence_id}；候选意义待验证）`,
      draft.left.draft.draft_text,
      text`右侧玩法说明（来源 ${draft.right.source_evidence_id}；候选意义待验证）`,
      draft.right.draft.draft_text,
      "按键作用、状态用途与候选胜负关系各自保留原始依据和待核查项；此对照不将候选结果升级为已确认的游戏规则。",
    ],
    "\n\n",
  );
}
