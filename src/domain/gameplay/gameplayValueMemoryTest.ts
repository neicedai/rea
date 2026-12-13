import { z } from "zod";
import { gameplayValueByteSchema } from "./gameplayValueByte.js";
import {
  gameplayNativeFlagSchema,
  gameplayOperandReadSchema,
} from "./gameplayMemoryFlags.js";

const common = {
  id: z.string().min(1),
  point_id: z.string().min(1),
};
const proof = {
  flags_after: z.strictObject({ z: gameplayNativeFlagSchema }),
  source_refs: z.array(z.string().startsWith("/")).min(1),
};
const low = gameplayOperandReadSchema.extend({ byte_position: z.literal(0) }),
  high = gameplayOperandReadSchema.extend({ byte_position: z.literal(1) });

/** An original old-memory AND A zero test has no value result or writeback claim. */
const memoryTest = z.discriminatedUnion("width_bits", [
  z.strictObject({
    ...common,
    width_bits: z.literal(8),
    operand_reads: z.tuple([low]).meta({ minItems: 1, maxItems: 1 }),
    ...proof,
  }),
  z.strictObject({
    ...common,
    width_bits: z.literal(16),
    operand_reads: z.tuple([low, high]).meta({ minItems: 2, maxItems: 2 }),
    ...proof,
  }),
]);
const bitMemoryTest = z.discriminatedUnion("width_bits", [
  memoryTest.options[0].extend({ operator: z.literal("BIT") }),
  memoryTest.options[1].extend({ operator: z.literal("BIT") }),
]);
const bitImmediateTest = z.discriminatedUnion("width_bits", [
  z.strictObject({
    ...common,
    width_bits: z.literal(8),
    operator: z.literal("BIT"),
    operand_sources: z
      .tuple([gameplayValueByteSchema])
      .meta({ minItems: 1, maxItems: 1 }),
    ...proof,
  }),
  z.strictObject({
    ...common,
    width_bits: z.literal(16),
    operator: z.literal("BIT"),
    operand_sources: z
      .tuple([gameplayValueByteSchema, gameplayValueByteSchema])
      .meta({ minItems: 2, maxItems: 2 }),
    ...proof,
  }),
]);
export const gameplayValueMemoryTestSchema = z.union([
  memoryTest,
  bitMemoryTest,
  bitImmediateTest,
]);
export type GameplayValueMemoryTest = z.infer<
  typeof gameplayValueMemoryTestSchema
>;
