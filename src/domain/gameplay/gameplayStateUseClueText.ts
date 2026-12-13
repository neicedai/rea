import type { GameplayStateUseClue } from "./gameplayStateUseClues.js";
import type { GameplayExplanationEntry } from "./gameplayExplanationEntries.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import { gameplayConditionText } from "./gameplayConditionText.js";
import { gameplayConditionReading } from "./gameplayConditionReading.js";
import type { GameplayInputStateUse } from "./gameplayInputStateUses.js";
import { gameplayInputStateUseLines } from "./gameplayInputStateUseText.js";

type Owner = {
  entry: GameplayExplanationEntry;
  allocation?: GameplayAllocation | undefined;
  input_state_use_index?:
    | ReadonlyMap<GameplayStateUseClue, readonly GameplayInputStateUse[]>
    | undefined;
};
const fields = {
  x: "精灵 X 坐标字节",
  y: "精灵 Y 坐标字节",
  "tile-index": "精灵图块索引字节",
  attributes: "精灵属性字节",
};
const updates = {
  "forced-zero": "清零",
  "forced-one": "置一",
  toggled: "反相",
};
const limits: Record<string, string> = {
  "original-formula-domain-only":
    "只在本次原来源公式域中成立，不能推广为任意旧值的计数规律。",
  "one-update-no-repeat-count": "只认证本次更新，不推定连续执行次数。",
  "unverified-execution-reachability": "原参数组合在游戏中的可达性仍未验证。",
  "game-meaning-unverified":
    "计数、资源、模式、玩家身份和真实游戏含义仍待验证。",
};
const hex = (value: number) => `$${value.toString(16).toUpperCase()}`;

function purpose(clue: GameplayStateUseClue, owner: Owner): string {
  const text = gameplayText(owner.allocation, "state-use-purpose-text");
  if (clue.kind === "hardware-field-source") {
    const destination = clue.use.destination;
    if (destination.kind === "snes-bbus")
      return text`硬件供值关系：本次写入版本供给 SFC B-bus 端口 ${hex(destination.address)}，端口数据的游戏用途仍未知。`;
    if (destination.field === null)
      throw new TypeError("Hardware field clue lost its original field");
    const index =
      destination.sprite_index === null
        ? "槽位未知"
        : text`槽位 ${destination.sprite_index}`;
    return text`硬件供值关系：本次写入版本供给 NES OAM ${fields[destination.field]}（${index}）；设备有效掩码 ${destination.destination_mask === null ? "未知" : hex(destination.destination_mask)}。对象身份与实际画面含义仍待验证。`;
  }
  if (clue.kind === "step-literal-test") {
    const relation = clue.relation,
      delta = relation.modular_delta;
    if (delta === null)
      throw new TypeError("Step clue lost its certified delta");
    const modulus = 2 ** relation.width_bits,
      signed = delta > modulus / 2 ? delta - modulus : delta,
      condition = gameplayConditionText(clue.condition.rule.condition, {
        left:
          clue.storage_side === "lhs"
            ? "本次保存值"
            : String(clue.literal.value),
        right:
          clue.storage_side === "rhs"
            ? "本次保存值"
            : String(clue.literal.value),
        allocation: owner.allocation,
      });
    return text`步进后检查字面值（形态候选）：本次 ${relation.width_bits} 位写值按固定模差 ${signed}（mod ${modulus}）变化，经实际 RAM 重读后参与判断“${condition}”。${relation.domain === "derived-original-source" ? "这是沿原供值的一次原域形态，不能当成任意旧值计数律。" : "该关系限于本次原读取参数域，不推定游戏中可达的状态或执行次数。"}`;
  }
  return text`位更新后接受测试（用途线索）：本次写入的受测位 ${hex(clue.mask)} 在原公式域中${updates[clue.update]}；后续实际读取 ${clue.read.source_ref} 以固定掩码 ${hex(clue.tested_mask)} 参与原判断“${gameplayConditionReading(clue.condition.rule.condition, owner.allocation)}”。这些位的游戏含义仍待验证。`;
}

/** Interpret original evidence combinations without naming an entire RAM cell or confirming a game rule. */
export function gameplayStateUseClueLines(
  clues: readonly GameplayStateUseClue[],
  owner: Owner,
): readonly string[] {
  if (clues.length === 0) return [];
  owner.allocation?.reserve(
    512 + clues.length * 384,
    "state-use-reading-lines",
  );
  const text = gameplayText(owner.allocation, "state-use-reading-text"),
    lines = ["自动用途线索："];
  for (const clue of clues) {
    if (
      clue.entry !== owner.entry ||
      clue.context.index !== owner.entry.context.index ||
      clue.context.scope !== owner.entry.context.scope ||
      clue.context.labels !== owner.entry.context.labels
    )
      throw new TypeError("State use clue belongs to another original entry");
    lines.push(purpose(clue, owner));
    for (const line of gameplayInputStateUseLines(
      owner.input_state_use_index?.get(clue) ?? [],
      { use: clue, allocation: owner.allocation },
    ))
      lines.push(line);
    for (const output of clue.outputs)
      lines.push(
        text`原写入版本：${output.write.source_ref}；原字节位 ${output.slot === null ? "未知" : output.slot}。`,
      );
    if (clue.kind === "hardware-field-source")
      lines.push(
        text`原消费读取 ${clue.use.read_ref}；原传输 ${clue.use.transfer_ref}。`,
      );
    else
      lines.push(
        text`原后续条件 ${clue.condition.rule.edge_ref}；完整更新公式与原式参数见本条目的原更新关系。`,
      );
    const boundaries = clue.limits.map((limit) => limits[limit] ?? limit);
    if (boundaries.length > 0)
      lines.push(
        text`用途边界：${gameplayJoin(owner.allocation, "state-use-reading-limits", boundaries, "；")}`,
      );
  }
  lines.push("自动用途线索结束。");
  return lines;
}
