import type {
  GameplayInputRole,
  GameplayInputRoleClue,
} from "./gameplayInputRoleClues.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import {
  controlDescription,
  outcomeNames,
  type Labels,
} from "./gameplayDraftLabels.js";
import { gameplayInputDataClueText } from "./gameplayInputDataClueText.js";
import { gameplayConditionText } from "./gameplayConditionText.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";

type Query = { labels: Labels; allocation?: GameplayAllocation | undefined };
function context(original: Query): Query {
  const allocation = original.allocation ?? original.labels.allocation;
  allocation?.reserve(256, "input-role-text-context");
  return original.allocation === allocation &&
    original.labels.allocation === allocation
    ? original
    : {
        allocation,
        labels:
          original.labels.allocation === allocation
            ? original.labels
            : { ...original.labels, allocation },
      };
}
function roleText(role: GameplayInputRole, query: Query) {
  const text = gameplayText(query.allocation, "input-role-text");
  switch (role.kind) {
    case "data":
      return gameplayInputDataClueText(role.detail, query);
    case "condition":
      return text`当前判断的结构来源：原出口 ${role.rule.edge_ref}；${gameplayConditionText(role.rule.condition)}。这是原主体中的来源关系，不证明改变该输入就能改变判断。`;
    case "gate":
      return text`局部门控证书：原出口 ${role.control.packet.guard_edge_ref} 到原候选更新指令 ${role.control.effect.point.id}（${role.control.packet.qualification}）。仅导航此份局部证书，不证明输入充分触发更新。`;
    case "region":
      return text`原出口后续区域记录：${role.rule.edge_ref} 的原区域含候选更新指令 ${role.effect.point.id}。这是所列出口的区域资格，不自动等于输入对更新的控制或数值影响。`;
    case "history":
      return role.packet === null
        ? text`历史条件关联：原出口 ${role.rule.edge_ref} 曾在原视图上下文中保留；不作为当前同时必要条件。`
        : text`历史条件顺序：${role.packet.from_edge_ref} → ${role.packet.to_edge_ref}（${role.packet.qualification}）；不合并成当前同时必要条件。`;
    case "address":
      return text`地址选择来源：原 ROM 读取指令 ${role.selection.point_id}（${role.selection.qualification}）的原${role.pointer_flow === null ? "索引" : "指针字节"}的结构性来源保留此读取；不证明改变输入会改变地址、表项数值或条件。`;
    case "association":
      return "原视图关联未分类：原视图仅保留输入用途关系，角色未分类。";
    case "unknown":
      return "作用未知：目前没有保留可分类的作用证据；不据此认定该输入无作用。";
  }
}
function navigation(role: GameplayInputRole, query: Query) {
  query.allocation?.reserve(
    128 + role.views.length * 128,
    "input-role-navigation",
  );
  const seen = new Set<number>(),
    rows: string[] = [];
  for (const view of role.views)
    if (!seen.has(view.position)) {
      seen.add(view.position);
      rows.push(
        gameplayText(
          query.allocation,
          "input-role-navigation-text",
        )`原视图 ${view.position + 1}`,
      );
    }
  return rows.length === 0
    ? null
    : gameplayText(
        query.allocation,
        "input-role-navigation-text",
      )`证据导航：${gameplayJoin(query.allocation, "input-role-navigation-list", rows, "、")}。`;
}
function cardLines(
  card: GameplayInputRoleClue,
  position: number,
  query: Query,
) {
  query.allocation?.reserve(
    384 + card.roles.length * 128 + card.read.source_ref.length * 4,
    "input-role-card-text",
  );
  const text = gameplayText(query.allocation, "input-role-card-text"),
    name = card.mask_known
      ? controlDescription(
          { access_ref: card.read.source_ref, mask: card.mask },
          query.labels,
          "来源掩码",
        ).text
      : text`输入读取 ${card.read.source_ref}（来源掩码未知，按键解释未知）`,
    result = [text`输入线索 ${position + 1}：${name}`];
  for (const role of card.roles) {
    result.push(roleText(role, query));
    if (role.kind === "condition")
      for (const outcome of role.candidates)
        result.push(
          text`仅该原出口的调用者候选解释（待验证）：${outcomeNames[outcome.kind]}；${outcome.description}`,
        );
    const nav = navigation(role, query);
    if (nav !== null) result.push(nav);
  }
  if (card.layouts.length > 0)
    result.push(
      "原硬件布局假设（待验证）：仅所列来源掩码；须满足标准手柄数据格式、自动读取已完成和有效串行协议，设备及采样状态未据此确认。",
    );
  return result;
}

/** Concise navigation of typed roles; this block never reinterprets a sampled input as a press. */
export function gameplayInputRoleLines(
  clues: readonly GameplayInputRoleClue[],
  original: Query,
): readonly string[] {
  const query = context(original);
  query.allocation?.reserve(384 + clues.length * 128, "input-role-lines");
  if (clues.length === 0) return [];
  const lines = [
    "按输入查看玩法线索",
    "以下按实际读取事件和原精确掩码分别列证据；同地址、同值或同名按键不合并。各角色资格独立，可能包含历史输入；不证明当前按下、持续按住、同时必要、充分触发或胜负作用。",
  ];
  for (const [position, card] of clues.entries())
    for (const line of cardLines(card, position, query)) {
      query.allocation?.reserve(64, "input-role-line");
      lines.push(line);
    }
  lines.push(
    "未核验的按键作用、游戏状态含义及胜负解释仍为未知或调用者待验证解释。",
    "按输入查看玩法线索结束。",
  );
  return lines;
}
