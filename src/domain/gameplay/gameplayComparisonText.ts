import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import { gameplayConditionText } from "./gameplayConditionText.js";
import type { GameplayAccess } from "./cartridgeGameplay.js";
import type {
  CartridgeGameplayComparisonReport,
  GameplayComparisonAccessPair,
} from "./gameplayComparison.js";
import type { GameplayComparisonIndex } from "./gameplayComparisonFacts.js";
import {
  gameplayAccessValueText,
  gameplayStateChangeDescription,
} from "./gameplayStateChangeStatements.js";

type Report = Omit<CartridgeGameplayComparisonReport, "summary_text">;
const hex = (value: number) => `$${value.toString(16).toUpperCase()}`;
export const gameplayComparisonBasisText = {
  "same-assumptions": "已保留的输入假设一致",
  "controller-buttons-only": "机器模型参数中仅手柄按键数值不同",
  "mixed-assumptions": "多项假设同时变化，不能将差异只归于按键",
  unknown: "模型身份或输入假设信息不足，无法确认受控对照",
};
function accessText(
  access: GameplayAccess | null,
  allocation?: GameplayAllocation,
) {
  if (access === null) return "该槽位未保留对应访问；不代表游戏中不存在此操作";
  return gameplayText(
    allocation,
    "gameplay-comparison-access-text",
  )`${access.kind === "read" ? "读取" : "写入"} ${access.space === "nes-ram" ? "RAM" : access.space}${access.address === null ? "[目标未知]" : `[${hex(access.address)}]`}，值 ${gameplayAccessValueText(access)}（原始引用 ${access.source_ref}）`;
}
function pairText(
  pair: GameplayComparisonAccessPair,
  allocation?: GameplayAllocation,
  sides: { left: boolean; right: boolean } = { left: true, right: true },
) {
  const text = gameplayText(allocation, "gameplay-comparison-pair-text"),
    binding = (value: GameplayComparisonAccessPair["left_binding"]) =>
      value === null
        ? ""
        : text`；原手柄模型下端口 ${value.port} 的 ${value.button} 样本`,
    write = (fact: GameplayComparisonAccessPair["left_write_fact"]) =>
      fact === null
        ? ""
        : text`；写入阶段 ${fact.phase}，确定性 ${fact.certainty}`;
  if (!sides.left || !sides.right) {
    const side = sides.left ? "left" : "right";
    return text`${sides.left ? "左侧" : "右侧"}：${accessText(pair[side], allocation)}${binding(pair[`${side}_binding`])}${write(pair[`${side}_write_fact`])}。另一侧指令不在本游戏所选范围内，此处不作游戏内的双侧值比较。`;
  }
  return text`左侧：${accessText(pair.left, allocation)}${binding(pair.left_binding)}${write(pair.left_write_fact)}；右侧：${accessText(pair.right, allocation)}${binding(pair.right_binding)}${write(pair.right_write_fact)}。${pair.common_known_mask === null ? "目标或访问未配对，不比较同一状态值。" : text`共同已知位掩码 ${hex(pair.common_known_mask)}，其中差异位 ${hex(pair.differing_known_mask!)}；其余位不据此判等。`}`;
}
export function gameplayComparisonEventsText(
  report: Pick<Report, "paired_events">,
  allocation?: GameplayAllocation,
  sides: { left: boolean; right: boolean } = { left: true, right: true },
) {
  allocation?.reserve(
    256 + report.paired_events.length * 128,
    "gameplay-comparison-event-text-items",
  );
  const text = gameplayText(allocation, "gameplay-comparison-event-text");
  return gameplayJoin(
    allocation,
    "gameplay-comparison-events-text",
    report.paired_events.map((event) => {
      allocation?.reserve(
        256 + event.accesses.length * 128,
        "gameplay-comparison-event-lines",
      );
      const lines = [
        text`对应指令 ${event.ordinal + 1}：${hex(event.address)}（ROM 字节 ${event.bytes_hex}）。`,
      ];
      for (const pair of event.accesses)
        lines.push(pairText(pair, allocation, sides));
      if (event.branch !== null) {
        for (const [side, branch] of [
          ["左侧", event.branch.left],
          ["右侧", event.branch.right],
        ] as const) {
          if (side === "左侧" ? !sides.left : !sides.right) continue;
          lines.push(
            branch?.condition == null
              ? text`${side}：未保留对应的条件分支。`
              : text`${side}：${gameplayConditionText(branch.condition)}，选择${branch.kind === "branch-taken" ? "跳转" : "顺序继续"}（${branch.condition.outcome_basis === "source-condition" ? "源条件推导" : "调用者分支选择"}）。`,
          );
        }
      }
      return gameplayJoin(
        allocation,
        "gameplay-comparison-event-lines-text",
        lines,
        "\n",
      );
    }),
    "\n\n",
  );
}
function suffixText(
  side: "left" | "right",
  report: Report,
  index: GameplayComparisonIndex,
  allocation?: GameplayAllocation,
) {
  const suffix = report.suffixes[side],
    text = gameplayText(allocation, "gameplay-comparison-suffix-text");
  allocation?.reserve(
    256 + suffix.effects.length * 128,
    "gameplay-comparison-suffix-text-items",
  );
  return gameplayJoin(
    allocation,
    "gameplay-comparison-suffix-lines",
    [
      text`${side === "left" ? "左侧" : "右侧"}未配对的后续记录：${suffix.point_ids.length} 个分析点，${suffix.effects.length} 项 RAM 状态操作。`,
      ...suffix.effects.map(
        (effect) =>
          gameplayStateChangeDescription(effect, {
            accesses: index.accesses,
            allocation,
          }).text,
      ),
      "这些事件仅说明各自选定路径保留了什么；未在另一侧配对不表示另一侧值为零、没有影响或游戏整体不会执行。",
    ],
    "\n",
  );
}

function gamesText(report: Report, allocation?: GameplayAllocation) {
  const games = report.game_drafts!;
  allocation?.reserve(
    256 + games.length * 128,
    "gameplay-comparison-game-summary-lines",
  );
  const text = gameplayText(
    allocation,
    "gameplay-comparison-game-summary-text",
  );
  return gameplayJoin(
    allocation,
    "gameplay-comparison-game-summary",
    [
      text`已生成 ${games.length} 份调用者指定的逐游戏对照草稿；各侧按键、状态和候选结果的说明保留独立依据。`,
      ...games.map(
        (game) => text`游戏：${game.title}（调用者指定，玩法意义待验证）。`,
      ),
    ],
    "\n",
  );
}

/** Describe the actual contrast while keeping model assumptions and path gaps visible. */
export function gameplayComparisonText(
  report: Report,
  indices: { left: GameplayComparisonIndex; right: GameplayComparisonIndex },
  allocation?: GameplayAllocation,
): string {
  const text = gameplayText(allocation, "gameplay-comparison-summary-text"),
    boundary = report.alignment.boundary;
  allocation?.reserve(
    256 + report.assumptions.differences.length * 128,
    "gameplay-comparison-difference-text-items",
  );
  return gameplayJoin(
    allocation,
    "gameplay-comparison-summary",
    [
      "玩法条件对照（尚未观察真实玩家操作）",
      text`模型对照基础：${gameplayComparisonBasisText[report.assumptions.basis]}。未知输入未在两份场景之间建立额外的相同值关系。`,
      text`已保留 ${report.assumptions.differences.length} 处原始参数差异；两侧完整参数和缺省信息见结构化结果。`,
      text`按原始 ROM 取指来源配对 ${report.alignment.paired_instruction_count} 条指令；配对边界：${boundary.reason}。`,
      boundary.reason === "continuation-divergence"
        ? text`对应指令后的地址：左侧 ${hex(boundary.left_instruction!.next_address)}，右侧 ${hex(boundary.right_instruction!.next_address)}。后续不按相同地址重新配对。`
        : "边界或选定路径结束不代表完整游戏行为已覆盖。",
      gameplayComparisonEventsText(report, allocation),
      suffixText("left", report, indices.left, allocation),
      suffixText("right", report, indices.right, allocation),
      "此处对照保留的输入位、实际访问值与分支选择；具体游戏动作、计数用途及胜负含义仍待验证。",
      ...(report.game_drafts === undefined || report.game_drafts.length === 0
        ? []
        : [gamesText(report, allocation)]),
    ],
    "\n\n",
  );
}
