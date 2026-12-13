import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayDraftReading } from "./gameplayDraftReadings.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import { controlDescription } from "./gameplayDraftLabels.js";
import { gameplayAccessValueText } from "./gameplayStateChangeStatements.js";
import { gameplayInputRouteReadingLines } from "./gameplayInputRouteReading.js";
import type { GameplaySourceInputRoute } from "./gameplaySourceInputRoutes.js";

type Owner = {
  allocation?: GameplayAllocation | undefined;
  checkCancelled?: (() => void) | undefined;
};

function sameContext(
  route: GameplaySourceInputRoute,
  reading: GameplayDraftReading,
) {
  return (
    route.context.index === reading.index &&
    route.context.scope === reading.query.scope &&
    route.context.labels === reading.query.labels &&
    reading.input_clues.includes(route.input) &&
    route.input.mask_known
  );
}

/** Read original input roles directly; caller control meanings and questions are optional. */
export function gameplaySourceInputRoutesText(
  reading: GameplayDraftReading,
  original: Owner = {},
): string {
  const routes = reading.source_input_routes;
  if (routes.length === 0) return "";
  const owner = {
    ...original,
    allocation:
      original.allocation ??
      reading.query.allocation ??
      reading.query.labels.allocation,
  };
  owner.checkCancelled?.();
  owner.allocation?.reserve(
    1024 + routes.length * 256 + reading.explanation_entries.length * 192,
    "source-input-route-reading",
  );
  const text = gameplayText(owner.allocation, "source-input-route-text"),
    labels = { ...reading.query.labels, allocation: owner.allocation },
    byEvent = new Map(
      reading.explanation_entries.map((entry) => [entry.event, entry]),
    ),
    lines = [
      "自动输入来源路线",
      "以下路线来自原输入读取和来源角色；状态用途、操作反馈及游戏结果仍待验证。",
    ];
  for (const [position, route] of routes.entries()) {
    owner.checkCancelled?.();
    if (!sameContext(route, reading))
      throw new TypeError("Source input reading belongs to another context");
    owner.allocation?.reserve(
      512 + route.input.read.source_ref.length * 4,
      "source-input-route-control-key",
    );
    const name = controlDescription(
        { access_ref: route.input.read.source_ref, mask: route.input.mask },
        labels,
      ).text,
      entries = [],
      seen = new Set<object>();
    lines.push(
      text`来源路线 ${position + 1}：${name}；原读取 ${route.input.read.source_ref}；${gameplayAccessValueText(route.input.read)}。`,
    );
    for (const node of route.nodes)
      for (const link of node.events) {
        owner.checkCancelled?.();
        const entry = byEvent.get(link.event);
        if (entry === undefined || seen.has(entry)) continue;
        owner.allocation?.reserve(192, "source-input-route-reading-entry");
        seen.add(entry);
        entries.push(entry);
      }
    for (const line of gameplayInputRouteReadingLines(
      { route, anchors: route.anchors, entries },
      reading,
      owner,
      "source",
    ))
      lines.push(line);
  }
  lines.push(
    "原读取、掩码和路径分别保留资格；数据供值与更新发生背景分别阅读，真实按键效果和胜负仍未知。",
    "自动输入来源路线结束。",
  );
  return gameplayJoin(owner.allocation, "source-input-route-body", lines, "\n");
}
