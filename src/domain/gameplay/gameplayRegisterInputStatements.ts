import type { GameplayRegisterInput } from "./cartridgeGameplay.js";
import type { GameplayStatement } from "./gameplayExplanation.js";
import { controlDescription, type Labels } from "./gameplayDraftLabels.js";
import { gameplayEffectId, gameplayInputId } from "./gameplayMechanicGraph.js";

import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayText } from "./gameplayAllocationCollections.js";
import {
  gameplayInputUse,
  type GameplayInputUse,
} from "./gameplayInputConditionNarrative.js";

type Use = { readonly point_id: string; readonly input: GameplayRegisterInput };
export type GameplayRegisterInputNarrative = {
  point_id: string;
  statement: GameplayStatement;
  input_use: GameplayInputUse;
};

export function indexGameplayRegisterInputNarratives(
  narratives: readonly GameplayRegisterInputNarrative[],
  labels: Labels,
) {
  labels.allocation?.reserve(
    128 + narratives.length * 256,
    "draft-register-input-index",
  );
  const points = new Map<string, GameplayRegisterInputNarrative[]>();
  for (const narrative of narratives) {
    const group = points.get(narrative.point_id) ?? [];
    group.push(narrative);
    points.set(narrative.point_id, group);
  }
  return points;
}
/** One proved accumulator-input use; neither a RAM copy nor an output-bit influence claim. */
export function gameplayRegisterInputNarratives(
  uses: readonly Use[],
  labels: Labels,
  scope: ReadonlySet<string>,
): GameplayRegisterInputNarrative[] {
  return uses
    .filter(
      (use) => scope.has(use.point_id) && scope.has(use.input.input_point_id),
    )
    .map(({ point_id, input }) => {
      const control = controlDescription(
        { access_ref: input.input_ref, mask: input.mask },
        labels,
        "来源字节掩码",
      );
      const statement: GameplayStatement = {
        topic: "controls",
        text: gameplayText(
          labels.allocation,
          "draft-register-input-text",
        )`寄存器操作数来源：${control.text} 经已保留的局部值传递，作为更新的 A 逻辑${input.byte_position === 0 ? "低" : "高"}字节输入；该来源说明本身不单独证明目标 RAM 的结果位关系或最终判断变化。`,
        basis:
          control.annotations.length === 0
            ? "static-derivation"
            : "caller-interpretation",
        verification:
          control.annotations.length === 0
            ? "machine-evidence"
            : "unverified-meaning",
        source_refs: gameplayReferences(
          labels.allocation,
          "draft-register-input",
          [input.input_ref],
          input.source_refs,
          control.source_refs,
        ),
        annotation_ids: control.annotations,
        mechanic_node_ids: [
          gameplayInputId(input.input_ref),
          gameplayEffectId(point_id),
        ],
      };
      return {
        point_id,
        statement,
        input_use: gameplayInputUse(
          { access_ref: input.input_ref, mask: input.mask },
          statement,
          labels.allocation,
        ),
      };
    });
}
