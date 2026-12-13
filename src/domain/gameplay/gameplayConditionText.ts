import type { GameplayCondition } from "./cartridgeGameplay.js";
import type { GameplayPredicate } from "./gameplayPredicate.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayText } from "./gameplayAllocationCollections.js";

export type GameplayConditionOperands = {
  left: string;
  right: string;
  allocation?: GameplayAllocation | undefined;
};

const hex = (value: number) => `$${value.toString(16).toUpperCase()}`;
const operators = {
  eq: "等于",
  ne: "不等于",
  "unsigned-ge": "大于或等于",
  "unsigned-lt": "小于",
} as const;
type Comparison = Extract<
  GameplayPredicate,
  { kind: "comparison" | "wrapped-subtraction-sign" }
>;

function operandText(predicate: Comparison): string {
  const operand = predicate.operand;
  if (operand === null) return "未知的右侧值";
  const full = predicate.width_bits === 8 ? 255 : 65535;
  if (operand.known_mask !== full)
    return `右侧值（仅知掩码 ${hex(operand.known_mask)} 对应位为 ${hex(operand.value & operand.known_mask)}，其余位未知）`;
  return operand.origin === "immediate"
    ? String(operand.value)
    : `${operand.value}（比较时的右侧值）`;
}

function comparisonText(
  predicate: Comparison,
  operands?: GameplayConditionOperands,
): string {
  const text = gameplayText(
    operands?.allocation,
    "draft-state-condition-operands",
  );
  if (predicate.kind === "comparison") {
    const unsigned =
      predicate.operator === "unsigned-ge" ||
      predicate.operator === "unsigned-lt";
    return text`${operands?.left ?? "比较用值"}（${predicate.width_bits} 位${unsigned ? "，无符号" : ""}）${operators[predicate.operator]} ${operands?.right ?? operandText(predicate)}`;
  }
  return text`${operands?.left ?? "比较用值"}减去 ${operands?.right ?? operandText(predicate)}，按 ${predicate.width_bits} 位回绕后的第 ${predicate.width_bits - 1} 位为 ${Number(predicate.is_set)}`;
}

function predicateText(
  predicate: GameplayPredicate,
  operands?: GameplayConditionOperands,
): string {
  if (predicate.kind === "shift-carry")
    return `${predicate.width_bits} 位 ${predicate.operator} 运算产生的进位标志 C 为 ${Number(predicate.is_set)}`;
  if (predicate.kind === "arithmetic-flag")
    return `${predicate.width_bits} 位 ${predicate.operator} 运算产生的${predicate.flag === "c" ? "进位标志 C" : "溢出标志 V"}为 ${Number(predicate.is_set)}`;
  if (
    predicate.kind === "comparison" ||
    predicate.kind === "wrapped-subtraction-sign"
  )
    return comparisonText(predicate, operands);
  if (predicate.kind === "bit-test")
    return `${predicate.width_bits} 位${predicate.expression === "result" ? "结果" : "操作数"}的第 ${predicate.bit_index} 位${predicate.is_set ? "已设置" : "已清零"}`;
  const expression =
    predicate.expression === "masked-operand"
      ? `原操作数中按掩码 ${hex(predicate.mask)} 提取的位`
      : predicate.expression === "masked-value"
        ? `按掩码 ${hex(predicate.mask)} 提取的结果`
        : predicate.expression === "masked-result"
          ? `结果中按已证明掩码 ${hex(predicate.mask)} 保留的位`
          : predicate.expression === "result"
            ? `${predicate.width_bits} 位结果`
            : `所保留的 ${predicate.width_bits} 位表达式结果`;
  const width =
    predicate.operation_width_bits === predicate.width_bits
      ? ""
      : `（${predicate.operation_width_bits} 位操作，来源表达式坐标宽度 ${predicate.width_bits} 位）`;
  return `${expression}${predicate.equals_zero ? "为零" : "不为零"}${width}`;
}

/** Render producer-owned facts only; the English diagnostic summary is not parsed. */
export function gameplayConditionText(
  condition: GameplayCondition,
  operands?: GameplayConditionOperands,
): string {
  const text =
    condition.predicate === null
      ? `标志 ${condition.flag.toUpperCase()} 为 ${Number(condition.value)}（数值关系尚未解析）`
      : predicateText(condition.predicate, operands);
  return condition.outcome_basis === "caller-branch-choice"
    ? gameplayText(
        operands?.allocation,
        "draft-state-condition-operands",
      )`${text}（此分支由调用者显式选择，按该假设分析）`
    : text;
}
