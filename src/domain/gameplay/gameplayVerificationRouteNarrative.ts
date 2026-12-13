import type { GameplayVerificationRoute } from "./gameplayVerificationRoutes.js";
import type { GameplayVerificationRouteNode } from "./gameplayVerificationRouteGraph.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { Labels } from "./gameplayDraftLabels.js";
import { controlDescription, outcomeNames } from "./gameplayDraftLabels.js";
import { gameplayText } from "./gameplayAllocationCollections.js";
import { gameplayConditionText } from "./gameplayConditionText.js";
import { gameplayConditionDecisionText } from "./gameplayConditionDecisionNarrative.js";
import { gameplayMemoryFlowQualificationText } from "./gameplayMemoryFlow.js";
import type { GameplayInputDataRoute } from "./gameplayInputDataRoutes.js";
import { gameplayInputDataRouteTaskLines } from "./gameplayInputDataRouteNarrative.js";

type Context = {
  labels: Labels;
  allocation?: GameplayAllocation | undefined;
  input_data_routes?: readonly GameplayInputDataRoute[];
};
type Stop = GameplayVerificationRoute["stops"][number]["reason"];
const stopText: Record<Stop, string> = {
  "missing-anchor":
    "未知：本任务没有保留合格的精确输入、目标出口或原视图锚点。",
  "navigation-only":
    "仅原视图导航：本任务没有由此自动产生输入作用或多跳因果路线。",
  "missing-continuation":
    "止于此原判断：没有合格的下一条件续接；不据此认定游戏结束或没有其他路径。",
  "invalid-continuation":
    "续接已停止：原证书、事件身份或完整范围不匹配，未借用同PC、同址或其他上下文。",
  qualification: "续接已停止：来源类型与原路径资格不匹配或来源身份未保留。",
  cycle: "重复路线已停止：保留循环边界，不展开次数或把循环展示为有限执行顺序。",
  "invalid-task": "未知：任务的原说明索引或证据支持未匹配当前草稿。",
};

function context(original: Context): Context {
  const allocation = original.allocation ?? original.labels.allocation;
  allocation?.reserve(256, "verification-route-text-context");
  return original.allocation === allocation &&
    original.labels.allocation === allocation
    ? original
    : {
        ...original,
        allocation,
        labels:
          original.labels.allocation === allocation
            ? original.labels
            : { ...original.labels, allocation },
      };
}

function anchors(route: GameplayVerificationRoute, query: Context) {
  query.allocation?.reserve(
    256 + route.anchors.length * 256,
    "verification-route-anchor-lines",
  );
  const text = gameplayText(query.allocation, "verification-route-anchor-text"),
    lines: string[] = [];
  for (const anchor of route.anchors) {
    if (anchor.input === null) {
      lines.push(
        text`${route.mode === "target-ancestors" ? "目标原出口" : "原视图导航锚"}：${anchor.rule.edge_ref}。`,
      );
      continue;
    }
    query.allocation?.reserve(
      128 + anchor.input.read.source_ref.length * 4,
      "verification-route-control-key",
    );
    const input = controlDescription(
      { access_ref: anchor.input.read.source_ref, mask: anchor.input.mask },
      query.labels,
    ).text;
    lines.push(
      text`输入检查起点：${input}；原出口 ${anchor.rule.edge_ref}（${anchor.kind === "gate" ? "独立局部门控主体" : "原条件主体的结构来源"}）。精确读取与掩码分别核对，不表示当前按下或充分触发。`,
    );
  }
  return lines;
}

function eventLines(node: GameplayVerificationRouteNode, query: Context) {
  query.allocation?.reserve(
    256 + node.events.length * 256,
    "verification-route-event-lines",
  );
  const text = gameplayText(query.allocation, "verification-route-event-text"),
    lines: string[] = [];
  for (const { event, route } of node.events) {
    const relation =
      route.kind === "condition"
        ? "此判断的条件供值旁证"
        : route.relation.kind === "region"
          ? "本出口原区域记录"
          : "本出口独立局部ROM门控记录";
    lines.push(
      text`${relation}：原更新 ${event.effect.point.id}（${event.effect.point.mnemonic ?? "指令未知"}）。${route.kind === "condition" ? "该更新提供判断来源，不放到此出口之后执行。" : "保持该份原资格，不把其改称全部出口的必然后果。"}`,
    );
    for (const source of event.sources) {
      const supplier = source.supplier;
      if (supplier === null) continue;
      lines.push(
        text`供值旁证：写入 ${supplier.write.source_ref} → 实际读取 ${source.read.source_ref}（${gameplayMemoryFlowQualificationText(supplier.flow.qualification)}）。这是数据供值边，不是条件续接边或执行步骤。`,
      );
    }
  }
  return lines;
}

function nodeLines(node: GameplayVerificationRouteNode, query: Context) {
  query.allocation?.reserve(
    384 + (node.views.length + node.decisions.length) * 192,
    "verification-route-node-lines",
  );
  const text = gameplayText(query.allocation, "verification-route-node-text"),
    lines = [
      text`原判断检查点 ${node.rule.edge_ref}：${gameplayConditionText(node.rule.condition)}。`,
    ];
  if (node.decisions.length === 0)
    lines.push("原标志详情：未知；没有借用另一原视图的判断证据。");
  for (const decision of node.decisions)
    lines.push(gameplayConditionDecisionText(decision, query.allocation));
  for (const view of node.views)
    lines.push(
      text`证据导航：关联视图 ${view.position + 1}；保留其原范围与资格。`,
    );
  return [...lines, ...eventLines(node, query)];
}

function routeLines(route: GameplayVerificationRoute, query: Context) {
  query.allocation?.reserve(
    768 + (route.nodes.length + route.hops.length + route.stops.length) * 256,
    "verification-route-lines",
  );
  const text = gameplayText(query.allocation, "verification-route-text"),
    lines = [
      text`核查任务 ${route.task_position + 1}：${route.task.question}`,
      ...gameplayInputDataRouteTaskLines(
        query.input_data_routes ?? [],
        route,
        query,
      ),
      ...anchors(route, query),
    ];
  for (const node of route.nodes)
    for (const line of nodeLines(node, query)) lines.push(line);
  for (const hop of route.hops) {
    lines.push(
      text`原条件续接：${hop.from.edge_ref} → ${hop.to.edge_ref}（${hop.packet.qualification === "conditional-trace-path-order" ? "条件化追踪的原顺序" : "局部发现的原顺序"}）。核对该份原续接，不补另一出口或合并同时必要条件。`,
    );
    for (const call of hop.packet.call_contexts ?? [])
      lines.push(
        text`原调用续接凭据：${call.call_point_id}；保留原调用范围，不扩充未知调用路径。`,
      );
  }
  if (route.candidates.length === 0)
    lines.push("路线终点含义：未知；没有借用其他出口的候选胜负或进展解释。");
  for (const { rule, outcome } of route.candidates)
    lines.push(
      text`仅原出口 ${rule.edge_ref} 的调用者候选${outcomeNames[outcome.kind]}（待验证）：${outcome.description}`,
    );
  for (const stop of route.stops)
    lines.push(
      text`核查边界${stop.rule === null ? "" : text`（${stop.rule.edge_ref}）`}：${stopText[stop.reason]}${stop.packet === undefined ? "" : text`原停止续接 ${stop.packet.from_edge_ref} → ${stop.packet.to_edge_ref}。`}`,
    );
  lines.push(text`反馈核查：${route.task.suggested_check}`);
  return lines;
}

/** One independent reading block; original task status and all earlier evidence remain unchanged. */
export function gameplayVerificationRouteLines(
  routes: readonly GameplayVerificationRoute[],
  original: Context,
): readonly string[] {
  if (routes.length === 0) return [];
  const query = context(original);
  query.allocation?.reserve(
    512 + routes.length * 128,
    "verification-route-narrative",
  );
  const lines = [
    "核查路线",
    "以下按原任务组织原判断连接图，均待验证；检查点编号和列出顺序不是完整执行顺序。原续接不证明全局可达、输入充分或必要作用、按键次数、独立帧或实际游戏胜负。数据供值与条件续接分别保留。",
  ];
  for (const route of routes) {
    if (route.context.labels !== original.labels)
      throw new TypeError(
        "Verification routes require their original label context",
      );
    for (const line of routeLines(route, query)) lines.push(line);
  }
  lines.push(
    "核查结果尚未作为玩法事实写入；未知值、循环和覆盖边界继续保留。",
    "核查路线结束。",
  );
  return lines;
}
