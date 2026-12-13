import type { GameplayEffect, GameplayAccess } from "./cartridgeGameplay.js";
import type { GameplayComparisonMemorySource } from "./gameplayComparisonMemorySource.js";
import type { GameplayPlayGuideOwnerQuery } from "./gameplayPlayGuideTypes.js";
import type { GameplayValueComparison } from "./gameplayValueProvenance.js";
import {
  gameplayComparisonMemoryBindings,
  type GameplayComparisonMemoryBinding,
} from "./gameplayComparisonMemoryBindings.js";
import { gameplayText } from "./gameplayAllocationCollections.js";
import { gameplayMemoryFlowQualificationText } from "./gameplayMemoryFlow.js";
import { variableLabel } from "./gameplayDraftLabels.js";

type Query = GameplayPlayGuideOwnerQuery;
export type GameplayComparisonMemorySourceNarrative = {
  text: string;
  source_refs: readonly string[];
};

function cell(access: GameplayAccess, query: Query) {
  if (
    access.address === null ||
    (access.space !== "nes-ram" && access.space !== "snes-wram")
  )
    throw new TypeError(
      "Comparison source label requires its admitted actual RAM access",
    );
  return variableLabel(
    query.labels,
    access.space,
    access.address,
    access.point_id,
  ).text;
}

function narrative(
  packet: GameplayComparisonMemorySource,
  comparison: GameplayValueComparison,
  accesses: Pick<GameplayComparisonMemoryBinding, "read" | "write">,
  query: Query,
): GameplayComparisonMemorySourceNarrative {
  const text = gameplayText(query.allocation, "draft-comparison-source-text"),
    source =
      packet.write_byte_position === null
        ? "字节位置未知的写入"
        : text`写入字节 ${packet.write_byte_position}`,
    role = packet.role === "lhs" ? "左侧" : "右侧",
    valueQualification =
      packet.qualification === "conditional-trace-register-value"
        ? "条件化追踪的数值来源"
        : "局部发现的数值来源";
  query.allocation?.reserve(128, "draft-comparison-source-narrative");
  return {
    text: text`比较输入来源：${cell(accesses.write, query)} 的${source}，经 ${cell(accesses.read, query)} 的原实际读取（${packet.read_point_id}），进入原 ${comparison.width_bits} 位 ${comparison.operator}（${comparison.point_id}）${role}输入字节 ${packet.operand_byte_position} 的数值来源路径（${valueQualification}；实际写读限于${gameplayMemoryFlowQualificationText(packet.memory_qualification)}）。这是结构性消费，不证明改写就会改变判断。`,
    source_refs: packet.source_refs,
  };
}

/** Consume the shared scoped binding without rebuilding numeric or address dependencies. */
export function gameplayComparisonMemorySourceNarratives(
  effect: GameplayEffect,
  original: Query,
): readonly GameplayComparisonMemorySourceNarrative[] | null {
  const allocation = original.allocation ?? original.labels.allocation;
  let query = original;
  if (
    original.allocation !== allocation ||
    original.labels.allocation !== allocation
  ) {
    allocation?.reserve(256, "draft-comparison-source-query");
    query = {
      ...original,
      allocation,
      labels:
        original.labels.allocation === allocation
          ? original.labels
          : { ...original.labels, allocation },
    };
  }
  const bindings = gameplayComparisonMemoryBindings(effect, query);
  if (bindings === null) return null;
  allocation?.reserve(
    128 + bindings.length * 128,
    "draft-comparison-source-renderings",
  );
  return bindings.map((binding) =>
    narrative(binding.packet, binding.comparison, binding, query),
  );
}
