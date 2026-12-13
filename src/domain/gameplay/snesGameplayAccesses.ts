import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import type { SnesDataByte } from "../snesRam.js";
import { snesStackValueBits } from "../snesStatus.js";
import {
  snesDataOperation,
  snesDataOperandWidth,
} from "../snesOperandWidth.js";
import type { GameplayAccess } from "./cartridgeGameplay.js";
import { snesGameplayWriteEvents } from "./snesGameplayWriteEvents.js";
type State = SnesCodeDiscovery["states"][number];
type MemoryState = Exclude<State, { status: "pending" | "frontier" }>;
type ControlPointer = SnesCodeDiscovery["indirect_pointers"][number];
const pointId = (index: number) => `snes-state:${index}`;
const stateRef = (index: number) => `/discovery/states/${index}`;
const stackInstructions = new Set([
  "PHA",
  "PLA",
  "PHX",
  "PLX",
  "PHY",
  "PLY",
  "PHD",
  "PLD",
  "PHB",
  "PLB",
  "PHK",
  "PHP",
  "PLP",
  "PEA",
  "PEI",
  "PER",
  "JSR",
  "JSL",
  "RTS",
  "RTL",
  "RTI",
  "BRK",
  "COP",
]);
const lowIoBank = (address: number) => ((address >>> 16) & 0x7f) < 0x40;
export const snesGameplayInputAddress = (address: number | null): boolean => {
  if (address === null || !lowIoBank(address)) return false;
  const offset = address & 65535;
  return (
    offset === 0x4016 ||
    offset === 0x4017 ||
    (offset >= 0x4218 && offset <= 0x421f)
  );
};
const ioAddress = (address: number) =>
  lowIoBank(address) &&
  (address & 65535) >= 0x2000 &&
  (address & 65535) < 0x6000;
export const snesGameplayMemoryPurpose = (
  state: State,
): GameplayAccess["purpose"] =>
  state.status === "stack-step" ||
  state.status === "interrupt-entry" ||
  (state.status === "decoded" &&
    stackInstructions.has(state.instruction.mnemonic))
    ? "stack"
    : state.status !== "decoded" ||
        ["MVN", "MVP"].includes(state.instruction.mnemonic)
      ? "transfer"
      : "data";
export const snesGameplayMemoryWidth = (state: State): 8 | 16 | null => {
  if (state.status !== "decoded") return null;
  const instruction = state.instruction,
    name = instruction.mnemonic;
  if (["MVN", "MVP", "PHB", "PLB", "PHK", "PHP", "PLP"].includes(name))
    return 8;
  if (["PHD", "PLD", "PEA", "PEI", "PER", "JSR"].includes(name)) return 16;
  const selected = ["PHA", "PLA"].includes(name)
    ? instruction.context_before.m
    : ["PHX", "PLX", "PHY", "PLY"].includes(name)
      ? instruction.context_before.x
      : snesDataOperation(instruction).memory
        ? snesDataOperandWidth(instruction).width
        : null;
  return selected === null ? null : selected ? 8 : 16;
};
export function snesGameplayReadBits(
  g: SnesCodeDiscovery,
  byte: SnesDataByte,
): GameplayAccess["bits"] {
  const facts =
    byte.value !== null
      ? { known_mask: 255, value: byte.value }
      : byte.source === "stack" || byte.source === "stack-relative"
        ? snesStackValueBits(g.stack_bytes[byte.stack_index])
        : (byte.source === "ram" || byte.source === "wram-port") &&
            byte.write_index !== null
          ? g.ram_writes[byte.write_index]?.byte_facts
          : undefined;
  return facts && facts.known_mask !== 0
    ? { known_mask: facts.known_mask, value: facts.value }
    : null;
}
function readAccess(
  g: SnesCodeDiscovery,
  state: State,
  byte: SnesDataByte,
  ref: string,
): GameplayAccess {
  const isRam =
    byte.source === "ram" ||
    byte.source === "stack" ||
    byte.source === "wram-port";
  return {
    id: `snes-read:${ref}`,
    point_id: pointId(state.index),
    kind: "read",
    space: isRam
      ? "snes-wram"
      : byte.cpu_address !== null &&
          ioAddress(byte.cpu_address) &&
          byte.source !== "rom"
        ? "io"
        : "other",
    address: isRam ? byte.ram_offset : byte.cpu_address,
    cpu_address: byte.cpu_address,
    value: byte.value,
    bits: snesGameplayReadBits(g, byte),
    purpose: snesGameplayMemoryPurpose(state),
    source_ref: ref,
  };
}
function ramWrites(g: SnesCodeDiscovery, state: MemoryState): GameplayAccess[] {
  const ref = stateRef(state.index),
    uses: GameplayAccess[] = [],
    usePurpose = snesGameplayMemoryPurpose(state);
  for (const event of snesGameplayWriteEvents(state)) {
    if (event.kind === "invalidation") {
      uses.push({
        id: `snes-invalidation:${state.index}:${event.index}`,
        point_id: pointId(state.index),
        kind: "write",
        space: "snes-wram",
        address: null,
        cpu_address: null,
        value: null,
        bits: null,
        purpose: usePurpose,
        source_ref: `${ref}/ram_invalidations/${event.index}`,
      });
      continue;
    }
    const index = event.index;
    const write = g.ram_writes[index]!;
    uses.push({
      id: `snes-write:${index}`,
      point_id: pointId(state.index),
      kind: "write",
      space: "snes-wram",
      address: write.ram_offset,
      cpu_address: write.cpu_address,
      value: write.value,
      bits:
        write.value !== null
          ? { known_mask: 255, value: write.value }
          : write.byte_facts === null
            ? null
            : {
                known_mask: write.byte_facts.known_mask,
                value: write.byte_facts.value,
              },
      purpose:
        write.source.kind === "stack" || write.source.kind === "unowned-stack"
          ? "stack"
          : usePurpose,
      source_ref: `/discovery/ram_writes/${index}`,
    });
  }
  return uses;
}
function busWrites(g: SnesCodeDiscovery, state: MemoryState): GameplayAccess[] {
  const ref = stateRef(state.index),
    uses: GameplayAccess[] = [],
    usePurpose = snesGameplayMemoryPurpose(state);
  for (const field of ["io_writes", "other_writes", "hdma_writes"] as const)
    for (const [index, write] of state[field].entries())
      uses.push({
        id: `snes-bus-write:${state.index}:${field}:${index}`,
        point_id: pointId(state.index),
        kind: "write",
        space: ioAddress(write.cpu_address) ? "io" : "other",
        address: write.cpu_address,
        cpu_address: write.cpu_address,
        value: write.value,
        bits:
          write.value === null ? null : { known_mask: 255, value: write.value },
        purpose:
          write.source.kind === "stack" || write.source.kind === "unowned-stack"
            ? "stack"
            : usePurpose,
        source_ref: `${ref}/${field}/${index}`,
      });
  for (const index of state.dma_register_writes) {
    const write = g.dma_register_writes[index]!,
      cpuAddress =
        write.source.kind === "cpu" ? write.source.write.cpu_address : null;
    uses.push({
      id: `snes-channel-write:${index}`,
      point_id: pointId(state.index),
      kind: "write",
      space: "io",
      address: 0x4300 + write.register_offset,
      cpu_address: cpuAddress,
      value: write.value,
      bits:
        write.value === null ? null : { known_mask: 255, value: write.value },
      purpose: write.source.kind === "cpu" ? usePurpose : "transfer",
      source_ref: `/discovery/dma_register_writes/${index}`,
    });
  }
  return uses;
}
export function snesGameplayAccesses(
  g: SnesCodeDiscovery,
  state: State,
  pointers: readonly ControlPointer[],
): GameplayAccess[] {
  if (!("data_reads" in state)) return [];
  const ref = stateRef(state.index),
    uses: GameplayAccess[] = [];
  for (const [index, byte] of (
    state.data_pointer?.source_bytes ?? []
  ).entries())
    uses.push(
      readAccess(g, state, byte, `${ref}/data_pointer/source_bytes/${index}`),
    );
  for (const [index, byte] of state.data_reads.entries())
    uses.push(readAccess(g, state, byte, `${ref}/data_reads/${index}`));
  for (const pointer of pointers)
    for (const [index, byte] of pointer.source_bytes.entries())
      uses.push({
        ...readAccess(
          g,
          state,
          byte,
          `/discovery/indirect_pointers/${pointer.index}/source_bytes/${index}`,
        ),
        purpose: "data",
      });
  return [...uses, ...ramWrites(g, state), ...busWrites(g, state)];
}
