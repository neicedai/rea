import { z } from "zod";
import { snesCpuSourceByteSchema } from "./snesDisassembly.js";
import { snesByteFactsSchema } from "./snesByteBits.js";
import {
  snesWramAddressDomainSchema,
  normalizeSnesWramAddress,
  snesWramAddressIntersects,
} from "./snesWramAddress.js";

const index = z.number().int().nonnegative();
const byte = z.number().int().min(0).max(255);
const address = z.number().int().min(0).max(0xffffff);
const offset = z.number().int().min(0).max(0x1ffff);
const valueWitness = index
  .nullable()
  .describe(
    "Retained write proving this path's current value or known bits. Equal nonempty known-bit writes may reuse an earlier witness; this is not necessarily the latest physical bus event and grants no protected stack identity. Each protected byte has its own physical push event. Unknown bits may differ between writes.",
  );

/** Executable WRAM bytes require a known value and an examined write or live stack witness. */
export const snesRamInstructionByteSchema = z
  .strictObject({
    source: z.literal("ram"),
    cpu_address: address,
    ram_offset: offset,
    value: byte,
    write_index: index,
  })
  .describe(
    "An actual WRAM instruction fetch. value is fully proved at this read by its current write witness and surviving current-value register knowledge. The retained write_index identifies the original numeric or known-bit witness, whose value may remain unknown. Fetch qualification grants no register, saved-byte or frame identity.",
  );
export const snesStackDataByteSchema = z
  .strictObject({
    source: z.literal("stack"),
    access: z.enum(["ram", "wram-port"]),
    cpu_address: address,
    ram_offset: z.number().int().min(0).max(0x1fff),
    value: byte.nullable(),
    stack_index: index,
  })
  .describe(
    "A still-owned opaque stack byte whose current physical location is proved by this path's SP. The stack index retains its original value/status producer; it does not invent a past physical write or bind sibling paths. Access records the actual bus route.",
  );
export const snesStackInstructionByteSchema = snesStackDataByteSchema.extend({
  access: z.literal("ram"),
  value: byte,
});

export const snesDataByteSchema = z.discriminatedUnion("source", [
  snesCpuSourceByteSchema.extend({ source: z.literal("rom") }),
  snesStackDataByteSchema,
  z
    .strictObject({
      source: z.literal("stack-relative"),
      cpu_address: z.null(),
      ram_offset: z.null(),
      stack_index: index,
      displacement: z.number().int().min(0).max(256),
      value: byte.nullable(),
    })
    .describe(
      "A still-owned opaque byte read at an encoded unsigned stack displacement, plus at most one mandatory high-byte position. Physical SP/address remain unknown. The current path must prove word-relative addressing selects this logical byte in every admitted E/SP alternative; this is no physical write or instruction-fetch witness.",
    ),
  z.strictObject({
    source: z.literal("ram"),
    cpu_address: address,
    ram_offset: offset,
    value: byte.nullable(),
    write_index: valueWitness,
  }),
  z.strictObject({
    source: z.literal("unavailable"),
    cpu_address: address,
    value: z.null(),
    reason: z.string().min(1),
  }),
  z.strictObject({
    source: z.literal("wram-port"),
    cpu_address: address,
    ram_offset: offset.nullable(),
    write_index: valueWitness,
    value: byte.nullable(),
    reason: z.string().min(1).nullable(),
  }),
  z.strictObject({
    source: z.literal("dma-register"),
    cpu_address: address,
    register_offset: z.number().int().min(0).max(127),
    write_index: index.nullable(),
    value: byte.nullable(),
  }),
  z.strictObject({
    source: z.literal("dma-blocked"),
    cpu_address: address,
    value: z.literal(0),
    reason: z.enum(["a-bus-register", "wram-bus-collision"]),
  }),
]);
/** Data indirection is read before operand writes or PEI pushes, using the state's incoming RAM version. */
export const snesDataPointerSchema = z.strictObject({
  base_address: z
    .number()
    .int()
    .min(0)
    .max(65535)
    .nullable()
    .describe(
      "First selected physical pointer address. It remains null when retained stack-relative bytes prove a value without selecting SP.",
    ),
  source_bytes: z
    .array(snesDataByteSchema)
    .max(3)
    .describe(
      "Addressed or proved stack-relative pointer bytes in hardware order. Raw values retain their original witnesses; replay can derive the pointer from current knowledge of the actually selected read without rewriting historical values. Unlocated positions with no retained proof are omitted; each relative displacement identifies its original low/high position, including a lone known high byte. Missing bytes remain unknown.",
    ),
  value: address.nullable(),
  data_address: address
    .nullable()
    .describe(
      "First effective operand address after bank/index addition. PEI pushes the raw pointer word and has no operand data address.",
    ),
  reason: z.string().min(1).nullable(),
});
export const snesWriteSourceSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("register"),
    register: z.enum(["a", "x", "y"]),
    part: z.enum(["low", "high"]),
  }),
  z.strictObject({ kind: z.literal("zero") }),
  z.strictObject({ kind: z.literal("unknown") }),
  z.strictObject({ kind: z.literal("data"), read_index: index }),
  z.strictObject({
    kind: z.literal("read-modify-write"),
    read_indices: z
      .array(index)
      .min(1)
      .max(2)
      .describe(
        "Original operand reads in the producing state's data_reads, ordered low then high. The result is derived from its opcode/register/carry facts; word RMW writes occur high then low.",
      ),
  }),
  z.strictObject({ kind: z.literal("stack"), stack_index: index }),
  z
    .strictObject({
      kind: z.literal("unowned-stack"),
    })
    .describe(
      "Physical push value derived from its opcode/status and byte_index, without a protected stack-byte or saved-frame identity.",
    ),
]);
export const snesRamWriteSchema = z.strictObject({
  index,
  state_index: index,
  cpu_address: address,
  ram_offset: offset,
  value: byte.nullable(),
  byte_facts: snesByteFactsSchema.nullable(),
  definite: z.boolean(),
  byte_index: z.number().int().min(0).max(3),
  source: snesWriteSourceSchema,
});
export const snesWramPortWriteSchema = z.strictObject({
  cpu_address: address,
  value: byte.nullable(),
  source: snesWriteSourceSchema,
  definite: z.boolean(),
  byte_index: z.number().int().min(0).max(3),
  ram_write_index: index.nullable(),
});
export type SnesWramPortWrite = z.infer<typeof snesWramPortWriteSchema>;
const writePosition = z
  .number()
  .int()
  .min(0)
  .max(4)
  .describe(
    "Number of this state's ordered ram_writes preceding this invalidation. Apply invalidations at that position, in retained order, before the next write; later writes establish fresh witnesses.",
  );
const relativeDisplacement = z
  .number()
  .int()
  .min(0)
  .max(256)
  .exactOptional()
  .describe(
    "Examined d,S write displacement including the word byte position. It retains correlation with the same current SP while the footprint records all possible physical WRAM destinations; it selects no address or saved-byte identity.",
  );
const snesRamRangeInvalidationSchema = z
  .strictObject({
    start: offset,
    end: z.number().int().min(1).max(0x20000),
    write_position: writePosition,
    stack_relative_displacement: relativeDisplacement,
    reason: z.string().min(1),
  })
  .superRefine((range, ctx) => {
    if (range.start >= range.end)
      ctx.addIssue({
        code: "custom",
        message: "RAM invalidation range must be nonempty.",
      });
  });
const snesRamMaskInvalidationSchema = z
  .strictObject({
    known_mask: z.number().int().min(1).max(0x1ffff),
    value: offset,
    write_position: writePosition,
    stack_relative_displacement: relativeDisplacement,
    reason: z.string().min(1),
  })
  .superRefine((pattern, ctx) => {
    const unknown = 0x1ffff & ~pattern.known_mask;
    if ((pattern.value & pattern.known_mask) !== pattern.value)
      ctx.addIssue({
        code: "custom",
        message:
          "A physical WRAM pattern must leave unknown address bits zero.",
      });
    if ((unknown & (unknown + 1)) === 0)
      ctx.addIssue({
        code: "custom",
        message: "A contiguous WRAM invalidation must use its nonempty range.",
      });
  });
const snesRamDomainInvalidationSchema = z
  .strictObject({
    domain: snesWramAddressDomainSchema,
    write_position: writePosition,
    stack_relative_displacement: relativeDisplacement,
    reason: z.string().min(1),
  })
  .superRefine(({ domain }, ctx) => {
    if (domain.span === 0 && (domain.offset & ~domain.known_mask) === 0)
      ctx.addIssue({
        code: "custom",
        message:
          "A product domain must use its range or sparse mask invalidation.",
      });
  });
const snesRamPage01InvalidationSchema = z
  .strictObject({
    page_01_domain: snesWramAddressDomainSchema
      .safeExtend({
        known_mask: z.number().int().min(1).max(255),
        offset: z.number().int().min(0).max(255),
        span: z.number().int().min(0).max(255),
      })
      .describe(
        "An eight-bit periodic mask/translation/spread restricted to physical page 01. Compatible offsets are 0x100 | ((base + offset + delta) & 255), base & known_mask = 0. It cannot invalidate the same low-byte pattern in another page.",
      ),
    write_position: writePosition,
    stack_relative_displacement: relativeDisplacement,
    reason: z.string().min(1),
  })
  .superRefine(({ page_01_domain: domain }, ctx) => {
    const unknown = ~domain.known_mask & 255;
    const lifted = normalizeSnesWramAddress(
      0x1ff00 | domain.known_mask,
      0x100 + domain.offset,
      domain.span,
    );
    if (
      (unknown & (unknown + 1)) === 0 ||
      (domain.span === 0 && (domain.offset & ~domain.known_mask) === 0) ||
      (!snesWramAddressIntersects(lifted, 0, 0x100) &&
        !snesWramAddressIntersects(lifted, 0x200, 0x20000))
    )
      ctx.addIssue({
        code: "custom",
        message:
          "A page-01 domain must retain a sparse wrapping eight-bit stack footprint; contiguous/product/nonwrapping domains use ordinary ranges, masks or domains.",
      });
  });
/** Physical offsets: ranges, sparse products, global domains or clipped page-01 rings. */
export const snesRamInvalidationSchema = z.union([
  snesRamRangeInvalidationSchema,
  snesRamMaskInvalidationSchema,
  snesRamDomainInvalidationSchema,
  snesRamPage01InvalidationSchema,
]);
/** A version is the producing state's small delta; full 128 KiB snapshots are never serialized. */
export const snesRamVersionSchema = z.strictObject({
  index,
  parent_index: index.nullable(),
  origin_state: index,
});
export type SnesDataByte = z.infer<typeof snesDataByteSchema>;
export type SnesDataPointer = z.infer<typeof snesDataPointerSchema>;
export type SnesRamWrite = z.infer<typeof snesRamWriteSchema>;
export type SnesRamInvalidation = z.infer<typeof snesRamInvalidationSchema>;
export type SnesRamFootprint =
  | Omit<
      z.infer<typeof snesRamRangeInvalidationSchema>,
      "reason" | "write_position" | "stack_relative_displacement"
    >
  | Omit<
      z.infer<typeof snesRamMaskInvalidationSchema>,
      "reason" | "write_position" | "stack_relative_displacement"
    >
  | Omit<
      z.infer<typeof snesRamDomainInvalidationSchema>,
      "reason" | "write_position" | "stack_relative_displacement"
    >
  | Omit<
      z.infer<typeof snesRamPage01InvalidationSchema>,
      "reason" | "write_position" | "stack_relative_displacement"
    >;
export type SnesRamVersion = z.infer<typeof snesRamVersionSchema>;
