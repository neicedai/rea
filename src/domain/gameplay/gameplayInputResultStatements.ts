import { gameplayReferences } from "./gameplayAllocation.js";
import {
  gameplayReferenceValues,
  gameplayText,
} from "./gameplayAllocationCollections.js";
import type {
  CartridgeGameplayReport,
  GameplayAccess,
  GameplayInputResultLink,
  GameplayMemoryFlow,
} from "./cartridgeGameplay.js";
import type { GameplayStatement } from "./gameplayExplanation.js";
import {
  controlDescription,
  variableLabel,
  type Labels,
} from "./gameplayDraftLabels.js";
import {
  gameplayEffectId,
  gameplayInputId,
  gameplayMemoryReadId,
  gameplayMemoryWriteId,
  gameplayRuleId,
  gameplayVariableId,
} from "./gameplayMechanicGraph.js";
import { gameplayConditionFlowUses } from "./gameplayMemoryFlow.js";
import {
  gameplayInputUse,
  type GameplayInputConditionNarrative,
} from "./gameplayInputConditionNarrative.js";

const unique = <T>(values: readonly T[]) => [...new Set(values)];
const hex = (value: number) => `$${value.toString(16).toUpperCase()}`;
type Rule = CartridgeGameplayReport["conditional_rules"][number];

function statement(
  link: GameplayInputResultLink,
  accesses: ReadonlyMap<string, GameplayAccess>,
  labels: Labels,
): GameplayStatement {
  const write = accesses.get(link.write_ref),
    read = accesses.get(link.operand_read_ref);
  if (
    write?.kind !== "write" ||
    read?.kind !== "read" ||
    read.point_id !== link.write_point_id ||
    write.point_id !== link.write_point_id ||
    write.address === null ||
    (write.space !== "nes-ram" && write.space !== "snes-wram")
  )
    throw new TypeError(
      gameplayText(
        labels.allocation,
        "draft-input-result-error",
      )`Missing input-result write ${link.write_ref}`,
    );
  const control = controlDescription(
      { access_ref: link.input_ref, mask: link.mask },
      labels,
      "结果位关系掩码",
    ),
    target = variableLabel(labels, write.space, write.address, write.point_id),
    operand =
      read.address !== null &&
      (read.space === "nes-ram" || read.space === "snes-wram")
        ? variableLabel(labels, read.space, read.address, read.point_id)
        : { text: "原运算数据", annotations: [] as string[] },
    annotations = unique([
      ...control.annotations,
      ...target.annotations,
      ...operand.annotations,
    ]),
    copied = link.relation === "local-bit-copy";
  return {
    topic: "controls",
    text: gameplayText(
      labels.allocation,
      "draft-input-result-text",
    )`输入结果位关系：在源分析所保留的条件下，${control.text} 与 ${target.text} 本次结果写入中掩码 ${hex(link.mask)} 覆盖的同编号位${copied ? "相同" : "逐位取反"}（本次操作的逻辑${link.byte_position === 0 ? "低" : "高"}字节）。依据是本次实际读取的 ${operand.text} 中这些位已知为 ${copied ? "0" : "1"}。该局部位方程不单独证明不同按键会改变最终判断或游戏结果。`,
    basis:
      annotations.length === 0 ? "static-derivation" : "caller-interpretation",
    verification:
      annotations.length === 0 ? "machine-evidence" : "unverified-meaning",
    source_refs: gameplayReferences(
      labels.allocation,
      "draft-input-result",
      link.source_refs,
      control.source_refs,
    ),
    annotation_ids: annotations,
    mechanic_node_ids: [
      gameplayInputId(link.input_ref),
      gameplayEffectId(link.write_point_id),
      gameplayMemoryReadId(link.operand_read_ref),
      gameplayMemoryWriteId(link.write_ref),
      gameplayVariableId(write.space, write.address),
    ],
  };
}

/** A scoped local bit equation remains useful even without a later condition. */
export function gameplayInputResultStatements(
  links: readonly GameplayInputResultLink[],
  accesses: ReadonlyMap<string, GameplayAccess>,
  labels: Labels,
  scope: ReadonlySet<string>,
): GameplayStatement[] {
  return links
    .filter(
      (link) =>
        scope.has(link.input_point_id) && scope.has(link.write_point_id),
    )
    .map((link) => statement(link, accesses, labels));
}

/** Narrow a proved result equation only at this exact latest-write/actual-read use. */
export function gameplayInputResultConditionNarratives(query: {
  rule: Rule;
  flows: readonly GameplayMemoryFlow[];
  links: ReadonlyMap<string, readonly GameplayInputResultLink[]>;
  accesses: ReadonlyMap<string, GameplayAccess>;
  labels: Labels;
  scope: ReadonlySet<string>;
}): GameplayInputConditionNarrative[] {
  const result: GameplayInputConditionNarrative[] = [];
  for (const { flow, subjects, used_mask: used } of gameplayConditionFlowUses(
    query,
  )) {
    for (const link of query.links.get(flow.write_ref) ?? []) {
      const mask = link.mask & used;
      if (
        mask === 0 ||
        link.write_point_id !== flow.write_point_id ||
        !query.scope.has(link.input_point_id)
      )
        continue;
      const base = statement({ ...link, mask }, query.accesses, query.labels);
      const detail: GameplayStatement = {
        ...base,
        topic: "mechanic",
        text: gameplayText(
          query.labels.allocation,
          "draft-input-result-condition-text",
        )`${base.text}这些结果位由此后的实际读取接收并用于本条件；这里证明位关系与条件用值相接，未证明整个判断对另一个按键状态的响应。`,
        source_refs: gameplayReferences(
          query.labels.allocation,
          "draft-input-result-condition",
          base.source_refs,
          flow.source_refs,
          [flow.read_ref, query.rule.edge_ref],
          gameplayReferenceValues(subjects, (subject) => subject.source_refs),
        ),
        mechanic_node_ids: unique([
          ...base.mechanic_node_ids,
          gameplayMemoryReadId(flow.read_ref),
          gameplayRuleId(query.rule.edge_ref),
        ]),
      };
      result.push({
        edge_ref: query.rule.edge_ref,
        statement: detail,
        summary: detail,
        input_refs: [link.input_ref],
        input_uses: [
          gameplayInputUse(
            { access_ref: link.input_ref, mask },
            detail,
            query.labels.allocation,
          ),
        ],
        read_ref: flow.read_ref,
      });
    }
  }
  return result;
}
