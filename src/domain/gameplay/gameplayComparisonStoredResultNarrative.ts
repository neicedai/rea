import type { GameplayPlayGuideOwnerQuery } from "./gameplayPlayGuideTypes.js";
import {
  gameplayStoredComparisonContext,
  gameplayScopedStoredComparisonBindings,
  type GameplayStoredComparisonBinding,
  type GameplayStoredComparisonQuery as Query,
} from "./gameplayStoredComparisonBindings.js";
import { gameplayComparisonStoredDependencyNarrative } from "./gameplayComparisonStoredDependencyNarrative.js";
import { gameplayStoredComparisonConditionNarratives } from "./gameplayStoredComparisonConditionNarrative.js";
import { gameplayConditionText } from "./gameplayConditionText.js";
import { gameplayAccessValueText } from "./gameplayStateChangeStatements.js";
import { variableLabel } from "./gameplayDraftLabels.js";
import { gameplayText } from "./gameplayAllocationCollections.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayStoredGateConditionNarrative } from "./gameplayStoredGateConditionNarrative.js";
import type { GameplayStoredGateOwners } from "./gameplayStoredGateOwners.js";
import type { GameplayStoredComparisonRecipe } from "./gameplayStoredComparisonRecipes.js";
import type { GameplayStoredConditionSensitivity } from "./gameplayStoredConditionSensitivity.js";

export type GameplayStoredComparisonNarrative = {
  text: string;
  source_refs: readonly string[];
  recipe?: GameplayStoredComparisonRecipe;
  sensitivity?: GameplayStoredConditionSensitivity;
};

function narrative(
  binding: Extract<GameplayStoredComparisonBinding, { kind: "identity" }>,
  query: Query,
) {
  const { packet, effect, write, rule, comparison } = binding,
    label = variableLabel(
      query.labels,
      write.space,
      write.address,
      write.point_id,
    ),
    role = packet.role === "lhs" ? "左侧" : "右侧",
    qualification =
      packet.qualification === "conditional-trace-register-value"
        ? "条件化追踪的数值身份"
        : "局部发现的数值身份",
    order =
      packet.order_qualification === "conditional-trace-path-order"
        ? "条件化追踪的原顺序"
        : "局部发现的原顺序";
  return {
    text: gameplayText(
      query.allocation,
      "draft-stored-result-text",
    )`已存结果比较：原写入 ${effect.point.id} 将 ${gameplayAccessValueText(write)} 保存到 ${label.text}（写入字节 ${packet.write_byte_position}）；同一原寄存器结果字节进入 ${comparison.operator} 的${role}输入字节 ${packet.operand_byte_position}。本出口条件：${gameplayConditionText(rule.condition)}（${qualification}；${order}；非 RAM 重载，目标原前值未知）。`,
    source_refs: gameplayReferences(
      query.allocation,
      "draft-stored-result-narrative-proof",
      packet.source_refs,
      binding.condition.source_refs,
      [rule.edge_ref],
      rule.condition.producer_refs,
      rule.condition.predicate_refs,
    ),
  };
}

/** A condition-card association, independently qualified from its original state-change members. */
export function gameplayComparisonStoredResultNarratives(
  original: GameplayPlayGuideOwnerQuery,
  gates?: GameplayStoredGateOwners,
): readonly GameplayStoredComparisonNarrative[] {
  if (original.owner.relation !== "condition") return [];
  const query = gameplayStoredComparisonContext(original),
    allocation = query.allocation;
  const rule = query.index.rules.get(original.owner.condition_ref);
  if (rule === undefined) return [];
  const bindings = gameplayScopedStoredComparisonBindings(rule, query);
  allocation?.reserve(
    128 + bindings.length * 128,
    "draft-stored-result-narratives",
  );
  const originalRows = bindings.map((binding) =>
    binding.kind === "identity"
      ? narrative(binding, query)
      : gameplayComparisonStoredDependencyNarrative(binding, query),
  );
  const conditions = gameplayStoredComparisonConditionNarratives(
    bindings,
    query,
  );
  allocation?.reserve(
    128 +
      (originalRows.length +
        conditions.length * (gates === undefined ? 1 : 2)) *
        64,
    "draft-stored-result-all-narratives",
  );
  if (gates === undefined) return [...originalRows, ...conditions];
  const rows = [...originalRows];
  for (const condition of conditions) {
    rows.push(condition);
    const gate = gameplayStoredGateConditionNarrative(
      condition.recipe.binding.effect,
      original,
      gates,
    );
    if (gate !== null) rows.push(gate);
  }
  return rows;
}
