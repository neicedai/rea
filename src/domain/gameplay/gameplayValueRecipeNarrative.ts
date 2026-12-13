import type {
  GameplayValueRecipe,
  GameplayValueRecipeByte,
  GameplayValueRecipeNode,
} from "./gameplayValueRecipes.js";
import type { GameplayStoredComparisonQuery } from "./gameplayStoredComparisonBindings.js";

type Query = Pick<GameplayStoredComparisonQuery, "labels" | "allocation">;
import { variableLabel } from "./gameplayDraftLabels.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import {
  gameplayValueTupleText,
  gameplayValueOperationNames,
  gameplayValueUnaryNames,
} from "./gameplayValueNarrativeFormat.js";
import { gameplayAccessValueText } from "./gameplayStateChangeStatements.js";

type Graph = Pick<GameplayValueRecipe, "nodes">;
type Prefix = "式" | "来源";

function context(original: Query): Query {
  const allocation = original.allocation ?? original.labels.allocation;
  if (
    original.allocation === allocation &&
    original.labels.allocation === allocation
  )
    return original;
  allocation?.reserve(256, "draft-value-recipe-narrative-query");
  return {
    ...original,
    allocation,
    labels:
      original.labels.allocation === allocation
        ? original.labels
        : { ...original.labels, allocation },
  };
}
const unknownReasons = {
  "missing-or-unscoped": "来源缺失或超出范围",
  "original-unknown": "原来源未知",
  "invalid-byte": "原字节坐标未知",
  cyclic: "原来源含循环",
};

function name(position: number, query: Query, prefix: Prefix) {
  return gameplayText(
    query.allocation,
    "draft-stored-recipe-name",
  )`${prefix}${position + 1}`;
}

function byteText(
  byte: GameplayValueRecipeByte,
  recipe: Graph,
  query: Query,
  prefix: Prefix,
) {
  const node = recipe.nodes[byte.node];
  if (node === undefined)
    throw new TypeError("Stored recipe reference has no definition");
  const ref = name(byte.node, query, prefix);
  return node.width_bits === 16
    ? gameplayText(
        query.allocation,
        "draft-stored-recipe-byte",
      )`${byte.byte_position === 0 ? "低字节" : "高字节"}(${ref})`
    : ref;
}

export function gameplayValueRecipeTupleText(
  bytes: readonly GameplayValueRecipeByte[],
  recipe: Graph,
  original: Query,
  prefix: Prefix,
) {
  const query = context(original);
  query.allocation?.reserve(
    128 + bytes.length * 64,
    "draft-stored-recipe-tuple",
  );
  const values = bytes.map((byte) => byteText(byte, recipe, query, prefix));
  if (values.length === 0) return "无保留字节";
  if (values.length === 1) return values[0]!;
  return values.length === 2
    ? gameplayText(
        query.allocation,
        "draft-stored-recipe-tuple",
      )`pack16(低：${values[0]}，高：${values[1]})`
    : gameplayText(
        query.allocation,
        "draft-stored-recipe-tuple",
      )`原字节序列（${gameplayJoin(query.allocation, "draft-value-recipe-sequence", values, "、")}）`;
}

function storedText(
  node: Extract<GameplayValueRecipeNode, { kind: "stored" }>,
  query: Query,
) {
  query.allocation?.reserve(
    128 + node.bindings.length * 128,
    "draft-stored-recipe-atoms",
  );
  const seen = new Set<string>(),
    labels: string[] = [];
  for (const { write, packet } of node.bindings) {
    if (seen.has(write.source_ref)) continue;
    seen.add(write.source_ref);
    labels.push(
      gameplayText(
        query.allocation,
        "draft-stored-recipe-atom",
      )`${variableLabel(query.labels, write.space, write.address, write.point_id).text} 的原写入字节 ${packet.write_byte_position}`,
    );
  }
  return gameplayText(
    query.allocation,
    "draft-stored-recipe-stored",
  )`历史原已存字节（${gameplayJoin(query.allocation, "draft-stored-recipe-aliases", labels, "；")}）`;
}

function readExpression(
  node: Extract<GameplayValueRecipeNode, { kind: "read" }>,
  query: Query,
) {
  const read = node.access;
  if (
    read?.address !== null &&
    read !== undefined &&
    (read.space === "nes-ram" || read.space === "snes-wram")
  )
    return gameplayText(
      query.allocation,
      "draft-stored-recipe-read",
    )`原读取 ${variableLabel(query.labels, read.space, read.address, read.point_id).text} 的字节`;
  return gameplayText(
    query.allocation,
    "draft-stored-recipe-read",
  )`原读取字节（${node.source.read_ref}；数值未替换为常量）`;
}

function operationExpression(
  node: Extract<GameplayValueRecipeNode, { kind: "operation" }>,
  recipe: Graph,
  query: Query,
  prefix: Prefix,
) {
  const source = node.source,
    text = gameplayText(query.allocation, "draft-stored-recipe-operation");
  if (source.kind === "unary") {
    const input = gameplayValueRecipeTupleText(
        node.inputs,
        recipe,
        query,
        prefix,
      ),
      carry =
        source.operator === "ROL" || source.operator === "ROR"
          ? text`，进位输入 C=${source.carry_in === null ? "未知" : Number(source.carry_in)}`
          : "";
    return text`${source.operator}[${source.width_bits} 位，${source.model}，按原位宽保留结果${carry}](${input})`;
  }
  const left = gameplayValueRecipeTupleText(node.left, recipe, query, prefix),
    right = gameplayValueRecipeTupleText(node.right, recipe, query, prefix);
  if (source.kind === "logical") {
    const operator = { AND: "&", ORA: "|", EOR: "^" }[source.operator];
    return text`${source.operator}[${source.width_bits} 位](${left} ${operator} ${right})`;
  }
  const carry = source.carry_in === null ? "未知" : Number(source.carry_in),
    decimal =
      source.decimal_mode === null
        ? "未知"
        : source.decimal_mode
          ? "开启"
          : "关闭",
    mode =
      source.model === "nes-2a03"
        ? "NES 2A03 按二进制执行，D 不启用十进制"
        : "SFC 65C816 按原 D 模式执行",
    borrow = source.operator === "SBC" ? "，借位约定为 1−C" : "";
  return text`${source.operator}[${source.width_bits} 位，${source.model}，C=${carry}${borrow}，D=${decimal}；${mode}](${left}，${right})`;
}

function readText(
  node: Extract<GameplayValueRecipeNode, { kind: "read" }>,
  query: Query,
  prefix: Prefix,
) {
  const expression = readExpression(node, query);
  if (prefix === "式") return expression;
  query.allocation?.reserve(256, "draft-value-recipe-original-read");
  const value =
    node.access === undefined ? "未保留" : gameplayAccessValueText(node.access);
  return gameplayText(
    query.allocation,
    "draft-value-recipe-original-read",
  )`${expression}；原读取值 ${value}（仍是读取身份，不替换为字面常量）`;
}

function operationText(
  node: Extract<GameplayValueRecipeNode, { kind: "operation" }>,
  recipe: Graph,
  query: Query,
  prefix: Prefix,
) {
  const expression = operationExpression(node, recipe, query, prefix);
  if (prefix === "式") return expression;
  query.allocation?.reserve(384, "draft-value-recipe-original-operation");
  const { source } = node,
    text = gameplayText(
      query.allocation,
      "draft-value-recipe-original-operation",
    ),
    action =
      source.kind === "unary"
        ? gameplayValueUnaryNames[source.operator]
        : gameplayValueOperationNames[source.operator],
    operand =
      source.kind === "unary"
        ? ""
        : text`，原操作数 ${gameplayValueTupleText(source.operand, query.labels)}`;
  return text`${action}（${source.operator}）：${expression}；原寄存器输入 ${gameplayValueTupleText(source.before, query.labels)}${operand}，原结果 ${gameplayValueTupleText(source.result, query.labels)}（原来源记录，不表示保存目标的旧值）`;
}

function unknownText(
  node: Extract<GameplayValueRecipeNode, { kind: "unknown" }>,
  query: Query,
  prefix: Prefix,
) {
  const text = gameplayText(query.allocation, "draft-stored-recipe-unknown"),
    expression = text`未知 ${node.width_bits} 位来源（${unknownReasons[node.reason]}）`;
  if (
    prefix === "式" ||
    node.reason !== "original-unknown" ||
    node.source?.kind !== "unknown"
  )
    return expression;
  query.allocation?.reserve(256, "draft-value-recipe-original-unknown");
  return gameplayText(
    query.allocation,
    "draft-value-recipe-original-unknown",
  )`${expression}；原值记录 ${gameplayAccessValueText(node.source.value)}（来源身份仍未知）`;
}

function nodeText(
  node: GameplayValueRecipeNode,
  recipe: Graph,
  query: Query,
  prefix: Prefix,
) {
  switch (node.kind) {
    case "stored":
      return storedText(node, query);
    case "constant":
      return gameplayText(
        query.allocation,
        "draft-stored-recipe-constant",
      )`原字面常量 ${node.value}`;
    case "unknown":
      return unknownText(node, query, prefix);
    case "read":
      return readText(node, query, prefix);
    case "transport":
      return gameplayText(
        query.allocation,
        "draft-stored-recipe-transport",
      )`原字节传递(${byteText(node.input, recipe, query, prefix)})`;
    case "operation":
      return operationText(node, recipe, query, prefix);
  }
}

/** Format each original flat definition once; callers retain the graph's typed outputs. */
export function gameplayValueRecipeDefinitions(
  graph: Graph,
  original: Query,
  prefix: Prefix,
): string[] {
  const query = context(original);
  query.allocation?.reserve(
    256 + graph.nodes.length * 128,
    "draft-stored-recipe-definitions",
  );
  return graph.nodes.map(
    (node, index) =>
      gameplayText(
        query.allocation,
        "draft-stored-recipe-definition",
      )`${name(index, query, prefix)} := ${nodeText(node, graph, query, prefix)}`,
  );
}
