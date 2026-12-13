import type { GameplayInputStateUse } from "./gameplayInputStateUses.js";
import type { GameplayStateUseClue } from "./gameplayStateUseClues.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import { gameplayConditionReading } from "./gameplayConditionReading.js";

type Owner = {
  use: GameplayStateUseClue;
  allocation?: GameplayAllocation | undefined;
};
type Data = Extract<GameplayInputStateUse, { kind: "data-effect" }>;
const hex = (value: number) =>
  `$${value.toString(16).toUpperCase().padStart(2, "0")}`;

function consumption(use: GameplayStateUseClue): string {
  if (use.kind === "hardware-field-source")
    return use.use.destination.kind === "nes-oam"
      ? "硬件字段的原有效位"
      : "原传输总线字节（未解释设备内部有效位）";
  return use.kind === "bit-update-and-test"
    ? "本次改写且后续受测的交集位"
    : "参与原字面值判断的本次保存字节";
}

function dataLines(effect: Data, owner: Owner): readonly string[] {
  owner.allocation?.reserve(
    512 + effect.bits.length * 128 + effect.conditions.length * 256,
    "input-state-use-data-lines",
  );
  const text = gameplayText(owner.allocation, "input-state-use-data-text"),
    bits = effect.bits.map((bit) => String(bit.bit)),
    lines = [
      text`数值供值：原输入读取 ${effect.read.source_ref} → 本次写入 ${effect.output.write.source_ref} 的原逻辑字节 ${effect.output.write_byte_position}；${consumption(effect.use)}掩码 ${hex(effect.consumer_mask)}。`,
      text`用途供值的数学敏感输入位 ${hex(effect.sensitive_mask)}；数学不敏感输入位 ${hex(effect.insensitive_mask)}；未知输入位 ${hex(effect.unknown_mask)}。`,
      text`原逐输出位证书：${gameplayJoin(owner.allocation, "input-state-use-bit-list", bits, "、")}；各位见证分别保留，不拼成一次共同赋值。`,
    ];
  for (const endpoint of effect.conditions) {
    const value = endpoint.row.sensitivity;
    lines.push(
      text`同一原读取对后续判断 ${endpoint.rule.edge_ref}“${gameplayConditionReading(endpoint.rule.condition, owner.allocation)}”的数学敏感位 ${hex(value.sensitive_mask)}；不敏感位 ${hex(value.insensitive_mask)}；未知位 ${hex(value.unknown_mask)}。这是该原判断自己的结果，分别保留用途供值与判断的资格。`,
    );
  }
  return lines;
}

/** Read value effects and execution backgrounds separately over their original use owner. */
export function gameplayInputStateUseLines(
  effects: readonly GameplayInputStateUse[],
  owner: Owner,
): readonly string[] {
  if (effects.length === 0) return [];
  owner.allocation?.reserve(
    512 + effects.length * 512,
    "input-state-use-lines",
  );
  const text = gameplayText(owner.allocation, "input-state-use-text"),
    lines = ["输入用途作用："];
  for (const effect of effects) {
    if (
      effect.use !== owner.use ||
      effect.context.index !== owner.use.context.index ||
      effect.context.scope !== owner.use.context.scope ||
      effect.context.labels !== owner.use.context.labels
    )
      throw new TypeError("Input effect belongs to another original state use");
    if (effect.kind === "data-effect") {
      for (const line of dataLines(effect, owner)) lines.push(line);
    } else {
      lines.push(
        effect.kind === "gate-background"
          ? text`门控背景：原输入读取 ${effect.read.source_ref} 关联本次更新的局部门控；此关系没有给出用途供值的数值敏感性结论。`
          : text`区域背景：原输入读取 ${effect.read.source_ref} 属于本次更新的原路径区域；此关系没有给出用途供值的数值敏感性结论。`,
      );
    }
    lines.push(
      text`原关系依据：${gameplayJoin(owner.allocation, "input-state-use-proof", effect.source_refs, "、")}。`,
    );
  }
  lines.push(
    "数值作用仅限原独立读取参数域，原模式假设与逐位见证保持各自资格；真实按键可达性、动作、画面反馈及胜负仍待验证。",
    "输入用途作用结束。",
  );
  return lines;
}
