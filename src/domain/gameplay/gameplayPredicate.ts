import { z } from "zod";

function variants<const Width extends 8 | 16>(width: Width) {
  const maximum = width === 8 ? 255 : 65535;
  const width_bits = z.literal(width);
  const operand = z
    .strictObject({
      origin: z.enum(["immediate", "evaluated-operand"]),
      known_mask: z.number().int().min(0).max(maximum),
      value: z.number().int().min(0).max(maximum),
    })
    .describe(
      "A bit fact; value is a complete operand only when known_mask covers the retained comparison width.",
    );
  const zeroFields = {
    kind: z.literal("zero-test"),
    width_bits,
    operation_width_bits: z.union([z.literal(8), z.literal(16)]),
    equals_zero: z.boolean(),
  };
  return [
    z.strictObject({
      kind: z.literal("shift-carry"),
      width_bits,
      operator: z.enum(["ASL", "LSR", "ROL", "ROR"]),
      is_set: z.boolean(),
    }),
    z.strictObject({
      kind: z.literal("arithmetic-flag"),
      width_bits,
      operator: z.enum(["ADC", "SBC"]),
      flag: z.enum(["c", "v"]),
      is_set: z.boolean(),
    }),
    z.strictObject({
      kind: z.literal("comparison"),
      width_bits,
      operator: z.enum(["eq", "ne", "unsigned-ge", "unsigned-lt"]),
      operand: operand.nullable(),
    }),
    z.strictObject({
      kind: z.literal("wrapped-subtraction-sign"),
      width_bits,
      operand: operand.nullable(),
      is_set: z.boolean(),
    }),
    z.strictObject({
      ...zeroFields,
      expression: z.enum(["masked-value", "masked-result"]),
      mask: z.number().int().min(0).max(maximum),
    }),
    z.strictObject({
      ...zeroFields,
      operation_width_bits: width_bits,
      expression: z.literal("masked-operand"),
      mask: z.number().int().min(0).max(maximum),
    }),
    z.strictObject({
      ...zeroFields,
      expression: z.enum(["result", "retained-expression"]),
      mask: z.null(),
    }),
    z.strictObject({
      kind: z.literal("bit-test"),
      width_bits,
      expression: z.enum(["result", "operand"]),
      bit_index: z
        .number()
        .int()
        .min(0)
        .max(width - 1),
      is_set: z.boolean(),
    }),
  ] as const;
}

/** A retained machine predicate, not a claim about the variable's gameplay meaning. */
export const gameplayPredicateSchema = z.union([
  ...variants(8),
  ...variants(16),
]);
export type GameplayPredicate = z.infer<typeof gameplayPredicateSchema>;
