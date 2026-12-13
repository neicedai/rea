import type {
  GameplayExplanationEntry,
  GameplayExplanationEntryCondition,
} from "./gameplayExplanationEntries.js";
import type { GameplayStateConditionChange } from "./gameplayStateConditionChanges.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import { gameplaySensitivityReasonText } from "./gameplaySensitivityReasonNarrative.js";
import {
  gameplayStateConditionValueDomainLines,
  gameplayStateConditionCaseValueLines,
} from "./gameplayStateConditionValueText.js";

export type GameplayStateConditionChangeReadingQuery = {
  state_condition_changes?: readonly GameplayStateConditionChange[] | undefined;
  state_condition_change_index?:
    | ReadonlyMap<
        GameplayExplanationEntry,
        readonly GameplayStateConditionChange[]
      >
    | undefined;
};
type Query = GameplayStateConditionChangeReadingQuery & {
  allocation?: GameplayAllocation | undefined;
};
type Group = {
  rule: GameplayExplanationEntryCondition["rule"];
  direction: GameplayExplanationEntryCondition["direction"];
  members: readonly GameplayExplanationEntryCondition[];
};
const truth = (value: boolean) => (value ? "满足" : "不满足");
const hex = (value: number, width: number) =>
  `$${value
    .toString(16)
    .toUpperCase()
    .padStart(width / 4, "0")}`;
const statuses = {
  impossible: "原公式域内不存在这种真假转换",
  always: "原公式域内的每组参数均属于这种真假转换",
  conditional: "原公式域内存在这种真假转换，另有参数属于其他转换",
  unknown: "仍有未知来源，尚不能认证这种真假转换的参数条件",
};

function changeLines(
  change: GameplayStateConditionChange,
  allocation: GameplayAllocation | undefined,
): readonly string[] {
  allocation?.reserve(
    1024 +
      (change.cases.length +
        change.assumptions.length +
        change.reasons.length) *
        256,
    "state-condition-change-lines",
  );
  const text = gameplayText(allocation, "state-condition-change-text"),
    lines = [
      "状态判定转换：",
      text`原出口 ${change.rule.edge_ref}；以下只把同一个原判断代入本次目标前值与保存值。`,
      text`原更新事件 ${change.entry.event.effect.point.id}；按原 ${change.transition.input_width_bits} 位比较的字节映射代入。旧值代入用于数学对照，不表示此前实际执行过该判断。`,
      change.domain === "derived-original-source"
        ? "参数范围沿原供值公式保留，不能推广为任意旧 RAM 值的规律。"
        : change.domain === "independent-original-reads"
          ? "参数范围为本次原读取公式域；所给样本值不冻结为常量。"
          : "原来源域尚不完整，未补成独立 RAM 参数或已知常量。",
    ];
  if (change.rule.condition.outcome_basis === "caller-branch-choice")
    lines.push(
      "该原出口保留调用者显式选路假设；数学对照不把所选分支结果当作形式参数约束。",
    );
  for (const line of gameplayStateConditionValueDomainLines(change, allocation))
    lines.push(line);
  for (const row of change.cases) {
    lines.push(
      text`旧值${truth(row.before_satisfies)} → 保存值${truth(row.after_satisfies)}：${statuses[row.status]}。`,
    );
    for (const line of gameplayStateConditionCaseValueLines(
      change,
      row,
      allocation,
    ))
      lines.push(line);
    if (row.reasons.length > 0) {
      allocation?.reserve(
        128 + row.reasons.length * 128,
        "state-condition-change-case-reasons",
      );
      lines.push(
        text`该转换的未知依据：${gameplayJoin(allocation, "state-condition-change-case-reason-text", row.reasons.map(gameplaySensitivityReasonText), "；")}。`,
      );
    }
    const witness = row.witness;
    if (witness === null) continue;
    if (row.status === "impossible" || row.status === "unknown")
      throw new TypeError("Uncertified state condition case has a witness");
    allocation?.reserve(
      512 + witness.parameters.length * 256,
      "state-condition-change-witness-lines",
    );
    lines.push(
      text`同一组形式参数的数学例：目标前值 ${hex(witness.before_value, change.transition.input_width_bits)}，保存值 ${hex(witness.after_value, change.transition.input_width_bits)}；分别代入原判断后为${truth(row.before_satisfies)}、${truth(row.after_satisfies)}。`,
    );
    for (const parameter of witness.parameters)
      lines.push(
        text`该例原参数：读取 ${parameter.access.source_ref} = ${hex(parameter.value, 8)}。`,
      );
  }
  for (const assumption of change.assumptions)
    lines.push(
      text`沿用原式参数：${assumption.operation.operator}[${assumption.operation.width_bits}位]（原点 ${assumption.operation.point_id}）的 ${assumption.parameter}=${typeof assumption.value === "boolean" ? Number(assumption.value) : assumption.value}；原参数和路径各自保留。`,
    );
  if (change.reasons.length > 0)
    lines.push(
      text`判定转换边界：${gameplayJoin(allocation, "state-condition-change-reasons", change.reasons.map(gameplaySensitivityReasonText), "；")}。`,
    );
  lines.push(
    text`原关系依据：${gameplayJoin(allocation, "state-condition-change-proof", change.source_refs, "、")}。`,
    "这些是同一次原更新在原参数域中的判定对照；不证明实际执行、按键可行性、重复次数或游戏胜负。",
    "状态判定转换结束。",
  );
  return lines;
}

/** Keep every symbolic comparison inside its original event and exact downstream judgment. */
export function gameplayStateConditionChangeLines(
  entry: GameplayExplanationEntry,
  group: Group,
  query: Query,
): readonly string[] {
  const changes = query.state_condition_change_index?.get(entry);
  if (changes === undefined || changes.length === 0) return [];
  const allocation = query.allocation ?? entry.context.labels.allocation;
  allocation?.reserve(
    256 + changes.length * 128,
    "state-condition-change-reading",
  );
  const lines: string[] = [];
  for (const change of changes) {
    if (
      change.entry !== entry ||
      change.context.index !== entry.context.index ||
      change.context.scope !== entry.context.scope ||
      change.context.labels !== entry.context.labels ||
      change.relation.effect !== entry.event.effect
    )
      throw new TypeError("State condition change belongs to another event");
    if (
      group.direction !== "write-to-condition" ||
      change.rule !== group.rule ||
      !group.members.includes(change.condition)
    )
      continue;
    for (const line of changeLines(change, allocation)) lines.push(line);
  }
  return lines;
}
