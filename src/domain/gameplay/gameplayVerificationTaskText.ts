import type { GameplayVerificationTask } from "./gameplayVerificationTaskContract.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";

/** Navigation retains the original numbered relation/state views and their qualifications. */
export function gameplayVerificationTasksText(
  tasks: readonly GameplayVerificationTask[],
  allocation?: GameplayAllocation,
): string {
  allocation?.reserve(
    256 + tasks.length * 128,
    "draft-verification-task-lines",
  );
  const text = gameplayText(allocation, "draft-verification-checklist-text"),
    references = (values: readonly number[], noun: string) => {
      allocation?.reserve(
        128 + values.length * 64,
        "draft-verification-navigation",
      );
      return gameplayJoin(
        allocation,
        "draft-verification-navigation-text",
        values.map((index) => text`${noun} ${index + 1}`),
        "、",
      );
    };
  return gameplayJoin(
    allocation,
    "draft-verification-checklist",
    [
      "待核查清单",
      "以下问题均未验证。已有数值和判断见对应关联视图、状态速览及原始说明；核查结果尚未作为玩法事实写入。",
      tasks.length === 0
        ? "本范围尚无足以列出具体核查项的规则或含义线索。"
        : gameplayJoin(
            allocation,
            "draft-verification-items",
            tasks.map((task, index) =>
              gameplayJoin(
                allocation,
                "draft-verification-item",
                [
                  text`核查 ${index + 1}（待验证）：${task.question}`,
                  text`对应关联视图：${task.rule_summary_indices.length === 0 ? "尚无精确关联，需补充证据。" : references(task.rule_summary_indices, "关联视图")}`,
                  text`对应状态：${task.state_summary_indices.length === 0 ? "尚无已保留关联。" : references(task.state_summary_indices, "状态")}`,
                  text`依据：${references(task.statement_indices, "原始说明")}`,
                  text`核查方式：${task.suggested_check}`,
                ],
                "\n",
              ),
            ),
            "\n\n",
          ),
    ],
    "\n",
  );
}
