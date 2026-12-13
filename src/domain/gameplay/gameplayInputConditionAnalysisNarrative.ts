import type { GameplayInputConditionAnalysis } from "./gameplayInputConditionAnalysis.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { Labels } from "./gameplayDraftLabels.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import { gameplayMemoryFlowQualificationText } from "./gameplayMemoryFlow.js";
import { gameplaySensitivityReasonText } from "./gameplaySensitivityReasonNarrative.js";

type Query = { labels: Labels; allocation?: GameplayAllocation | undefined };
type Byte = GameplayInputConditionAnalysis["bytes"][number];
type Witness = Byte["sensitivity"]["witnesses"][number];
const hex = (value: number) =>
  `$${value.toString(16).toUpperCase().padStart(2, "0")}`;
const truth = (value: boolean) => (value ? "满足" : "不满足");
const rootNames = {
  comparison: "原比较",
  operation: "原数值运算",
  "register-result": "原寄存器结果",
  "memory-result": "原内存读改写",
  "memory-test": "原写回前内存与 A 的相交测试",
  unavailable: "尚未解析的原条件来源",
};
function rootName(analysis: GameplayInputConditionAnalysis) {
  const native = analysis.formula.decision.native;
  return native.kind === "memory-test" && "operator" in native.producer
    ? "原 BIT 的 A 与测试操作数相交条件"
    : rootNames[native.kind];
}

function example(witness: Witness, query: Query) {
  query.allocation?.reserve(
    256 + witness.other_values.length * 128,
    "input-condition-example",
  );
  const text = gameplayText(query.allocation, "input-condition-example-text"),
    others = gameplayJoin(
      query.allocation,
      "input-condition-example-parameters",
      witness.other_values.map(
        ({ parameter, value }) =>
          text`原读取 ${parameter.access.source_ref}=${hex(value)}`,
      ),
      "；",
    );
  return text`数学输入算例（位 ${witness.bit}）：原输入形式字节 ${hex(witness.zero.value)} 时条件函数${truth(witness.zero.truth)}，仅该位改为 ${hex(witness.one.value)} 时${truth(witness.one.truth)}；其余形式读取同值：${others.length === 0 ? "无其他参数" : others}。`;
}

function byteLines(byte: Byte, query: Query) {
  query.allocation?.reserve(
    512 + byte.sensitivity.witnesses.length * 128,
    "input-condition-byte-lines",
  );
  const text = gameplayText(query.allocation, "input-condition-byte-text"),
    result = byte.sensitivity,
    lines = [
      text`原输入读取 ${byte.read.source_ref}：数学敏感位 ${hex(result.sensitive_mask)}；数学不敏感位 ${hex(result.insensitive_mask)}；未知位 ${hex(result.unknown_mask)}。`,
    ];
  if (result.reasons.length > 0) {
    query.allocation?.reserve(
      128 + result.reasons.length * 64,
      "input-condition-reasons",
    );
    lines.push(
      text`未知依据：${gameplayJoin(query.allocation, "input-condition-reason-text", result.reasons.map(gameplaySensitivityReasonText), "；")}。`,
    );
  }
  for (const witness of result.witnesses) lines.push(example(witness, query));
  return lines;
}

function analysisLines(analysis: GameplayInputConditionAnalysis, query: Query) {
  const { formula } = analysis,
    allocation = query.allocation;
  allocation?.reserve(
    1280 +
      (analysis.views.length +
        formula.suppliers.length +
        formula.functions.assumptions.length +
        analysis.bytes.length) *
        256,
    "input-condition-analysis-lines",
  );
  const text = gameplayText(allocation, "input-condition-analysis-text"),
    rule = formula.decision.rule,
    lines = [
      "原输入条件筛选分析：",
      text`数学上下文：原出口 ${rule.edge_ref}；${rootName(analysis)}；本条件函数要求 ${rule.condition.flag.toUpperCase()}=${Number(rule.condition.value)}。`,
      "本节只计算保留来源方程的数学可变性；每个独立原读取是形式参数，只有合格写读供应关系才组合为同一来源。实际读取值不是字面常量，出口选择和原生标志不限制形式参数。",
      "成对赋值只在此公式域内改变一个输入位；其余形式读取和明确冻结的操作参数同值。算例不证明真实按下、可执行路径或游戏胜负。",
    ];
  for (const supplier of formula.suppliers) {
    const slot = supplier.effect.write_facts.find(
      (fact) => fact.write_ref === supplier.write.source_ref,
    )?.byte_position;
    lines.push(
      text`原RAM供值：写入 ${supplier.write.source_ref} 的${slot == null ? "逻辑字节位置未知" : text`逻辑字节 ${slot}`} → 原读取 ${supplier.flow.read_ref}（${gameplayMemoryFlowQualificationText(supplier.flow.qualification)}）。`,
    );
  }
  for (const assumption of formula.functions.assumptions) {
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
      text`冻结原式参数：${assumption.operation.operator}[${assumption.operation.width_bits} 位]（原点 ${assumption.operation.point_id}）的 ${name}=${value}；两次数学赋值沿用此参数。`,
    );
  }
  for (const byte of analysis.bytes)
    for (const line of byteLines(byte, query)) {
      allocation?.reserve(64, "input-condition-line");
      lines.push(line);
    }
  for (const view of analysis.views)
    lines.push(text`证据导航：原视图 ${view.position + 1}。`);
  lines.push(
    "数学不敏感只针对本条件函数；此前门控、其他读取、后续执行、按键作用和胜负含义继续保留原资格与未知。",
    "原输入条件筛选分析结束。",
  );
  return lines;
}

/** Paired mathematical assignments over original input events, outside canonical gameplay facts. */
export function gameplayInputConditionBlocks(
  analyses: readonly GameplayInputConditionAnalysis[],
  original: Query,
): readonly string[] {
  if (analyses.length === 0) return [];
  const allocation = original.allocation ?? original.labels.allocation;
  allocation?.reserve(256 + analyses.length * 128, "input-condition-blocks");
  const query = { ...original, allocation };
  return analyses.map((analysis) =>
    gameplayJoin(
      allocation,
      "input-condition-block",
      analysisLines(analysis, query),
      "\n",
    ),
  );
}
