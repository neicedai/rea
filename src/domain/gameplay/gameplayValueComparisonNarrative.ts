import type { GameplayStatement } from "./gameplayExplanation.js";
import type {
  GameplayValueComparison,
  GameplayValueCondition,
} from "./gameplayValueProvenance.js";
import type { Labels } from "./gameplayDraftLabels.js";
import { gameplayText } from "./gameplayAllocationCollections.js";
import { gameplayComparisonId } from "./gameplayValueProvenanceGraph.js";
import {
  gameplayValueTupleText,
  gameplayValueMachineStatement,
} from "./gameplayValueNarrativeFormat.js";

/** Comparisons consume original bytes; they do not own a register-result byte. */
export function* gameplayValueComparisonNarratives(
  comparisons: readonly GameplayValueComparison[],
  conditions: readonly GameplayValueCondition[],
  labels: Labels,
): Generator<GameplayStatement> {
  labels.allocation?.reserve(
    256 + comparisons.length * 192,
    "draft-comparison-narratives",
  );
  const nodes = new Map<string, GameplayValueComparison>();
  for (const comparison of comparisons) {
    nodes.set(comparison.id, comparison);
    yield gameplayValueMachineStatement(
      gameplayText(
        labels.allocation,
        "draft-comparison-operation",
      )`${comparison.width_bits} 位寄存器 ${comparison.register.toUpperCase()} 比较（${comparison.operator}）：原寄存器用值 ${gameplayValueTupleText(comparison.before, labels)}，原始操作数 ${gameplayValueTupleText(comparison.operand, labels)}。比较只产生 C/Z/N 标志，不产生或写回寄存器结果字节；这里只保留值来源，不证明按键对判断或胜负的反事实作用。`,
      comparison.source_refs,
      [gameplayComparisonId(comparison.id, labels.allocation)],
      labels,
    );
  }
  for (const condition of conditions) {
    if (!("comparison_id" in condition)) continue;
    const comparison = nodes.get(condition.comparison_id);
    if (comparison === undefined) continue;
    const flag = comparison.flags_after[condition.flag];
    yield gameplayValueMachineStatement(
      gameplayText(
        labels.allocation,
        "draft-comparison-condition",
      )`本分支测试原 ${comparison.operator} 比较产生的 ${condition.flag.toUpperCase()} 标志；该比较的原生标志记录为 ${flag.value === null ? "未知" : Number(flag.value)}。分支所选条件不替代此原生记录，阈值或符号关系仍以原条件谓词为准。`,
      condition.source_refs,
      [gameplayComparisonId(comparison.id, labels.allocation)],
      labels,
    );
  }
}
