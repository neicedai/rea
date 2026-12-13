import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { Labels } from "./gameplayDraftLabels.js";
import type {
  GameplayExitConsequenceProjection,
  GameplayExitConsequenceRelation,
} from "./gameplayExitConsequences.js";
import { gameplayConditionText } from "./gameplayConditionText.js";
import { gameplayMemoryFlowQualificationText } from "./gameplayMemoryFlow.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";

type Context = { labels: Labels; allocation?: GameplayAllocation | undefined };
type Gate = Extract<
  GameplayExitConsequenceRelation,
  { kind: "local-gate" }
>["gate"];
const stops: Record<
  GameplayExitConsequenceProjection["region"]["stop_reason"],
  string
> = {
  excluded: "原出口被排除",
  unresolved: "后续连接未解析",
  join: "进入汇合点前",
  branch: "下一条件判断前",
  "control-transfer": "原控制转移或阶段边界前",
  cycle: "原路径重复点前",
  end: "原区域记录终点",
};

function sourceText(projection: GameplayExitConsequenceProjection) {
  const operation = projection.source?.operation;
  if (operation === "trace_nes_code") return "本次条件化追踪";
  if (operation === "discover_nes_code" || operation === "discover_snes_code")
    return "本次局部发现路径";
  return "源分析类型未保留，路径资格未知";
}

function navigation(gate: Gate, context: Context) {
  const { allocation } = context;
  allocation?.reserve(
    128 + gate.views.length * 128,
    "exit-consequence-navigation",
  );
  const views = gate.views.map(
    ({ owner, position }) =>
      gameplayText(
        allocation,
        "exit-consequence-view",
      )`见原关联视图 ${position + 1}（${owner.qualification === null ? "原视图保留范围" : gameplayMemoryFlowQualificationText(owner.qualification)}）`,
  );
  return views.length === 0
    ? "原证书未保留关联视图编号"
    : gameplayJoin(allocation, "exit-consequence-navigation-text", views, "、");
}

function relationText(
  relation: GameplayExitConsequenceRelation,
  projection: GameplayExitConsequenceProjection,
  context: Context,
) {
  const text = gameplayText(context.allocation, "exit-consequence-relation");
  if (relation.kind === "region")
    return text`原区域记录：${sourceText(projection)}的此原出口后续区域保留这条指令；这是该路径的记录，不表示其他出口不能到达，也不保证写入。`;
  return text`独立局部 ROM 门控：在共享 ROM 代码边界前，仅此原出口一侧可到这条原更新候选指令；仍可能受后续条件限制，不保证执行或确定写入。${navigation(relation.gate, context)}。门控与区域记录各自保留，不合并成同时必要条件。`;
}

function itemLines(
  item: GameplayExitConsequenceProjection["items"][number],
  position: number,
  projection: GameplayExitConsequenceProjection,
  context: Context,
) {
  context.allocation?.reserve(
    256 + item.relations.length * 128,
    "exit-consequence-item-lines",
  );
  const text = gameplayText(context.allocation, "exit-consequence-item-text"),
    lines = [
      text`后续记录 ${position + 1}（原指令 ${item.effect.point.id}）：${item.description.text}${item.description.annotations.length === 0 ? "" : "；调用者标签解释仍待验证"}`,
    ];
  for (const relation of item.relations)
    lines.push(relationText(relation, projection, context));
  return lines;
}

function boundaryLines(
  projection: GameplayExitConsequenceProjection,
  context: Context,
) {
  const text = gameplayText(context.allocation, "exit-consequence-boundary"),
    lines = [
      text`原区域边界：${stops[projection.region.stop_reason]}；停止处之后的行为未知，不将范围停止解释为没有后续更新。`,
    ];
  if (projection.view_stop !== null)
    lines.push(
      text`当前视图在原点 ${projection.view_stop.point_id} 之前超出范围，未借用该点及其后的区域记录；独立门控仍须各自完整在范围内。`,
    );
  return lines;
}

/** Format original exit evidence independently of execution, input sufficiency or game meanings. */
export function gameplayExitConsequencesLines(
  projection: GameplayExitConsequenceProjection | null,
  original: Context,
  prefix: string,
): readonly string[] {
  if (projection === null) return [];
  const allocation = original.allocation ?? original.labels.allocation;
  allocation?.reserve(
    768 +
      prefix.length * 4 +
      (projection.items.length + projection.next.length) * 256,
    "exit-consequence-narrative",
  );
  const context: Context =
      original.allocation === allocation &&
      original.labels.allocation === allocation
        ? original
        : {
            ...original,
            allocation,
            labels:
              original.labels.allocation === allocation
                ? original.labels
                : { ...original.labels, allocation },
          },
    text = gameplayText(allocation, "exit-consequence-text"),
    lines = [
      text`${prefix}：`,
      text`本原出口条件：${gameplayConditionText(projection.rule.condition)}；后续关联限于${sourceText(projection)}。编号只用于阅读，不表示执行次数或保证先后发生。`,
    ];
  if (projection.items.length === 0)
    lines.push(
      "后续更新记录：未知；本范围未保留合格的原区域更新或独立局部门控，不据此断言没有更新。",
    );
  for (const [position, item] of projection.items.entries())
    for (const line of itemLines(item, position, projection, context))
      lines.push(line);
  if (projection.next.length === 0)
    lines.push("下一条件：未知；未保留本出口到下一判断的合格一跳关联。");
  for (const [position, { to_rule, packet }] of projection.next.entries()) {
    allocation?.reserve(256, "exit-consequence-next-line");
    lines.push(
      text`下一条件 ${position + 1}（${packet.qualification === "conditional-trace-path-order" ? "条件化追踪的原顺序" : "局部发现的原顺序"}；原出口 ${to_rule.edge_ref}）：${gameplayConditionText(to_rule.condition)}。这是一跳原条件导航，不表示条件同时成立，也不将其后更新归给本出口。`,
    );
  }
  for (const line of boundaryLines(projection, context)) lines.push(line);
  lines.push(
    "原写入是否发生、总线中间阶段和字操作的逻辑字节均依原记录；不另增更新或行动次数，不用后值补齐目标旧值，也不推定按键的充分或必要作用及游戏胜负。",
    text`${prefix}结束。`,
  );
  return lines;
}
