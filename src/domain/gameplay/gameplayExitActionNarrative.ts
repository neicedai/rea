import type { GameplayExitActionCard } from "./gameplayExitActionCards.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { outcomeNames, type Labels } from "./gameplayDraftLabels.js";
import { gameplayMemoryFlowQualificationText } from "./gameplayMemoryFlow.js";
import { gameplayConditionText } from "./gameplayConditionText.js";
import { gameplayConditionDecisionText } from "./gameplayConditionDecisionNarrative.js";
import { gameplayExitConsequencesLines } from "./gameplayExitConsequencesNarrative.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";

type Context = { labels: Labels; allocation?: GameplayAllocation | undefined };

function viewLines(card: GameplayExitActionCard, context: Context) {
  context.allocation?.reserve(
    128 + card.views.length * 128,
    "exit-action-view-lines",
  );
  const text = gameplayText(context.allocation, "exit-action-view-text"),
    lines: string[] = [];
  for (const view of card.views) {
    const qualification =
        view.query.owner.qualification === null
          ? "原视图保留范围"
          : gameplayMemoryFlowQualificationText(view.query.owner.qualification),
      inputs =
        view.input.inputs.length === 0
          ? "未知：尚无此原视图保留的输入来源"
          : gameplayJoin(
              context.allocation,
              "exit-action-inputs",
              view.input.inputs,
              "；",
            );
    lines.push(
      text`见原关联视图 ${view.position + 1}（${qualification}）；原输入线索：${inputs}。这些线索可能包含历史输入，不据同视图出现断言当前按键直接作用。`,
    );
  }
  return lines;
}

/** Read original condition-to-update records without claiming a player action or a game result. */
export function gameplayExitActionCardLines(
  card: GameplayExitActionCard,
  position: number,
  original: Context,
): readonly string[] {
  if (!Number.isSafeInteger(position) || position < 0)
    throw new TypeError("Exit action position must be a nonnegative integer");
  const allocation = original.allocation ?? original.labels.allocation;
  allocation?.reserve(
    1024 +
      (card.views.length + card.decisions.length + card.candidates.length) *
        192,
    "exit-action-narrative",
  );
  const context: Context =
      original.allocation === allocation &&
      original.labels.allocation === allocation
        ? original
        : {
            ...original,
            allocation,
            labels:
              original.labels.allocation === allocation
                ? original.labels
                : { ...original.labels, allocation },
          },
    text = gameplayText(allocation, "exit-action-text"),
    ordinal = position + 1;
  // The retained predicate has a fixed scalar/enum shape; admit its formatting before use.
  allocation?.reserve(2048, "exit-action-condition");
  const lines = [
    text`原出口动作 ${ordinal}：`,
    text`原条件后的更新线索（原出口 ${card.projection.rule.edge_ref}）：${gameplayConditionText(card.projection.rule.condition)}时，原证据保留以下后续记录；不是已确认的玩家动作。`,
    ...viewLines(card, context),
  ];
  if (card.decisions.length === 0)
    lines.push("原生判断依据未知；未从出口选择或后续写入补齐原生标志。");
  for (const decision of card.decisions)
    lines.push(gameplayConditionDecisionText(decision, allocation));
  const following = gameplayExitConsequencesLines(
    card.projection,
    context,
    text`动作后续 ${ordinal}`,
  );
  allocation?.reserve(
    128 + following.length * 64,
    "exit-action-consequence-lines",
  );
  for (const line of following) lines.push(line);
  if (card.candidates.length === 0)
    lines.push("本原出口的结果解释：未知；尚无调用者候选结果。");
  for (const candidate of card.candidates)
    lines.push(
      text`本原出口的结果解释：调用者候选${outcomeNames[candidate.kind]}（待验证）：${candidate.description}`,
    );
  lines.push(
    "各区域记录与独立门控保持原资格；可能仍受后续条件限制，不把输入线索合并成同时必要条件，不推定按键的充分作用、更新次数或胜负。",
    text`原出口动作 ${ordinal}结束。`,
  );
  return lines;
}
