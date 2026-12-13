import type { GameplayPlayGuideOwnerQuery } from "./gameplayPlayGuideTypes.js";
import { controlKey } from "./gameplayDraftLabels.js";
import { gameplayConditionText } from "./gameplayConditionText.js";
import { gameplayText } from "./gameplayAllocationCollections.js";
import type { GameplayInputUse } from "./gameplayInputConditionNarrative.js";
import { gameplayEffectControlInScope } from "./gameplayDraftEffectControls.js";
import { gameplayStateChangeDescription } from "./gameplayStateChangeStatements.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import type { GameplayEffect } from "./cartridgeGameplay.js";
import type { GameplayEffectControl } from "./gameplayEffectControl.js";
import { scopedGameplayEffectControlRule } from "./gameplayEffectControlNarrative.js";

export type GameplayPlayGuideControl = {
  packet: GameplayEffectControl;
  guard: ReturnType<typeof scopedGameplayEffectControlRule>;
  effect: GameplayEffect;
};

const hex = (value: number) => `$${value.toString(16).toUpperCase()}`;
function sourceInput(
  query: GameplayPlayGuideOwnerQuery,
  use: GameplayInputUse,
) {
  const candidate = query.index.inputs.get(use.access_ref),
    read = query.index.accesses.get(use.access_ref);
  return candidate !== undefined &&
    read?.kind === "read" &&
    read.purpose === "data" &&
    read.source_ref === use.access_ref &&
    candidate.point_id === read.point_id &&
    query.scope.has(read.point_id)
    ? candidate
    : undefined;
}
function inputLines(query: GameplayPlayGuideOwnerQuery): string[] {
  const { owner, labels, allocation } = query;
  allocation?.reserve(
    256 + owner.input_uses.length * 384 + owner.inputs_and_guards.length * 192,
    "draft-play-guide-inputs",
  );
  const seen = new Set<string>(),
    lines: string[] = [],
    layouts = new Set<string>();
  for (const part of owner.inputs_and_guards) {
    const layout = part.input_layout;
    if (layout === undefined) continue;
    allocation?.reserve(
      192 + layout.access_ref.length * 2,
      "draft-play-guide-layout-key",
    );
    layouts.add(controlKey(layout.access_ref, layout.mask));
  }
  for (const use of owner.input_uses) {
    const candidate = sourceInput(query, use);
    if (candidate === undefined) continue;
    allocation?.reserve(
      192 + use.access_ref.length * 2,
      "draft-play-guide-input-key",
    );
    const key = controlKey(use.access_ref, use.mask);
    if (seen.has(key)) continue;
    allocation?.reserve(256, "draft-play-guide-input");
    seen.add(key);
    const text = gameplayText(allocation, "draft-play-guide-input-text"),
      mask =
        use.mask === null ? "整字节，掩码未限定" : `来源掩码 ${hex(use.mask)}`,
      address =
        candidate.cpu_address === null
          ? "地址未知"
          : hex(candidate.cpu_address);
    lines.push(text`读取 ${seen.size}：${address}（${mask}）`);
    const binding = candidate.button_mapping;
    if (
      binding !== null &&
      binding.access_ref === use.access_ref &&
      binding.mask === use.mask
    )
      lines.push(
        text`条件化样本：标准手柄端口 ${binding.port} 的 ${binding.button}（非实机观察）`,
      );
    const caller = labels.controls.get(key);
    if (caller !== undefined)
      lines.push(text`调用者按键解释（待验证）：${caller.button}`);
    if (layouts.has(key))
      lines.push(
        "硬件布局假设（待验证）：标准手柄自动读取；设备、采样完成及协议未知",
      );
  }
  return lines;
}
function originalContext(
  query: GameplayPlayGuideOwnerQuery,
  context: GameplayPlayGuideOwnerQuery["owner"]["context_rules"][number],
  covered: ReadonlySet<string>,
) {
  return (
    context.edge_ref !== query.owner.condition_ref &&
    !covered.has(context.edge_ref) &&
    query.index.rules.get(context.edge_ref) === context &&
    context.admission === "followed" &&
    query.scope.has(context.branch.id)
  );
}
function historicalLines(query: GameplayPlayGuideOwnerQuery): string[] {
  const { owner, index, scope, allocation } = query;
  allocation?.reserve(
    256 + (owner.context_rules.length + owner.inputs_and_guards.length) * 256,
    "draft-play-guide-history",
  );
  const lines: string[] = [],
    seen = new Set<string>(),
    covered = new Set<string>(),
    text = gameplayText(allocation, "draft-play-guide-history-text");
  for (const part of owner.inputs_and_guards) {
    const path = part.guard_path;
    if (path === undefined) continue;
    const from = index.rules.get(path.from_edge_ref),
      to = index.rules.get(path.to_edge_ref);
    if (
      from?.admission !== "followed" ||
      to?.admission !== "followed" ||
      !scope.has(from.branch.id) ||
      !scope.has(to.branch.id)
    )
      continue;
    allocation?.reserve(
      256 +
        (path.qualification.length +
          path.from_edge_ref.length +
          path.to_edge_ref.length +
          2) *
          2,
      "draft-play-guide-history-path",
    );
    const key = `${path.qualification}:${path.from_edge_ref}:${path.to_edge_ref}`;
    if (seen.has(key)) continue;
    seen.add(key);
    covered.add(path.from_edge_ref);
    covered.add(path.to_edge_ref);
    const qualification =
        path.qualification === "conditional-trace-path-order"
          ? "条件化轨迹"
          : "局部发现",
      destination =
        to.edge_ref === owner.condition_ref
          ? "本判断"
          : text`${to.branch.id}：${gameplayConditionText(to.condition)}`;
    lines.push(
      text`原路径（${qualification}）：先前 ${from.branch.id} 的 ${gameplayConditionText(from.condition)}；随后到 ${destination}`,
    );
  }
  for (const context of owner.context_rules) {
    if (!originalContext(query, context, covered)) continue;
    allocation?.reserve(192, "draft-play-guide-history-rule");
    lines.push(
      text`先前条件 ${context.branch.id}：${gameplayConditionText(context.condition)}`,
    );
  }
  return lines;
}

/** Exact masks own input names; historical records never widen their role. */
function controlLines(query: GameplayPlayGuideOwnerQuery) {
  const allocation = query.allocation,
    lines: string[] = [],
    scoped: GameplayPlayGuideControl[] = [];
  allocation?.reserve(
    256 +
      (query.owner.effect_controls?.length ?? 0) * 256 +
      (query.control_target_frontiers?.length ?? 0) * 192,
    "draft-play-guide-effect-controls",
  );
  const text = gameplayText(allocation, "draft-play-guide-effect-control-text");
  const frontiers = new Map(
    (query.control_target_frontiers ?? []).map((certificate) => [
      certificate.edge_ref,
      certificate,
    ]),
  );
  for (const packet of query.owner.effect_controls ?? []) {
    allocation?.reserve(
      64 + packet.effect_point_id.length * 2,
      "draft-play-guide-effect-control-identity",
    );
    const guard = query.index.rules.get(packet.guard_edge_ref),
      opposite = query.index.rules.get(packet.opposite_edge_ref),
      effect = query.index.effects.get(
        gameplayEffectId(packet.effect_point_id),
      );
    if (
      guard?.admission !== "followed" ||
      opposite?.admission !== "followed" ||
      guard.branch.id !== opposite.branch.id ||
      effect === undefined ||
      !query.scope.has(guard.branch.id) ||
      !gameplayEffectControlInScope(packet, query.scope, frontiers)
    )
      continue;
    allocation?.reserve(
      256 + guard.condition.subjects.length * 128,
      "draft-play-guide-scoped-control",
    );
    scoped.push({
      packet,
      guard: scopedGameplayEffectControlRule({
        guard,
        scope: query.scope,
        accesses: query.index.accesses,
      }),
      effect,
    });
    const description = gameplayStateChangeDescription(effect, {
      labels: query.labels,
      accesses: query.index.accesses,
    });
    lines.push(
      text`${guard.branch.id}：${gameplayConditionText(guard.condition)}（${guard.condition.outcome_basis === "caller-branch-choice" ? "调用者选路假设" : "原条件"}）；共享 ROM 代码边界之前仅该侧可到原更新候选指令 ${effect.point.id}。${description.text}；仍可能受后续条件限制，不保证执行，原写入不确定性保留。`,
    );
  }
  return { lines, scoped };
}

export function gameplayPlayGuideInputs(query: GameplayPlayGuideOwnerQuery) {
  const controls = controlLines(query);
  return {
    inputs: inputLines(query),
    history: historicalLines(query),
    controls: controls.lines,
    scoped_controls: controls.scoped,
  };
}
