import { gameplayInputRouteReadingLines } from "./gameplayInputRouteReading.js";
import type { GameplayComparisonVerificationPlan } from "./gameplayComparisonVerificationPlans.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import { controlDescription } from "./gameplayDraftLabels.js";
import { gameplayAccessValueText } from "./gameplayStateChangeStatements.js";
import { gameplayComparisonBasisText } from "./gameplayComparisonText.js";

type Owner = {
  allocation?: GameplayAllocation | undefined;
  checkCancelled?: (() => void) | undefined;
};
type Plan = GameplayComparisonVerificationPlan;
type Side = Plan["left"];
type Selection = Side["selections"][number];
const gaps = {
  "reading-unavailable": "本侧原玩法阅读上下文不可用",
  "input-unpaired": "本侧原输入读取尚未配对",
  "input-unqualified": "本侧输入读取资格未认证",
  "input-outside-scope": "本侧原输入锚不在所选范围内",
  "control-task-missing": "本侧缺少精确读取和掩码的核查项",
  "input-anchor-missing": "本侧核查项缺少原输入锚",
  "route-unqualified": "本侧原核查路线资格不足",
  "continuation-unavailable": "本侧缺少合格的后续路径接续",
  "candidate-missing": "本侧原路线尚无候选结果解释",
};

function selectionLines(
  selection: Selection,
  side: Side,
  owner: Owner,
): readonly string[] {
  owner.checkCancelled?.();
  if (side.reading === null) return [];
  const text = gameplayText(owner.allocation, "comparison-plan-route-text");
  owner.allocation?.reserve(256, "comparison-plan-route-heading");
  const heading =
    selection.kind === "caller-task"
      ? text`原核查项 ${selection.task_position + 1}（待验证）：${selection.route.task.question}`
      : "来源认证的输入路线（无调用者任务）";
  return [
    heading,
    ...gameplayInputRouteReadingLines(selection, side.reading, owner),
  ];
}

function sideLines(
  side: Side,
  name: string,
  plan: Plan,
  owner: Owner,
): readonly string[] {
  owner.checkCancelled?.();
  owner.allocation?.reserve(
    512 + side.selections.length * 128,
    "comparison-plan-side-lines",
  );
  const text = gameplayText(owner.allocation, "comparison-plan-side-text"),
    lines = [text`${name}独立核查（来源 ${side.source_evidence_id}）：`];
  if (side.input !== null) {
    owner.allocation?.reserve(
      256 + side.input.source_ref.length * 4,
      "comparison-plan-control-label-key",
    );
    const input = side.input,
      qualified = side.selections.some((selection) =>
        selection.anchors.some(
          (anchor) =>
            anchor.input?.read === input &&
            anchor.input.mask_known &&
            anchor.input.mask === plan.mask &&
            anchor.role !== null,
        ),
      );
    const label =
      side.reading !== null && plan.mask_known && qualified
        ? controlDescription(
            { access_ref: side.input.source_ref, mask: plan.mask },
            { ...side.reading.query.labels, allocation: owner.allocation },
          ).text
        : "按键身份未知";
    lines.push(
      text`本侧输入：${side.input.source_ref}；${gameplayAccessValueText(side.input)}；${label}。`,
    );
  }
  if (side.selections.length === 0)
    lines.push("尚无本侧原输入锚认证的后续核查路线，关联保持未知。");
  for (const selection of side.selections)
    for (const line of selectionLines(selection, side, owner)) lines.push(line);
  for (const gap of side.gaps) {
    owner.checkCancelled?.();
    lines.push(text`关联缺口：${gaps[gap]}。`);
  }
  return lines;
}

function maskText(plan: Plan, owner: Owner): string {
  if (!plan.mask_known) return "掩码尚未认证";
  const text = gameplayText(owner.allocation, "comparison-plan-mask-text"),
    origin = plan.mask_origin === "source" ? "来源认证掩码" : "核查项所选掩码";
  return text`${origin} ${plan.mask === null ? "整项读取" : plan.mask}`;
}

/** One input experiment links independent original side routes; no suffix events are paired. */
export function gameplayComparisonVerificationPlanText(
  plans: readonly Plan[],
  original: Owner = {},
): string {
  if (plans.length === 0) return "";
  const owner = {
    ...original,
    allocation:
      original.allocation ??
      plans[0]?.left.reading?.query.labels.allocation ??
      plans[0]?.right.reading?.query.labels.allocation,
  };
  owner.checkCancelled?.();
  owner.allocation?.reserve(1024 + plans.length * 256, "comparison-plan-text");
  const text = gameplayText(owner.allocation, "comparison-plan-text-line"),
    lines = ["输入实验核查说明"];
  for (const plan of plans) {
    owner.checkCancelled?.();
    lines.push(
      text`原始输入对照 ${plan.paired_event_index + 1}/${plan.access_pair_index + 1}；${maskText(plan, owner)}。`,
      text`对照基础：${gameplayComparisonBasisText[plan.basis.assumptions.basis]}；${plan.basis.controlled ? "受控模型输入条件" : "假设场景，输入归因未知"}；${plan.basis.difference === "known-different" ? "本掩码已保留已知读取差异" : plan.basis.difference === "no-known-difference" ? "本掩码未保留已知读取差异" : "本掩码的读取差异未知"}。`,
    );
    for (const line of sideLines(plan.left, "左侧", plan, owner))
      lines.push(line);
    for (const line of sideLines(plan.right, "右侧", plan, owner))
      lines.push(line);
  }
  lines.push(
    "以上是既定模型中分别保留的核查路线；完整公式见各侧原玩法条目，实际按键作用与游戏结果仍待验证。",
    "输入实验核查说明结束。",
  );
  return gameplayJoin(
    owner.allocation,
    "comparison-plan-text-body",
    lines,
    "\n",
  );
}
