import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayInputDataRoute } from "./gameplayInputDataRoutes.js";
import type { GameplayVerificationRoute } from "./gameplayVerificationRoutes.js";
import type { Labels } from "./gameplayDraftLabels.js";
import { outcomeNames, variableLabel } from "./gameplayDraftLabels.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import { gameplayMemoryFlowQualificationText } from "./gameplayMemoryFlow.js";
import { gameplayStateChangeOperationNames } from "./gameplayStateChangeStatements.js";
import type { GameplayConditionFormulaReason } from "./gameplayConditionFormulaSuppliers.js";

type Context = { labels: Labels; allocation?: GameplayAllocation | undefined };
type Masks = {
  sensitive_mask: number;
  insensitive_mask: number;
  unknown_mask: number;
};
const hex = (value: number) =>
  `$${value.toString(16).toUpperCase().padStart(2, "0")}`;
const reasons: Record<GameplayConditionFormulaReason | "write-only", string> = {
  "missing-or-unscoped": "原来源缺失或不在本范围",
  "original-unknown": "原数值来源未保留",
  "invalid-byte": "原逻辑字节资格不完整",
  cyclic: "原来源存在循环，未展开次数",
  "unknown-carry": "进位来源未知",
  "unknown-decimal-mode": "十进制模式未知",
  "unsupported-operation": "本次数值运算尚未建模",
  "invalid-root": "原条件或写值根未匹配",
  "incomplete-word-source": "字操作的来源不完整",
  "unsupported-predicate": "原判断尚未建模",
  "incomplete-assignment": "形式读取赋值不完整",
  "unqualified-flow": "原写读关系未通过资格核对",
  "ambiguous-supplier": "原供值来源不唯一",
  "missing-write-source": "原写值来源未保留",
  "write-only": "尚无已证明由该写入继续关联的条件端点",
};

function textContext(original: Context): Context {
  const allocation = original.allocation ?? original.labels.allocation;
  allocation?.reserve(256, "input-data-route-text-context");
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

function masks(value: Masks): string {
  return `数学敏感位 ${hex(value.sensitive_mask)}；数学不敏感位 ${hex(value.insensitive_mask)}；未知位 ${hex(value.unknown_mask)}`;
}

function controlLines(route: GameplayInputDataRoute, context: Context) {
  const text = gameplayText(
      context.allocation,
      "input-data-route-control-text",
    ),
    lines: string[] = [];
  context.allocation?.reserve(
    128 + route.task_links.length * 256,
    "input-data-route-control-lines",
  );
  for (const link of route.task_links) {
    const target = link.task.target;
    if (target.type !== "control-meaning") continue;
    if (
      target.access_ref !== route.read.source_ref ||
      target.mask !== link.mask
    )
      throw new TypeError(
        "Data route control navigation requires its exact original read and mask",
      );
    lines.push(
      text`原任务导航：核查任务 ${link.position + 1}；同一原读取 ${route.read.source_ref}；任务原指定掩码 ${link.mask === null ? "未限定" : hex(link.mask)}（非本数据子图的来源掩码资格）。`,
    );
  }
  return lines;
}

function writes(route: GameplayInputDataRoute, context: Context) {
  const text = gameplayText(context.allocation, "input-data-route-write-text"),
    lines: string[] = [];
  context.allocation?.reserve(
    256 + route.writes.length * 768,
    "input-data-route-write-lines",
  );
  for (const { analysis, output } of route.writes) {
    const row = analysis.bytes
      .find((entry) => entry.read === route.read)
      ?.outputs.find((entry) => entry.output === output);
    if (row === undefined || !analysis.outputs.includes(output))
      throw new TypeError(
        "Data route write summary requires its original input/output matrix cell",
      );
    context.allocation?.reserve(
      192 + output.write.point_id.length * 4,
      "input-data-route-variable-key",
    );
    const label =
      output.write.address === null
        ? "地址未知的原 RAM 写入"
        : variableLabel(
            context.labels,
            output.write.space,
            output.write.address,
            output.write.point_id,
          ).text;
    lines.push(
      text`写入版本：${label}；原更新 ${analysis.effect.point.id}（${gameplayStateChangeOperationNames[analysis.effect.operation]}），写入 ${output.write.source_ref} 的逻辑字节 ${output.write_byte_position}；保存值${masks(row)}。`,
    );
  }
  if (lines.length === 0)
    lines.push(
      "原写入版本：此数据关联未证明经过合格的 RAM 最终写入，仅保留原条件来源。",
    );
  return lines;
}

function suppliers(route: GameplayInputDataRoute, context: Context) {
  const text = gameplayText(
      context.allocation,
      "input-data-route-supplier-text",
    ),
    lines: string[] = [],
    seen = new Set<object>();
  context.allocation?.reserve(
    256 + route.graph.edges.length * 512 + route.graph.nodes.length * 128,
    "input-data-route-supplier-lines",
  );
  const nodes = new Map(route.graph.nodes.map((node) => [node.id, node]));
  for (const edge of route.graph.edges) {
    if (
      edge.kind !== "supplier" ||
      edge.supplier === null ||
      seen.has(edge.supplier.flow)
    )
      continue;
    seen.add(edge.supplier.flow);
    const from = nodes.get(edge.from),
      to = nodes.get(edge.to),
      packet = edge.supplier;
    if (
      from?.origin.kind !== "write" ||
      to?.origin.kind !== "read" ||
      from.origin.write !== packet.write ||
      to.origin.access.source_ref !== packet.flow.read_ref
    )
      throw new TypeError(
        "Data route supplier rendering requires the original directed write/read edge",
      );
    lines.push(
      text`原数据供值边：写入 ${packet.write.source_ref} 的逻辑字节 ${from.origin.write_byte_position} → 实际读取 ${packet.flow.read_ref}（${gameplayMemoryFlowQualificationText(packet.flow.qualification)}）。`,
    );
  }
  return lines;
}

function operations(route: GameplayInputDataRoute, context: Context) {
  const text = gameplayText(
      context.allocation,
      "input-data-route-operation-text",
    ),
    entries: string[] = [];
  context.allocation?.reserve(
    256 + route.graph.nodes.length * 384,
    "input-data-route-operation-lines",
  );
  const seen = new Map<object, Set<number | null>>();
  for (const node of route.graph.nodes) {
    const origin = node.origin;
    const identity =
      origin.kind === "value"
        ? origin.node
        : origin.kind === "memory"
          ? origin.effect
          : null;
    if (identity === null || seen.get(identity)?.has(node.byte_position))
      continue;
    let entry: string | null = null;
    if (
      origin.kind === "value" &&
      (origin.node.kind === "logical" ||
        origin.node.kind === "arithmetic" ||
        origin.node.kind === "unary")
    )
      entry = text`${origin.node.operator}[${origin.node.width_bits}位]@${origin.node.point_id}/逻辑字节${node.byte_position ?? "未知"}`;
    else if (origin.kind === "memory")
      entry = text`${origin.effect.point.mnemonic ?? "原内存运算"}@${origin.effect.point.id}/逻辑字节${node.byte_position ?? "未知"}`;
    if (entry !== null) {
      const slots = seen.get(identity) ?? new Set<number | null>();
      slots.add(node.byte_position);
      seen.set(identity, slots);
      entries.push(entry);
    }
  }
  return entries.length === 0
    ? []
    : [
        text`原数据处理节点（非执行顺序）：${gameplayJoin(context.allocation, "input-data-route-operation-list", entries, "；")}。`,
      ];
}

function parameters(route: GameplayInputDataRoute, context: Context) {
  const functions =
    route.analysis?.formula.functions ??
    (route.target.kind === "write" ? route.target.analysis.functions : null);
  if (functions === null || functions.assumptions.length === 0) return [];
  const text = gameplayText(
    context.allocation,
    "input-data-route-parameter-text",
  );
  context.allocation?.reserve(
    256 + functions.assumptions.length * 384,
    "input-data-route-parameters",
  );
  const values = functions.assumptions.map(
    (assumption) =>
      text`${assumption.operation.operator}@${assumption.operation.point_id} 的 ${assumption.parameter}=${typeof assumption.value === "boolean" ? Number(assumption.value) : assumption.value}`,
  );
  return [
    text`${route.analysis === null ? "原保存值式" : "原条件式"}冻结参数：${gameplayJoin(context.allocation, "input-data-route-parameter-list", values, "；")}。各写值式的独立参数及成对算例仍见其原分析。`,
  ];
}

function endpoint(route: GameplayInputDataRoute, context: Context) {
  const text = gameplayText(
      context.allocation,
      "input-data-route-endpoint-text",
    ),
    lines: string[] = [];
  if (route.analysis === null)
    return [
      "条件端点：未知；这份路线只保留已证明的保存值来源，未补后续判断或结果解释。",
    ];
  const analysis = route.analysis,
    rule = analysis.formula.decision.rule,
    input = analysis.bytes.find((entry) => entry.read === route.read);
  if (input === undefined)
    throw new TypeError(
      "Data route condition summary requires the same actual input read",
    );
  lines.push(
    text`条件端点：原出口 ${rule.edge_ref}；本条件函数要求 ${rule.condition.flag.toUpperCase()}=${Number(rule.condition.value)}；同一读取的条件函数${masks(input.sensitivity)}。`,
  );
  if (
    input.sensitivity.insensitive_mask === 255 &&
    route.writes.some(
      ({ analysis: write, output }) =>
        (write.bytes
          .find((entry) => entry.read === route.read)
          ?.outputs.find((entry) => entry.output === output)?.sensitive_mask ??
          0) !== 0,
    )
  )
    lines.push(
      "作用对照：保存值存在数学敏感位，而此条件函数对该读取的全部形式输入位均数学不敏感；不能由写值变化推定出口变化。",
    );
  context.allocation?.reserve(
    128 + route.candidates.length * 384,
    "input-data-route-candidate-lines",
  );
  for (const candidate of route.candidates) {
    if (candidate.edge_ref !== rule.edge_ref)
      throw new TypeError(
        "Data route candidate must belong to the exact condition edge",
      );
    lines.push(
      text`仅此原出口的调用者候选${outcomeNames[candidate.kind]}（待验证）：${candidate.description}`,
    );
  }
  if (route.candidates.length === 0)
    lines.push("此出口的游戏含义：未知；未借用其他出口的胜负或进展解释。");
  return lines;
}

function routeLines(
  route: GameplayInputDataRoute,
  position: number,
  context: Context,
) {
  const text = gameplayText(context.allocation, "input-data-route-text");
  context.allocation?.reserve(
    1024 + route.stops.length * 192,
    "input-data-route-lines",
  );
  const lines = [
    text`数据路线 ${position + 1}：原输入读取 ${route.read.source_ref}。`,
    ...controlLines(route, context),
    ...writes(route, context),
    ...suppliers(route, context),
    ...operations(route, context),
    ...parameters(route, context),
    ...endpoint(route, context),
  ];
  for (const stop of route.stops)
    lines.push(text`数据关联边界：${reasons[stop.reason]}。`);
  lines.push(
    "原式导航：保存值见“状态写值分析”的同一写入及逻辑字节；条件见“原输入条件筛选分析”的同一出口。逐位算例各自独立，未拼成一次执行。",
  );
  return lines;
}

/** A compact reading view over selected typed edges; it adds no runtime or action proof. */
export function gameplayInputDataRouteLines(
  routes: readonly GameplayInputDataRoute[],
  original: Context,
): readonly string[] {
  if (routes.length === 0) return [];
  const context = textContext(original),
    allocation = context.allocation;
  allocation?.reserve(512 + routes.length * 256, "input-data-route-narrative");
  const lines = [
    "输入数据关联路线",
    "按同一原读取、写入版本和逻辑字节连接数据来源与具体判断。仅展示与该读取关联的结构子图，其他形式读取及完整双侧来源仍见原式；这不是执行步骤、条件续接或真实按键反事实。来源边界和各端点的数学结论分别保留，游戏含义仍待验证。",
  ];
  for (const [position, route] of routes.entries()) {
    if (route.context.labels !== original.labels)
      throw new TypeError("Data routes require their original label context");
    for (const line of routeLines(route, position, context)) lines.push(line);
  }
  lines.push("输入数据关联路线结束。");
  return lines;
}

/** Data navigation cannot replace a task's original missing guard or execution anchor. */
export function gameplayInputDataRouteTaskLines(
  routes: readonly GameplayInputDataRoute[],
  task: GameplayVerificationRoute,
  original: Context,
): readonly string[] {
  const allocation = textContext(original).allocation,
    text = gameplayText(allocation, "input-data-route-task-text"),
    links: string[] = [];
  allocation?.reserve(256 + routes.length * 192, "input-data-route-task-lines");
  for (const [position, route] of routes.entries()) {
    if (
      route.context.index !== task.context.index ||
      route.context.scope !== task.context.scope ||
      route.context.labels !== task.context.labels
    )
      continue;
    if (
      route.task_links.some(
        (link) =>
          link.task === task.task && link.position === task.task_position,
      )
    )
      links.push(text`数据路线 ${position + 1}`);
  }
  return links.length === 0
    ? []
    : [
        text`数据关联导航：见${gameplayJoin(allocation, "input-data-route-task-list", links, "、")}；只核对数据来源，原任务状态、选路续接及其未知边界保留。`,
      ];
}
