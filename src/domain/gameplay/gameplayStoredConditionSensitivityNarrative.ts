import type { GameplayStoredConditionSensitivity } from "./gameplayStoredConditionSensitivity.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { variableLabel, type Labels } from "./gameplayDraftLabels.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import { gameplaySensitivityReasonText } from "./gameplaySensitivityReasonNarrative.js";

type Context = { labels: Labels; allocation?: GameplayAllocation | undefined };
type Byte = GameplayStoredConditionSensitivity["bytes"][number];
type Other = Byte["witnesses"][number]["other_values"][number];
const hex = (value: number) =>
  `$${value.toString(16).toUpperCase().padStart(2, "0")}`;
const truth = (value: boolean) => (value ? "满足" : "不满足");

function storedName(bindings: Byte["bindings"], context: Context) {
  context.allocation?.reserve(
    128 + bindings.length * 192,
    "condition-sensitivity-stored-names",
  );
  return gameplayJoin(
    context.allocation,
    "condition-sensitivity-stored-name",
    bindings.map(
      ({ write, packet }) =>
        gameplayText(
          context.allocation,
          "condition-sensitivity-stored-label",
        )`${variableLabel(context.labels, write.space, write.address, write.point_id).text} 的原写入字节 ${packet.write_byte_position}`,
    ),
    "；",
  );
}

function parameterName(parameter: Other["parameter"], context: Context) {
  if ("bindings" in parameter) return storedName(parameter.bindings, context);
  return gameplayText(
    context.allocation,
    "condition-sensitivity-read-label",
  )`原读取 ${parameter.access.source_ref}`;
}

/** This is a separate mathematical reading of the retained formula, never a native flag update. */
export function gameplayStoredConditionSensitivityLines(
  result: GameplayStoredConditionSensitivity | undefined,
  original: Context,
): readonly string[] {
  if (result === undefined) return [];
  const allocation = original.allocation ?? original.labels.allocation;
  allocation?.reserve(
    1024 + result.bytes.length * 256 + result.assumptions.length * 192,
    "condition-sensitivity-narrative",
  );
  const context =
      original.allocation === allocation &&
      original.labels.allocation === allocation
        ? original
        : {
            allocation,
            labels:
              original.labels.allocation === allocation
                ? original.labels
                : { ...original.labels, allocation },
          },
    text = gameplayText(allocation, "condition-sensitivity-text"),
    lines = [
      "原条件筛选分析：",
      text`数学上下文：原写入引用 ${result.recipe.binding.write.source_ref}；原出口 ${result.recipe.binding.rule.edge_ref}。完整公式仍见该原事件的已存结果条件。`,
      "本节另算保留表达式的数学可变性；各原读取是独立形式参数，同一已证明来源保持同一参数。实际读取值不是字面常量，当前出口选择和原生标志不约束形式参数。算例不是实机观察，也不证明可执行输入、按键作用或游戏胜负。",
    ];
  for (const assumption of result.assumptions) {
    const name =
        assumption.parameter === "carry_in"
          ? "C"
          : assumption.parameter === "decimal_mode"
            ? "D"
            : "运算模型",
      value =
        typeof assumption.value === "boolean"
          ? Number(assumption.value)
          : assumption.value;
    lines.push(
      text`冻结原式参数：${assumption.operation.operator}[${assumption.operation.width_bits} 位]（原点 ${assumption.operation.point_id}）的 ${name}=${value}；两次数学赋值沿用此参数，不证明变化后的真实执行仍有相同参数。`,
    );
  }
  for (const [position, byte] of result.bytes.entries()) {
    allocation?.reserve(
      384 + byte.witnesses.length * 256,
      "condition-sensitivity-byte-lines",
    );
    lines.push(
      text`来源字节 ${position + 1}：${storedName(byte.bindings, context)}。数学敏感位 ${hex(byte.sensitive_mask)}；数学不敏感位 ${hex(byte.insensitive_mask)}；未知位 ${hex(byte.unknown_mask)}。`,
    );
    if (byte.reasons.length > 0) {
      allocation?.reserve(
        128 + byte.reasons.length * 64,
        "condition-sensitivity-reasons",
      );
      lines.push(
        text`未知依据：${gameplayJoin(
          allocation,
          "condition-sensitivity-reason-text",
          byte.reasons.map(gameplaySensitivityReasonText),
          "；",
        )}。`,
      );
    }
    for (const witness of byte.witnesses) {
      allocation?.reserve(
        128 + witness.other_values.length * 128,
        "condition-sensitivity-witness-values",
      );
      const others = gameplayJoin(
        allocation,
        "condition-sensitivity-other-values",
        witness.other_values.map(
          ({ parameter, value }) =>
            text`${parameterName(parameter, context)}=${hex(value)}`,
        ),
        "；",
      );
      lines.push(
        text`数学算例（位 ${witness.bit}）：目标形式字节 ${hex(witness.zero.value)} 时条件函数${truth(witness.zero.truth)}，仅该位改为 ${hex(witness.one.value)} 时${truth(witness.one.truth)}；其余形式参数同值：${others.length === 0 ? "无其他参数" : others}。`,
      );
    }
  }
  lines.push(
    "数学不敏感仅指此形式来源位不能改变当前条件函数，不表示此前门控或其他来源没有作用。原式已记录的操作参数须明确冻结；未知或缺失参数未补值。原始公式、写入记录、原生标志与候选结果仍各自保留。",
    "原条件筛选分析结束。",
  );
  return lines;
}
