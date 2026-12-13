import { gameplayReferences } from "./gameplayAllocation.js";
import {
  gameplayReferenceValues,
  gameplayJoin,
  gameplayText,
} from "./gameplayAllocationCollections.js";
import type {
  CartridgeGameplayReport,
  GameplayAccess,
  GameplayConditionSubject,
  GameplayInputPairLink,
  GameplayMemoryFlow,
} from "./cartridgeGameplay.js";
import type { GameplayStatement } from "./gameplayExplanation.js";
import {
  gameplayInputUse,
  type GameplayInputConditionNarrative,
} from "./gameplayInputConditionNarrative.js";
import {
  controlDescription,
  controlKey,
  variableLabel,
  type Labels,
} from "./gameplayDraftLabels.js";
import { gameplayConditionFlowUses } from "./gameplayMemoryFlow.js";
import { gameplayConditionText } from "./gameplayConditionText.js";
import {
  gameplayInputId,
  gameplayMemoryReadId,
  gameplayMemoryWriteId,
  gameplayRuleId,
  gameplayVariableId,
} from "./gameplayMechanicGraph.js";

type Context = {
  accesses: ReadonlyMap<string, GameplayAccess>;
  labels: Labels;
  scope: ReadonlySet<string>;
};
type Rule = CartridgeGameplayReport["conditional_rules"][number];
const unique = <T>(values: readonly T[]) => [...new Set(values)];
const pairs = (table: number) =>
  [0, 1, 2, 3]
    .filter((row) => (table & (1 << row)) !== 0)
    .map((row) => `${row >> 1}→${row & 1}`)
    .join("、");

function sameButton(link: GameplayInputPairLink, labels: Labels) {
  const earlier = labels.bindings.get(
      controlKey(link.earlier_input_ref, 1 << link.earlier_source_bit),
    ),
    later = labels.bindings.get(
      controlKey(link.later_input_ref, 1 << link.later_source_bit),
    );
  // This active-high meaning belongs to the standard-controller D0 model, never caller labels.
  return (
    link.relation === "conditional-trace-bit-function" &&
    link.earlier_source_bit === 0 &&
    link.later_source_bit === 0 &&
    earlier?.model === "standard-controllers" &&
    later?.model === earlier.model &&
    earlier.port === later.port &&
    earlier.button === later.button
  );
}
function buttonMeaning(table: number): string {
  if (table === 2) return "较早读取为松开态、较晚为按下态（按下变化候选）";
  if (table === 4) return "较早读取为按下态、较晚为松开态（松开变化候选）";
  if (table === 8) return "两次读取样本均为按下态";
  if (table === 1) return "两次读取样本均为松开态";
  if (table === 6) return "两次读取样本的按下态不同";
  if (table === 9) return "两次读取样本的按下态相同";
  return `较早→较晚的原始位取值对为 ${pairs(table)}`;
}
function describePair(link: GameplayInputPairLink, labels: Labels) {
  const earlier = controlDescription(
      {
        access_ref: link.earlier_input_ref,
        mask: 1 << link.earlier_source_bit,
      },
      labels,
      "来源位掩码",
    ),
    later = controlDescription(
      {
        access_ref: link.later_input_ref,
        mask: 1 << link.later_source_bit,
      },
      labels,
      "来源位掩码",
    );
  return {
    earlier,
    later,
    meaning: sameButton(link, labels)
      ? `同一标准手柄按钮按下态为 1 的模型下，为 ${buttonMeaning(link.truth_table)}`
      : `较早→较晚的原始位取值对为 ${pairs(link.truth_table)}`,
  };
}
function statement(
  links: readonly GameplayInputPairLink[],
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
        "draft-input-pair-error",
      )`Missing input-pair write ${first.write_ref}`,
    );
  context.labels.allocation?.reserve(
    512 + links.length * 640,
    "draft-input-pair-descriptions",
  );
  const target = variableLabel(
      context.labels,
      write.space,
      write.address,
      write.point_id,
    ),
    descriptions = links.map((link) => describePair(link, context.labels)),
    annotations = unique([
      ...target.annotations,
      ...descriptions.flatMap(({ earlier, later }) => [
        ...earlier.annotations,
        ...later.annotations,
      ]),
    ]);
  return {
    topic: "controls",
    text: gameplayText(
      context.labels.allocation,
      "draft-input-pairs-text",
    )`输入采样比较：${gameplayJoin(
      context.labels.allocation,
      "draft-input-pairs-text",
      links.map((link, index) => {
        const description = descriptions[index]!;
        return gameplayText(
          context.labels.allocation,
          "draft-input-pair-text",
        )`${target.text} 本次写入的位 ${link.target_bit} 为 1 的条件：${description.meaning}。两端是较早读取的 ${description.earlier.text} 原位 ${link.earlier_source_bit} 和较晚读取的 ${description.later.text} 原位 ${link.later_source_bit}${"byte_position" in link ? `（本次局部发现路径上操作的逻辑${link.byte_position === 0 ? "低" : "高"}字节）` : ""}`;
      }),
      "；",
    )}。这是给定路径上两个实际读取样本的位函数，不证明两次独立硬件采样、帧边界、真实按下或两次读取之间持续按住。`,
    basis:
      annotations.length === 0 ? "static-derivation" : "caller-interpretation",
    verification:
      annotations.length === 0 ? "machine-evidence" : "unverified-meaning",
    source_refs: gameplayReferences(
      context.labels.allocation,
      "draft-input-pairs",
      gameplayReferenceValues(links, (link) => link.source_refs),
      gameplayReferenceValues(descriptions, function* ({ earlier, later }) {
        yield* earlier.source_refs;
        yield* later.source_refs;
      }),
    ),
    annotation_ids: annotations,
    mechanic_node_ids: unique([
      ...links.flatMap((link) => [
        gameplayInputId(link.earlier_input_ref),
        gameplayInputId(link.later_input_ref),
      ]),
      gameplayMemoryWriteId(first.write_ref),
      gameplayVariableId(write.space, write.address),
    ]),
  };
}
function scoped(link: GameplayInputPairLink, scope: ReadonlySet<string>) {
  return (
    scope.has(link.earlier_input_point_id) &&
    scope.has(link.later_input_point_id) &&
    scope.has(link.write_point_id)
  );
}
export function gameplayInputPairStatements(
  links: readonly GameplayInputPairLink[],
  context: Context,
): GameplayStatement[] {
  context.labels.allocation?.reserve(128, "draft-input-pair-groups");
  const groups = new Map<string, GameplayInputPairLink[]>();
  for (const link of links) {
    if (!scoped(link, context.scope)) continue;
    const group = groups.get(link.write_ref) ?? [];
    context.labels.allocation?.reserve(192, "draft-input-pair-group");
    group.push(link);
    groups.set(link.write_ref, group);
  }
  return [...groups.values()].map((links) => statement(links, context));
}
function localPredicateBit(
  link: GameplayInputPairLink,
  subjects: readonly GameplayConditionSubject[],
  needsResultIdentity: boolean,
): number | null {
  // This byte coordinate belongs to the later predicate, independently of the
  // earlier writer's logical byte (an intervening load or XBA may move it).
  let position: 0 | 1 | null = null,
    resultIdentity = false;
  for (const subject of subjects) {
    if (((subject.mask ?? 255) & (1 << link.target_bit)) === 0) continue;
    if (position !== null && position !== subject.byte_position) return null;
    position = subject.byte_position;
    resultIdentity ||= subject.role === "result";
  }
  return position === null || (needsResultIdentity && !resultIdentity)
    ? null
    : link.target_bit + position * 8;
}
function maskedSubjectApplies(
  rule: Rule,
  subjects: readonly GameplayConditionSubject[],
): boolean {
  const predicate = rule.condition.predicate;
  if (predicate?.kind !== "zero-test") return false;
  if (predicate.expression === "masked-operand")
    return subjects.some((subject) => subject.role === "bit-operand");
  if (predicate.expression !== "masked-value") return false;
  const bitInput = rule.condition.subjects.some(
      (subject) => subject.role === "bit-input",
    ),
    bitOperand = rule.condition.subjects.some(
      (subject) => subject.role === "bit-operand",
    );
  // A retained BIT mask belongs to the accumulator side. Two participating
  // sides do not establish an acceptance table for either side on its own.
  return (
    (!bitInput && !bitOperand) ||
    (bitInput &&
      !bitOperand &&
      subjects.some((subject) => subject.role === "bit-input"))
  );
}
function acceptedTable(
  rule: Rule,
  link: GameplayInputPairLink,
  subjects: readonly GameplayConditionSubject[],
): number | null {
  const predicate = rule.condition.predicate,
    targetBit =
      link.relation === "local-path-bit-function"
        ? localPredicateBit(
            link,
            subjects,
            (predicate?.kind === "zero-test" &&
              predicate.expression === "masked-result") ||
              (predicate?.kind === "bit-test" &&
                predicate.expression === "result"),
          )
        : link.target_bit;
  if (targetBit === null) return null;
  if (
    predicate?.kind === "zero-test" &&
    (maskedSubjectApplies(rule, subjects) ||
      (link.relation === "local-path-bit-function" &&
        predicate.expression === "masked-result")) &&
    predicate.mask === 1 << targetBit
  )
    return predicate.equals_zero ? link.truth_table ^ 15 : link.truth_table;
  if (predicate?.kind === "bit-test" && predicate.bit_index === targetBit)
    return predicate.is_set ? link.truth_table : link.truth_table ^ 15;
  return null;
}
export function gameplayInputPairConditionStatements(
  query: Context & {
    rule: Rule;
    flows: readonly GameplayMemoryFlow[];
    links: ReadonlyMap<string, readonly GameplayInputPairLink[]>;
  },
) {
  const results: GameplayInputConditionNarrative[] = [];
  for (const { flow, subjects, used_mask } of gameplayConditionFlowUses(
    query,
  )) {
    const links = (query.links.get(flow.write_ref) ?? []).filter(
      (link) =>
        link.write_point_id === flow.write_point_id &&
        scoped(link, query.scope) &&
        ((1 << link.target_bit) & used_mask) !== 0,
    );
    if (links.length === 0) continue;
    const base = statement(links, query),
      accepted = links.flatMap((link) => {
        const table = acceptedTable(query.rule, link, subjects);
        return table === null
          ? []
          : [`本次已选条件对较早→较晚原位接受的取值对为 ${pairs(table)}`];
      });
    const detail: GameplayStatement = {
      ...base,
      topic: "mechanic",
      text: gameplayText(
        query.labels.allocation,
        "draft-input-condition-text",
      )`${base.text}这些结果位经后续实际读取用于条件：${gameplayConditionText(query.rule.condition)}。${accepted.length === 0 ? "仅确认这些位参与条件，未把多位判断化为单个位的触发规则。" : `${accepted.join("；")}。`}该关联不单独证明游戏动作或完整判断对另一组按键的响应。`,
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
    results.push({
      edge_ref: query.rule.edge_ref,
      statement: detail,
      summary: {
        ...detail,
        text: gameplayText(
          query.labels.allocation,
          "draft-input-pair-summary-text",
        )`两个实际输入读取的位函数用于此条件。${gameplayJoin(
          query.labels.allocation,
          "draft-input-pair-summary-functions",
          links.map((link) => {
            const description = describePair(link, query.labels);
            return gameplayText(
              query.labels.allocation,
              "draft-input-pair-summary-function",
            )`结果位 ${link.target_bit} 为 1 的条件：${description.meaning}；较早来源为 ${description.earlier.text} 的原位 ${link.earlier_source_bit}，较晚来源为 ${description.later.text} 的原位 ${link.later_source_bit}`;
          }),
          "；",
        )}。${accepted.length === 0 ? "仅确认这些位参与条件，未把多位判断化为单个位的触发规则" : gameplayJoin(query.labels.allocation, "draft-input-pair-summary-accepted", accepted, "；")}。这不证明独立硬件采样、实际按下或持续按住。`,
      },
      input_refs: unique(
        links.flatMap((link) => [link.earlier_input_ref, link.later_input_ref]),
      ),
      input_uses: links.flatMap((link) => [
        gameplayInputUse(
          {
            access_ref: link.earlier_input_ref,
            mask: 1 << link.earlier_source_bit,
          },
          detail,
          query.labels.allocation,
        ),
        gameplayInputUse(
          {
            access_ref: link.later_input_ref,
            mask: 1 << link.later_source_bit,
          },
          detail,
          query.labels.allocation,
        ),
      ]),
      read_ref: flow.read_ref,
    });
  }
  return results;
}
