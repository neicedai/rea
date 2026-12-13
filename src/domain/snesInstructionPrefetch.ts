import { z } from "zod";
import { snesDataByteSchema, type SnesDataByte } from "./snesRam.js";
import type { SnesCpuByte, SnesCpuByteReader } from "./snesCpu.js";
import { err, ok, type Result } from "./result.js";
import { snesBitsValue, type SnesBits } from "./snesByteBits.js";

const index = z.number().int().nonnegative();
export const snesInstructionPrefetchSchema = z.strictObject({
  index,
  origin_state: index,
  byte: snesDataByteSchema,
});
export type SnesInstructionPrefetch = z.infer<
  typeof snesInstructionPrefetchSchema
>;

/** A CPU boundary read can become an opcode or an interrupt dummy; DMA never refetches it. */
export class SnesDiscoveryPrefetch {
  readonly records: SnesInstructionPrefetch[] = [];
  private readonly values: (number | null)[] = [];
  capture(state: number, byte: SnesDataByte, knowledge?: SnesBits): number {
    const index = this.records.length;
    this.records.push({ index, origin_state: state, byte });
    // Freeze only this boundary read's value. Later register/RAM facts cannot
    // qualify a byte already read before a suspended transfer.
    this.values.push(
      byte.value ?? (knowledge === undefined ? null : snesBitsValue(knowledge)),
    );
    return index;
  }
  opcode(index: number, address: number): Result<SnesCpuByte, string> {
    const record = this.records[index];
    if (record === undefined || record.byte.cpu_address !== address)
      return err(
        "The CPU boundary byte does not belong to this instruction address.",
      );
    const byte = record.byte,
      value = this.values[index]!;
    if (byte.source === "rom")
      return ok({ file_offset: byte.file_offset, value: byte.value });
    if (byte.source === "stack" && byte.access === "ram" && value !== null)
      return ok({
        source: "stack",
        access: "ram",
        ram_offset: byte.ram_offset,
        stack_index: byte.stack_index,
        value,
      });
    if (byte.source === "ram" && value !== null && byte.write_index !== null)
      return ok({
        source: "ram",
        ram_offset: byte.ram_offset,
        write_index: byte.write_index,
        value,
      });
    return err(
      `The CPU boundary byte read before MDMA cannot supply this opcode: ${byte.source === "unavailable" ? byte.reason : byte.value === null ? "its bus value was unknown" : `the ${byte.source} bus source is not admitted as instruction code`}.`,
    );
  }
  reader(
    index: number | null,
    address: number,
    read: SnesCpuByteReader<SnesCpuByte>,
  ): SnesCpuByteReader<SnesCpuByte> {
    return (at) =>
      index !== null && at === address ? this.opcode(index, address) : read(at);
  }
}
