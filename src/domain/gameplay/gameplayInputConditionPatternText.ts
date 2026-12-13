import type {
  GameplayInputConditionPattern,
  GameplayInputConditionPatternLiteral,
} from "./gameplayInputConditionPatterns.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";

type Owner = {
  context: GameplayInputConditionPattern["context"];
  rule: GameplayInputConditionPattern["rule"];
  allocation?: GameplayAllocation | undefined;
};

function literal(
  part: GameplayInputConditionPatternLiteral,
  owner: Owner,
): string {
  owner.allocation?.reserve(
    256 + part.read.source_ref.length * 4,
    "input-condition-pattern-literal-key",
  );
  return gameplayText(
    owner.allocation,
    "input-condition-pattern-literal-text",
  )`原读取 ${part.read.source_ref} 的位 ${part.bit} = ${part.value}`;
}

function list(
  parts: readonly GameplayInputConditionPatternLiteral[],
  owner: Owner,
  separator: string,
): string {
  owner.allocation?.reserve(
    128 + parts.length * 256,
    "input-condition-pattern-literal-lines",
  );
  return gameplayJoin(
    owner.allocation,
    "input-condition-pattern-literal-list",
    parts.map((part) => literal(part, owner)),
    separator,
  );
}

function relation(
  pattern: GameplayInputConditionPattern,
  owner: Owner,
): readonly string[] {
  const text = gameplayText(owner.allocation, "input-condition-pattern-text");
  if (pattern.kind === "constant")
    return [
      text`原参数域内，该判断公式${pattern.constant ? "恒真" : "恒假"}；这不表示代码必然到达或执行。`,
    ];
  if (pattern.kind === "literal" || pattern.kind === "all") {
    if (pattern.all?.equivalent !== true)
      throw new TypeError("Complete input conjunction lacks equivalence proof");
    return [
      text`完整合取条件：${list(pattern.necessary, owner, "；并且 ")}。这些原读取位条件的合取与该原判断公式等价。`,
    ];
  }
  if (pattern.kind === "any") {
    if (pattern.any?.equivalent !== true)
      throw new TypeError("Complete input disjunction lacks equivalence proof");
    return [
      text`完整析取条件：${list(pattern.sufficient, owner, "；或者 ")}。任一所列原读取位条件成立即满足原公式，所列析取与该公式等价。`,
    ];
  }
  const lines: string[] = [];
  if (pattern.necessary.length > 0)
    lines.push(
      text`必要输入位：${list(pattern.necessary, owner, "；并且 ")}。原条件成立必满足这些位，原公式仍有其他约束；未将这些必要位当作完整充分条件。`,
    );
  if (pattern.sufficient.length > 0)
    lines.push(
      text`逐项充分输入位：${list(pattern.sufficient, owner, "；或者 ")}。每项单独足以使原公式成立，所列情形尚未穷尽该公式的接受条件。`,
    );
  return lines;
}

/** Logical combinations belong to one original condition, never merged historical gates. */
export function gameplayInputConditionPatternLines(
  pattern: GameplayInputConditionPattern,
  original: Owner,
): readonly string[] {
  const allocation = original.allocation ?? original.context.labels.allocation;
  allocation?.reserve(768, "input-condition-pattern-lines");
  if (
    pattern.context.index !== original.context.index ||
    pattern.context.scope !== original.context.scope ||
    pattern.context.labels !== original.context.labels ||
    pattern.rule !== original.rule
  )
    throw new TypeError("Input pattern belongs to another original condition");
  const owner = {
      ...original,
      allocation,
    },
    text = gameplayText(allocation, "input-condition-pattern-text"),
    lines = [
      "输入组合条件：",
      text`原出口 ${pattern.rule.edge_ref}；以下关系只针对该原判断公式。`,
      ...relation(pattern, owner),
    ];
  if (pattern.rule.condition.outcome_basis === "caller-branch-choice")
    lines.push("该原出口保留调用者显式选路假设。");
  lines.push(
    text`原关系依据：${gameplayJoin(allocation, "input-condition-pattern-proof", pattern.source_refs, "、")}。`,
    "各次原读取、原模式假设和未知来源保留各自资格；公式关系不证明跨读取同时按键、实际动作执行或游戏胜负。",
    "输入组合条件结束。",
  );
  return lines;
}
