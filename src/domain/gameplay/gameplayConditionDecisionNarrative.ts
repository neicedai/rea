import type { GameplayConditionDecision } from "./gameplayConditionDecision.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayText } from "./gameplayAllocationCollections.js";

type Native = GameplayConditionDecision["native"];
const reasons = {
  "missing-root": "未保留明确的原生旗标使用绑定",
  "missing-producer": "原旗标产生记录未保留在当前索引中",
  "missing-native-flag": "原旗标值记录未保留",
  unscoped: "原旗标产生记录不在本范围",
  invalid: "原旗标、谓词或来源身份未能匹配",
  ambiguous: "同时保留多种原旗标绑定，未选择其中之一",
} as const;

function qualification(native: Exclude<Native, { kind: "unavailable" }>) {
  switch (native.qualification) {
    case "conditional-trace-register-value":
      return "本次条件化追踪的数值记录";
    case "local-discovery-register-value":
      return "本次局部发现的数值记录";
    case "conditional-trace-memory-result":
      return "本次条件化追踪的读改写结果";
    case "local-discovery-memory-result":
      return "本次局部发现的读改写结果";
    case null:
      return "原记录资格未知";
  }
}

function producerText(
  native: Exclude<Native, { kind: "unavailable" }>,
  allocation: GameplayAllocation | undefined,
) {
  const text = gameplayText(allocation, "condition-decision-producer");
  if (native.kind === "memory-result")
    return text`原 ${native.producer.width_bits ?? "未知位宽"} 位 ${native.producer.point.mnemonic ?? "未知操作"} 读改写结果`;
  if (native.kind === "memory-test")
    return "operator" in native.producer
      ? text`原 ${native.producer.width_bits} 位 BIT 的 A 与${"operand_sources" in native.producer ? "原编码立即数" : "原实际读取操作数"}相交测试（该指令不写回内存）`
      : text`原 ${native.producer.width_bits} 位 TSB/TRB 写回前内存与 A 的按位相交测试（不是写回结果的零判断）`;
  if (native.kind === "comparison")
    return text`原 ${native.producer.width_bits} 位 ${native.producer.operator} 比较`;
  if (native.kind === "register-result")
    return text`原 ${native.producer.width_bits} 位 ${native.producer.operator} 加载或传递结果`;
  return text`原 ${native.producer.width_bits} 位 ${native.producer.operator} 运算`;
}

/** Keep retained exit choice and native flag facts independent; neither establishes a game outcome. */
export function gameplayConditionDecisionText(
  decision: GameplayConditionDecision,
  allocation?: GameplayAllocation,
): string {
  allocation?.reserve(768, "condition-decision-narrative");
  const text = gameplayText(allocation, "condition-decision-text"),
    condition = decision.rule.condition,
    flag = condition.flag.toUpperCase(),
    basis =
      condition.outcome_basis === "caller-branch-choice"
        ? "调用者显式选路假设"
        : "原分析条件保留的出口",
    native = decision.native,
    fact =
      native.kind === "unavailable"
        ? text`原生判断依据未知（${reasons[native.reason]}）`
        : text`${producerText(native, allocation)}的原生标志记录为 ${flag}=${native.native.value === null ? "未知" : Number(native.native.value)}（${qualification(native)}）`;
  return text`原判断依据：本出口要求 ${flag}=${Number(condition.value)}（${basis}）；${fact}。出口要求不补齐原生未知记录，调用者候选结果仍待验证。`;
}
