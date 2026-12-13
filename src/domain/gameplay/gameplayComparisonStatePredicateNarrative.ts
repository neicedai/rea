import type { GameplayPlayGuideOwnerQuery } from "./gameplayPlayGuideTypes.js";
import {
  gameplayComparisonStatePredicate,
  type GameplayComparisonStatePredicateByte,
  type GameplayComparisonStatePredicateOperand,
} from "./gameplayComparisonStatePredicate.js";
import { gameplayConditionText } from "./gameplayConditionText.js";
import { gameplayText } from "./gameplayAllocationCollections.js";
import { variableLabel } from "./gameplayDraftLabels.js";
import type { Labels } from "./gameplayDraftLabels.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

type Query = GameplayPlayGuideOwnerQuery;
type Byte = GameplayComparisonStatePredicateByte;
type Operand = GameplayComparisonStatePredicateOperand;
type OperandQuery = {
  labels: Labels;
  allocation: GameplayAllocation | undefined;
};

function ramLabel(byte: Extract<Byte, { kind: "ram" }>, query: OperandQuery) {
  const read = byte.read;
  return variableLabel(query.labels, read.space, read.address, read.point_id)
    .text;
}

function byteText(byte: Byte, query: OperandQuery): string {
  return byte.kind === "ram"
    ? gameplayText(
        query.allocation,
        "draft-comparison-state-operand",
      )`原读取 ${ramLabel(byte, query)}`
    : gameplayText(
        query.allocation,
        "draft-comparison-state-operand",
      )`常量 ${byte.value}`;
}

/** Format a typed original operand without rediscovering its value or byte identity. */
export function gameplayComparisonStateOperandText(
  operand: Operand,
  labels: Labels,
  allocation?: GameplayAllocation,
): string {
  const policy = allocation ?? labels.allocation;
  policy?.reserve(256, "draft-comparison-state-operand-query");
  const query: OperandQuery = {
    allocation: policy,
    labels:
      labels.allocation === policy ? labels : { ...labels, allocation: policy },
  };
  const text = gameplayText(query.allocation, "draft-comparison-state-operand");
  switch (operand.kind) {
    case "ram-byte":
      return text`原读取 ${ramLabel(operand.byte, query)} 的值`;
    case "ram-word":
      return text`同次 RAM 读取值（低字节 ${ramLabel(operand.bytes[0], query)}，高字节 ${ramLabel(operand.bytes[1], query)}）`;
    case "byte-tuple":
      return text`低高字节组合值（低字节 ${byteText(operand.bytes[0], query)}，高字节 ${byteText(operand.bytes[1], query)}）`;
    case "constant":
      return text`${operand.value}`;
    case "original":
      return operand.role === "lhs" ? "该比较的原左侧值" : "该比较的原右侧值";
  }
}

/** Display the producer's typed operand identities; never re-walk a value recipe. */
export function gameplayComparisonStatePredicateNarrative(original: Query): {
  text: string;
  source_refs: readonly string[];
} | null {
  const allocation = original.allocation ?? original.labels.allocation;
  let query = original;
  if (
    original.allocation !== allocation ||
    original.labels.allocation !== allocation
  ) {
    allocation?.reserve(256, "draft-comparison-state-query");
    query = {
      ...original,
      allocation,
      labels:
        original.labels.allocation === allocation
          ? original.labels
          : { ...original.labels, allocation },
    };
  }
  const projection = gameplayComparisonStatePredicate(query);
  if (projection === null) return null;
  query.allocation?.reserve(256, "draft-comparison-state-narrative");
  const condition = gameplayConditionText(projection.rule.condition, {
    left: gameplayComparisonStateOperandText(
      projection.lhs,
      query.labels,
      query.allocation,
    ),
    right: gameplayComparisonStateOperandText(
      projection.rhs,
      query.labels,
      query.allocation,
    ),
    allocation: query.allocation,
  });
  return {
    text: gameplayText(
      query.allocation,
      "draft-comparison-state-narrative-text",
    )`变量条件：${condition}时，沿此原分支出口继续；变量用途与结果含义待验证。`,
    source_refs: projection.source_refs,
  };
}
