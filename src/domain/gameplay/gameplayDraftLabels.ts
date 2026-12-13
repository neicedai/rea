import { gameplayText } from "./gameplayAllocationCollections.js";
import type {
  GameplayConditionSubject,
  GameplayInputBinding,
} from "./cartridgeGameplay.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

const hex = (value: number) => `$${value.toString(16).toUpperCase()}`;
export const technicalName = (space: string, address: number) =>
  `${space === "nes-ram" ? "RAM" : "WRAM"}[${hex(address)}]`;
export const cellPointKey = (space: string, address: number, point: string) =>
  `${space}:${address}:${point}`;
export const controlKey = (ref: string, mask: number | null) =>
  `${ref}:${mask}`;
export function labelIndex(
  game: GameplayGameInput | undefined,
  bindings: ReadonlyMap<string, GameplayInputBinding>,
  allocation?: GameplayAllocation,
) {
  const controls = new Map(
    game?.controls.map((control) => [
      controlKey(control.access_ref, control.mask),
      control,
    ]),
  );
  const variables = new Map<string, GameplayGameInput["variables"][number]>();
  for (const variable of game?.variables ?? [])
    for (const point of variable.at_point_ids)
      variables.set(
        cellPointKey(variable.space, variable.address, point),
        variable,
      );
  return { controls, variables, bindings, allocation };
}
export type Labels = ReturnType<typeof labelIndex>;

export function variableLabel(
  labels: Labels,
  space: string,
  address: number,
  point: string,
) {
  const meaning = labels.variables.get(cellPointKey(space, address, point));
  return meaning === undefined
    ? { text: technicalName(space, address), annotations: [] as string[] }
    : {
        text: gameplayText(
          labels.allocation,
          "draft-variable-label",
        )`${meaning.label}（${technicalName(space, address)}，含义待验证）`,
        annotations: [meaning.id],
      };
}

export function controlDescription(
  subject: Pick<
    Extract<GameplayConditionSubject, { kind: "input-read" }>,
    "access_ref" | "mask"
  >,
  labels: Labels,
  maskLabel = "测试掩码",
) {
  const key = controlKey(subject.access_ref, subject.mask);
  const label = labels.controls.get(key);
  const binding = labels.bindings.get(key);
  const mask =
    subject.mask === null ? "" : `，${maskLabel} ${hex(subject.mask)}`;
  const original =
    binding === undefined
      ? gameplayText(
          labels.allocation,
          "draft-control-label",
        )`输入读取 ${subject.access_ref}${mask}`
      : gameplayText(
          labels.allocation,
          "draft-control-label",
        )`${binding.button}（标准手柄端口 ${binding.port} 的条件化追踪样本${mask}，非实机观察）`;
  return {
    text:
      label === undefined
        ? original
        : gameplayText(
            labels.allocation,
            "draft-control-label",
          )`${original}；调用者称为 ${label.button}（按键解释待验证）`,
    annotations: label === undefined ? [] : [label.id],
    source_refs: binding?.source_refs ?? [],
  };
}

export const outcomeNames = {
  win: "胜利",
  loss: "失败",
  progression: "进程推进",
  restart: "重新开始",
} as const;
