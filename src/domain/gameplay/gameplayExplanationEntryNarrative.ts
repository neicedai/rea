import type {
  GameplayExplanationEntry,
  GameplayExplanationEntryCondition,
  GameplayExplanationEntryInput,
} from "./gameplayExplanationEntries.js";
import type { GameplayAccess } from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayInputDataRoute } from "./gameplayInputDataRoutes.js";
import type { GameplayStateUpdateRelation } from "./gameplayStateUpdateRelations.js";
import type { GameplayFlowDraftOperand } from "./gameplayFlowDraftShortCondition.js";
import {
  controlDescription,
  outcomeNames,
  variableLabel,
  type Labels,
} from "./gameplayDraftLabels.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import {
  gameplayAccessValueText,
  gameplayStateChangeOperationNames,
} from "./gameplayStateChangeStatements.js";
import { gameplayConditionText } from "./gameplayConditionText.js";
import { gameplayConditionReading } from "./gameplayConditionReading.js";
import { gameplayHardwareUseLines } from "./gameplayHardwareUseNarrative.js";
import type { GameplayStateUseClue } from "./gameplayStateUseClues.js";
import { gameplayStateUseClueLines } from "./gameplayStateUseClueText.js";
import type { GameplayInputStateUse } from "./gameplayInputStateUses.js";
import type { GameplayInputConditionPattern } from "./gameplayInputConditionPatterns.js";
import { gameplayInputConditionPatternLines } from "./gameplayInputConditionPatternText.js";
import { gameplayExplanationEntryIndexes } from "./gameplayExplanationEntryIndexes.js";
import {
  gameplayStateConditionChangeLines,
  type GameplayStateConditionChangeReadingQuery,
} from "./gameplayStateConditionChangeText.js";

type Query = GameplayStateConditionChangeReadingQuery & {
  labels: Labels;
  allocation?: GameplayAllocation | undefined;
  input_data_routes?: readonly GameplayInputDataRoute[];
  state_use_clues?: readonly GameplayStateUseClue[] | undefined;
  input_state_uses?: readonly GameplayInputStateUse[] | undefined;
  input_condition_patterns?:
    | readonly GameplayInputConditionPattern[]
    | undefined;
  input_pattern_context?: GameplayInputConditionPattern["context"];
  input_pattern_index?: ReadonlyMap<
    GameplayInputConditionPattern["rule"],
    GameplayInputConditionPattern
  >;
  input_state_use_index?: ReadonlyMap<
    GameplayStateUseClue,
    readonly GameplayInputStateUse[]
  >;
  state_use_index?: ReadonlyMap<
    GameplayExplanationEntry,
    readonly GameplayStateUseClue[]
  >;
};
type Condition = GameplayExplanationEntryCondition;
type Group = {
  rule: Condition["rule"];
  direction: Condition["direction"];
  members: Condition[];
};
const hex = (value: number, width: 8 | 16 = 8) =>
  `$${value
    .toString(16)
    .toUpperCase()
    .padStart(width / 4, "0")}`;

function cell(write: GameplayAccess, query: Query) {
  query.allocation?.reserve(
    256 + write.point_id.length * 4,
    "explanation-entry-label-key",
  );
  return write.address === null
    ? "地址未知的原RAM字节"
    : variableLabel(query.labels, write.space, write.address, write.point_id)
        .text;
}
function inputText(input: GameplayExplanationEntryInput, query: Query) {
  const text = gameplayText(query.allocation, "explanation-entry-input-text");
  if (input.kind === "data-path")
    return text`数据来源：原输入读取 ${input.route.read.source_ref} 沿已保留数据路径关联到本次写值；此路径不另授按键命名或影响判断的资格。`;
  const { clue, role } = input;
  query.allocation?.reserve(
    256 + clue.read.source_ref.length * 4,
    "explanation-entry-control-key",
  );
  const name = clue.mask_known
    ? controlDescription(
        { access_ref: clue.read.source_ref, mask: clue.mask },
        query.labels,
        "来源掩码",
      ).text
    : text`原输入读取 ${clue.read.source_ref}（来源掩码及按键含义未知）`;
  if (role.kind === "gate")
    return text`独立门控：${name}；原读取 ${clue.read.source_ref}；原出口 ${role.control.packet.guard_edge_ref} → 本事件；这是单份局部证书。`;
  if (role.kind === "region")
    return text`区域背景：${name}；原读取 ${clue.read.source_ref}；原出口 ${role.rule.edge_ref} 的区域记录包含本事件。`;
  return text`数据来源：${name}；原读取 ${clue.read.source_ref}；保留原保存值来源关联。`;
}
function inputLines(entry: GameplayExplanationEntry, query: Query) {
  query.allocation?.reserve(
    192 + entry.inputs.length * 128,
    "explanation-entry-input-read-groups",
  );
  if (entry.inputs.length === 0) return ["未知；尚无该原事件的合格输入关联。"];
  const reads = new Set<GameplayAccess>(),
    lines: string[] = [];
  for (const input of entry.inputs) {
    if (input.kind === "data-path") {
      if (reads.has(input.route.read)) continue;
      reads.add(input.route.read);
    }
    lines.push(inputText(input, query));
  }
  return lines;
}
function relationText(relation: GameplayStateUpdateRelation, query: Query) {
  const text = gameplayText(query.allocation, "explanation-entry-change-text"),
    width = relation.width_bits,
    domain =
      relation.domain === "independent-original-reads"
        ? "保留原式参数下"
        : relation.domain === "derived-original-source"
          ? "仅在保留来源公式域内"
          : "原来源尚不完整，已认证部分为",
    unit =
      width === 16
        ? "完整16位保存值"
        : text`原写入字节 ${relation.outputs[0]?.slot ?? "未知"}`;
  let change: string;
  if (relation.identity) change = "保存结果等于目标旧值";
  else if (relation.constant !== null)
    change = text`保存结果恒为 ${hex(relation.constant, width)}`;
  else if (relation.modular_delta !== null) {
    const modulus = 2 ** width,
      step =
        relation.modular_delta > modulus / 2
          ? relation.modular_delta - modulus
          : relation.modular_delta;
    change = text`保存结果为目标旧值${step < 0 ? "减" : "加"} ${Math.abs(step)}（${width}位回绕）`;
  } else {
    query.allocation?.reserve(384, "explanation-entry-bit-summary");
    const bits = relation.bits,
      pieces: string[] = [];
    if (bits.preserved_mask !== 0)
      pieces.push(text`原位保持 ${hex(bits.preserved_mask, width)}`);
    if (bits.forced_zero_mask !== 0)
      pieces.push(text`清为0 ${hex(bits.forced_zero_mask, width)}`);
    if (bits.forced_one_mask !== 0)
      pieces.push(text`置为1 ${hex(bits.forced_one_mask, width)}`);
    if (bits.toggled_mask !== 0)
      pieces.push(text`原位反相 ${hex(bits.toggled_mask, width)}`);
    if (bits.unclassified_mask !== 0) pieces.push("其余已保留函数未简写");
    if (bits.unknown_mask !== 0) pieces.push("部分数值来源未知");
    change =
      pieces.length === 0
        ? "变化规律尚未认证"
        : gameplayJoin(
            query.allocation,
            "explanation-entry-bit-summary-text",
            pieces,
            "；",
          );
  }
  return text`${unit}：${domain}，${change}；原参数与逐位证明见详情。`;
}
function changeLines(entry: GameplayExplanationEntry, query: Query) {
  query.allocation?.reserve(
    512 + entry.change.relations.length * 128,
    "explanation-entry-change-lines",
  );
  const text = gameplayText(query.allocation, "explanation-entry-change-text"),
    lines: string[] = [],
    words = entry.change.relations.filter(
      (relation) => relation.width_bits === 16,
    ),
    selected = words.length === 0 ? entry.change.relations : words;

  if (entry.change.update === null)
    lines.push("原写入过程尚未认证；这里只保留原记录及独立已证关系。");
  for (const relation of selected) lines.push(relationText(relation, query));
  if (
    entry.event.effect.width_bits === 16 &&
    words.length === 0 &&
    selected.length > 0
  )
    lines.push("这里只保留逐字节关系，完整16位更新规律未知。");
  if (selected.length === 0) {
    const first = entry.event.writes[0]?.write;
    lines.push(
      text`原记录为${gameplayStateChangeOperationNames[entry.event.effect.operation]}；首个原写字节的所给值 ${first === undefined ? "未知" : gameplayAccessValueText(first)}；目标旧值到保存值的关系尚未认证。`,
    );
  }
  return lines;
}
function groups(entry: GameplayExplanationEntry, query: Query): Group[] {
  query.allocation?.reserve(
    256 + entry.conditions.length * 256,
    "explanation-entry-reading-groups",
  );
  const index = new Map<
      Condition["rule"],
      Map<Condition["direction"], Group>
    >(),
    result: Group[] = [];
  for (const condition of entry.conditions) {
    let directions = index.get(condition.rule);
    if (directions === undefined) {
      directions = new Map();
      index.set(condition.rule, directions);
    }
    let group = directions.get(condition.direction);
    if (group === undefined) {
      group = {
        rule: condition.rule,
        direction: condition.direction,
        members: [],
      };
      directions.set(condition.direction, group);
      result.push(group);
    }
    group.members.push(condition);
  }
  return result;
}
function operand(operand: GameplayFlowDraftOperand, query: Query): string {
  if (operand.kind === "literal-byte") return String(operand.value);
  const text = gameplayText(
      query.allocation,
      "explanation-entry-condition-text",
    ),
    name = cell(operand.write, query);
  return operand.masks.length === 0
    ? text`${name}的历史保存字节 ${operand.write_byte_position}`
    : text`经原掩码处理的 ${name} 历史保存字节 ${operand.write_byte_position}`;
}
function conditionText(group: Group, query: Query): string {
  const first = group.members[0];
  if (
    first?.kind === "flow-card" &&
    first.evidence.kind === "stored-register" &&
    first.evidence.short.kind === "byte-check"
  ) {
    const short = first.evidence.short;
    return gameplayConditionText(group.rule.condition, {
      left: operand(short.left, query),
      right: operand(short.right, query),
      allocation: query.allocation,
    });
  }
  return gameplayConditionReading(group.rule.condition, query.allocation);
}
function conditionLines(group: Group, position: number, query: Query) {
  query.allocation?.reserve(
    384 + group.members.length * 128,
    "explanation-entry-condition-reads",
  );
  const text = gameplayText(
      query.allocation,
      "explanation-entry-condition-text",
    ),
    direction =
      group.direction === "write-to-condition"
        ? "本次历史写值沿实际读取/数据路径参与判断"
        : group.direction === "register-to-condition"
          ? "同一保存寄存器来源参与判断（未据此认定RAM重读）"
          : group.direction === "producer-to-condition"
            ? "本次原运算产生的标志参与判断"
            : "上游原条件关联本次更新（背景方向）",
    refs: string[] = [],
    seen = new Set<GameplayAccess>(),
    slots = new Set<0 | 1 | null>();
  for (const condition of group.members) {
    for (const write of condition.writes) slots.add(write.slot);
    for (const read of condition.reads) {
      query.allocation?.reserve(128, "explanation-entry-condition-read");
      if (!seen.has(read)) {
        seen.add(read);
        refs.push(read.source_ref);
      }
    }
  }
  const lines = [
    text`判断 ${position + 1}：${direction}；原出口 ${group.rule.edge_ref}。原条件记录：${conditionText(group, query)}。`,
    ...conditionPatternLines(group, query),
  ];
  if (group.direction !== "condition-to-update") {
    query.allocation?.reserve(
      128 + slots.size * 64,
      "explanation-entry-condition-slots",
    );
    const positions = Array.from(slots, (slot) =>
      slot === null ? "未知" : String(slot),
    );
    lines.push(
      text`参与本关联的原写入逻辑字节位置：${gameplayJoin(query.allocation, "explanation-entry-slot-list", positions, "、")}；各原证明独立保留。`,
    );
  }
  if (refs.length > 0)
    lines.push(
      text`对应原实际读取：${gameplayJoin(query.allocation, "explanation-entry-read-refs", refs, "、")}。`,
    );
  return lines;
}
function conditionPatternLines(group: Group, query: Query): readonly string[] {
  const pattern = query.input_pattern_index?.get(group.rule);
  if (pattern === undefined) return [];
  if (query.input_pattern_context === undefined)
    throw new TypeError("Input pattern reading lacks its original context");
  return gameplayInputConditionPatternLines(pattern, {
    context: query.input_pattern_context,
    rule: group.rule,
    allocation: query.allocation,
  });
}
const gapNames: Readonly<
  Record<GameplayExplanationEntry["gaps"][number], string>
> = {
  "input-unlinked": "输入关联未知",
  "target-before-unknown": "部分目标旧值身份尚未认证",
  "update-unqualified": "原写入过程尚未认证",
  "source-partial": "部分数值来源未知",
  "following-condition-unlinked": "本次写值的后续判断尚未关联",
  "candidate-missing": "本更新后续出口的候选含义未知",
};
function meaningLines(
  entry: GameplayExplanationEntry,
  grouped: readonly Group[],
  query: Query,
) {
  query.allocation?.reserve(
    384 + (entry.conditions.length + entry.meanings.length) * 192,
    "explanation-entry-meanings",
  );
  const text = gameplayText(query.allocation, "explanation-entry-meaning-text"),
    lines: string[] = [],
    indices = new Map<Condition, { group: Group; position: number }>(),
    seen = new Map<Group, Set<object>>();
  for (const [position, group] of grouped.entries())
    for (const condition of group.members)
      indices.set(condition, { group, position });
  for (const meaning of entry.meanings) {
    const match = indices.get(meaning.condition);
    if (match === undefined) continue;
    let outcomes = seen.get(match.group);
    if (outcomes === undefined) {
      outcomes = new Set();
      seen.set(match.group, outcomes);
    }
    if (outcomes.has(meaning.outcome)) continue;
    outcomes.add(meaning.outcome);
    lines.push(
      text`判断 ${match.position + 1}${match.group.direction === "condition-to-update" ? "的上游背景" : "的出口"}：调用者候选${outcomeNames[meaning.outcome.kind]}（待验证）；${meaning.outcome.description}`,
    );
  }
  if (
    !entry.meanings.some(
      (meaning) => meaning.condition.direction !== "condition-to-update",
    )
  )
    lines.push("本次更新的后续结果含义：未知。");
  if (entry.gaps.length > 0)
    lines.push(
      text`待查：${gameplayJoin(
        query.allocation,
        "explanation-entry-gap-text",
        entry.gaps.map((gap) => gapNames[gap]),
        "；",
      )}。`,
    );
  return lines;
}
function navigation(entry: GameplayExplanationEntry, query: Query) {
  const text = gameplayText(query.allocation, "explanation-entry-navigation"),
    routes: string[] = [];
  query.allocation?.reserve(
    256 + (query.input_data_routes?.length ?? 0) * 64,
    "explanation-entry-navigation-routes",
  );
  for (const [position, route] of (query.input_data_routes ?? []).entries())
    if (
      entry.inputs.some(
        (input) => input.kind === "data-path" && input.route === route,
      ) ||
      entry.conditions.some(
        (condition) =>
          condition.kind === "data-path" && condition.route === route,
      )
    )
      routes.push(text`数据路线 ${position + 1}`);
  return text`详情导航：状态行为路线 / 更新事件 ${entry.position + 1}；${routes.length === 0 ? "该原事件的来源与条件证据" : gameplayJoin(query.allocation, "explanation-entry-navigation-route-list", routes, "、")}。`;
}

function entryLines(
  entry: GameplayExplanationEntry,
  query: Query,
): readonly string[] {
  const text = gameplayText(
      query.allocation,
      "explanation-entry-narrative-text",
    ),
    lines: string[] = [];
  query.allocation?.reserve(
    768 +
      (entry.inputs.length + entry.conditions.length + entry.meanings.length) *
        128,
    "explanation-entry-reading-lines",
  );
  const write =
      entry.event.writes.find((item) => item.slot === 0)?.write ??
      entry.event.writes[0]?.write,
    target = write === undefined ? "目标未知" : cell(write, query),
    grouped = groups(entry, query);
  lines.push(
    text`条目 ${entry.position + 1}：原事件 ${entry.event.effect.point.id}（${entry.event.effect.point.mnemonic ?? "指令未知"}）；目标 ${target}${entry.event.writes.length > 1 ? text` 等 ${entry.event.writes.length} 个原写入字节` : ""}。`,
    "关联输入与背景：",
  );
  for (const line of inputLines(entry, query)) lines.push(line);
  lines.push("本次状态变化：");
  for (const line of changeLines(entry, query)) lines.push(line);
  for (const line of gameplayHardwareUseLines(
    entry.hardware_uses ?? [],
    query.allocation,
  ))
    lines.push(line);
  for (const line of gameplayStateUseClueLines(
    query.state_use_index?.get(entry) ?? [],
    {
      entry,
      allocation: query.allocation,
      input_state_use_index: query.input_state_use_index,
    },
  ))
    lines.push(line);
  lines.push("该值参与的判断：");
  if (grouped.length === 0)
    lines.push("未知；尚无本次写值的合格后续判断或上游条件关联。");
  for (const [position, group] of grouped.entries()) {
    for (const line of conditionLines(group, position, query)) lines.push(line);
    for (const line of gameplayStateConditionChangeLines(entry, group, query))
      lines.push(line);
  }
  lines.push("候选含义与缺口：");
  for (const line of meaningLines(entry, grouped, query)) lines.push(line);
  lines.push(navigation(entry, query));
  return lines;
}

/** A compact reading entry over original event owners, never an inferred player action. */
export function gameplayExplanationEntryLines(
  entries: readonly GameplayExplanationEntry[],
  original: Query,
): readonly string[] {
  if (entries.length === 0) return [];
  const allocation = original.allocation ?? original.labels.allocation;
  allocation?.reserve(
    768 + entries.length * 256,
    "explanation-entry-narrative",
  );
  const first = entries[0]!,
    indexes = gameplayExplanationEntryIndexes(original, allocation);
  for (const entry of entries)
    if (
      entry.context.labels !== original.labels ||
      entry.context.index !== first.context.index ||
      entry.context.scope !== first.context.scope
    )
      throw new TypeError(
        "Explanation entries belong to a different original context",
      );
  const query = {
      ...original,
      ...indexes,
      input_pattern_context: first.context,
      allocation,
      labels:
        original.labels.allocation === allocation
          ? original.labels
          : { ...original.labels, allocation },
    },
    lines = [
      "玩法说明条目",
      "以下每条对应一个原更新事件；输入来源、发生背景、数学写值和原条件分别保留资格，条目不表示一次按键操作或保证执行。玩法含义与候选结果仍待验证。",
    ];
  for (const entry of entries)
    for (const line of entryLines(entry, query)) lines.push(line);
  lines.push("玩法说明条目结束。");
  return lines;
}
