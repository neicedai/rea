import type { Labels } from "./gameplayDraftLabels.js";
import type { GameplayStatement } from "./gameplayExplanation.js";
import type {
  GameplayValueCondition,
  GameplayValueRegisterResult,
} from "./gameplayValueProvenance.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import { gameplayRegisterResultId } from "./gameplayRegisterResultGraph.js";
import {
  gameplayValueMachineStatement,
  gameplayValueTupleText,
} from "./gameplayValueNarrativeFormat.js";

const flagText = (value: boolean | null) =>
  value === null ? "未知" : Number(value);

export function gameplayRegisterResultText(
  result: GameplayValueRegisterResult,
  labels: Labels,
) {
  labels.allocation?.reserve(256, "draft-register-result-source-knowledge");
  const unknown = result.sources.flatMap((source, position) =>
    source === null
      ? [
          result.width_bits === 8
            ? "字节"
            : position === 0
              ? "低字节"
              : "高字节",
        ]
      : [],
  );
  const boundary =
    unknown.length === 0
      ? ""
      : gameplayText(
          labels.allocation,
          "draft-register-result-source-knowledge",
        )`；完整结果记录的${gameplayJoin(labels.allocation, "draft-register-result-source-slots", unknown, "、")}来源未知`;
  return gameplayText(
    labels.allocation,
    "draft-register-result",
  )`${result.width_bits} 位寄存器 ${result.register.toUpperCase()} 的 ${result.operator} 原始结果：${gameplayValueTupleText(result.result, labels)}；原生 Z=${flagText(result.flags_after.z.value)}，N=${flagText(result.flags_after.n.value)}${boundary}。这是加载或传递的结果记录，不计作运算或 RAM 更新。`;
}

/** The native result and its flag use remain separate from upstream values and updates. */
export function* gameplayRegisterResultNarratives(
  results: readonly GameplayValueRegisterResult[],
  conditions: readonly GameplayValueCondition[],
  labels: Labels,
): Generator<GameplayStatement> {
  labels.allocation?.reserve(
    256 + results.length * 192,
    "draft-register-result-narratives",
  );
  const records = new Map(results.map((result) => [result.id, result]));
  for (const result of results)
    yield gameplayValueMachineStatement(
      gameplayRegisterResultText(result, labels),
      result.source_refs,
      [gameplayRegisterResultId(result.id, labels.allocation)],
      labels,
    );
  for (const condition of conditions) {
    if (!("register_result_id" in condition)) continue;
    const result = records.get(condition.register_result_id);
    if (result === undefined) continue;
    const relevant =
      condition.flag === "n" ? [result.sources.at(-1)] : result.sources;
    const missing = relevant.some((source) => source === null);
    yield gameplayValueMachineStatement(
      gameplayText(
        labels.allocation,
        "draft-register-result-condition",
      )`本分支测试原 ${result.operator} 结果产生的 ${condition.flag.toUpperCase()} 标志（原生记录 ${flagText(result.flags_after[condition.flag].value)}）；${condition.flag === "n" ? (result.width_bits === 16 ? "仅追踪原结果高字节的符号来源" : "追踪原结果字节的符号来源") : "追踪原结果全部字节的零值判断来源"}。${missing ? "所需字节的来源未完整保留，不用其他字节或当前寄存器值补全。" : ""}分支选择不替代原生标志记录，也不证明按键对判断或胜负的反事实作用。`,
      condition.source_refs,
      [gameplayRegisterResultId(result.id, labels.allocation)],
      labels,
    );
  }
}
