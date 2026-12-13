import type { GameplayAccess } from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type {
  GameplayStateBehaviors,
  GameplayStateBehaviorEvent,
  GameplayStateBehaviorRoute,
  GameplayStateBehaviorObservation,
} from "./gameplayStateBehaviors.js";
import type { GameplayStateBehaviorSource } from "./gameplayStateBehaviorSources.js";
import {
  controlDescription,
  variableLabel,
  outcomeNames,
  type Labels,
} from "./gameplayDraftLabels.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import { gameplayFlowDraftUpdateLines } from "./gameplayFlowDraftUpdateNarrative.js";
import {
  gameplayAccessValueText,
  gameplayStateChangeOperationNames,
} from "./gameplayStateChangeStatements.js";
import { gameplayMemoryFlowQualificationText } from "./gameplayMemoryFlow.js";
import { gameplayConditionText } from "./gameplayConditionText.js";
import { gameplayConditionDecisionText } from "./gameplayConditionDecisionNarrative.js";
import { gameplayStateUpdateRelationLines } from "./gameplayStateUpdateRelationNarrative.js";

type Context = { labels: Labels; allocation?: GameplayAllocation | undefined };
function cell(access: GameplayAccess, query: Context): string {
  query.allocation?.reserve(
    256 + access.point_id.length * 4,
    "state-behavior-cell-text",
  );
  return access.address === null
    ? "地址未知的原RAM字节"
    : variableLabel(query.labels, access.space, access.address, access.point_id)
        .text;
}
function sourceLines(
  source: GameplayStateBehaviorSource,
  query: Context,
): readonly string[] {
  const text = gameplayText(query.allocation, "state-behavior-source-text"),
    role =
      source.role === "saved-value"
        ? "保存值来源"
        : source.role === "before-a"
          ? "原A操作数来源"
          : source.role === "operand"
            ? "实际操作数"
            : "条件读取",
    supplier = source.supplier,
    original = text`${role}：${cell(source.read, query)} 的原读取 ${source.read.source_ref}，记录值 ${gameplayAccessValueText(source.read)}。`;
  if (supplier === null)
    return [original, "先前供值：未知；未以同址、同值或当前RAM补齐较早写入。"];
  return [
    original,
    text`先前供值：原指令 ${supplier.effect.point.id} 的确定写入 ${supplier.write.source_ref}（${supplier.write_byte_position === null ? "逻辑字节位置未知" : text`原写入字节 ${supplier.write_byte_position}`}）提供本次实际读取，保存记录值 ${gameplayAccessValueText(supplier.write)}（${gameplayMemoryFlowQualificationText(supplier.flow.qualification)}）。这条关系止于该原写入，不把较早保存自动称为初始化或重置。`,
  ];
}
function routeLines(
  route: GameplayStateBehaviorRoute,
  query: Context,
): readonly string[] {
  const text = gameplayText(query.allocation, "state-behavior-route-text");
  if (route.kind === "exit-region") {
    const rule = route.projection.rule,
      qualification =
        route.relation.kind === "region"
          ? "原出口区域记录"
          : "独立局部ROM门控证书";
    return [
      text`原条件到本更新：${rule.edge_ref}（${qualification}）；${gameplayConditionText(rule.condition)}。这说明原区域或门控关联，不把本更新当成产生该条件的原因，也不合并成同时必要条件。`,
    ];
  }
  const { exit } = route,
    qualifications: string[] = [];
  query.allocation?.reserve(
    128 + exit.evidence.length * 96,
    "state-behavior-route-qualifications",
  );
  for (const evidence of exit.evidence) {
    if (evidence.kind === "stored-register")
      qualifications.push(
        evidence.recipe.binding.packet.qualification ===
          "conditional-trace-register-value"
          ? "本次条件化追踪的数值来源"
          : "本次局部发现的数值来源",
        evidence.recipe.binding.packet.order_qualification ===
          "conditional-trace-path-order"
          ? "条件化追踪的原顺序"
          : "局部发现的原顺序",
      );
    else if (evidence.kind === "comparison-memory")
      for (const binding of evidence.bindings)
        qualifications.push(
          binding.packet.qualification === "conditional-trace-register-value"
            ? "本次条件化追踪的数值来源"
            : "本次局部发现的数值来源",
          gameplayMemoryFlowQualificationText(
            binding.packet.memory_qualification,
          ),
        );
    else if (evidence.kind === "memory-result")
      qualifications.push(
        evidence.root.qualification === "conditional-trace-memory-result"
          ? "本次条件化追踪的读改写结果"
          : "本次局部发现的读改写结果",
      );
    else
      for (const use of evidence.uses)
        qualifications.push(
          gameplayMemoryFlowQualificationText(use.flow.qualification),
        );
  }
  const lines = [
    text`本更新的原条件关联：${exit.rule.edge_ref}；${gameplayConditionText(exit.rule.condition)}。各原证据资格分别保留：${gameplayJoin(query.allocation, "state-behavior-qualifications", qualifications, "；")}。该关联不表示改写必然改变条件。`,
  ];
  if (exit.candidates.length === 0)
    lines.push("此原出口结果：未知；尚无受原视图支持的调用者候选解释。");
  for (const candidate of exit.candidates)
    lines.push(
      text`此原出口结果：调用者候选${outcomeNames[candidate.kind]}（待验证）：${candidate.description}`,
    );
  for (const view of exit.views)
    lines.push(
      text`原证据导航：关联视图 ${view.position + 1}；保留该视图的范围与来源资格。`,
    );
  for (const [position, substitution] of route.substitutions.entries()) {
    const truth = (value: boolean | null) =>
      value === null ? "未知" : value ? "满足" : "不满足";
    lines.push(
      text`目标前值补充代入 ${position + 1}：原较早读取的对应字节经独立保存前证书保留，按原比较输入排列代入${truth(substitution.before_satisfies)}；原结果字节代入${truth(substitution.original.after_satisfies)}。仅计算同一保留条件的代入，并非执行前后两次判断；调用者选路仍只是假设，不补齐原生未知标志。`,
    );
  }
  return lines;
}
function beforeLines(
  event: GameplayStateBehaviorEvent,
  query: Context,
): readonly string[] {
  query.allocation?.reserve(
    256 + event.before.length * 128,
    "state-behavior-before-lines",
  );
  const text = gameplayText(query.allocation, "state-behavior-before-text"),
    lines: string[] = [];
  for (const before of event.before) {
    const proof = before.proof;
    if (proof.kind !== "store-read") continue;
    lines.push(
      text`目标前值补证：${cell(before.write, query)} 的原写入字节 ${before.slot}，较早实际读取 ${proof.read.source_ref} 记录 ${gameplayAccessValueText(proof.read)}，由${proof.packet.qualification === "conditional-trace-store-before" ? "本次条件化追踪" : "本次局部发现"}的完整保持证书证明保留至本次保存。普通存储原字段仍未记录目标旧值；此处是独立补证，不从保存值或当前RAM倒推。`,
    );
    for (const source of event.sources)
      if (
        source.role === "saved-value" &&
        source.read.source_ref === proof.read.source_ref &&
        source.output_write !== null
      ) {
        lines.push(
          text`原保存值自源：同一实际读取沿原逐字节数值路径参与写入 ${source.output_write.source_ref} 的来源；这与目标前值保持分别保留，不证明该字节或条件对读取值变化敏感。`,
        );
      }
  }
  return lines;
}
function eventLines(
  event: GameplayStateBehaviorEvent,
  position: number,
  query: Context & { owner_labels: Labels },
): readonly string[] {
  query.allocation?.reserve(
    512 +
      (event.writes.length +
        event.sources.length +
        event.inputs.length +
        event.routes.length) *
        128,
    "state-behavior-event-lines",
  );
  const text = gameplayText(query.allocation, "state-behavior-event-text"),
    lines = [
      text`更新事件 ${position + 1}：原指令 ${event.effect.point.id}（${event.effect.point.mnemonic ?? "指令未知"}）；${gameplayStateChangeOperationNames[event.effect.operation]}。`,
    ];
  if (event.update === null) {
    for (const { write, slot } of event.writes)
      lines.push(
        text`原写入记录：${cell(write, query)}；${slot === null ? "逻辑字节位置未知" : text`原写入字节 ${slot}`}；所给值 ${gameplayAccessValueText(write)}。确定写入或完整更新过程尚未认证，不将其提升为已发生的更新。`,
      );
  } else
    for (const line of gameplayFlowDraftUpdateLines(
      event.update,
      query.labels,
      query.allocation,
    ))
      lines.push(line);
  for (const line of beforeLines(event, query)) lines.push(line);
  for (const line of gameplayStateUpdateRelationLines(event.relations, {
    labels: query.owner_labels,
    allocation: query.allocation,
  }))
    lines.push(line);
  for (const { clue, role } of event.inputs) {
    query.allocation?.reserve(
      256 + clue.read.source_ref.length * 4,
      "state-behavior-control-key",
    );
    const input = clue.mask_known
      ? controlDescription(
          { access_ref: clue.read.source_ref, mask: clue.mask },
          query.labels,
        ).text
      : text`原输入读取 ${clue.read.source_ref}（作用掩码未知）`;
    const relation =
      role.kind === "data"
        ? "原数据来源"
        : role.kind === "gate"
          ? "独立局部门控"
          : "原出口区域";
    lines.push(
      text`原输入关联：${input}；${relation}。这是该原输入的结构来源或独立区域/门控记录，可能涉及历史输入，不证明当前按键的充分或必要作用。`,
    );
  }
  for (const source of event.sources)
    for (const line of sourceLines(source, query)) lines.push(line);
  if (event.routes.length === 0)
    lines.push("后续条件与结果：未知；未借用同址其他事件或同视图其他判断。");
  for (const route of event.routes)
    for (const line of routeLines(route, query)) lines.push(line);
  return lines;
}

function observationLines(
  observation: GameplayStateBehaviorObservation,
  position: number,
  query: Context,
): readonly string[] {
  const allocation = query.allocation,
    text = gameplayText(allocation, "state-behavior-observation-text"),
    lines: string[] = [];
  allocation?.reserve(384, "state-behavior-observation-lines");
  lines.push(
    text`条件端点 ${position + 1}：原出口 ${observation.rule.edge_ref}；${gameplayConditionText(observation.rule.condition)}。这是原读取参与的条件，不另造内存更新事件。`,
  );
  for (const line of sourceLines(observation.source, query)) lines.push(line);
  if (observation.decision !== null)
    lines.push(gameplayConditionDecisionText(observation.decision, allocation));
  for (const view of observation.views)
    lines.push(text`条件端点导航：关联视图 ${view.position + 1}。`);
  if (observation.candidates.length === 0)
    lines.push("条件端点结果：未知；尚无该原出口受支持的调用者候选解释。");
  for (const candidate of observation.candidates)
    lines.push(
      text`条件端点结果：调用者候选${outcomeNames[candidate.kind]}（待验证）：${candidate.description}`,
    );
  return lines;
}

/** An additive route block; original updates, reads and outlet proofs remain separate. */
export function gameplayStateBehaviorLines(
  behaviors: GameplayStateBehaviors | undefined,
  original: Context,
): readonly string[] {
  if (
    behaviors === undefined ||
    behaviors.events.length + behaviors.observations.length === 0
  )
    return [];
  const allocation = original.allocation ?? original.labels.allocation;
  if (behaviors.context.labels !== original.labels)
    throw new TypeError(
      "State behavior labels belong to a different original context",
    );
  allocation?.reserve(
    1024 +
      (behaviors.events.length +
        behaviors.observations.length +
        behaviors.states.length) *
        256,
    "state-behavior-narrative",
  );
  const query = {
      allocation,
      owner_labels: original.labels,
      labels:
        original.labels.allocation === allocation
          ? original.labels
          : { ...original.labels, allocation },
    },
    text = gameplayText(allocation, "state-behavior-text"),
    positions = new Map<GameplayStateBehaviorEvent, number>(),
    lines = [
      "状态行为路线",
      "以下按原事件连接先前供值、更新与原条件；编号仅用于阅读，不表示游戏时序、执行次数或完整状态机。保存值来源与目标旧值分开；状态用途和候选胜负仍待验证。",
    ];
  for (const [position, event] of behaviors.events.entries()) {
    allocation?.reserve(128, "state-behavior-position");
    positions.set(event, position);
    for (const line of eventLines(event, position, query)) lines.push(line);
  }
  for (const [position, observation] of behaviors.observations.entries())
    for (const line of observationLines(observation, position, query))
      lines.push(line);
  for (const state of behaviors.states) {
    allocation?.reserve(
      256 + state.writes.length * 64,
      "state-behavior-navigation",
    );
    const indices = new Set<number>();
    for (const { event } of state.writes) {
      const position = positions.get(event);
      if (position !== undefined) indices.add(position + 1);
    }
    const numbers = Array.from(indices, (position) => text`${position}`);
    lines.push(
      text`物理字节导航：${state.space}[$${state.address.toString(16).toUpperCase()}]；原写入事件 ${numbers.length === 0 ? "尚无" : gameplayJoin(allocation, "state-behavior-event-navigation", numbers, "、")}；读取来源 ${state.reads.length} 项，条件端点 ${state.observations.length} 项。同址仅供导航，不把相邻字节或不同历史合并为游戏变量。`,
    );
  }
  lines.push("状态行为路线结束。");
  return lines;
}
