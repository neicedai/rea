import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import type { GameplayAccess, GameplayEffect } from "./cartridgeGameplay.js";
import type { GameplayStatement } from "./gameplayExplanation.js";
import {
  technicalName,
  variableLabel,
  type Labels,
} from "./gameplayDraftLabels.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import {
  gameplayEffectId,
  gameplayMemoryWriteId,
  gameplayVariableId,
} from "./gameplayMechanicGraph.js";

const hex = (value: number, digits = 2) =>
  `$${value.toString(16).toUpperCase().padStart(digits, "0")}`;
export const gameplayStateChangeOperationNames: Record<
  GameplayEffect["operation"],
  string
> = {
  increment: "递增",
  decrement: "递减",
  store: "写入",
  "bit-set": "置位",
  "bit-clear": "清位",
  shift: "移位",
  rotate: "循环移位",
  "other-write": "修改",
};

type DescriptionContext = {
  accesses: ReadonlyMap<string, GameplayAccess>;
  labels?: Labels | undefined;
  allocation?: GameplayAllocation | undefined;
};
type WriteFact = GameplayEffect["write_facts"][number];
export type GameplayStateChangeMeaning = {
  role: "write-target" | "update-operand";
  text: string;
  annotation_ids: string[];
  source_refs: string[];
};

export function gameplayAccessValueText(
  access: Pick<GameplayAccess, "value" | "bits">,
) {
  if (access.value !== null) return hex(access.value);
  if (access.bits === null || access.bits.known_mask === 0) return "未知";
  return `原始值未知（已知位掩码 ${hex(access.bits.known_mask)}，位值 ${hex(access.bits.value)}）`;
}

function cell(access: GameplayAccess, context: DescriptionContext) {
  if (access.address === null)
    return { text: "未选定的内存目标", annotations: [] as string[] };
  if (access.space === "nes-ram" || access.space === "snes-wram")
    return context.labels === undefined
      ? {
          text: technicalName(access.space, access.address),
          annotations: [] as string[],
        }
      : variableLabel(
          context.labels,
          access.space,
          access.address,
          access.point_id,
        );
  return {
    text: `${access.space === "io" ? "I/O" : "内存"}[${hex(access.address)}]`,
    annotations: [] as string[],
  };
}

function operandRead(
  effect: GameplayEffect,
  reference: string,
  accesses: ReadonlyMap<string, GameplayAccess>,
): GameplayAccess | undefined {
  const read = accesses.get(reference);
  return read?.kind === "read" &&
    read.source_ref === reference &&
    read.point_id === effect.point.id &&
    read.purpose === "data"
    ? read
    : undefined;
}

function writeDescription(query: {
  effect: GameplayEffect;
  write: GameplayAccess;
  fact: WriteFact;
  context: DescriptionContext;
}) {
  const { effect, write, fact, context } = query,
    { accesses, allocation } = context;
  const target = cell(write, context);
  const position =
    effect.width_bits !== 16 || fact.byte_position === null
      ? ""
      : fact.byte_position === 0
        ? "低字节"
        : "高字节";
  const operand = effect.operand_reads?.find(
    (read) => read.byte_position === fact.byte_position,
  );
  const read =
    operand === undefined
      ? undefined
      : operandRead(effect, operand.read_ref, accesses);
  const named = gameplayText(
    allocation,
    "draft-state-target",
  )`${target.text}${position === "" ? "" : gameplayText(allocation, "draft-state-position")` 的${position}`}`;
  const result = gameplayAccessValueText(write);
  const phase =
    fact.phase === "rmw-dummy"
      ? "总线中间写入"
      : fact.phase === "rmw-result"
        ? "操作结果写入"
        : fact.phase === "store"
          ? "存储写入"
          : "物理写入阶段未分类";
  if (fact.certainty !== "definite")
    return {
      text: gameplayText(
        allocation,
        "draft-state-possible-write",
      )`${fact.certainty === "possible" ? "可能写入" : "写入是否发生未确认"} ${named}；源记录写值 ${result}（${phase}）`,
      annotations: target.annotations,
      operand_ref: null,
    };
  if (fact.phase === "rmw-dummy")
    return {
      text: gameplayText(
        allocation,
        "draft-state-dummy-write",
      )`总线中间写入 ${named} ← ${result}`,
      annotations: target.annotations,
      operand_ref: null,
    };
  if (fact.phase !== "rmw-result" || read === undefined)
    return {
      text: gameplayText(
        allocation,
        "draft-state-write",
      )`写入 ${named} ← ${result}（${phase}${fact.phase === "rmw-result" ? "；实际操作数未保留" : ""}）`,
      annotations: target.annotations,
      operand_ref: null,
    };
  const source = cell(read, context);
  return {
    text:
      read.space === write.space &&
      read.address !== null &&
      read.address === write.address
        ? gameplayText(
            allocation,
            "draft-state-same-cell",
          )`${named} 的实际操作前值 ${gameplayAccessValueText(read)} → 写入值 ${result}（${phase}）`
        : gameplayText(
            allocation,
            "draft-state-operand",
          )`以 ${source.text} 的实际操作数 ${gameplayAccessValueText(read)} 生成写入 ${named} 的值 ${result}（${phase}）`,
    annotations: [...target.annotations, ...source.annotations],
    operand_ref: read.source_ref,
  };
}

function wordValue(effect: GameplayEffect, allocation?: GameplayAllocation) {
  if (effect.width_bits !== 16) return "";
  let lowRef: string | undefined, highRef: string | undefined;
  for (const fact of effect.write_facts) {
    if (fact.phase === "rmw-dummy") continue;
    if (
      fact.certainty !== "definite" ||
      (fact.phase !== "store" && fact.phase !== "rmw-result")
    )
      return "";
    if (fact.byte_position === 0 && lowRef === undefined)
      lowRef = fact.write_ref;
    else if (fact.byte_position === 1 && highRef === undefined)
      highRef = fact.write_ref;
    else return "";
  }
  if (lowRef === undefined || highRef === undefined) return "";
  const low = effect.writes.find((write) => write.source_ref === lowRef);
  const high = effect.writes.find((write) => write.source_ref === highRef);
  if (
    low === undefined ||
    high === undefined ||
    low.value === null ||
    high.value === null
  )
    return "";
  return gameplayText(
    allocation,
    "draft-state-word-value",
  )`；按明确的低/高字节坐标，写入结果为 ${hex(low.value | (high.value << 8), 4)}`;
}

function independentOperands(
  effect: GameplayEffect,
  context: DescriptionContext,
  expressed: ReadonlySet<string>,
) {
  const allocation = context.allocation;
  allocation?.reserve(
    256 + (effect.operand_reads?.length ?? 0) * 256,
    "draft-state-independent-operands",
  );
  const result: { text: string; annotations: string[] }[] = [];
  for (const operand of effect.operand_reads ?? []) {
    if (expressed.has(operand.read_ref)) continue;
    const read = operandRead(effect, operand.read_ref, context.accesses);
    if (read === undefined) continue;
    const source = cell(read, context);
    result.push({
      text: gameplayText(
        allocation,
        "draft-state-independent-operand",
      )`；独立保留的实际${effect.width_bits === 16 ? (operand.byte_position === 0 ? "低字节" : "高字节") : ""}操作数：${source.text} 的读取值 ${gameplayAccessValueText(read)}。此项不单独证明目标旧值、写入发生或结果随输入改变。`,
      annotations: source.annotations,
    });
  }
  return result;
}

/** Point-qualified caller names for actual writes and explicitly retained operands. */
export function gameplayStateChangeMeanings(
  effect: GameplayEffect,
  labels: Labels,
  accesses: ReadonlyMap<string, GameplayAccess>,
): GameplayStateChangeMeaning[] {
  const allocation = labels.allocation;
  allocation?.reserve(
    256 + (effect.writes.length + (effect.operand_reads?.length ?? 0)) * 128,
    "draft-state-meaning-groups",
  );
  type Entry = { meaning: GameplayStateChangeMeaning; refs: Set<string> };
  const groups = new Map<
      GameplayStateChangeMeaning["role"],
      Map<string, Map<string, Entry>>
    >(),
    result: GameplayStateChangeMeaning[] = [];
  const add = (
    access: GameplayAccess,
    role: GameplayStateChangeMeaning["role"],
  ) => {
    if (
      access.address === null ||
      (access.space !== "nes-ram" && access.space !== "snes-wram")
    )
      return;
    const label = variableLabel(
      labels,
      access.space,
      access.address,
      access.point_id,
    );
    for (const annotation of label.annotations) {
      let points = groups.get(role);
      if (points === undefined) {
        allocation?.reserve(128, "draft-state-meaning-role");
        points = new Map();
        groups.set(role, points);
      }
      let annotations = points.get(access.point_id);
      if (annotations === undefined) {
        allocation?.reserve(128, "draft-state-meaning-point");
        annotations = new Map();
        points.set(access.point_id, annotations);
      }
      let entry = annotations.get(annotation);
      if (entry === undefined) {
        allocation?.reserve(512, "draft-state-meaning");
        const meaning: GameplayStateChangeMeaning = {
          role,
          text: label.text,
          annotation_ids: [annotation],
          source_refs: [],
        };
        entry = { meaning, refs: new Set() };
        annotations.set(annotation, entry);
        result.push(meaning);
      }
      if (!entry.refs.has(access.source_ref)) {
        allocation?.reserve(128, "draft-state-meaning-reference");
        entry.refs.add(access.source_ref);
        entry.meaning.source_refs.push(access.source_ref);
      }
    }
  };
  for (const write of effect.writes) add(write, "write-target");
  for (const operand of effect.operand_reads ?? []) {
    const read = operandRead(effect, operand.read_ref, accesses);
    if (read !== undefined) add(read, "update-operand");
  }
  return result;
}

/** Display producer-owned byte roles; an operand is never implicitly a destination's old value. */
export function gameplayStateChangeDescription(
  effect: GameplayEffect,
  context: DescriptionContext,
) {
  const allocation = context.allocation ?? context.labels?.allocation;
  allocation?.reserve(
    512 + (effect.writes.length + effect.write_facts.length) * 384,
    "draft-state-description-collections",
  );
  const owner = { ...context, allocation };
  const cells = new Map<string, ReturnType<typeof cell>>();
  for (const write of effect.writes)
    cells.set(`${write.space}:${write.address}`, cell(write, owner));
  const width =
    effect.width_bits === null
      ? "字宽未知的操作"
      : `${effect.width_bits} 位操作`;
  const facts = new Map<string, WriteFact>();
  for (const fact of effect.write_facts) facts.set(fact.write_ref, fact);
  const descriptions = effect.writes.map((write) => {
    const fact = facts.get(write.source_ref);
    if (fact === undefined)
      throw new TypeError(
        "State description write is absent from its producer",
      );
    return writeDescription({ effect, write, fact, context: owner });
  });
  const expressed = new Set<string>();
  for (const description of descriptions)
    if (description.operand_ref !== null)
      expressed.add(description.operand_ref);
  const operandNotes = independentOperands(effect, owner, expressed);
  const operation = `${effect.write_facts.every((fact) => fact.certainty === "definite") ? "" : "可能"}${gameplayStateChangeOperationNames[effect.operation]}`;
  return {
    text: gameplayJoin(
      allocation,
      "draft-state-description-with-meanings",
      [
        gameplayText(
          allocation,
          "draft-state-description",
        )`${operation} ${gameplayJoin(
          allocation,
          "draft-state-cell-list",
          [...cells.values()].map((value) => value.text),
          "、",
        )}（一次${width}）${wordValue(effect, allocation)}；${gameplayJoin(
          allocation,
          "draft-state-description-list",
          descriptions.map((description) => description.text),
          "；",
        )}`,
        ...operandNotes.map((note) => note.text),
      ],
      "",
    ),
    annotations: gameplayReferences(
      allocation,
      "draft-state-description-annotations",
      descriptions.flatMap((description) => description.annotations),
      operandNotes.flatMap((note) => note.annotations),
    ),
  };
}

export function gameplayStateChangeStatements(query: {
  changes: readonly GameplayEffect[];
  accesses: readonly GameplayAccess[];
  labels: Labels;
  scope: ReadonlySet<string>;
  described: ReadonlySet<string>;
}): GameplayStatement[] {
  const accesses = new Map(
    query.accesses.map((access) => [access.source_ref, access]),
  );
  return query.changes
    .filter(
      (change) =>
        query.scope.has(change.point.id) &&
        !query.described.has(change.point.id),
    )
    .map((change) => {
      const description = gameplayStateChangeDescription(change, {
        labels: query.labels,
        accesses,
      });
      return {
        topic: "state",
        text: gameplayText(
          query.labels.allocation,
          "draft-state-text",
        )`状态写入：${description.text}。`,
        basis:
          description.annotations.length === 0
            ? "static-derivation"
            : "caller-interpretation",
        verification:
          description.annotations.length === 0
            ? "machine-evidence"
            : "unverified-meaning",
        source_refs: change.source_refs,
        annotation_ids: description.annotations,
        mechanic_node_ids: [
          ...new Set([
            gameplayEffectId(change.point.id),
            ...change.writes.flatMap((write) => [
              gameplayMemoryWriteId(write.source_ref),
              ...(write.address === null
                ? []
                : [gameplayVariableId(write.space, write.address)]),
            ]),
          ]),
        ],
      } satisfies GameplayStatement;
    });
}
