import type { GameplayInputStateLink } from "./cartridgeGameplay.js";
import type { GameplayStatement } from "./gameplayExplanation.js";
import {
  controlDescription,
  variableLabel,
  type Labels,
} from "./gameplayDraftLabels.js";
import {
  gameplayInputId,
  gameplayMemoryWriteId,
  gameplayVariableId,
} from "./gameplayMechanicGraph.js";

import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayText } from "./gameplayAllocationCollections.js";

export type GameplayInputWriteStatement = {
  readonly link: GameplayInputStateLink;
  readonly statement: GameplayStatement;
};
const hex = (value: number) => `$${value.toString(16).toUpperCase()}`;

/** Scope and label one actual input write once, before using it in a later chain. */
export function gameplayInputWriteStatements(
  links: readonly GameplayInputStateLink[],
  labels: Labels,
  scope: ReadonlySet<string>,
): ReadonlyMap<string, GameplayInputWriteStatement> {
  const statements = new Map<string, GameplayInputWriteStatement>();
  for (const link of links) {
    if (!scope.has(link.input_point_id) || !scope.has(link.write_point_id))
      continue;
    const control = controlDescription(
      { access_ref: link.input_ref, mask: link.mask },
      labels,
      "取值掩码",
    );
    const target = variableLabel(
      labels,
      link.space,
      link.address,
      link.write_point_id,
    );
    const annotations = [
      ...new Set([...control.annotations, ...target.annotations]),
    ];
    statements.set(link.write_ref, {
      link,
      statement: {
        topic: "controls",
        text: gameplayText(
          labels.allocation,
          "draft-input-copy-text",
        )`输入状态写入：${control.text} 的值${link.relation === "local-copy" ? "经局部复制后" : gameplayText(labels.allocation, "draft-input-copy-mask")`按掩码 ${hex(link.mask)} 处理后`}写入 ${target.text}。`,
        basis:
          annotations.length === 0
            ? "static-derivation"
            : "caller-interpretation",
        verification:
          annotations.length === 0 ? "machine-evidence" : "unverified-meaning",
        source_refs: gameplayReferences(
          labels.allocation,
          "draft-input-copy",
          [link.input_ref, link.write_ref],
          link.source_refs,
          control.source_refs,
        ),
        annotation_ids: annotations,
        mechanic_node_ids: [
          gameplayInputId(link.input_ref),
          gameplayMemoryWriteId(link.write_ref),
          gameplayVariableId(link.space, link.address),
        ],
      },
    });
  }
  return statements;
}

/** A narrowed control name belongs to the proved condition mask, not the raw copy. */
export function gameplayInputContributionStatement(
  input: GameplayInputWriteStatement,
  mask: number | null,
  labels: Labels,
): GameplayStatement {
  const control = controlDescription(
    { access_ref: input.link.input_ref, mask },
    labels,
  );
  const annotation_ids = [
    ...new Set([...input.statement.annotation_ids, ...control.annotations]),
  ];
  return {
    ...input.statement,
    text: gameplayText(
      labels.allocation,
      "draft-input-contribution-text",
    )`${input.statement.text}其中，与此判断有关的输入位来自 ${control.text}。`,
    basis:
      annotation_ids.length === 0
        ? "static-derivation"
        : "caller-interpretation",
    verification:
      annotation_ids.length === 0 ? "machine-evidence" : "unverified-meaning",
    source_refs: gameplayReferences(
      labels.allocation,
      "draft-input-contribution",
      input.statement.source_refs,
      control.source_refs,
    ),
    annotation_ids,
  };
}
