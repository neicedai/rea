import type { NesTraceGameplayInstruction as Instruction } from "./nesTraceGameplayInstruction.js";
import type { NesGameplayByte as Byte } from "./nesTraceGameplayBitValue.js";

export type NesTraceGameplayWriter = {
  instruction: number;
  write: number;
  value: Byte | null;
};
export function nesTraceGameplayWitnessedWriter(
  read: Instruction["data_reads"][number],
  writer: NesTraceGameplayWriter | undefined,
  address: number,
): boolean {
  const raw = read.ram_origins[0];
  return (
    read.ram_origins.length === 1 &&
    raw?.region === "internal-ram" &&
    raw.byte_index === 0 &&
    raw.ram_address === address &&
    "instruction_index" in raw &&
    raw.instruction_index === writer?.instruction &&
    raw.write_index === writer.write
  );
}
