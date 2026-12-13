import { z } from "zod";
import { gameplayAddressSelectionQualificationSchema } from "./gameplayValueProvenance.js";

/** Exact byte selections keep source outputs separate from destination positions. */
export const gameplayValueGraphLinkSchema = z.strictObject({
  kind: z.enum(["value-operand", "value-write"]),
  relation: z.enum([
    "conditional-trace-register-value",
    "local-discovery-register-value",
  ]),
  value_mapping: z.strictObject({
    source_byte_position: z.union([z.literal(0), z.literal(1)]),
    target_byte_position: z.union([z.literal(0), z.literal(1)]),
  }),
});

export const gameplayComparisonOperandGraphLinkSchema =
  gameplayValueGraphLinkSchema.extend({
    kind: z.literal("comparison-operand"),
    role: z.enum(["lhs", "rhs"]),
    byte_position: z.union([z.literal(0), z.literal(1)]),
    mask: z.null(),
  });

/** A flag use selects its original operation, not a result byte or RAM alias. */
export const gameplayValueConditionGraphLinkSchema = z.strictObject({
  kind: z.literal("value-condition"),
  relation: gameplayValueGraphLinkSchema.shape.relation,
  flag: z.enum(["c", "z", "n", "v"]),
  role: z.null(),
  byte_position: z.null(),
  mask: z.null(),
});

export const gameplayReadIndexGraphLinkSchema = z.strictObject({
  kind: z.literal("read-index"),
  index_stage: z.enum(["pointer-address", "data-address"]).optional(),
  relation: gameplayAddressSelectionQualificationSchema,
  role: z.null(),
  byte_position: z.null(),
  mask: z.null(),
  index_mapping: z.strictObject({
    source_byte_position: z.union([z.literal(0), z.literal(1)]),
    index_byte_position: z.union([z.literal(0), z.literal(1)]),
  }),
});
export const gameplayReadPointerGraphLinkSchema = z.strictObject({
  kind: z.literal("read-pointer"),
  relation: z.enum([
    "conditional-trace-rom-pointer-read",
    "local-discovery-rom-pointer-read",
  ]),
  role: z.null(),
  byte_position: z.null(),
  mask: z.null(),
  pointer_mapping: z.strictObject({
    pointer_byte_position: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  }),
});

export const gameplaySelectedReadGraphLinkSchema = z.strictObject({
  kind: z.literal("selected-read"),
  relation: gameplayAddressSelectionQualificationSchema,
  role: z.null(),
  byte_position: z.null(),
  mask: z.null(),
});

export const gameplayRegisterResultSourceGraphLinkSchema = z.strictObject({
  kind: z.literal("register-result-source"),
  relation: gameplayValueGraphLinkSchema.shape.relation,
  role: z.null(),
  byte_position: z.null(),
  mask: z.null(),
  result_mapping: z.strictObject({
    source_byte_position: z.union([z.literal(0), z.literal(1)]),
    result_byte_position: z.union([z.literal(0), z.literal(1)]),
  }),
});

/** Original register operands feed an instruction; they are neither stores nor flag results. */
export const gameplayMemoryRegisterOperandGraphLinkSchema = z.strictObject({
  kind: z.literal("memory-register-operand"),
  relation: gameplayValueGraphLinkSchema.shape.relation,
  register: z.literal("a"),
  role: z.null(),
  byte_position: z.null(),
  mask: z.null(),
  operand_mapping: z.strictObject({
    source_byte_position: z.union([z.literal(0), z.literal(1)]),
    register_byte_position: z.union([z.literal(0), z.literal(1)]),
  }),
});
export const gameplayMemoryTestRegisterGraphLinkSchema =
  gameplayMemoryRegisterOperandGraphLinkSchema.extend({
    kind: z.literal("memory-test-register"),
  });
export const gameplayMemoryTestOperandGraphLinkSchema = z.strictObject({
  kind: z.literal("memory-test-operand"),
  relation: gameplayValueGraphLinkSchema.shape.relation,
  role: z.null(),
  byte_position: z.null(),
  mask: z.null(),
  operand_mapping: z.strictObject({
    memory_byte_position: z.union([z.literal(0), z.literal(1)]),
  }),
});

/** Encoded literal bytes enter a test without an invented actual-read event. */
export const gameplayMemoryTestLiteralGraphLinkSchema = z.strictObject({
  kind: z.literal("memory-test-literal"),
  relation: gameplayValueGraphLinkSchema.shape.relation,
  role: z.null(),
  byte_position: z.null(),
  mask: z.null(),
  operand_mapping: z.strictObject({
    source_byte_position: z.union([z.literal(0), z.literal(1)]),
    operand_byte_position: z.union([z.literal(0), z.literal(1)]),
  }),
});
