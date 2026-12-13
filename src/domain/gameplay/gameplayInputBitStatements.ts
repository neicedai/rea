import { gameplayReferences } from "./gameplayAllocation.js";
import {
  gameplayReferenceValues,
  gameplayJoin,
  gameplayText,
} from "./gameplayAllocationCollections.js";
import type {
  CartridgeGameplayReport,
  GameplayAccess,
  GameplayInputBitLink,
  GameplayMemoryFlow,
} from "./cartridgeGameplay.js";
import type { GameplayStatement } from "./gameplayExplanation.js";
import {
  gameplayInputUse,
  type GameplayInputConditionNarrative,
} from "./gameplayInputConditionNarrative.js";
import {
  controlDescription,
  variableLabel,
  type Labels,
} from "./gameplayDraftLabels.js";
import {
  gameplayInputId,
  gameplayMemoryReadId,
  gameplayMemoryWriteId,
  gameplayRuleId,
  gameplayVariableId,
} from "./gameplayMechanicGraph.js";
import { gameplayConditionFlowUses } from "./gameplayMemoryFlow.js";
import { gameplayConditionText } from "./gameplayConditionText.js";

const unique = <T>(values: readonly T[]) => [...new Set(values)];
type Rule = CartridgeGameplayReport["conditional_rules"][number];
type Context = {
  accesses: ReadonlyMap<string, GameplayAccess>;
  labels: Labels;
  scope: ReadonlySet<string>;
};

function groups(
  links: readonly GameplayInputBitLink[],
  scope: ReadonlySet<string>,
  labels: Labels,
) {
  labels.allocation?.reserve(128, "draft-input-bit-groups");
  const writes = new Map<string, GameplayInputBitLink[]>();
  for (const link of links) {
    if (!scope.has(link.input_point_id) || !scope.has(link.write_point_id))
      continue;
    const group = writes.get(link.write_ref) ?? [];
    labels.allocation?.reserve(192, "draft-input-bit-group");
    group.push(link);
    writes.set(link.write_ref, group);
  }
  return [...writes.values()];
}
function statement(
  links: readonly GameplayInputBitLink[],
  context: Context,
): GameplayStatement {
  const first = links[0]!,
    write = context.accesses.get(first.write_ref);
  if (
    write?.kind !== "write" ||
    write.space !== first.space ||
    write.address === null ||
    write.point_id !== first.write_point_id
  )
    throw new TypeError(
      gameplayText(
        context.labels.allocation,
        "draft-input-bit-error",
      )`Missing input-bit write ${first.write_ref}`,
    );
  context.labels.allocation?.reserve(
    512 + links.length * 384,
    "draft-input-bit-descriptions",
  );
  const target = variableLabel(
      context.labels,
      write.space,
      write.address,
      write.point_id,
    ),
    controls = links.map((link) =>
      controlDescription(
        { access_ref: link.input_ref, mask: 1 << link.source_bit },
        context.labels,
        "来源位掩码",
      ),
    ),
    annotations = unique([
      ...target.annotations,
      ...controls.flatMap((control) => control.annotations),
    ]);
  return {
    topic: "controls",
    text:
      first.space === "nes-ram"
        ? gameplayText(
            context.labels.allocation,
            "draft-input-bits-text",
          )`输入位打包：在本次条件化追踪保留的路径上，${gameplayJoin(
            context.labels.allocation,
            "draft-input-bits-text",
            links.map(
              (link, index) =>
                gameplayText(
                  context.labels.allocation,
                  "draft-input-bit-text",
                )`${controls[index]!.text} 的位 ${link.source_bit} → ${target.text} 本次写入的位 ${link.target_bit}`,
            ),
            "；",
          )}，对应位值相同。来源保留实际位运算、传递步骤及经过的分支依据；这不单独确定游戏动作或不同按键对游戏结果的影响。`
        : gameplayText(
            context.labels.allocation,
            "draft-input-bits-text",
          )`输入位关系：在本次局部发现路径上，${gameplayJoin(
            context.labels.allocation,
            "draft-input-bits-text",
            links.map(
              (link, index) =>
                gameplayText(
                  context.labels.allocation,
                  "draft-input-bit-text",
                )`${controls[index]!.text} 的位 ${link.source_bit} 与 ${target.text} 本次写入的位 ${link.target_bit}${link.relation === "local-path-bit-inversion" ? "互为取反" : "值相同"}（本次操作的逻辑${"byte_position" in link && link.byte_position === 1 ? "高" : "低"}字节）`,
            ),
            "；",
          )}。来源保留实际位运算与传递步骤；局部连续关系不跨未证明的控制或设备边界，也不单独确定真实按键、游戏动作或胜负条件。`,
    basis:
      annotations.length === 0 ? "static-derivation" : "caller-interpretation",
    verification:
      annotations.length === 0 ? "machine-evidence" : "unverified-meaning",
    source_refs: gameplayReferences(
      context.labels.allocation,
      "draft-input-bits",
      gameplayReferenceValues(links, (link) => link.source_refs),
      gameplayReferenceValues(controls, (control) => control.source_refs),
    ),
    annotation_ids: annotations,
    mechanic_node_ids: unique([
      ...links.map((link) => gameplayInputId(link.input_ref)),
      gameplayMemoryWriteId(first.write_ref),
      gameplayVariableId(write.space, write.address),
    ]),
  };
}

/** Group independent bit identities by the physical write they actually reach. */
export function gameplayInputBitStatements(
  links: readonly GameplayInputBitLink[],
  context: Context,
): GameplayStatement[] {
  return groups(links, context.scope, context.labels).map((links) =>
    statement(links, context),
  );
}

/** Intersect in destination coordinates; source masks never select packed target bits. */
export function gameplayInputBitConditionStatements(
  query: Context & {
    rule: Rule;
    flows: readonly GameplayMemoryFlow[];
    links: ReadonlyMap<string, readonly GameplayInputBitLink[]>;
  },
) {
  const result: GameplayInputConditionNarrative[] = [];
  for (const { flow, subjects, used_mask: used } of gameplayConditionFlowUses(
    query,
  )) {
    const links = (query.links.get(flow.write_ref) ?? []).filter(
      (link) =>
        link.write_point_id === flow.write_point_id &&
        query.scope.has(link.input_point_id) &&
        ((1 << link.target_bit) & used) !== 0,
    );
    if (links.length === 0) continue;
    const base = statement(links, query);
    const detail: GameplayStatement = {
      ...base,
      topic: "mechanic",
      text: gameplayText(
        query.labels.allocation,
        "draft-input-condition-text",
      )`${base.text}以上目标位经此后的实际读取用于条件：${gameplayConditionText(query.rule.condition)}。这里串联的是已保留路径上的位来源与条件用值，尚未证明整个判断对另一组按键的响应。`,
      source_refs: gameplayReferences(
        query.labels.allocation,
        "draft-input-condition",
        base.source_refs,
        flow.source_refs,
        [flow.read_ref, query.rule.edge_ref],
        query.rule.condition.producer_refs,
        query.rule.condition.predicate_refs,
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
      summary: {
        ...detail,
        text: gameplayText(
          query.labels.allocation,
          "draft-input-bit-summary-text",
        )`输入位来源参与此条件：${gameplayJoin(
          query.labels.allocation,
          "draft-input-bit-summary-list",
          links.map((link) => {
            const control = controlDescription(
              { access_ref: link.input_ref, mask: 1 << link.source_bit },
              query.labels,
              "来源位掩码",
            );
            return gameplayText(
              query.labels.allocation,
              "draft-input-bit-summary-bit",
            )`${control.text} 的原位 ${link.source_bit} 与结果位 ${link.target_bit}${link.relation === "local-path-bit-inversion" ? "互为取反" : "值相同"}`;
          }),
          "；",
        )}。尚未证明整个判断对另一组按键的响应。`,
      },
      input_refs: unique(links.map((link) => link.input_ref)),
      input_uses: links.map((link) =>
        gameplayInputUse(
          { access_ref: link.input_ref, mask: 1 << link.source_bit },
          detail,
          query.labels.allocation,
        ),
      ),
      read_ref: flow.read_ref,
    });
  }
  return result;
}
