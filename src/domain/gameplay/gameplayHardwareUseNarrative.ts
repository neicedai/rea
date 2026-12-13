import type { GameplayHardwareUse } from "./gameplayHardwareUses.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayText } from "./gameplayAllocationCollections.js";

const fields = {
  y: "Y 坐标字节",
  x: "X 坐标字节",
  "tile-index": "图块索引字节",
  attributes: "属性字节",
};

/** Describe a historical hardware supply, without assigning a player or a final visible state. */
export function gameplayHardwareUseLines(
  uses: readonly GameplayHardwareUse[],
  allocation?: GameplayAllocation,
): readonly string[] {
  if (uses.length === 0) return [];
  allocation?.reserve(256 + uses.length * 256, "hardware-use-reading-lines");
  const text = gameplayText(allocation, "hardware-use-reading-text"),
    result = ["硬件供值用途："];
  for (const use of uses) {
    const destination = use.destination,
      qualification =
        use.qualification === "conditional-trace-hardware-use"
          ? "条件化追踪"
          : "局部代码发现",
      status =
        destination.status === "written"
          ? "本次写值曾经供给"
          : "源字节已关联，设备写入尚未验证";
    if (destination.kind === "nes-oam") {
      const sprite =
          destination.sprite_index === null
            ? "精灵槽未知"
            : text`精灵槽 ${destination.sprite_index}`,
        field =
          destination.field === null ? "字段未知" : fields[destination.field],
        mask =
          destination.destination_mask === null
            ? "有效位未知"
            : text`设备有效掩码 $${destination.destination_mask.toString(16).toUpperCase()}`;
      result.push(
        text`${qualification}：${status} NES OAM 的${sprite}、${field}；${mask}。原 DMA 读取 ${use.read_ref}；原传输 ${use.transfer_ref}。`,
      );
    } else {
      result.push(
        text`${qualification}：${status} SFC B-bus 端口 $${destination.address.toString(16).toUpperCase()}。原 DMA 读取 ${use.read_ref}；原传输 ${use.transfer_ref}。`,
      );
    }
  }
  result.push(
    "这些用途只描述原传输发生时的供值；玩家身份、可见画面、最终设备状态和玩法含义仍待验证。",
  );
  return result;
}
