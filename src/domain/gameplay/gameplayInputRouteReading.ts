import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayDraftReading } from "./gameplayDraftReadings.js";
import type { GameplayExplanationEntry } from "./gameplayExplanationEntries.js";
import type {
  GameplayVerificationRoute,
  GameplayVerificationRouteAnchor,
} from "./gameplayVerificationRoutes.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import { gameplayConditionReading } from "./gameplayConditionReading.js";
import { outcomeNames } from "./gameplayDraftLabels.js";
import { gameplayStateChangeDescription } from "./gameplayStateChangeStatements.js";

type Owner = {
  allocation?: GameplayAllocation | undefined;
  checkCancelled?: (() => void) | undefined;
};
type Selection = {
  route: Pick<
    GameplayVerificationRoute,
    "nodes" | "hops" | "candidates" | "stops"
  >;
  anchors: readonly GameplayVerificationRouteAnchor[];
  entries: readonly GameplayExplanationEntry[];
};
const stopNames = {
  "missing-anchor": "缺少原输入锚",
  "navigation-only": "只有导航关系",
  "missing-continuation": "缺少后续路径证书",
  "invalid-continuation": "后续路径证书未通过认证",
  qualification: "路径资格不足",
  cycle: "路径存在循环边界",
  "invalid-task": "原核查项未通过认证",
};
const directions = {
  "write-to-condition": "本次写值参与判断",
  "register-to-condition": "原寄存器供值参与判断",
  "producer-to-condition": "原操作产生的条件",
  "condition-to-update": "更新发生的路径背景",
};
function entryLines(
  selection: Selection,
  reading: GameplayDraftReading,
  owner: Owner,
): readonly string[] {
  owner.allocation?.reserve(
    256 + selection.route.nodes.length * 128 + selection.entries.length * 192,
    "comparison-plan-entry-lines",
  );
  const text = gameplayText(owner.allocation, "comparison-plan-entry-text"),
    labels = { ...reading.query.labels, allocation: owner.allocation },
    rules = new Set(selection.route.nodes.map((node) => node.rule)),
    lines: string[] = [];
  for (const entry of selection.entries) {
    owner.checkCancelled?.();
    for (const write of entry.event.effect.writes)
      owner.allocation?.reserve(
        128 + write.point_id.length * 4,
        "comparison-plan-state-label-key",
      );
    lines.push(
      text`原玩法条目 ${entry.position + 1}，事件 ${entry.event.effect.point.id}：${
        gameplayStateChangeDescription(entry.event.effect, {
          accesses: reading.index.accesses,
          labels,
          allocation: owner.allocation,
        }).text
      }`,
    );
    for (const condition of entry.conditions) {
      if (!rules.has(condition.rule)) continue;
      owner.checkCancelled?.();
      lines.push(
        text`${directions[condition.direction]}：${condition.rule.edge_ref}；${gameplayConditionReading(condition.rule.condition, owner.allocation)}。`,
      );
      for (const write of condition.writes)
        lines.push(
          text`原写入槽：${write.write.source_ref}；原字节位 ${write.slot === null ? "未知" : write.slot}。`,
        );
      for (const read of condition.reads)
        lines.push(text`原读取：${read.source_ref}。`);
    }
  }
  if (selection.entries.length === 0)
    lines.push("尚无本条路线认证的状态更新条目。");
  return lines;
}

export function gameplayInputRouteReadingLines(
  selection: Selection,
  reading: GameplayDraftReading,
  owner: Owner,
  perspective: "comparison" | "source" = "comparison",
): readonly string[] {
  owner.checkCancelled?.();
  const route = selection.route,
    text = gameplayText(owner.allocation, "comparison-plan-route-text");
  owner.allocation?.reserve(
    512 +
      (selection.anchors.length +
        route.hops.length +
        route.candidates.length +
        route.stops.length) *
        192,
    "comparison-plan-route-lines",
  );
  const lines: string[] = [],
    relative = perspective === "comparison" ? "本侧" : "";
  for (const anchor of selection.anchors) {
    owner.checkCancelled?.();
    lines.push(
      text`原输入锚 ${anchor.rule.edge_ref}：${anchor.kind === "condition" ? "输入参与原判断" : anchor.kind === "gate" ? "输入关联更新发生背景" : "原导航关系"}；${gameplayConditionReading(anchor.rule.condition, owner.allocation)}。`,
    );
  }
  for (const hop of route.hops) {
    owner.checkCancelled?.();
    lines.push(
      text`${relative}原路径接续：${hop.from.edge_ref} → ${hop.to.edge_ref}；原路径顺序证书 ${gameplayJoin(owner.allocation, "comparison-plan-hop-proof", hop.packet.source_refs, "、")}。`,
    );
  }
  for (const line of entryLines(selection, reading, owner)) lines.push(line);
  for (const candidate of route.candidates) {
    owner.checkCancelled?.();
    lines.push(
      text`${relative}候选结果（调用者解释，待验证）：${outcomeNames[candidate.outcome.kind]}；${candidate.outcome.description}。原条件 ${candidate.rule.edge_ref}：${gameplayConditionReading(candidate.rule.condition, owner.allocation)}。`,
    );
  }
  if (route.candidates.length === 0)
    lines.push(text`${relative}路线尚无已关联的候选结果解释。`);
  for (const stop of route.stops) {
    owner.checkCancelled?.();
    lines.push(
      text`原路线边界：${stopNames[stop.reason]}${stop.rule === null ? "" : text`；原条件 ${stop.rule.edge_ref}`}。`,
    );
  }
  return lines;
}
