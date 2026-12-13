import type { GameplayInputDataClue } from "./gameplayInputDataClues.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import {
  controlDescription,
  variableLabel,
  type Labels,
} from "./gameplayDraftLabels.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";

type Query = { labels: Labels; allocation?: GameplayAllocation | undefined };
const hex = (value: number) => `$${value.toString(16).toUpperCase()}`;

function pairText(
  clue: Extract<GameplayInputDataClue, { kind: "pair" }>,
  query: Query,
) {
  const { link } = clue,
    allocation = query.allocation;
  allocation?.reserve(
    768 + clue.other_read.source_ref.length * 4,
    "input-data-pair-table",
  );
  const otherBit =
      clue.position === "earlier"
        ? link.later_source_bit
        : link.earlier_source_bit,
    other = controlDescription(
      { access_ref: clue.other_read.source_ref, mask: 1 << otherBit },
      query.labels,
      "来源字节掩码",
    );
  const rows = [0, 1, 2, 3]
      .filter((row) => (link.truth_table & (1 << row)) !== 0)
      .map((row) => `${row >> 1}${row & 1}`),
    table = gameplayJoin(allocation, "input-data-pair-table-text", rows, "、"),
    text = gameplayText(allocation, "input-data-pair-text");
  return text`双输入位函数（${link.relation === "conditional-trace-bit-function" ? "本次条件化追踪" : "本次局部发现路径"}）：本读取是原${clue.position === "earlier" ? "较早" : "较晚"}端，另一端为 ${other.text}；原较早/较晚位取值 ${table} 时本次目标位 ${link.target_bit} 为 1（原表 ${hex(link.truth_table)}）。不证明两帧、按下变化或持续按住。`;
}

function context(clue: GameplayInputDataClue, original: Query): Query {
  const allocation = original.allocation ?? original.labels.allocation;
  allocation?.reserve(
    768 +
      (clue.input_ref.length +
        (clue.kind === "register"
          ? clue.effect.point.id.length
          : clue.write.point_id.length)) *
        4,
    "input-data-clue-text",
  );
  return original.allocation === allocation &&
    original.labels.allocation === allocation
    ? original
    : {
        allocation,
        labels:
          original.labels.allocation === allocation
            ? original.labels
            : { ...original.labels, allocation },
      };
}

/** Text preserves packet equations; no output influence or gameplay meaning is inferred. */
export function gameplayInputDataClueText(
  clue: GameplayInputDataClue,
  original: Query,
): string {
  const query = context(clue, original),
    text = gameplayText(query.allocation, "input-data-clue-line"),
    input = controlDescription(
      { access_ref: clue.input_ref, mask: clue.mask },
      query.labels,
      "来源字节掩码",
    );
  if (clue.kind === "register")
    return text`${input.text}：原寄存器操作数来源，作为原指令 ${clue.effect.point.id} 的 A 逻辑${clue.register_input.byte_position === 0 ? "低" : "高"}字节输入。这是结构来源，不单独证明结果位关系、判断变化或游戏作用；原写入不确定性保留。`;
  const target =
      clue.write.address === null
        ? { text: "原写入目标（地址未知）" }
        : variableLabel(
            query.labels,
            clue.write.space,
            clue.write.address,
            clue.write.point_id,
          ),
    position = clue.effect?.write_facts.find(
      (fact) => fact.write_ref === clue.write.source_ref,
    )?.byte_position,
    slot =
      position === 0 || position === 1
        ? text`（原写入字节 ${position}）`
        : "（原写入字节位置未知）";
  let relation: string;
  if (clue.kind === "copy")
    relation =
      clue.link.relation === "local-copy"
        ? "原字节值经局部复制后写入；来源掩码未限定"
        : text`原来源值按掩码 ${hex(clue.link.mask)} 处理后写入`;
  else if (clue.kind === "result")
    relation = text`原结果位方程（本次局部发现路径）：掩码 ${hex(clue.link.mask)} 内同编号位与来源${clue.link.relation === "local-bit-copy" ? "相同" : "逐位取反"}；依据是该指令实际操作数读取的对应位已知为 ${clue.link.relation === "local-bit-copy" ? "0" : "1"}，并非普通 RAM 复制`;
  else if (clue.kind === "bit")
    relation = text`原位传递（${clue.link.relation === "conditional-trace-bit-copy" ? "本次条件化追踪" : "本次局部发现路径"}）：来源位 ${clue.link.source_bit} 到本次目标位 ${clue.link.target_bit}${clue.link.relation === "local-path-bit-inversion" ? "，逐位取反" : "，值相同"}`;
  else relation = pairText(clue, query);
  return text`${input.text} → ${target.text}${slot}：${relation}。这些是原数据关系，不单独证明整个判断变化、指令必执行或游戏结果。`;
}
