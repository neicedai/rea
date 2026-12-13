import type {
  GameplayStoredComparisonBinding,
  GameplayStoredComparisonQuery,
} from "./gameplayStoredComparisonBindings.js";
import { gameplayStoredComparisonContext } from "./gameplayStoredComparisonBindings.js";
import { gameplayValueId } from "./gameplayValueProvenanceGraph.js";
import { gameplayConditionText } from "./gameplayConditionText.js";
import { gameplayAccessValueText } from "./gameplayStateChangeStatements.js";
import { variableLabel } from "./gameplayDraftLabels.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import { gameplayReferences } from "./gameplayAllocation.js";

type Binding = Extract<GameplayStoredComparisonBinding, { kind: "dependency" }>;

function operationText(binding: Binding, query: GameplayStoredComparisonQuery) {
  const { packet } = binding;
  query.allocation?.reserve(
    128 + packet.transformation_path_indices.length * 128,
    "draft-stored-dependency-operations",
  );
  const result: string[] = [];
  for (const position of packet.transformation_path_indices) {
    const source = packet.operand_path[position]!,
      node = query.index.values.get(
        gameplayValueId(source.node_id, query.allocation),
      );
    if (
      node === undefined ||
      (node.kind !== "arithmetic" &&
        node.kind !== "logical" &&
        node.kind !== "unary")
    )
      throw new TypeError(
        "Stored dependency operation is absent from its scoped canonical binding",
      );
    result.push(
      gameplayText(
        query.allocation,
        "draft-stored-dependency-operation",
      )`${node.width_bits} 位 ${node.operator} 结果字节 ${source.byte_position}（回溯路径槽 ${position}）`,
    );
  }
  return gameplayJoin(
    query.allocation,
    "draft-stored-dependency-operation-list",
    result,
    " → ",
  );
}

/** Format the admitted recipe, without evaluating values, output influence or CPU operations. */
export function gameplayComparisonStoredDependencyNarrative(
  binding: Binding,
  original: GameplayStoredComparisonQuery,
): { text: string; source_refs: readonly string[] } {
  const query = gameplayStoredComparisonContext(original),
    { packet, effect, write, rule, comparison } = binding,
    label = variableLabel(
      query.labels,
      write.space,
      write.address,
      write.point_id,
    ),
    role = packet.role === "lhs" ? "左侧" : "右侧",
    qualification =
      packet.qualification === "conditional-trace-register-value"
        ? "条件化追踪的数值配方"
        : "局部发现的数值配方",
    order =
      packet.order_qualification === "conditional-trace-path-order"
        ? "条件化追踪的原顺序"
        : "局部发现的原顺序",
    operations = operationText(binding, query);
  return {
    text: gameplayText(
      query.allocation,
      "draft-stored-dependency-text",
    )`已存结果参与运算：原写入 ${effect.point.id} 将 ${gameplayAccessValueText(write)} 保存到 ${label.text}（写入字节 ${packet.write_byte_position}）；原寄存器结果字节经数值配方参与 ${comparison.operator} 的${role}输入字节 ${packet.operand_byte_position}。比较输入回溯运算：${operations}。本出口条件：${gameplayConditionText(rule.condition)}（${qualification}；${order}；仅结构性消费，不表示比较输入仍等于 RAM 写值，也不证明输出受输入影响，AND #0 的常量输出亦可消费输入；非 RAM 重载，目标原前值未知）。`,
    source_refs: gameplayReferences(
      query.allocation,
      "draft-stored-dependency-proof",
      packet.source_refs,
      binding.condition.source_refs,
      [rule.edge_ref],
      rule.condition.producer_refs,
      rule.condition.predicate_refs,
    ),
  };
}
