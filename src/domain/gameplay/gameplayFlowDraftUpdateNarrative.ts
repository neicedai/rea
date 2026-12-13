import type { GameplayAccess } from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type {
  GameplayFlowDraftUpdate,
  GameplayFlowDraftUpdateReason,
  GameplayFlowDraftUpdateWrite,
} from "./gameplayFlowDraftUpdate.js";
import { variableLabel, type Labels } from "./gameplayDraftLabels.js";
import { gameplayText } from "./gameplayAllocationCollections.js";
import {
  gameplayAccessValueText,
  gameplayStateChangeOperationNames,
} from "./gameplayStateChangeStatements.js";
import {
  gameplayValueRecipeDefinitions,
  gameplayValueRecipeTupleText,
} from "./gameplayValueRecipeNarrative.js";
import { gameplayValueUnaryNames } from "./gameplayValueNarrativeFormat.js";

type Context = { labels: Labels; allocation: GameplayAllocation | undefined };
const reasons: Record<GameplayFlowDraftUpdateReason, string> = {
  "unmatched-write": "原写入身份或字节记录未匹配",
  "write-out-of-scope": "原写入超出范围",
  "uncertain-write": "原写入是否发生未确认",
  "unclassified-phase": "原写入阶段未确定",
  "unknown-byte-position": "原字节坐标未知",
  "store-target-before-unknown": "普通存储没有保留目标旧值",
  "missing-operand": "原操作数读取未保留",
  "ambiguous-operand": "原操作数读取有歧义",
  "operand-out-of-scope": "原操作数读取缺失或超出范围",
  "operand-space-mismatch": "原操作数与写入空间不一致",
};

function cell(access: GameplayAccess, context: Context) {
  return access.address !== null &&
    (access.space === "nes-ram" || access.space === "snes-wram")
    ? variableLabel(
        context.labels,
        access.space,
        access.address,
        access.point_id,
      ).text
    : "地址未知的原内存字节";
}

function writeText(write: GameplayFlowDraftUpdateWrite, context: Context) {
  const text = gameplayText(context.allocation, "flow-update-write-text"),
    target = cell(write.write, context),
    position =
      write.byte_position === null
        ? "字节位置未知"
        : text`原写入字节 ${write.byte_position}`,
    value = gameplayAccessValueText(write.write),
    before = write.before;
  if (before.kind === "same-cell")
    return text`${target} 的${position}：原操作前值 ${gameplayAccessValueText(before.read)} → 原结果写值 ${value}。`;
  if (before.kind === "operand")
    return text`${target} 的${position}：原实际操作数 ${cell(before.read, context)} 的读取值 ${gameplayAccessValueText(before.read)}；原结果写值 ${value}；目标原前值未知，不将该操作数当作目标旧值。`;
  if (before.reason === "store-target-before-unknown")
    return text`${target} 的${position}：本次保存值 ${value}；目标原前值未知（${reasons[before.reason]}）。`;
  return text`${target} 的${position}：所给写值记录 ${value}；操作前值未知（${reasons[before.reason]}）。`;
}

function operationName(update: GameplayFlowDraftUpdate) {
  const { mnemonic } = update.effect.point;
  if (mnemonic === "INC") return "递增 1";
  if (mnemonic === "DEC") return "递减 1";
  if (
    mnemonic === "ASL" ||
    mnemonic === "LSR" ||
    mnemonic === "ROL" ||
    mnemonic === "ROR"
  )
    return gameplayValueUnaryNames[mnemonic];
  return gameplayStateChangeOperationNames[update.effect.operation];
}

/** Original update records stay separate from computed register sources and game meanings. */
export function gameplayFlowDraftUpdateLines(
  update: GameplayFlowDraftUpdate | null,
  labels: Labels,
  explicit?: GameplayAllocation,
): readonly string[] {
  if (update === null) return [];
  const allocation = explicit ?? labels.allocation;
  allocation?.reserve(
    512 + (update.writes.length + update.saves.length) * 256,
    "flow-update-narrative",
  );
  const context: Context = {
      allocation,
      labels:
        labels.allocation === allocation ? labels : { ...labels, allocation },
    },
    text = gameplayText(allocation, "flow-update-text"),
    { effect } = update,
    width =
      update.width_bits === null
        ? "原字宽未知"
        : text`原 ${update.width_bits} 位`,
    operation = operationName(update),
    lines = [
      text`原更新过程：${width}${operation}（${effect.point.mnemonic}）；保留原位宽与原记录，不重算输出。`,
    ];
  if (update.width_bits === 16)
    lines.push(
      "下列字节对应同一条原 16 位更新记录；不把各字节算作独立更新，也不把部分字节提升为完整字值。",
    );
  if (effect.point.mnemonic === "ROL" || effect.point.mnemonic === "ROR")
    lines.push(
      "本条内存旋转记录未单独保留输入进位；不从写回值或输出标志倒推输入进位。",
    );
  for (const write of update.writes) lines.push(writeText(write, context));
  for (const save of update.saves) {
    allocation?.reserve(
      256 + save.mappings.length * 192,
      "flow-update-save-narrative",
    );
    const qualification =
      save.qualification === null
        ? "值来源资格未保留"
        : save.qualification === "conditional-trace-register-value"
          ? "本次条件化追踪的值来源"
          : "本次局部发现的值来源";
    lines.push(
      "source_kind" in save.store
        ? text`保存值来源过程：原 STZ 的字面零提供本次保存值（${qualification}）；以下来源仅展开此原保存的数值图，目标原前值仍未知。`
        : text`保存值来源过程：原寄存器 ${save.store.register.toUpperCase()} 提供本次保存值（${qualification}）；以下来源仅展开此原保存的数值图，目标原前值仍未知。`,
    );
    for (const line of gameplayValueRecipeDefinitions(
      save.recipe,
      context,
      "来源",
    ))
      lines.push(line);
    for (const mapping of save.mappings) {
      const source = gameplayValueRecipeTupleText(
        [mapping.output],
        save.recipe,
        context,
        "来源",
      );
      lines.push(
        text`保存对应：${cell(mapping.write, context)} 的原写入字节 ${mapping.byte_position} 由 ${source} 提供；写值原记录 ${gameplayAccessValueText(mapping.write)}。`,
      );
    }
  }
  return lines;
}
