import type { GameplayStateUpdateRelation } from "./gameplayStateUpdateRelations.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { variableLabel, type Labels } from "./gameplayDraftLabels.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import { gameplaySensitivityReasonText } from "./gameplaySensitivityReasonNarrative.js";

type Query = { labels: Labels; allocation?: GameplayAllocation | undefined };
const hex = (value: number, width: 8 | 16) =>
  `$${value
    .toString(16)
    .toUpperCase()
    .padStart(width / 4, "0")}`;

function relationLines(relation: GameplayStateUpdateRelation, query: Query) {
  const allocation = query.allocation,
    text = gameplayText(allocation, "state-update-relation-text"),
    lines: string[] = [];
  allocation?.reserve(
    1024 +
      (relation.outputs.length +
        relation.assumptions.length +
        relation.reasons.length) *
        256,
    "state-update-relation-lines",
  );
  lines.push(
    text`原目标更新函数：${relation.width_bits} 位；仅限以下同一次原写入与目标前值证明。`,
  );
  for (const output of relation.outputs) {
    const { write, read } = output;
    allocation?.reserve(
      256 + write.point_id.length * 4,
      "state-update-relation-label-key",
    );
    const label =
      write.address === null
        ? "地址未知的原RAM字节"
        : variableLabel(
            query.labels,
            write.space,
            write.address,
            write.point_id,
          ).text;
    lines.push(
      text`目标对应：${label}；原写入 ${write.source_ref}、逻辑字节 ${output.slot}；目标前值由原读取 ${read.source_ref} 保持至该写入（${output.before.proof.kind === "store-read" ? "独立保存前证书" : "原读改写读取"}）。`,
    );
  }
  lines.push(
    relation.domain === "independent-original-reads"
      ? "数学来源域：目标前值来自独立原读取参数；样本值与已知位不冻结为常量。结论遍历本原公式的形式参数，不证明这些状态在游戏中均可到达。"
      : relation.domain === "derived-original-source"
        ? "数学来源域：目标前值沿原供值继续求值；以下关系只在该原来源公式域成立，不能推广为任意旧值的更新规律。"
        : "数学来源域：原来源尚不完整；保留目标前值证明，不补成独立参数或已知常量。",
  );
  if (relation.identity)
    lines.push("认证关系：本原公式域中，保存结果恒等于目标前值。");
  if (relation.constant !== null)
    lines.push(
      text`认证关系：本原公式域中，保存结果恒为 ${hex(relation.constant, relation.width_bits)}。`,
    );
  if (relation.modular_delta !== null && relation.modular_delta !== 0)
    lines.push(
      text`认证关系：本原公式域中，保存结果 = (目标前值 + ${hex(relation.modular_delta, relation.width_bits)}) mod ${2 ** relation.width_bits}。这是固定模差，不据此命名计数器或推定实际执行次数。`,
    );
  const bits = relation.bits;
  lines.push(
    text`逐位认证：保持原位 ${hex(bits.preserved_mask, relation.width_bits)}；恒为 0 ${hex(bits.forced_zero_mask, relation.width_bits)}；恒为 1 ${hex(bits.forced_one_mask, relation.width_bits)}；相对原位反相 ${hex(bits.toggled_mask, relation.width_bits)}；未归类 ${hex(bits.unclassified_mask, relation.width_bits)}；来源未知 ${hex(bits.unknown_mask, relation.width_bits)}。各项是本原公式域内的关系，未归类不等于未知或无作用。`,
  );
  for (const assumption of relation.assumptions)
    lines.push(
      text`冻结原式参数：${assumption.operation.operator}[${assumption.operation.width_bits}位]（原点 ${assumption.operation.point_id}）的 ${assumption.parameter}=${typeof assumption.value === "boolean" ? Number(assumption.value) : assumption.value}；不合并不同原参数或路径。`,
    );
  if (relation.reasons.length > 0)
    lines.push(
      text`更新关系边界：${gameplayJoin(
        allocation,
        "state-update-relation-reasons",
        relation.reasons.map((reason) =>
          reason === "unknown-carry"
            ? "原进位参数仍未知；仅保留上述已认证关系"
            : reason === "unknown-decimal-mode"
              ? "原十进制模式仍未知；仅保留上述已认证关系"
              : reason === "incomplete-target-word"
                ? "目标字的前值或来源字节不完整，仅保留已认证的原字节关系"
                : gameplaySensitivityReasonText(reason),
        ),
        "；",
      )}。`,
    );
  return lines;
}

/** Explain one original event's qualified before/output functions without naming game roles. */
export function gameplayStateUpdateRelationLines(
  relations: readonly GameplayStateUpdateRelation[],
  original: Query,
): readonly string[] {
  if (relations.length === 0) return [];
  for (const relation of relations)
    if (relation.context.labels !== original.labels)
      throw new TypeError(
        "State update relations belong to a different original label context",
      );
  const allocation = original.allocation ?? original.labels.allocation,
    query = {
      allocation,
      labels:
        original.labels.allocation === allocation
          ? original.labels
          : { ...original.labels, allocation },
    };
  allocation?.reserve(512 + relations.length * 128, "state-update-relations");
  const lines = ["本次目标前值更新关系"];
  for (const relation of relations)
    for (const line of relationLines(relation, query)) lines.push(line);
  lines.push(
    "条件与候选结果继续沿本事件的原关联阅读；更新函数本身不证明条件会被触发，按键作用、状态用途和胜负解释仍待验证。",
    "本次目标前值更新关系结束。",
  );
  return lines;
}
