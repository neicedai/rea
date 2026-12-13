import type { GameplayFlowDraftCard } from "./gameplayFlowDraftCards.js";
import type { GameplayFlowDraftShortCondition } from "./gameplayFlowDraftShortCondition.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayStoredGateOwner } from "./gameplayStoredGateOwners.js";
import {
  variableLabel,
  outcomeNames,
  type Labels,
} from "./gameplayDraftLabels.js";
import { gameplayMemoryFlowQualificationText } from "./gameplayMemoryFlow.js";
import { gameplayConditionText } from "./gameplayConditionText.js";
import { machineConditionContext } from "./gameplayMachineStatements.js";
import {
  gameplayAccessValueText,
  gameplayStateChangeOperationNames,
} from "./gameplayStateChangeStatements.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import { gameplayComparisonStateOperandText } from "./gameplayComparisonStatePredicateNarrative.js";
import type { GameplayAccess } from "./cartridgeGameplay.js";
import { gameplayFlowDraftUpdateLines } from "./gameplayFlowDraftUpdateNarrative.js";
import { gameplayConditionDecisionText } from "./gameplayConditionDecisionNarrative.js";
import { gameplayComparisonStateTransitionNarrative } from "./gameplayComparisonStateTransitionNarrative.js";
import { gameplayExitConsequencesLines } from "./gameplayExitConsequencesNarrative.js";
import type { GameplayExitActionCard } from "./gameplayExitActionCards.js";
import { gameplayExitActionCardLines } from "./gameplayExitActionNarrative.js";
import { gameplayStoredConditionSensitivityLines } from "./gameplayStoredConditionSensitivityNarrative.js";
import type { GameplayInputRoleClue } from "./gameplayInputRoleClues.js";
import { gameplayInputRoleLines } from "./gameplayInputRoleNarrative.js";
import type { GameplayInputConditionAnalysis } from "./gameplayInputConditionAnalysis.js";
import { gameplayInputConditionBlocks } from "./gameplayInputConditionAnalysisNarrative.js";
import type { GameplayStateBehaviors } from "./gameplayStateBehaviors.js";
import { gameplayStateBehaviorLines } from "./gameplayStateBehaviorNarrative.js";
import type { GameplayInputDataRoute } from "./gameplayInputDataRoutes.js";
import { gameplayInputDataRouteLines } from "./gameplayInputDataRouteNarrative.js";
import type { GameplayExplanationEntry } from "./gameplayExplanationEntries.js";
import { gameplayExplanationEntryLines } from "./gameplayExplanationEntryNarrative.js";
import type { GameplayStateUseClue } from "./gameplayStateUseClues.js";
import type { GameplayInputStateUse } from "./gameplayInputStateUses.js";
import type { GameplayInputConditionPattern } from "./gameplayInputConditionPatterns.js";
import type { GameplayStateConditionChange } from "./gameplayStateConditionChanges.js";

type Query = {
  cards: readonly GameplayFlowDraftCard[];
  actions?: readonly GameplayExitActionCard[];
  input_clues?: readonly GameplayInputRoleClue[];
  input_conditions?: readonly GameplayInputConditionAnalysis[];
  input_data_routes?: readonly GameplayInputDataRoute[];
  behaviors?: GameplayStateBehaviors;
  explanation_entries?: readonly GameplayExplanationEntry[];
  state_use_clues?: readonly GameplayStateUseClue[];
  input_state_uses?: readonly GameplayInputStateUse[];
  input_condition_patterns?: readonly GameplayInputConditionPattern[];
  state_condition_changes?: readonly GameplayStateConditionChange[];
  game: GameplayGameInput | undefined;
  labels: Labels;
  allocation?: GameplayAllocation | undefined;
};
type Exit = GameplayFlowDraftCard["exits"][number];
type Evidence = Exit["evidence"][number];
type Stored = Extract<Evidence, { kind: "stored-register" }>;
type Operand = Extract<
  GameplayFlowDraftShortCondition,
  { kind: "byte-check" }
>["left"];
const relations = {
  "state-update-chain": "更新来源链",
  "memory-flow": "实际写读关联",
  condition: "原条件记录",
};

function navigation(views: readonly GameplayStoredGateOwner[], query: Query) {
  query.allocation?.reserve(128 + views.length * 128, "flow-draft-navigation");
  return gameplayJoin(
    query.allocation,
    "flow-draft-navigation-text",
    views.map(
      ({ owner, position }) =>
        gameplayText(
          query.allocation,
          "flow-draft-navigation-view",
        )`见关联视图 ${position + 1} / ${relations[owner.relation]} / ${owner.qualification === null ? "原视图保留范围" : gameplayMemoryFlowQualificationText(owner.qualification)}`,
    ),
    "、",
  );
}

function operandText(operand: Operand, query: Query): string {
  const text = gameplayText(query.allocation, "flow-draft-operand");
  if (operand.kind === "literal-byte") return text`${operand.value}`;
  const { write } = operand,
    label = variableLabel(
      query.labels,
      write.space,
      write.address,
      write.point_id,
    ).text,
    historical = text`历史保存字节（${label} 的原写入字节 ${operand.write_byte_position}）`;
  if (operand.masks.length === 0) return historical;
  query.allocation?.reserve(
    128 + operand.masks.length * 64,
    "flow-draft-mask-list",
  );
  const masks = operand.masks.map(
    (mask) => text`$${mask.toString(16).toUpperCase().padStart(2, "0")}`,
  );
  return text`对${historical}依次按掩码 ${gameplayJoin(query.allocation, "flow-draft-masks", masks, "、")} 取位后的值`;
}

function storedCondition(
  exit: Exit,
  evidence: Stored,
  position: number,
  query: Query,
) {
  const text = gameplayText(query.allocation, "flow-draft-exit-text"),
    short = evidence.short,
    packet = evidence.recipe.binding.packet,
    valueQualification =
      packet.qualification === "conditional-trace-register-value"
        ? "本次条件化追踪的数值关系"
        : "本次局部发现的数值关系",
    orderQualification =
      packet.order_qualification === "conditional-trace-path-order"
        ? "条件化追踪的原顺序"
        : "局部发现的原顺序",
    condition =
      short.kind === "byte-check"
        ? gameplayConditionText(exit.rule.condition, {
            left: operandText(short.left, query),
            right: operandText(short.right, query),
            allocation: query.allocation,
          })
        : gameplayConditionText(exit.rule.condition),
    detail =
      short.kind === "original-condition"
        ? text`原 ${short.width_bits} 位数值处理未简写，完整原配方见下方导读。`
        : short.annihilator
          ? "保留原掩码 $00 处理；常量输出也不证明输入影响。"
          : "",
    line = text`原出口 ${position + 1}：${condition}时，沿此原出口继续（${valueQualification}；${orderQualification}）。${detail}${navigation(exit.views, query)}`;
  return line;
}

function accessLabel(read: GameplayAccess, query: Query) {
  if (read.address === null) return "地址未知的原RAM字节";
  return variableLabel(query.labels, read.space, read.address, read.point_id)
    .text;
}

function physicalLines(
  evidence: Exclude<Evidence, Stored>,
  exit: Exit,
  query: Query,
): string[] {
  const text = gameplayText(query.allocation, "flow-draft-physical-evidence");
  if (evidence.kind === "comparison-memory") {
    query.allocation?.reserve(
      128 + evidence.bindings.length * 128,
      "flow-draft-comparison-bindings",
    );
    return evidence.bindings.map(({ packet, read }) => {
      const slot =
          packet.write_byte_position === null
            ? "字节位置未知的写入"
            : text`原写入字节 ${packet.write_byte_position}`,
        role = packet.role === "lhs" ? "左侧" : "右侧",
        qualification =
          packet.qualification === "conditional-trace-register-value"
            ? "条件化追踪的数值来源"
            : "局部发现的数值来源";
      return text`RAM 比较来源：本次更新的${slot}经 ${accessLabel(read, query)} 的原实际读取，进入原比较${role}输入字节 ${packet.operand_byte_position}（${qualification}；${gameplayMemoryFlowQualificationText(packet.memory_qualification)}）。仅该侧该字节得到此绑定，不表示整个比较值均来自本次更新，也不证明输入影响。`;
    });
  }
  if (evidence.kind === "actual-read-condition") {
    query.allocation?.reserve(
      128 + evidence.uses.length * 128,
      "flow-draft-actual-read-uses",
    );
    return evidence.uses.map(({ flow, read, used_mask }) => {
      const mask =
        used_mask === null
          ? "整字节，掩码未限定"
          : text`原使用掩码 $${used_mask.toString(16).toUpperCase()}`;
      return text`实际读取关联：本次原 RAM 更新由 ${accessLabel(read, query)} 的原实际读取接收并参与此条件（${gameplayMemoryFlowQualificationText(flow.qualification)}；${mask}）。保留原读取关系，不表示当前 RAM、按键作用或游戏结果。`;
    });
  }
  if (evidence.kind === "memory-test-read") {
    query.allocation?.reserve(
      128 + evidence.uses.length * 192,
      "flow-draft-memory-test-read",
    );
    return evidence.uses.map(({ flow, read }) =>
      "operator" in evidence.test
        ? text`条件来源关联：此前确定写入供给 ${accessLabel(read, query)} 的本次实际内存读取，作为原 BIT 相交测试的操作数（${gameplayMemoryFlowQualificationText(flow.qualification)}）。这是独立的结构供值；BIT 本身不写回寄存器或内存，不扩充原关联视图的更新成员，也不保证执行、按键作用或胜负。`
        : text`条件来源关联：此前确定写入供给 ${accessLabel(read, query)} 的本次旧内存读取，作为原写回前相交测试的操作数（${gameplayMemoryFlowQualificationText(flow.qualification)}）。这是独立的结构供值，不是该测试指令的写回或写回结果标志，不扩充原关联视图的更新成员，也不保证执行、按键作用或胜负。`,
    );
  }
  const value =
      evidence.native.value === null ? "未知" : Number(evidence.native.value),
    qualification =
      evidence.root.qualification === "conditional-trace-memory-result"
        ? "本次条件化追踪的读改写结果"
        : "本次局部发现的读改写结果";
  return [
    text`读改写结果：原生标志记录为 ${exit.rule.condition.flag.toUpperCase()}=${value}（${qualification}）。本出口使用该原结果标志；分支选路不补齐未知记录，不另造 RAM 重载或比较。`,
  ];
}

function physicalCondition(exit: Exit, position: number, query: Query): string {
  const state = exit.evidence.find(
      (evidence) =>
        evidence.kind === "comparison-memory" && evidence.state !== null,
    ),
    projection = state?.kind === "comparison-memory" ? state.state : null,
    condition =
      projection === null
        ? gameplayConditionText(exit.rule.condition)
        : gameplayConditionText(exit.rule.condition, {
            left: gameplayComparisonStateOperandText(
              projection.lhs,
              query.labels,
              query.allocation,
            ),
            right: gameplayComparisonStateOperandText(
              projection.rhs,
              query.labels,
              query.allocation,
            ),
            allocation: query.allocation,
          });
  return gameplayText(
    query.allocation,
    "flow-draft-exit-text",
  )`原出口 ${position + 1}：${condition}时，沿此原出口继续。${navigation(exit.views, query)}`;
}

function screeningLines(stored: Stored | undefined, query: Query) {
  return gameplayStoredConditionSensitivityLines(
    stored !== undefined && stored.sensitivity?.recipe === stored.recipe
      ? stored.sensitivity
      : undefined,
    { labels: query.labels, allocation: query.allocation },
  );
}

function exitLines(exit: Exit, position: number, query: Query): string[] {
  query.allocation?.reserve(
    256 + (exit.candidates.length + exit.evidence.length) * 128,
    "flow-draft-exit",
  );
  const text = gameplayText(query.allocation, "flow-draft-exit-text"),
    stored = exit.evidence.find(
      (evidence) => evidence.kind === "stored-register",
    ),
    lines = [
      stored?.kind === "stored-register"
        ? storedCondition(exit, stored, position, query)
        : physicalCondition(exit, position, query),
    ];
  for (const evidence of exit.evidence)
    if (evidence.kind !== "stored-register")
      for (const line of physicalLines(evidence, exit, query)) lines.push(line);
  for (const decision of exit.decisions)
    lines.push(gameplayConditionDecisionText(decision, query.allocation));
  if (exit.substitutions.length === 0)
    lines.push(
      text`出口代入 ${position + 1}：未知；尚无此原写入对应本条件的合格比较代入，未据同视图关系补值。`,
    );
  for (const substitution of exit.substitutions) {
    const detail = gameplayComparisonStateTransitionNarrative(substitution, {
      allocation: query.allocation,
      labels: query.labels,
    });
    lines.push(text`出口代入 ${position + 1}：${detail.text}`);
  }
  const following = exit.consequences.length === 0 ? [null] : exit.consequences;
  for (const consequence of following)
    for (const line of gameplayExitConsequencesLines(
      consequence,
      { labels: query.labels, allocation: query.allocation },
      text`出口后续 ${position + 1}`,
    ))
      lines.push(line);
  if (exit.candidates.length === 0)
    lines.push(text`出口解释 ${position + 1}：未知；尚无调用者候选结果。`);
  else
    for (const candidate of exit.candidates)
      lines.push(
        text`出口解释 ${position + 1}：调用者候选${outcomeNames[candidate.kind]}（待验证）：${candidate.description}`,
      );
  const screening = screeningLines(stored, query);
  query.allocation?.reserve(
    128 + screening.length * 64,
    "flow-draft-sensitivity-lines",
  );
  for (const line of screening) lines.push(line);
  return lines;
}

function cardText(card: GameplayFlowDraftCard, position: number, query: Query) {
  query.allocation?.reserve(
    512 + (card.gates.length + card.writes.length + card.exits.length) * 128,
    "flow-draft-card",
  );
  const text = gameplayText(query.allocation, "flow-draft-card-text"),
    lines = [text`线索卡 ${position + 1}`];
  if (card.gates.length === 0)
    lines.push("局部门控线索：未知；尚无此原写入的合格局部门控。");
  for (const [index, gate] of card.gates.entries()) {
    const context = machineConditionContext(gate.control.guard, query.labels);
    lines.push(
      text`局部门控线索 ${index + 1}：${context.text}${navigation(gate.views, query)}；在首次共享 ROM 代码边界前仅此出口一侧可到本写入候选，仍可能受后续条件限制。`,
    );
  }
  for (const { write, write_byte_position } of card.writes) {
    const label = accessLabel(write, query);
    const stored = card.exits.some((exit) =>
      exit.evidence.some((evidence) => evidence.kind === "stored-register"),
    );
    lines.push(
      stored
        ? text`历史保存记录：${label} 的原写入字节 ${write_byte_position} 保存 ${gameplayAccessValueText(write)}；这是历史原记录。`
        : text`原RAM更新记录：${label} 的${write_byte_position === null ? "写入字节位置未知" : text`原写入字节 ${write_byte_position}`}，原${gameplayStateChangeOperationNames[card.effect.operation]}记录结果 ${gameplayAccessValueText(write)}；仅保留该原分析点写入。`,
    );
  }
  for (const line of gameplayFlowDraftUpdateLines(
    card.update,
    query.labels,
    query.allocation,
  ))
    lines.push(line);
  for (const [index, exit] of card.exits.entries())
    for (const line of exitLines(exit, index, query)) lines.push(line);
  return gameplayJoin(query.allocation, "flow-draft-card-lines", lines, "\n");
}

function inputRoleBlock(query: Query): readonly string[] {
  const lines = gameplayInputRoleLines(query.input_clues ?? [], query);
  if (lines.length === 0) return [];
  query.allocation?.reserve(128, "flow-draft-input-role-slot");
  return [
    gameplayJoin(query.allocation, "flow-draft-input-role-block", lines, "\n"),
  ];
}

function inputDataBlock(query: Query): readonly string[] {
  const lines = gameplayInputDataRouteLines(
    query.input_data_routes ?? [],
    query,
  );
  if (lines.length === 0) return [];
  query.allocation?.reserve(128, "flow-draft-input-data-slot");
  return [
    gameplayJoin(query.allocation, "flow-draft-input-data-block", lines, "\n"),
  ];
}

function flowQualifications(query: Query, physical: boolean) {
  return {
    intro:
      query.cards.length === 0 && (query.actions?.length ?? 0) === 0
        ? "编号仅为阅读顺序。按原读取和来源掩码分别列出数据、选址、条件、门控及历史关联；尚无已保留关系的部分继续为未知。"
        : query.cards.length === 0
          ? "编号为阅读顺序，不表示实际执行次序。原条件后的更新线索依各自区域记录或独立局部门控保留，不把关联视图中的输入或多个门控合并成动作前提。"
          : physical
            ? "编号为阅读顺序，不表示实际执行次序。各局部门控独立，不合并成同时必要条件；历史保存、实际 RAM 写读与读改写结果标志分别沿其原证书连接判断，不据同卡出现推导其他关系。"
            : "编号为阅读顺序，不表示实际执行次序。各局部门控独立，不合并成同时必要条件；仅原顺序证书连接历史写入与后续判断。",
    closing:
      query.cards.length === 0 && (query.actions?.length ?? 0) === 0
        ? "输入候选的关联不等于已确认的按键动作；实际操作、状态用途和游戏结果仍需核查。完整原说明保留在下方导读。"
        : query.cards.length === 0
          ? "原条件与后续更新各保留其来源资格；它们不保证实际执行、按键的充分或必要作用、动作次数或游戏胜负。完整证据与边界保留在下方原导读。"
          : physical
            ? "原RAM更新、实际读取与读改写标志各保留原分析点记录；历史保存值不是 RAM 当前值；不保证执行、按键充分或必要作用、实际次数或胜负。完整原式与关联边界保留在下方原导读。"
            : "历史保存值不是 RAM 当前值；不保证执行、按键充分或必要作用、实际次数或胜负。完整原式与关联边界保留在下方原导读。",
  };
}

/** A reading draft over original qualified groups, never a new action or game fact. */
export function gameplayFlowDraftText(original: Query): string | null {
  const actions = original.actions ?? [],
    inputClues = original.input_clues ?? [],
    inputConditions = original.input_conditions ?? [],
    inputDataRoutes = original.input_data_routes ?? [];
  if (
    original.cards.length +
      actions.length +
      inputClues.length +
      inputConditions.length +
      inputDataRoutes.length +
      (original.behaviors?.events.length ?? 0) +
      (original.behaviors?.observations.length ?? 0) ===
    0
  )
    return null;
  const allocation = original.allocation ?? original.labels.allocation;
  allocation?.reserve(
    512 +
      (original.cards.length +
        actions.length +
        inputClues.length +
        inputConditions.length +
        inputDataRoutes.length) *
        128,
    "flow-draft",
  );
  allocation?.reserve(384, "flow-draft-inventory-context");
  const context =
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
    query = {
      ...context,
      actions,
      input_clues: inputClues,
      input_conditions: inputConditions,
      input_data_routes: inputDataRoutes,
    },
    text = gameplayText(allocation, "flow-draft-text"),
    physical = query.cards.some((card) =>
      card.exits.some((exit) =>
        exit.evidence.some((evidence) => evidence.kind !== "stored-register"),
      ),
    );
  const qualifications = flowQualifications(query, physical);
  return gameplayJoin(
    allocation,
    "flow-draft-section",
    [
      "玩法流程草稿",
      original.game === undefined
        ? "游戏与目标含义未知；以下只整理当前证据保留的玩法线索。"
        : text`游戏（调用者归属，待验证）：${original.game.title}。`,
      original.game?.objective == null
        ? "目标：未知；实际玩法与游戏结果仍待核查。"
        : text`目标（调用者解释，待验证）：${original.game.objective.text}`,
      qualifications.intro,
      ...gameplayExplanationEntryLines(original.explanation_entries ?? [], {
        labels: original.labels,
        allocation,
        input_data_routes: inputDataRoutes,
        state_use_clues: original.state_use_clues,
        input_state_uses: original.input_state_uses,
        input_condition_patterns: original.input_condition_patterns,
        state_condition_changes: original.state_condition_changes,
      }),
      ...inputDataBlock(query),
      ...inputRoleBlock(query),
      ...gameplayInputConditionBlocks(query.input_conditions, query),
      ...query.actions.map((card, position) =>
        gameplayJoin(
          allocation,
          "flow-draft-action-block",
          gameplayExitActionCardLines(card, position, {
            labels: query.labels,
            allocation,
          }),
          "\n",
        ),
      ),
      ...query.cards.map((card, position) => cardText(card, position, query)),
      ...gameplayStateBehaviorLines(query.behaviors, {
        labels: original.labels,
        allocation,
      }),
      qualifications.closing,
      "以上为玩法线索草稿；原始导读与证据如下。",
    ],
    "\n",
  );
}
