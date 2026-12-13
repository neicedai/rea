import type { NesCodePath } from "../nesCodeTrace.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

export type NesTraceGameplayPhase = {
  reason: "interrupt-boundary" | "dma-boundary";
  source_ref: string;
};
type Owner = {
  allocation?: GameplayAllocation | undefined;
  checkCancelled?: (() => void) | undefined;
};

/** Original committed device phases, indexed before their actual source instruction. */
export function nesTraceGameplayPhases(
  trace: NesCodePath,
  owner: Owner = {},
): Map<number, NesTraceGameplayPhase> {
  owner.allocation?.reserve(256, "gameplay-comparison-phases");
  const result = new Map<number, NesTraceGameplayPhase>();
  const add = (
    index: number,
    reason: NesTraceGameplayPhase["reason"],
    source_ref: string,
  ) => {
    owner.allocation?.reserve(128, "gameplay-comparison-phase");
    owner.checkCancelled?.();
    result.set(index, { reason, source_ref });
  };
  if (trace.entry_interrupt !== null)
    add(0, "interrupt-boundary", "/code_trace/entry_interrupt");
  for (const instruction of trace.instructions) {
    owner.checkCancelled?.();
    if ("oam_dma_reads" in instruction)
      add(
        instruction.index,
        "dma-boundary",
        `/code_trace/instructions/${instruction.index}/oam_dma_reads`,
      );
  }
  if ("cpu_dma" in trace)
    for (const [index, entry] of trace.cpu_dma.transfers.entries())
      add(
        entry.before_instruction_index,
        "dma-boundary",
        `/code_trace/cpu_dma/transfers/${index}`,
      );
  if (trace.cpu_bus !== null && "dmc" in trace.cpu_bus)
    for (const [index, entry] of trace.cpu_bus.dmc.transfers.entries())
      add(
        entry.before_instruction_index,
        "dma-boundary",
        `/code_trace/cpu_bus/dmc/transfers/${index}`,
      );
  if ("interrupts" in trace)
    for (const [index, entry] of trace.interrupts.entries.entries())
      add(
        entry.before_instruction_index,
        "interrupt-boundary",
        `/code_trace/interrupts/entries/${index}`,
      );
  return result;
}
