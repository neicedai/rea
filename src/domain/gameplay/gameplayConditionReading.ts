import type { GameplayCondition } from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayConditionText } from "./gameplayConditionText.js";

function comparisonRight(condition: GameplayCondition): string {
  const predicate = condition.predicate;
  if (
    predicate?.kind !== "comparison" &&
    predicate?.kind !== "wrapped-subtraction-sign"
  )
    return "原操作数";
  const value = predicate.operand;
  if (value === null) return "未知的原比较右值";
  if (value.origin !== "immediate")
    return "原比较右值（样本记录不作为任意状态的固定阈值）";
  const mask = predicate.width_bits === 8 ? 255 : 65535;
  return value.known_mask === mask
    ? String(value.value)
    : "原立即操作数（部分位未知）";
}

/** Keep sampled operands distinct from literal thresholds when reading an original condition. */
export function gameplayConditionReading(
  condition: GameplayCondition,
  allocation?: GameplayAllocation,
): string {
  return gameplayConditionText(condition, {
    left: "原比较用值",
    right: comparisonRight(condition),
    allocation,
  });
}
