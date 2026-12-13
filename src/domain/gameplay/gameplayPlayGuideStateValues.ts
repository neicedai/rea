import type { GameplayAccess, GameplayEffect } from "./cartridgeGameplay.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import { variableLabel } from "./gameplayDraftLabels.js";
import type { GameplayPlayGuideOwnerQuery } from "./gameplayPlayGuideTypes.js";
import {
  gameplayAccessValueText,
  gameplayStateChangeOperationNames,
} from "./gameplayStateChangeStatements.js";
import { gameplayValueTupleText } from "./gameplayValueNarrativeFormat.js";
import type {
  GameplayValueComparison,
  GameplayValueNode,
} from "./gameplayValueProvenance.js";
import { gameplayRegisterResultText } from "./gameplayRegisterResultNarrative.js";
import { gameplayValueId } from "./gameplayValueProvenanceGraph.js";
import {
  gameplayAddressSelectionInScope,
  gameplayAddressSelectionText,
  gameplayAddressSelectionMeanings,
} from "./gameplayAddressSelectionNarrative.js";

type Query = GameplayPlayGuideOwnerQuery;
const flag = (value: boolean | null) =>
  value === null ? "未知" : Number(value);
const width = (bits: 8 | 16 | null) =>
  bits === null ? "字宽未知" : `${bits} 位`;

function cell(access: GameplayAccess, query: Query): string {
  if (
    access.address !== null &&
    (access.space === "nes-ram" || access.space === "snes-wram")
  )
    return variableLabel(
      query.labels,
      access.space,
      access.address,
      access.point_id,
    ).text;
  return gameplayText(
    query.allocation,
    "draft-play-guide-read-address",
  )`实际读取 ${access.source_ref}`;
}

type WriteFact = GameplayEffect["write_facts"][number];

function actualOperand(effect: GameplayEffect, fact: WriteFact, query: Query) {
  if (fact.phase !== "rmw-result") return undefined;
  const operand = effect.operand_reads?.find(
    (read) => read.byte_position === fact.byte_position,
  );
  if (operand === undefined) return undefined;
  const read = query.index.accesses.get(operand.read_ref);
  return read?.kind === "read" &&
    read.source_ref === operand.read_ref &&
    read.point_id === effect.point.id &&
    query.scope.has(read.point_id) &&
    read.purpose === "data"
    ? read
    : undefined;
}

function writeText(
  effect: GameplayEffect,
  fact: WriteFact,
  write: GameplayAccess,
  query: Query,
) {
  const text = gameplayText(query.allocation, "draft-play-guide-effect"),
    position =
      effect.width_bits !== 16
        ? ""
        : fact.byte_position === 0
          ? "低字节"
          : fact.byte_position === 1
            ? "高字节"
            : "字节位置未知",
    target = text`${cell(write, query)}${position}`,
    phase =
      fact.phase === "store"
        ? "存储写入"
        : fact.phase === "rmw-result"
          ? "操作结果写入"
          : "物理写入阶段未知",
    qualifier =
      fact.certainty === "definite"
        ? "写入"
        : fact.certainty === "possible"
          ? "可能写入"
          : "写入是否发生未知",
    actual = actualOperand(effect, fact, query);
  if (
    fact.certainty === "definite" &&
    actual !== undefined &&
    actual.space === write.space &&
    actual.address !== null &&
    actual.address === write.address
  )
    return text`${target} ${gameplayAccessValueText(actual)} → ${gameplayAccessValueText(write)}（${phase}）`;
  const operand =
    fact.phase !== "rmw-result"
      ? ""
      : actual === undefined
        ? "；实际操作数未保留"
        : text`；实际操作数 ${cell(actual, query)} ${gameplayAccessValueText(actual)}`;
  return text`${target} ${qualifier} ${gameplayAccessValueText(write)}（${phase}${operand}）`;
}

export function gameplayPlayGuideEffectText(
  effect: GameplayEffect,
  query: Query,
): string | undefined {
  query.allocation?.reserve(
    256 + (effect.write_facts.length + effect.writes.length) * 256,
    "draft-play-guide-effect-writes",
  );
  const writes = new Map(
      effect.writes.map((write) => [write.source_ref, write]),
    ),
    lines: string[] = [];
  for (const fact of effect.write_facts) {
    if (fact.phase === "rmw-dummy") continue;
    const write = writes.get(fact.write_ref);
    if (
      write === undefined ||
      write.kind !== "write" ||
      write.point_id !== effect.point.id ||
      !query.scope.has(write.point_id) ||
      write.purpose !== "data" ||
      (write.space !== "nes-ram" && write.space !== "snes-wram")
    )
      continue;
    lines.push(writeText(effect, fact, write, query));
  }
  return lines.length === 0
    ? undefined
    : gameplayText(
        query.allocation,
        "draft-play-guide-effect",
      )`${width(effect.width_bits)}${gameplayStateChangeOperationNames[effect.operation]}：${gameplayJoin(query.allocation, "draft-play-guide-write-list", lines, "；")}${effectFlags(effect, query)}`;
}

function effectFlags(effect: GameplayEffect, query: Query) {
  const flags = effect.flags_after;
  if (flags === undefined) return "";
  const text = gameplayText(query.allocation, "draft-play-guide-effect-flags"),
    carry = "c" in flags ? text`C=${flag(flags.c.value)}，` : "";
  return text`；原生输出标志 ${carry}Z=${flag(flags.z.value)}，N=${flag(flags.n.value)}`;
}

function valueText(node: GameplayValueNode, query: Query): string {
  const text = gameplayText(query.allocation, "draft-play-guide-value"),
    tuple = (facts: Parameters<typeof gameplayValueTupleText>[0]) =>
      gameplayValueTupleText(facts, query.labels);
  if (node.kind === "arithmetic")
    return text`${width(node.width_bits)} ${node.operator}：原值 ${tuple(node.before)}，操作数 ${tuple(node.operand)}，源记录结果 ${tuple(node.result)}；C=${flag(node.carry_in)}，D=${flag(node.decimal_mode)}（${node.model === "nes-2a03" ? "NES 2A03，按二进制执行，D 不启用十进制运算" : "SFC 65C816，按源 D 模式执行"}）`;
  if (node.kind === "logical")
    return text`${width(node.width_bits)} ${node.operator}：原值 ${tuple(node.before)}，操作数 ${tuple(node.operand)}，源记录结果 ${tuple(node.result)}${nativeFlags(node, query)}`;
  if (node.kind === "unary")
    return text`${width(node.width_bits)}寄存器 ${node.register.toUpperCase()} ${node.operator}：原值 ${tuple(node.before)}，源记录结果 ${tuple(node.result)}${node.operator === "ROL" || node.operator === "ROR" ? text`；输入 C=${flag(node.carry_in)}` : "；不读取进位"}${nativeFlags(node, query)}`;
  if (node.kind === "read") {
    const read = query.index.accesses.get(node.read_ref);
    return read?.kind === "read" &&
      read.source_ref === node.read_ref &&
      read.point_id === node.point_id &&
      query.scope.has(read.point_id) &&
      read.purpose === "data"
      ? text`实际读取 ${cell(read, query)}：${gameplayAccessValueText(read)}`
      : "实际读取来源未保留";
  }
  if (node.kind === "unknown")
    return text`更早值来源未知；原始值 ${gameplayAccessValueText(node.value)}`;
  if (node.kind === "constant")
    return text`原始常量 ${gameplayAccessValueText({ value: node.value, bits: null })}`;
  return "寄存器值传递；本项不展开更早来源";
}

function nativeFlags(
  node: Extract<GameplayValueNode, { kind: "logical" | "unary" }>,
  query: Query,
) {
  const flags = node.flags_after;
  if (flags === undefined) return "";
  const text = gameplayText(query.allocation, "draft-play-guide-value-flags"),
    carry = "c" in flags ? text`C=${flag(flags.c.value)}，` : "";
  return text`；原生产生标志 ${carry}Z=${flag(flags.z.value)}，N=${flag(flags.n.value)}`;
}

function comparisonText(comparison: GameplayValueComparison, query: Query) {
  return gameplayText(
    query.allocation,
    "draft-play-guide-comparison",
  )`${width(comparison.width_bits)}寄存器 ${comparison.register.toUpperCase()} ${comparison.operator}：原值 ${gameplayValueTupleText(comparison.before, query.labels)}，比较操作数 ${gameplayValueTupleText(comparison.operand, query.labels)}；仅产生 C/Z/N 标志，不写回寄存器或 RAM`;
}

/** Format only an admitted owner's exact events, without walking or solving dependencies. */
export function gameplayPlayGuideStateValues(original: Query): {
  states: string[];
  values: string[];
} {
  let references = 0;
  for (const part of original.owner.state_changes)
    references += part.mechanic_node_ids.length;
  const allocation = original.allocation ?? original.labels.allocation;
  allocation?.reserve(1024 + references * 256, "draft-play-guide-owned-facts");
  const query = {
      ...original,
      allocation,
      labels: { ...original.labels, allocation },
    },
    states: string[] = [],
    values: string[] = [],
    effects = new Set<string>(),
    nodes = new Set<string>();
  for (const part of query.owner.state_changes)
    for (const id of part.mechanic_node_ids) {
      const effect = query.index.effects.get(id);
      if (
        effect !== undefined &&
        query.scope.has(effect.point.id) &&
        !effects.has(effect.point.id)
      ) {
        effects.add(effect.point.id);
        const line = gameplayPlayGuideEffectText(effect, query);
        if (line !== undefined) states.push(line);
      }
      if (nodes.has(id)) continue;
      const value = query.index.values.get(id);
      if (value !== undefined && query.scope.has(value.point_id)) {
        nodes.add(id);
        values.push(valueText(value, query));
      }
      const comparison = query.index.comparisons.get(id);
      if (comparison !== undefined && query.scope.has(comparison.point_id)) {
        nodes.add(id);
        values.push(comparisonText(comparison, query));
      }
      const result = query.index.register_results.get(id);
      if (result !== undefined && query.scope.has(result.point_id)) {
        nodes.add(id);
        values.push(gameplayRegisterResultText(result, query.labels));
      }
      const selection = query.index.address_selections.get(id);
      if (selection !== undefined) {
        const context = {
          labels: query.labels,
          accesses: query.index.accesses,
          scope: query.scope,
          node: (source: string) =>
            query.index.values.get(gameplayValueId(source, allocation)),
        };
        if (gameplayAddressSelectionInScope(selection, context)) {
          nodes.add(id);
          values.push(gameplayAddressSelectionText(selection, context));
          query.allocation?.reserve(512, "draft-play-guide-pointer-meanings");
          values.push(
            ...gameplayAddressSelectionMeanings(selection, context).map(
              (meaning) => meaning.text,
            ),
          );
        }
      }
    }
  return { states, values };
}
