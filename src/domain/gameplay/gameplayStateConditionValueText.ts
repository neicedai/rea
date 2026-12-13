import type {
  GameplayStateConditionChange,
  GameplayStateConditionChangeCase,
  GameplayStateConditionChangeWitness,
} from "./gameplayStateConditionChanges.js";
import type { GameplayStateConditionImageSet } from "./gameplayStateConditionImages.js";
import type { GameplayNumericValueSets } from "./gameplayNumericValueSets.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import { gameplayNumericValueLines } from "./gameplayNumericValueText.js";
import { gameplaySensitivityReasonText } from "./gameplaySensitivityReasonNarrative.js";

const truth = (value: boolean) => (value ? "满足" : "不满足");
const hex = (value: number, width: number) =>
  `$${value
    .toString(16)
    .toUpperCase()
    .padStart(width / 4, "0")}`;

function imageLines(
  label: string,
  image: GameplayStateConditionImageSet<string>,
  owner: GameplayNumericValueSets,
  allocation: GameplayAllocation | undefined,
): readonly string[] {
  if (image.status === "exact")
    return gameplayNumericValueLines(label, image.set, { owner, allocation });
  allocation?.reserve(
    256 + image.reasons.length * 128,
    "state-condition-value-unknown",
  );
  return [
    gameplayText(
      allocation,
      "state-condition-value-text",
    )`${label}：未知；${gameplayJoin(allocation, "state-condition-value-unknown-reasons", image.reasons.map(gameplaySensitivityReasonText), "；")}。未知集合没有按空集处理。`,
  ];
}

/** The coordinate is the retained comparison operand, including any original byte permutation. */
export function gameplayStateConditionValueDomainLines(
  change: GameplayStateConditionChange,
  allocation: GameplayAllocation | undefined,
): readonly string[] {
  const values = change.before_values;
  if (
    values.coordinate !== "retained-comparison-operand" ||
    values.width_bits !== change.before.length
  )
    throw new TypeError(
      "Old-value domain lost its original comparison coordinate",
    );
  allocation?.reserve(768, "state-condition-value-domain-lines");
  return [
    "原域旧值范围：",
    gameplayText(
      allocation,
      "state-condition-value-text",
    )`数值坐标：原 ${values.width_bits} 位保留比较操作数的旧值，沿原字节映射；不据此当作物理 RAM 整字或游戏可达状态。`,
    ...imageLines("原域旧值", values.domain, values.owner, allocation),
    "以下可能范围使用存在条件；保证范围要求该旧值在原域内可取得，且其全部原参数赋值均属于该转换。原域之外的值没有按空集全称条件算作保证。",
    "原域旧值范围结束。",
  ];
}

function exampleLines(
  label: string,
  example: GameplayStateConditionChangeWitness,
  width: number,
  allocation: GameplayAllocation | undefined,
): readonly string[] {
  allocation?.reserve(
    384 + example.parameters.length * 256,
    "state-condition-value-paired-example",
  );
  const text = gameplayText(allocation, "state-condition-value-text"),
    lines = [
      text`${label}：旧比较值 ${hex(example.before_value, width)} → 保存后的比较值 ${hex(example.after_value, width)}。`,
    ];
  for (const parameter of example.parameters)
    lines.push(
      text`${label}的原参数：读取 ${parameter.access.source_ref} = ${hex(parameter.value, 8)}。`,
    );
  return lines;
}

/** Existential and universal conditions stay attached to the exact same original joint case. */
export function gameplayStateConditionCaseValueLines(
  change: GameplayStateConditionChange,
  current: GameplayStateConditionChangeCase,
  allocation: GameplayAllocation | undefined,
): readonly string[] {
  if (!change.cases.includes(current))
    throw new TypeError("Old-value condition belongs to another joint case");
  const values = current.before_values,
    owner = change.before_values.owner,
    text = gameplayText(allocation, "state-condition-value-text");
  allocation?.reserve(
    1024 + values.reasons.length * 128,
    "state-condition-case-value-lines",
  );
  const lines = [
    "该转换的旧值条件：",
    text`原同次转换：旧值${truth(current.before_satisfies)} → 保存值${truth(current.after_satisfies)}。`,
    ...imageLines("可能旧值", values.possible, owner, allocation),
    ...imageLines("保证旧值", values.guaranteed, owner, allocation),
  ];
  const ambiguity = values.ambiguity;
  if (ambiguity !== null) {
    if (
      ambiguity.matching.before_value !== ambiguity.before_value ||
      ambiguity.alternative.before_value !== ambiguity.before_value
    )
      throw new TypeError(
        "Paired value conditions do not share their old value",
      );
    lines.push(
      text`同一旧值 ${hex(ambiguity.before_value, change.before_values.width_bits)} 不能单独保证本转换；以下两组完整参数分别属于本转换和其补集。`,
    );
    for (const line of exampleLines(
      "本转换数学例",
      ambiguity.matching,
      change.before_values.width_bits,
      allocation,
    ))
      lines.push(line);
    for (const line of exampleLines(
      "另一转换数学例",
      ambiguity.alternative,
      change.before_values.width_bits,
      allocation,
    ))
      lines.push(line);
  }
  if (values.reasons.length > 0)
    lines.push(
      text`旧值条件边界：${gameplayJoin(allocation, "state-condition-value-case-reasons", values.reasons.map(gameplaySensitivityReasonText), "；")}。`,
    );
  lines.push(
    "可能与保证都只描述本次原参数域；不是实际执行、独立按键效果、重复次数或游戏胜负的结论。",
    "该转换的旧值条件结束。",
  );
  return lines;
}
