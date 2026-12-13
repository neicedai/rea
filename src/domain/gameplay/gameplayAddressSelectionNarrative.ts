import type { GameplayAccess } from "./cartridgeGameplay.js";
import {
  technicalName,
  variableLabel,
  type Labels,
} from "./gameplayDraftLabels.js";
import type {
  GameplayAddressSelection,
  GameplayValueNode,
} from "./gameplayValueProvenance.js";
import { gameplayPointerReadMatches } from "./gameplayPointerSelectionAdmission.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayAccessValueText } from "./gameplayStateChangeStatements.js";
import { gameplayAddressSelectionIndex } from "./gameplayAddressSelectionIndex.js";
import type { GameplayStatement } from "./gameplayExplanation.js";
import { gameplayText, gameplayJoin } from "./gameplayAllocationCollections.js";
import {
  gameplayValueTupleText,
  gameplayValueMachineStatement,
} from "./gameplayValueNarrativeFormat.js";
import { gameplayAddressSelectionId } from "./gameplayAddressSelectionGraph.js";

type Context = {
  labels: Labels;
  accesses: ReadonlyMap<string, GameplayAccess>;
  scope?: ReadonlySet<string> | undefined;
  node: (id: string) => GameplayValueNode | undefined;
};
const hex = (value: number) => `$${value.toString(16).toUpperCase()}`;

export function gameplayAddressSelectionInScope(
  selection: GameplayAddressSelection,
  query: Context,
) {
  return (
    (query.scope === undefined || query.scope.has(selection.point_id)) &&
    (selection.addressing_mode !== "indirect" ||
      selection.pointer.reads.every((pointer) => {
        const read = query.accesses.get(pointer.read_ref);
        return (
          gameplayPointerReadMatches(selection, pointer, read) &&
          (query.scope === undefined || query.scope.has(selection.point_id))
        );
      })) &&
    selection.reads.every((selected) => {
      const read = query.accesses.get(selected.read_ref);
      return (
        read?.kind === "read" &&
        read.purpose === "data" &&
        read.source_ref === selected.read_ref &&
        read.point_id === selection.point_id &&
        read.cpu_address === selected.cpu_address &&
        (query.scope === undefined || query.scope.has(read.point_id))
      );
    })
  );
}

/** Native index facts and selected ROM locations stay separate from loaded values. */
export function gameplayAddressSelectionText(
  selection: GameplayAddressSelection,
  query: Context,
) {
  if (selection.addressing_mode === "indirect")
    return pointerSelectionText(selection, query);
  const allocation = query.labels.allocation;
  allocation?.reserve(
    768 + selection.reads.length * 256 + selection.sources.length * 128,
    "draft-address-selection-text",
  );
  const text = gameplayText(allocation, "draft-address-selection"),
    sources = selection.sources.map((source, position) => {
      const node = source === null ? undefined : query.node(source.node_id),
        byte =
          selection.index_width_bits === 8
            ? "索引字节"
            : position === 0
              ? "索引低字节"
              : "索引高字节";
      return node === undefined ||
        node.kind === "unknown" ||
        (query.scope !== undefined && !query.scope.has(node.point_id))
        ? text`${byte}来源未知或未保留在本范围`
        : text`${byte}保留原值来源`;
    }),
    reads = selection.reads.map(
      (read) =>
        text`CPU ${hex(read.cpu_address)}（ROM 文件偏移 ${hex(read.file_offset)}）`,
    );
  return text`ROM 选址（${selection.qualification === "conditional-trace-rom-indexed-read" ? "本次条件化追踪" : "本次局部发现路径"}）：使用原 ${selection.index_width_bits} 位 ${selection.index_register.toUpperCase()} 索引，原生索引值 ${gameplayValueTupleText(selection.before, query.labels)}；${gameplayJoin(allocation, "draft-address-source-list", sources, "；")}。本次选择的实际读取为 ${gameplayJoin(allocation, "draft-selected-read-list", reads, "、")}。索引用于选址，读出的数值由各实际读取记录给出；不同地址可能读到相同值，输入对判断和游戏结果的影响仍待验证。`;
}

export function gameplayAddressSelectionNarratives(
  selections: readonly GameplayAddressSelection[],
  query: Context,
) {
  const result = [];
  for (const selection of selections) {
    if (!gameplayAddressSelectionInScope(selection, query)) continue;
    query.labels.allocation?.reserve(128, "draft-address-selection-statement");
    result.push(
      gameplayValueMachineStatement(
        gameplayAddressSelectionText(selection, query),
        selection.addressing_mode === "indirect"
          ? gameplayReferences(
              query.labels.allocation,
              "draft-pointer-selection-proof",
              selection.source_refs,
              (function* () {
                for (const pointer of selection.pointer.reads) {
                  yield pointer.read_ref;
                  if (pointer.flow !== null) {
                    yield pointer.flow.write_ref;
                    yield* pointer.flow.source_refs;
                  }
                }
              })(),
            )
          : selection.source_refs,
        [gameplayAddressSelectionId(selection.id, query.labels.allocation)],
        query.labels,
      ),
    );
    result.push(...gameplayAddressSelectionMeanings(selection, query));
  }
  return result;
}

function pointerSelectionText(
  selection: Extract<GameplayAddressSelection, { addressing_mode: "indirect" }>,
  query: Context,
) {
  const allocation = query.labels.allocation;
  allocation?.reserve(
    1024 + selection.pointer.reads.length * 384,
    "draft-pointer-selection-text",
  );
  const text = gameplayText(allocation, "draft-pointer-selection"),
    index = gameplayAddressSelectionIndex(selection, allocation);
  const indexing =
    index === null
      ? "不使用寄存器索引"
      : text`${index.stage === "pointer-address" ? "先用索引选择指针读取位置" : "解引用后用索引选择数据地址"}：原 ${index.width_bits} 位 ${index.register.toUpperCase()}，原生值 ${gameplayValueTupleText(index.before, query.labels)}；${gameplayJoin(
          allocation,
          "draft-pointer-index-slots",
          index.sources.map((source, position) => {
            const node =
              source === null ? undefined : query.node(source.node_id);
            return node === undefined ||
              node.kind === "unknown" ||
              (query.scope !== undefined && !query.scope.has(node.point_id))
              ? text`索引${index.width_bits === 8 ? "字节" : position === 0 ? "低字节" : "高字节"}来源未知或未保留在本范围`
              : "索引字节保留原值来源";
          }),
          "；",
        )}`;
  const pointers = selection.pointer.reads.map((pointer, position) => {
    const read = query.accesses.get(pointer.read_ref),
      slot =
        position === 0 ? "低字节" : position === 1 ? "高字节" : "bank 字节";
    const where =
      pointer.cpu_address === null
        ? "CPU 地址未知"
        : text`CPU ${hex(pointer.cpu_address)}`;
    const name =
      read?.address != null &&
      (read.space === "nes-ram" || read.space === "snes-wram")
        ? technicalName(read.space, read.address)
        : where;
    const location = name === where ? name : text`${name}（${where}）`;
    const history =
      pointer.flow === null
        ? "更早物理写入未证明"
        : query.scope !== undefined &&
            !query.scope.has(pointer.flow.write_point_id)
          ? "较早物理写入超出本范围"
          : "保留原较早物理写入证明";
    return text`指针${slot}实际读取 ${location}，原生值 ${read === undefined ? "未知" : gameplayAccessValueText(read)}；${history}`;
  });
  const selected = selection.reads.map(
    (read) =>
      text`CPU ${hex(read.cpu_address)}（ROM 文件偏移 ${hex(read.file_offset)}）`,
  );
  return text`ROM 指针选址（${selection.model === "nes-2a03" ? "本次条件化追踪" : "本次局部发现路径"}）：${indexing}。${gameplayJoin(allocation, "draft-pointer-read-slots", pointers, "；")}。本次选择的实际数据读取为 ${gameplayJoin(allocation, "draft-pointer-selected-reads", selected, "、")}。指针读取与所列索引只作为地址来源；表项数值由实际数据读取给出，指针读取不计作更新，不证明输入对判断或胜负的反事实作用。`;
}

/** Caller names remain tied to each original pointer read, never a later alias. */
export function gameplayAddressSelectionMeanings(
  selection: GameplayAddressSelection,
  query: Context,
): GameplayStatement[] {
  if (selection.addressing_mode !== "indirect") return [];
  const result: GameplayStatement[] = [];
  for (const pointer of selection.pointer.reads) {
    const read = query.accesses.get(pointer.read_ref);
    if (
      read?.kind !== "read" ||
      read.address === null ||
      (read.space !== "nes-ram" && read.space !== "snes-wram") ||
      (query.scope !== undefined && !query.scope.has(read.point_id))
    )
      continue;
    const meaning = variableLabel(
      query.labels,
      read.space,
      read.address,
      read.point_id,
    );
    if (meaning.annotations.length === 0) continue;
    query.labels.allocation?.reserve(256, "draft-pointer-read-meaning");
    result.push({
      topic: "mechanic",
      text: gameplayText(
        query.labels.allocation,
        "draft-pointer-read-meaning",
      )`指针实际读取的调用者标签：${meaning.text}；仅适用于原读取分析点，含义待验证。`,
      basis: "caller-interpretation",
      verification: "unverified-meaning",
      annotation_ids: meaning.annotations,
      source_refs: gameplayReferences(
        query.labels.allocation,
        "draft-pointer-meaning-proof",
        [read.source_ref],
      ),
      mechanic_node_ids: [
        gameplayAddressSelectionId(selection.id, query.labels.allocation),
      ],
    });
  }
  return result;
}
