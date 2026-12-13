import type {
  GameplayWriteOutput,
  GameplayWriteOutputByte,
} from "./gameplayWriteOutput.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { variableLabel, type Labels } from "./gameplayDraftLabels.js";
import { gameplayText, gameplayJoin } from "./gameplayAllocationCollections.js";
import { gameplayAccessValueText } from "./gameplayStateChangeStatements.js";
import { gameplayMemoryFlowQualificationText } from "./gameplayMemoryFlow.js";
import { gameplaySensitivityReasonText } from "./gameplaySensitivityReasonNarrative.js";

type Query = { labels: Labels; allocation?: GameplayAllocation | undefined };
type Input = GameplayWriteOutput["bytes"][number];
type Bit = Input["outputs"][number]["bits"][number];
const hex = (value: number) =>
  `$${value.toString(16).toUpperCase().padStart(2, "0")}`;
function target(output: GameplayWriteOutputByte, query: Query) {
  const write = output.write;
  query.allocation?.reserve(
    256 + write.point_id.length * 4,
    "write-output-label-key",
  );
  return write.address === null
    ? "地址未知的原RAM字节"
    : variableLabel(query.labels, write.space, write.address, write.point_id)
        .text;
}
function example(
  proof: {
    bit: Bit;
    output: GameplayWriteOutputByte;
    witness: Bit["sensitivity"]["witnesses"][number];
  },
  query: Query,
) {
  const { bit, output, witness } = proof;
  query.allocation?.reserve(
    384 + witness.other_values.length * 128,
    "write-output-other-values",
  );
  const text = gameplayText(query.allocation, "write-output-example-text"),
    values: string[] = [];
  for (const item of witness.other_values)
    values.push(
      text`原读取 ${item.parameter.access.source_ref}=${hex(item.value)}`,
    );
  const others = gameplayJoin(
    query.allocation,
    "write-output-example-parameters",
    values,
    "；",
  );
  return text`数学输出位算例：只将此输入的位 ${witness.bit} 从形式字节 ${hex(witness.zero.value)} 改为 ${hex(witness.one.value)}，原写入 ${output.write.source_ref} 的逻辑字节 ${output.write_byte_position}、输出位 ${bit.bit} 为 ${Number(witness.zero.truth)} → ${Number(witness.one.truth)}；其余形式读取同值：${others.length === 0 ? "无其他参数" : others}。`;
}
function inputLines(input: Input, query: Query) {
  query.allocation?.reserve(
    1024 + input.outputs.length * 256,
    "write-output-input-lines",
  );
  const text = gameplayText(query.allocation, "write-output-input-text"),
    seen = new Set<number>(),
    lines = [
      text`原输入读取 ${input.read.source_ref}：本次保留结构关联写字节的并集：保存值数学敏感位 ${hex(input.sensitive_mask)}；数学不敏感位 ${hex(input.insensitive_mask)}；未知位 ${hex(input.unknown_mask)}。`,
    ];
  for (const row of input.outputs) {
    lines.push(
      text`原写入 ${row.output.write.source_ref}、逻辑字节 ${row.output.write_byte_position} 的八位向量：数学敏感位 ${hex(row.sensitive_mask)}；不敏感位 ${hex(row.insensitive_mask)}；未知位 ${hex(row.unknown_mask)}。`,
    );
    for (const bit of row.bits) {
      const result = bit.sensitivity;
      lines.push(
        text`原写入 ${row.output.write.source_ref}、逻辑字节 ${row.output.write_byte_position}、输出位 ${bit.bit}：输入敏感位 ${hex(result.sensitive_mask)}；不敏感位 ${hex(result.insensitive_mask)}；未知位 ${hex(result.unknown_mask)}。`,
      );
      for (const witness of result.witnesses)
        if (!seen.has(witness.bit)) {
          seen.add(witness.bit);
          lines.push(example({ bit, output: row.output, witness }, query));
        }
    }
  }
  return lines;
}
function effectLines(analysis: GameplayWriteOutput, query: Query) {
  const text = gameplayText(query.allocation, "write-output-effect-text");
  query.allocation?.reserve(
    1024 +
      (analysis.outputs.length +
        analysis.bytes.length +
        analysis.suppliers.length +
        analysis.functions.assumptions.length) *
        256,
    "write-output-effect-lines",
  );
  const lines = [
    text`原写值上下文：指令 ${analysis.effect.point.id}（${analysis.effect.point.mnemonic ?? "指令未知"}），原操作宽度 ${analysis.effect.width_bits ?? "未知"}。`,
  ];
  if (analysis.outputs.length === 0)
    lines.push(
      "最终写值函数：未知；未保留可认证的原最终确定RAM写入，不把可能写入或总线中间写入当作最终结果。",
    );
  for (const item of analysis.unavailable)
    lines.push(
      text`未认证输出槽：原写入记录 ${item.write_ref}，逻辑字节 ${item.write_byte_position ?? "未知"}；${gameplaySensitivityReasonText(item.reason)}。此槽保持未知，不纳入已认证写字节的向量并集。`,
    );
  for (const output of analysis.outputs) {
    lines.push(
      text`历史最终写入：${output.write.source_ref}；${target(output, query)} 的原逻辑字节 ${output.write_byte_position}；原记录 ${gameplayAccessValueText(output.write)}。其八个输出位分别保留数学函数，不以样本值代替函数。`,
    );
    for (const [bit, reasons] of output.bit_reasons.entries())
      if (reasons.length > 0) {
        query.allocation?.reserve(
          128 + reasons.length * 64,
          "write-output-bit-reasons",
        );
        const names = reasons.map(gameplaySensitivityReasonText);
        lines.push(
          text`该历史字节输出位 ${bit} 的未知依据：${gameplayJoin(query.allocation, "write-output-bit-reason-text", names, "；")}。`,
        );
      }
  }
  for (const supplier of analysis.suppliers)
    lines.push(
      text`原供值证明：写入 ${supplier.write.source_ref} → 实际读取 ${supplier.flow.read_ref}（${gameplayMemoryFlowQualificationText(supplier.flow.qualification)}）；不借未来读取或当前RAM补源。`,
    );
  for (const assumption of analysis.functions.assumptions)
    lines.push(
      text`冻结原式参数：${assumption.operation.operator}[${assumption.operation.width_bits}位]（原点 ${assumption.operation.point_id}）的 ${assumption.parameter}=${typeof assumption.value === "boolean" ? Number(assumption.value) : assumption.value}；每对形式赋值沿用此原参数。`,
    );
  if (analysis.bytes.length === 0)
    lines.push(
      "未保留输入关联；这不是实际按键无作用的结论，也不为缺席的输入制造数学不敏感掩码。",
    );
  for (const input of analysis.bytes)
    for (const line of inputLines(input, query)) lines.push(line);
  if (analysis.reasons.length > 0) {
    query.allocation?.reserve(
      128 + analysis.reasons.length * 64,
      "write-output-reasons",
    );
    lines.push(
      text`原写值边界：${gameplayJoin(query.allocation, "write-output-reason-text", analysis.reasons.map(gameplaySensitivityReasonText), "；")}。`,
    );
  }
  return lines;
}

/** Output-bit mathematics is distinct from predicate truth and never changes sampled write facts. */
export function gameplayWriteOutputLines(
  analyses: readonly GameplayWriteOutput[],
  original: Query,
): readonly string[] {
  if (analyses.length === 0) return [];
  const allocation = original.allocation ?? original.labels.allocation;
  allocation?.reserve(512 + analyses.length * 128, "write-output-narrative");
  const query = {
      allocation,
      labels:
        original.labels.allocation === allocation
          ? original.labels
          : { ...original.labels, allocation },
    },
    lines = [
      "状态写值分析",
      "以下只分析原指令内最终写入阶段的历史保存值函数，不代表当前RAM、执行保证或新的更新次数。每个独立实际读取是形式参数；原读取值与已知位记录不是字面常量。",
      "各输出位分别分析：任一输出位已证明可变即可证明保存值可变，只有所有输出位均已证明不变才判不敏感。每个被证明敏感的输入位只选一个输出位见证；不同算例各自独立，不能混成一次共同执行。未认证或没有结构关联的字节不纳入并集，不能据此推定完整字操作无影响。",
    ];
  for (const analysis of analyses) {
    if (analysis.context.labels !== original.labels)
      throw new TypeError("Write outputs require their original label context");
    for (const line of effectLines(analysis, query)) lines.push(line);
  }
  lines.push(
    "仅为保留方程中的形式赋值，未执行游戏或构造实际按键反事实；未知输出位不补完整数值，也不改原写入值、标志、条件、状态用途或候选胜负。",
    "状态写值分析结束。",
  );
  return lines;
}
