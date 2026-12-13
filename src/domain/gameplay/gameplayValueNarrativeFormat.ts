import type { GameplayStatement } from "./gameplayExplanation.js";
import type { GameplayValueByteFact } from "./gameplayValueProvenance.js";
import type { Labels } from "./gameplayDraftLabels.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import { gameplayAccessValueText } from "./gameplayStateChangeStatements.js";
export const gameplayValueOperationNames = {
  ADC: "带进位加法",
  SBC: "带借位减法",
  AND: "按位与",
  ORA: "按位或",
  EOR: "按位异或",
};
export const gameplayValueUnaryNames = {
  ASL: "左移",
  LSR: "逻辑右移",
  ROL: "带进位左旋",
  ROR: "带进位右旋",
  INC: "递增",
  DEC: "递减",
  INX: "递增",
  DEX: "递减",
  INY: "递增",
  DEY: "递减",
};

const byteName = (position: number) => (position === 0 ? "低字节" : "高字节");

export function gameplayValueTupleText(
  values: readonly GameplayValueByteFact[],
  labels: Labels,
) {
  labels.allocation?.reserve(128 + values.length * 64, "draft-value-byte-list");
  return gameplayJoin(
    labels.allocation,
    "draft-value-byte-values",
    values.map(
      (fact, index) =>
        gameplayText(
          labels.allocation,
          "draft-value-byte-value",
        )`${values.length === 2 ? `${byteName(index)} ` : ""}${gameplayAccessValueText(fact)}`,
    ),
    "、",
  );
}

export function gameplayValueMachineStatement(
  text: string,
  refs: Iterable<string>,
  nodes: Iterable<string>,
  labels: Labels,
): GameplayStatement {
  labels.allocation?.reserve(256, "draft-value-statement");
  return {
    topic: "mechanic",
    text,
    basis: "static-derivation",
    verification: "machine-evidence",
    annotation_ids: [],
    source_refs: gameplayReferences(
      labels.allocation,
      "draft-value-proof",
      refs,
    ),
    mechanic_node_ids: gameplayReferences(
      labels.allocation,
      "draft-value-nodes",
      nodes,
    ),
  };
}
