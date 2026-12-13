import type { GameplayCondition, GameplayEffect } from "./cartridgeGameplay.js";
import type { GameplayMemoryResult } from "./gameplayMemoryFlags.js";
import {
  gameplayMemoryFlag,
  gameplayMemoryResultEffect,
} from "./gameplayMemoryResult.js";
import type { GameplayStatement } from "./gameplayExplanation.js";
import type { Labels } from "./gameplayDraftLabels.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayText } from "./gameplayAllocationCollections.js";
import {
  gameplayEffectId,
  gameplayMemoryWriteId,
} from "./gameplayMechanicGraph.js";

/** Describe the original event's flag independently of the selected branch outcome. */
export function gameplayMemoryResultStatement(
  root: GameplayMemoryResult,
  flag: GameplayCondition["flag"],
  effects: ReadonlyMap<string, GameplayEffect>,
  labels: Labels,
): GameplayStatement | undefined {
  const effect = gameplayMemoryResultEffect(root, flag, effects);
  if (effect === null) return undefined;
  const native = gameplayMemoryFlag(effect.flags_after, flag)!;
  labels.allocation?.reserve(256, "draft-memory-result-statement");
  return {
    topic: "mechanic",
    basis: "static-derivation",
    verification: "machine-evidence",
    annotation_ids: [],
    text: gameplayText(
      labels.allocation,
      "draft-memory-result-text",
    )`本分支直接测试原 ${effect.width_bits} 位内存 ${effect.point.mnemonic} 读改写结果产生的 ${flag.toUpperCase()} 标志；原生标志记录为 ${native.value === null ? "未知" : Number(native.value)}。分支所选条件不替代此原生记录。操作前读取是该更新的输入，不把它当作写回结果。${flag === "c" ? "C 标志不解释为结果字节中的某一位。" : "按原结果谓词保留其宽度。"}`,
    source_refs: gameplayReferences(
      labels.allocation,
      "draft-memory-result-proof",
      root.source_refs,
      effect.source_refs,
    ),
    mechanic_node_ids: gameplayReferences(
      labels.allocation,
      "draft-memory-result-nodes",
      [gameplayEffectId(effect.point.id)],
      root.result_write_refs.map(gameplayMemoryWriteId),
    ),
  };
}
