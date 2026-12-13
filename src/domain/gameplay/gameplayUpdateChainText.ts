import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayEffect } from "./cartridgeGameplay.js";
import type {
  GameplayGameInput,
  GameplayStatement,
} from "./gameplayExplanation.js";
import type {
  GameplayCausalSlice,
  GameplayCausalStop,
} from "./gameplayCausalSlice.js";
import { outcomeNames, type Labels } from "./gameplayDraftLabels.js";
import { gameplayMemoryFlowQualificationText } from "./gameplayMemoryFlow.js";
import { gameplayStateChangeDescription } from "./gameplayStateChangeStatements.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";

const stopNames: Record<
  Exclude<GameplayCausalStop["reason"], "store">,
  string
> = {
  "missing-flow": "缺少实际写入到读取的证明",
  "missing-writer": "缺少对应写入事件的完整元数据",
  "out-of-scope": "上游来源超出此游戏草稿范围",
  qualification: "来源的路径资格不同",
  "uncertain-write": "写入是否发生尚未确定",
  "non-rmw": "未保留继续回溯所需的读改写记录",
  dummy: "总线中间写入不作为新的更新结果",
  "missing-operands": "原更新操作数未完整保留",
  "missing-value": "缺少对应的原始寄存器值来源",
  "unknown-value": "更早的寄存器值来源未保留",
  cycle: "上游事件引用形成循环，未展开循环顺序",
};

export function gameplayCausalBoundaryTexts(
  stops: readonly GameplayCausalStop[],
  allocation?: GameplayAllocation,
) {
  allocation?.reserve(256 + stops.length * 128, "draft-causal-boundary-text");
  return [
    ...new Set(
      stops.flatMap((stop) =>
        stop.reason === "store" ? [] : [stopNames[stop.reason]],
      ),
    ),
  ];
}

function inputCoverage(
  copies: readonly GameplayStatement[],
  registers: readonly GameplayStatement[],
  packed: boolean,
  values: boolean,
) {
  if (values)
    return (
      "这里只串联已保留的寄存器值来源、运算输入与实际 RAM 读写；未列出的值产生过程仍未知。未列出的寄存器、进位等其他运算输入未在此展开。未证明输入位对最终判断的贡献或按键的反事实作用。" +
      (copies.length === 0
        ? ""
        : "更新实际读取了这些输入写入来源；这不表示复制了原输入。")
    );
  if (packed)
    return "这里只展开所列位来源关系及实际 RAM 读写；其余运算输入和按键对完整判断、游戏结果的影响仍待验证。";
  const registerCoverage =
    registers.length === 0
      ? "这里只串联已保留的 RAM 操作数和写入来源；寄存器、进位等其他运算输入未在此展开。"
      : "这里只串联已保留的 RAM 操作数、写入来源及所列 A 寄存器输入；未列出的寄存器、进位等运算输入未在此展开。所列输入作为寄存器操作数参与更新，未证明输入位对最终判断的贡献或按键的反事实作用。";
  return (
    registerCoverage +
    (copies.length === 0
      ? ""
      : "更新实际读取了这些输入写入来源；这不表示复制了原输入，也未证明输入位对最终判断的贡献或按键的反事实作用。")
  );
}

function updateText(
  labels: Labels,
  values: readonly { text: string }[],
  separator = "",
) {
  return gameplayJoin(
    labels.allocation,
    "draft-update-text",
    values.map((value) => value.text),
    separator,
  );
}

function updateOutcomeText(
  outcomes: readonly GameplayGameInput["outcomes"][number][],
  labels: Labels,
) {
  return gameplayJoin(
    labels.allocation,
    "draft-update-outcomes",
    outcomes.map(
      (outcome) =>
        gameplayText(
          labels.allocation,
          "draft-update-outcomes",
        )`调用者将此后续条件解释为候选${outcomeNames[outcome.kind]}：${outcome.description}（待验证）。`,
    ),
    "",
  );
}

function updateRecordText(
  slice: GameplayCausalSlice,
  changes: readonly GameplayEffect[],
  count: number,
) {
  if (slice.cyclic)
    return slice.terminal_flows.length > 0
      ? "仅保留已证明的终端写入和读取，不把循环展示为执行顺序。"
      : "仅保留已证明的终端事实，不把循环展示为执行顺序。";
  if (changes.length > 0 || slice.value_conditions.length === 0)
    return `这些实际读写关系包含 ${count} 次更新（按分析点去重）：`;
  if (slice.register_results.length > 0)
    return "此链中的更新值经原加载或传递结果产生分支标志，未记录实际 RAM 写入：";
  return slice.value_comparisons.length === 0
    ? "此链直接由寄存器运算产生分支标志，未记录实际 RAM 写入："
    : "此链由寄存器值进入原比较，再由比较标志参与判断；未记录实际 RAM 写入：";
}

function chainQualifications(slice: GameplayCausalSlice) {
  const qualifications = [
    ...(slice.address_selections.length === 0
      ? []
      : [
          slice.address_selections.some(
            (selection) => selection.addressing_mode === "indirect",
          )
            ? "原生 ROM 指针选址"
            : "原生 ROM 索引选址",
        ]),
    ...(slice.qualification === null
      ? []
      : [gameplayMemoryFlowQualificationText(slice.qualification)]),
    ...(slice.memory_result === null
      ? []
      : [
          slice.memory_result.qualification ===
          "conditional-trace-memory-result"
            ? "条件化轨迹中的读改写结果标志"
            : "局部代码发现中的读改写结果标志",
        ]),
    ...(slice.value_conditions.length === 0
      ? []
      : [
          slice.value_qualification === "conditional-trace-register-value"
            ? "条件化轨迹中的寄存器值来源"
            : "局部代码发现中的寄存器值来源",
        ]),
  ];
  return qualifications.join("；");
}

type UpdateTextFacts = {
  inputs: readonly GameplayStatement[];
  bitInputs: readonly string[];
  bitResults: readonly GameplayStatement[];
  copies: readonly GameplayStatement[];
  registers: readonly GameplayStatement[];
  hasPacked: boolean;
  valueStatements: readonly GameplayStatement[];
  changes: readonly GameplayEffect[];
  descriptions: ReturnType<typeof gameplayStateChangeDescription>[];
  owners: GameplayStatement[];
  target: GameplayStatement;
  outcomes: GameplayGameInput["outcomes"];
  connections: readonly { text: string }[];
  boundaries: string[];
};
export function gameplayUpdateChainText(
  labels: Labels,
  slice: GameplayCausalSlice,
  facts: UpdateTextFacts,
) {
  const {
    changes,
    inputs,
    bitInputs,
    owners,
    descriptions,
    connections,
    target,
    bitResults,
    outcomes,
    boundaries,
    copies,
    registers,
    hasPacked,
    valueStatements,
  } = facts;
  const count = changes.filter((change) =>
    change.write_facts.some(
      (fact) => fact.phase === "rmw-result" && fact.certainty === "definite",
    ),
  ).length;
  const qualification = chainQualifications(slice);
  const valueCount = new Set(
    slice.value_nodes
      .filter(
        (node) =>
          node.kind === "arithmetic" ||
          node.kind === "logical" ||
          node.kind === "unary",
      )
      .map((node) => node.point_id),
  ).size;
  const outcomeText = updateOutcomeText(outcomes, labels);
  const stopText =
    boundaries.length === 0 ? "" : `回溯边界：${boundaries.join("；")}。`;
  return gameplayJoin(
    labels.allocation,
    "draft-update-text",
    [
      `${inputs.length + bitInputs.length === 0 ? "状态更新链" : "输入来源与状态更新链"}（${qualification}）：`,
      updateText(labels, inputs, ""),
      updateText(labels, owners, ""),
      updateRecordText(slice, changes, count),
      updateText(labels, descriptions, "；"),
      "。",
      valueCount === 0
        ? ""
        : `另保留 ${valueCount} 个寄存器运算分析点；它们与 RAM 写入分别计数。`,
      updateText(labels, valueStatements, ""),
      updateText(labels, connections, "；"),
      slice.memory_result !== null
        ? "。以上为关联记录，不代表完整执行顺序；所列原读改写结果产生的标志参与以下判断，操作前读取作为更新输入。"
        : slice.value_conditions.length === 0
          ? "。以上为关联记录，不代表完整执行顺序；其中，终端条件所引用的实际读取参与以下判断。"
          : slice.value_comparisons.length > 0
            ? "。以上为关联记录，不代表完整执行顺序；所列值进入原比较，其标志参与以下判断。"
            : slice.register_results.length > 0
              ? "。以上为关联记录，不代表完整执行顺序；所列原加载或传递结果产生的标志参与以下判断。"
              : "。以上为关联记录，不代表完整执行顺序；所列原运算产生的标志参与以下判断。",
      target.text,
      updateText(labels, bitResults, ""),
      outcomeText,
      stopText,
      inputCoverage(copies, registers, hasPacked, slice.value_nodes.length > 0),
      slice.address_selections.length === 0
        ? ""
        : slice.address_selections.some(
              (selection) => selection.addressing_mode === "indirect",
            )
          ? "指针与所列索引解释本次读取地址的选择；表项数值与候选玩法含义分别保留其证据和未知。"
          : "索引来源解释本次读取地址的选择；表项数值与候选玩法含义分别保留其证据和未知。",
    ],
    "",
  );
}
