import type { GameplayPlayGuideQuery } from "./gameplayPlayGuideTypes.js";
import type { GameplayStatement } from "./gameplayExplanation.js";
import type { PendingGameplayRuleSummary } from "./gameplayRuleSummaries.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import { gameplayConditionText } from "./gameplayConditionText.js";
import { gameplayMemoryFlowQualificationText } from "./gameplayMemoryFlow.js";
import { outcomeNames } from "./gameplayDraftLabels.js";
import { gameplayPlayGuideStateValues } from "./gameplayPlayGuideStateValues.js";
import { gameplayCandidateActionText } from "./gameplayCandidateAction.js";
import type { GameplayStoredComparisonNarrative } from "./gameplayComparisonStoredResultNarrative.js";
import { gameplayFlowDraftText } from "./gameplayFlowDraftNarrative.js";
import { gameplayConditionDecisionText } from "./gameplayConditionDecisionNarrative.js";

import { gameplayExitConsequencesLines } from "./gameplayExitConsequencesNarrative.js";
import { gameplayStoredConditionSensitivityLines } from "./gameplayStoredConditionSensitivityNarrative.js";
import type { GameplayVerificationTask } from "./gameplayVerificationTaskContract.js";
import { gameplayVerificationRouteLines } from "./gameplayVerificationRouteNarrative.js";
import { gameplayWriteOutputLines } from "./gameplayWriteOutputNarrative.js";
import type { GameplayDraftReading } from "./gameplayDraftReadings.js";
import { gameplaySourceInputRoutesText } from "./gameplaySourceInputRouteText.js";
import { projectGameplayStateUseClues } from "./gameplayStateUseClues.js";
import { projectGameplayInputStateUses } from "./gameplayInputStateUses.js";
import { projectGameplayInputConditionPatterns } from "./gameplayInputConditionPatterns.js";
import { projectGameplayStateConditionChanges } from "./gameplayStateConditionChanges.js";
import {
  prepareGameplayPlayGuideFacts,
  type GameplayPlayGuideView,
} from "./gameplayPlayGuidePreparation.js";

const relationOrder = {
  "state-update-chain": 0,
  "memory-flow": 1,
  condition: 2,
} as const;
const relationNames = {
  "state-update-chain": "更新来源链",
  "memory-flow": "实际写读关联",
  condition: "原条件记录",
} as const;

function navigation(
  owner: PendingGameplayRuleSummary,
  positions: ReadonlyMap<GameplayStatement, readonly number[]>,
  query: GameplayPlayGuideQuery,
): string {
  query.allocation?.reserve(
    256 +
      (owner.inputs_and_guards.length +
        owner.state_changes.length +
        owner.candidate_results.length +
        1) *
        128,
    "draft-play-guide-navigation",
  );
  const indices = new Set<number>();
  for (const part of [
    ...owner.inputs_and_guards,
    ...owner.state_changes,
    owner.condition,
    ...owner.candidate_results,
  ]) {
    const original = positions.get(part.statement);
    if (original === undefined)
      throw new TypeError(
        "Play guide owner has no canonical statement identity",
      );
    for (const index of original) {
      query.allocation?.reserve(64, "draft-play-guide-navigation-position");
      indices.add(index);
    }
  }
  return gameplayJoin(
    query.allocation,
    "draft-play-guide-navigation-text",
    [...indices].map((index) => `原始说明 ${index + 1}`),
    "、",
  );
}
function candidateLines(
  query: GameplayPlayGuideQuery,
  owner: PendingGameplayRuleSummary,
): string[] {
  query.allocation?.reserve(
    256 + (query.game?.outcomes.length ?? 0) * 128,
    "draft-play-guide-candidates",
  );
  const lines: string[] = [],
    text = gameplayText(query.allocation, "draft-play-guide-candidate-text");
  for (const outcome of query.game?.outcomes ?? [])
    if (
      outcome.edge_ref === owner.condition_ref &&
      owner.candidate_results.some((part) =>
        part.annotation_ids.includes(outcome.id),
      )
    )
      lines.push(
        text`调用者候选${outcomeNames[outcome.kind]}（待验证）：${outcome.description}`,
      );
  return lines;
}
function list(
  values: readonly string[],
  empty: string,
  query: GameplayPlayGuideQuery,
): string {
  return values.length === 0
    ? empty
    : gameplayJoin(query.allocation, "draft-play-guide-list", values, "；");
}
function storedSensitivityBlocks(
  stored: readonly GameplayStoredComparisonNarrative[],
  query: GameplayPlayGuideQuery,
) {
  query.allocation?.reserve(
    128 + stored.length * 128,
    "draft-play-guide-sensitivity-blocks",
  );
  const blocks: string[] = [];
  for (const entry of stored) {
    if (
      entry.sensitivity === undefined ||
      entry.sensitivity.recipe !== entry.recipe
    )
      continue;
    blocks.push(
      gameplayJoin(
        query.allocation,
        "draft-play-guide-sensitivity-block",
        gameplayStoredConditionSensitivityLines(entry.sensitivity, {
          labels: query.labels,
          allocation: query.allocation,
        }),
        "\n",
      ),
    );
  }
  return blocks;
}

function ownerText(
  query: GameplayPlayGuideQuery,
  view: GameplayPlayGuideView,
  positions: ReadonlyMap<GameplayStatement, readonly number[]>,
): string {
  const { query: ownerQuery, position, input } = view,
    { owner, index } = ownerQuery,
    text = gameplayText(query.allocation, "draft-play-guide-owner-text"),
    facts = gameplayPlayGuideStateValues(ownerQuery),
    rule = index.rules.get(owner.condition_ref),
    admitted =
      rule?.admission === "followed" && query.scope.has(rule.branch.id),
    qualification =
      owner.qualification === null
        ? "原视图保留范围"
        : gameplayMemoryFlowQualificationText(owner.qualification);
  const candidates = admitted ? candidateLines(query, owner) : [];
  const stored = view.stored;
  query.allocation?.reserve(
    128 + stored.length * 64,
    "draft-play-guide-stored-result-lines",
  );
  const storedLines = stored.map((entry) => entry.text);
  const action = gameplayCandidateActionText({
    ...ownerQuery,
    controls: input.scoped_controls,
    candidates,
    substitutions: view.substitutions,
  });
  return gameplayJoin(
    query.allocation,
    "draft-play-guide-owner",
    [
      text`线索 · 见关联视图 ${position + 1} / ${relationNames[owner.relation]} / ${qualification}`,
      ...(action === null ? [] : [action]),
      ...storedLines,
      ...(view.decision === null
        ? []
        : [gameplayConditionDecisionText(view.decision, query.allocation)]),
      ...gameplayExitConsequencesLines(
        view.consequences,
        { labels: query.labels, allocation: query.allocation },
        "原出口后续",
      ),
      text`输入来源：${list(input.inputs, "未知：尚无原输入来源", query)}`,
      ...(input.history.length === 0
        ? []
        : [text`先前条件：${list(input.history, "", query)}`]),
      ...(input.controls.length === 0
        ? []
        : [text`局部 ROM 门控：${list(input.controls, "", query)}`]),
      text`真实 RAM 记录：${list(facts.states, stored.length === 0 ? "未知：尚无物理 RAM 更新记录" : "已存结果的原写入记录见上列关联；其余 RAM 更新关系未知", query)}`,
      text`数值处理：${list(facts.values, stored.length === 0 ? "未知：尚无原数值处理记录" : "已存结果的原数值关联见上列；其余处理未知", query)}`,
      admitted
        ? text`选路条件（${rule.condition.outcome_basis === "caller-branch-choice" ? "调用者显式选路假设" : "源条件记录"}）：${gameplayConditionText(rule.condition)}。`
        : "选路条件：未知；未借用同地址的其他分析点。",
      text`结果解释：${list(candidates, "未知：尚无调用者候选结果", query)}`,
      text`导航：见关联视图 ${position + 1}；依据 ${navigation(owner, positions, query)}；${owner.boundaries.length === 0 ? "关联边界未记录，范围完整性未知" : `完整关联边界 ${owner.boundaries.length} 项详见该视图，未列出的关系仍未知`}。`,
      ...storedSensitivityBlocks(stored, query),
    ],
    "\n",
  );
}

function preparedGuide(
  query: GameplayPlayGuideQuery,
  tasks: readonly GameplayVerificationTask[],
) {
  const {
      index,
      positions,
      views,
      cards,
      actions,
      inputClues,
      inputConditions,
      behaviors,
      writeOutputs,
      routes,
      source_input_routes,
      inputDataRoutes,
      explanationEntries,
    } = prepareGameplayPlayGuideFacts(query, tasks),
    inputConditionPatterns = projectGameplayInputConditionPatterns({
      ...query,
      index,
      input_conditions: inputConditions,
    }),
    entryQuery = {
      ...query,
      index,
      behaviors,
      input_data_routes: inputDataRoutes,
      cards,
      actions,
      views,
    },
    stateUseClues = projectGameplayStateUseClues(
      entryQuery,
      explanationEntries,
    ),
    stateConditionChanges = projectGameplayStateConditionChanges(
      entryQuery,
      explanationEntries,
    ),
    inputStateUses = projectGameplayInputStateUses({
      ...entryQuery,
      state_use_clues: stateUseClues,
    }),
    routeLines = gameplayVerificationRouteLines(routes, {
      labels: query.labels,
      allocation: query.allocation,
      input_data_routes: inputDataRoutes,
    }),
    flow = gameplayFlowDraftText({
      cards,
      actions,
      input_clues: inputClues,
      input_conditions: inputConditions,
      input_condition_patterns: inputConditionPatterns,
      behaviors,
      input_data_routes: inputDataRoutes,
      explanation_entries: explanationEntries,
      state_use_clues: stateUseClues,
      input_state_uses: inputStateUses,
      state_condition_changes: stateConditionChanges,
      game: query.game,
      labels: query.labels,
      allocation: query.allocation,
    });
  const writeLines = gameplayWriteOutputLines(writeOutputs, {
    labels: query.labels,
    allocation: query.allocation,
  });
  const reading: GameplayDraftReading = Object.freeze({
    query,
    index,
    routes,
    input_clues: inputClues,
    source_input_routes,
    explanation_entries: explanationEntries,
    state_use_clues: stateUseClues,
    input_state_uses: inputStateUses,
    input_condition_patterns: inputConditionPatterns,
    state_condition_changes: stateConditionChanges,
    behaviors,
    input_data_routes: inputDataRoutes,
    views,
    tasks,
  });
  return { positions, views, routeLines, flow, writeLines, reading };
}

/** A reading projection over original owners; canonical facts and their order stay untouched. */
export function projectGameplayPlayGuide(
  original: GameplayPlayGuideQuery,
  tasks: readonly GameplayVerificationTask[] = [],
): { text: string; reading: GameplayDraftReading } {
  const allocation = original.allocation ?? original.labels.allocation;
  allocation?.reserve(1024 + original.owners.length * 256, "draft-play-guide");
  const query: GameplayPlayGuideQuery = {
    ...original,
    allocation,
    labels: { ...original.labels, allocation },
  };
  allocation?.reserve(512, "draft-play-guide-reading");
  const { positions, views, routeLines, flow, writeLines, reading } =
    preparedGuide(query, tasks);
  query.allocation?.reserve(
    64 + views.length * 64,
    "draft-play-guide-owner-order",
  );
  const order = [...views];
  order.sort(
    (left, right) =>
      relationOrder[left.query.owner.relation] -
        relationOrder[right.query.owner.relation] ||
      left.position - right.position,
  );
  const sourceText = gameplaySourceInputRoutesText(reading, { allocation }),
    text = gameplayText(query.allocation, "draft-play-guide-text");
  const originalText = gameplayJoin(
    query.allocation,
    "draft-play-guide-text",
    [
      "玩法导读",
      query.game === undefined
        ? "游戏归属尚未确认；以下只阅读当前保留范围。"
        : text`调用者指定“${query.game.title}”；名称、归属与玩法含义仍待验证。`,
      query.game?.objective == null
        ? "目标：未知。"
        : text`目标（调用者解释，待验证）：${query.game.objective.text}`,
      "先读来源链，再读写读关联和原条件；阅读顺序不代表执行次序或证据强弱。各视图独立，历史条件不表示同时成立或为操作必需条件。输入来源不证明按键的反事实作用，状态用途及实际游戏结果仍待核查。",
      ...(order.length === 0
        ? [
            "本范围尚无可生成导读的原规则视图；按键作用、状态用途、推进及胜负仍未知。",
          ]
        : order.map((view) => ownerText(query, view, positions))),
      "下文完整保留原关联视图、状态速览、待核查清单和原始说明；导读不替代原范围与边界。",
    ],
    "\n\n",
  );
  if (routeLines.length > 0 || writeLines.length > 0 || sourceText.length > 0)
    return {
      text: gameplayJoin(
        query.allocation,
        "draft-play-guide-with-verification-routes",
        [
          ...(flow === null ? [] : [flow]),
          originalText,
          ...(routeLines.length === 0
            ? []
            : [
                gameplayJoin(
                  query.allocation,
                  "draft-play-guide-verification-routes",
                  routeLines,
                  "\n",
                ),
              ]),
          ...(writeLines.length === 0
            ? []
            : [
                gameplayJoin(
                  query.allocation,
                  "draft-play-guide-write-output",
                  writeLines,
                  "\n",
                ),
              ]),
          ...(sourceText.length === 0 ? [] : [sourceText]),
        ],
        "\n\n",
      ),
      reading,
    };
  return {
    text:
      flow === null
        ? originalText
        : gameplayJoin(
            query.allocation,
            "draft-play-guide-with-flow",
            [flow, originalText],
            "\n\n",
          ),
    reading,
  };
}

/** Text callers share the same preparation owner as typed comparison readers. */
export function gameplayPlayGuideText(
  original: GameplayPlayGuideQuery,
  tasks: readonly GameplayVerificationTask[] = [],
): string {
  return projectGameplayPlayGuide(original, tasks).text;
}
