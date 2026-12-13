import { z } from "zod";
import { snesWriteSourceSchema, type SnesDataByte } from "./snesRam.js";
import { err, ok, type Result } from "./result.js";
import { snesWramOffset, SNES_OTHER_WRITE_ADMISSIONS } from "./snesMemory.js";

const index = z.number().int().nonnegative();
const byte = z.number().int().min(0).max(255);
export const snesCpuBusWriteSchema = z.strictObject({
  cpu_address: z.number().int().min(0).max(0xffffff),
  value: byte.nullable(),
  source: snesWriteSourceSchema,
  definite: z.boolean(),
  byte_index: z.number().int().min(0).max(3),
});
export const snesOtherBusWriteSchema = snesCpuBusWriteSchema.extend({
  admission: z.enum(SNES_OTHER_WRITE_ADMISSIONS),
});
export type SnesOtherBusWrite = z.infer<typeof snesOtherBusWriteSchema>;
export const snesDmaRegisterWriteSchema = z.strictObject({
  index,
  state_index: index,
  register_offset: z.number().int().min(0).max(127),
  value: byte.nullable(),
  definite: z.boolean(),
  source: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("cpu"), write: snesCpuBusWriteSchema }),
    z.strictObject({
      kind: z.literal("transfer"),
      part: z.enum(["source-low", "source-high", "count-low", "count-high"]),
    }),
    z.strictObject({
      kind: z.literal("unresolved"),
      part: z.enum(["source-low", "source-high", "count-low", "count-high"]),
    }),
    z.strictObject({
      kind: z.literal("hdma"),
      part: z.enum([
        "table-low",
        "table-high",
        "indirect-low",
        "indirect-high",
        "line-counter",
      ]),
      read_index: index.nullable(),
    }),
  ]),
});
export const snesDmaVersionSchema = z.strictObject({
  index,
  parent_index: index.nullable(),
  origin_state: index,
});
export const snesDmaTriggerSchema = z.strictObject({
  index,
  state_index: index,
  write: snesCpuBusWriteSchema,
  grace_write: snesCpuBusWriteSchema
    .nullable()
    .describe(
      "Actual later CPU write following a nonzero/unknown enable in the same instruction, completed before MDMA and consuming its pending CPU step; null for a zero enable or when no later write consumes that step.",
    ),
});
export const snesDmaCursorSchema = z.strictObject({
  index,
  origin_state: index,
  trigger_index: index,
  parent_index: index.nullable(),
  mask: byte.nullable(),
  channel: z.number().int().min(0).max(7).nullable(),
  phase: z.number().int().min(0).max(3),
});
export const snesDmaBusTransferSchema = z.strictObject({
  a_address: z.number().int().min(0).max(0xffffff),
  b_address: z.number().int().min(0x2100).max(0x21ff),
  mode: z.number().int().min(0).max(7),
  direction: z.enum(["a-to-b", "b-to-a"]),
  a_valid: z.boolean(),
  b_valid: z.boolean(),
});
export const snesDmaTransferSchema = snesDmaBusTransferSchema.extend({
  cursor_index: index,
  fixed: z.boolean(),
  decrement: z.boolean(),
  count_before: z.number().int().min(0).max(65535),
  source_after: z.number().int().min(0).max(65535),
  count_after: z.number().int().min(0).max(65535),
});
export type SnesCpuBusWrite = z.infer<typeof snesCpuBusWriteSchema>;
export type SnesDmaRegisterWrite = z.infer<typeof snesDmaRegisterWriteSchema>;
export type SnesDmaVersion = z.infer<typeof snesDmaVersionSchema>;
export type SnesDmaTrigger = z.infer<typeof snesDmaTriggerSchema>;
export type SnesDmaCursor = z.infer<typeof snesDmaCursorSchema>;
export type SnesDmaTransfer = z.infer<typeof snesDmaTransferSchema>;
export type SnesDmaBusTransfer = z.infer<typeof snesDmaBusTransferSchema>;

export const snesCpuIoAddress = (address: number): number | null =>
  ((address >>> 16) & 0x7f) < 0x40 ? address & 65535 : null;
/** Undefined C/D/E slots have no writable channel storage; F aliases B. */
export const snesDmaRegisterOffset = (address: number): number | null => {
  const io = snesCpuIoAddress(address);
  if (io === null || io < 0x4300 || io > 0x437f) return null;
  const offset = io - 0x4300,
    slot = offset & 15;
  return slot < 12 ? offset : slot === 15 ? (offset & 0x70) | 11 : null;
};
export const snesDmaChannel = (mask: number | null): number | null =>
  mask === null || mask === 0 ? null : 31 - Math.clz32(mask & -mask);

/** These DMA bus restrictions differ from ordinary CPU I/O reads/writes. */
export const snesDmaAValid = (address: number): boolean =>
  (address & 0x40ff00) !== 0x2100 &&
  (address & 0x40fe00) !== 0x4000 &&
  (address & 0x40ffe0) !== 0x4200 &&
  (address & 0x40ff80) !== 0x4300;

export const snesDmaBusTransfer = (
  control: number,
  b: number,
  a: number,
  phase: number,
): SnesDmaBusTransfer => {
  const mode = control & 7;
  const pattern =
    mode === 1 || mode === 5
      ? phase & 1
      : mode === 3 || mode === 7
        ? phase >>> 1
        : mode === 4
          ? phase
          : 0;
  const target = 0x2100 | ((b + pattern) & 255);
  return {
    a_address: a,
    b_address: target,
    mode,
    direction: (control & 128) === 0 ? "a-to-b" : "b-to-a",
    a_valid: snesDmaAValid(a),
    b_valid: target !== 0x2180 || snesWramOffset(a) === null,
  };
};

export const planSnesDmaTransfer = (
  cursor: SnesDmaCursor,
  hdmaEnable: number | null,
  register: (offset: number) => number | null,
  qualifiedSchedule = false,
): Result<SnesDmaTransfer, { reason: string; missing_registers: number[] }> => {
  if (cursor.channel === null || cursor.mask === null)
    return err({
      reason:
        "The DMA enable write or its width is unknown; no channel mask is assumed.",
      missing_registers: [],
    });
  if (hdmaEnable !== 0 && !qualifiedSchedule)
    return err({
      reason:
        "HDMA must be established as disabled before proving an uninterrupted MDMA transfer.",
      missing_registers: [],
    });
  const base = cursor.channel * 16;
  const values = Array.from({ length: 7 }, (_, offset) =>
    register(base + offset),
  );
  const missing = values.flatMap((value, offset) =>
    value === null ? [base + offset] : [],
  );
  if (missing.length !== 0)
    return err({
      reason:
        "DMA control, B-bus target, source bank/address and 16-bit count require current-path register witnesses.",
      missing_registers: missing,
    });
  const control = values[0]!,
    fixed = (control & 8) !== 0;
  const source = values[2]! | (values[3]! << 8),
    count = values[5]! | (values[6]! << 8);
  const a = (values[4]! << 16) | source;
  return ok({
    ...snesDmaBusTransfer(control, values[1]!, a, cursor.phase),
    cursor_index: cursor.index,
    fixed,
    decrement: (control & 16) !== 0,
    count_before: count,
    source_after: fixed
      ? source
      : (source + ((control & 16) === 0 ? 1 : -1)) & 65535,
    count_after: (count - 1) & 65535,
  });
};

export const snesDmaMutableParts = [
  ["source-low", 2],
  ["source-high", 3],
  ["count-low", 5],
  ["count-high", 6],
] as const;

type SnesDmaBus = {
  read: (address: number) => SnesDataByte;
  copy: (address: number, byte: SnesDataByte, read_index: number) => void;
};

/** One hardware byte transfer; this never loops over a channel's declared size. */
export const runSnesDmaTransfer = (
  transfer: SnesDmaTransfer,
  channel: number,
  bus: SnesDmaBus,
  record: (
    offset: number,
    value: number | null,
    source: SnesDmaRegisterWrite["source"],
  ) => void,
): SnesDataByte[] => {
  const reads = runSnesDmaBusTransfer(transfer, bus);
  for (const [part, offset] of snesDmaMutableParts) {
    if (transfer.fixed && offset < 4) continue;
    const word = offset < 4 ? transfer.source_after : transfer.count_after;
    record(
      channel * 16 + offset,
      offset === 2 || offset === 5 ? word & 255 : word >>> 8,
      { kind: "transfer", part },
    );
  }
  return reads;
};

export const runSnesDmaBusTransfer = (
  transfer: SnesDmaBusTransfer,
  bus: SnesDmaBus,
): SnesDataByte[] => {
  const forward = transfer.direction === "a-to-b";
  const address = forward ? transfer.a_address : transfer.b_address;
  const valid = forward ? transfer.a_valid : transfer.b_valid;
  const value: SnesDataByte = valid
    ? bus.read(address)
    : {
        source: "dma-blocked",
        cpu_address: address,
        value: 0,
        reason: forward ? "a-bus-register" : "wram-bus-collision",
      };
  if (forward ? transfer.b_valid : transfer.a_valid)
    bus.copy(forward ? transfer.b_address : transfer.a_address, value, 0);
  return [value];
};
