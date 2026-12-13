import { z } from "zod";
const reference = z.string().startsWith("/");
export const gameplayOperandReadSchema = z.strictObject({
  read_ref: reference,
  byte_position: z.union([z.literal(0), z.literal(1)]),
});
/** Original physical write roles are shared by instruction effects and value bindings. */
export const gameplayWriteFactSchema = z.strictObject({
  write_ref: reference,
  byte_position: z.union([z.literal(0), z.literal(1)]).nullable(),
  phase: z.enum(["store", "rmw-dummy", "rmw-result", "unclassified"]),
  certainty: z.enum(["definite", "possible", "unknown"]),
});
export const gameplayNativeFlagSchema = z.strictObject({
  value: z.boolean().nullable(),
  source_ref: reference,
});
const nz = { z: gameplayNativeFlagSchema, n: gameplayNativeFlagSchema };
export const gameplayMemoryFlagsSchema = z.union([
  z.strictObject(nz),
  z.strictObject({ ...nz, c: gameplayNativeFlagSchema }),
]);
export type GameplayMemoryFlags = z.infer<typeof gameplayMemoryFlagsSchema>;
/** A use of one original memory RMW event; flags and bytes remain on that event. */
export const gameplayMemoryResultSchema = z.strictObject({
  qualification: z.enum([
    "conditional-trace-memory-result",
    "local-discovery-memory-result",
  ]),
  effect_point_id: z.string().min(1),
  result_write_refs: z.union([
    z.tuple([reference]).meta({ minItems: 1, maxItems: 1 }),
    z.tuple([reference, reference]).meta({ minItems: 2, maxItems: 2 }),
  ]),
  source_refs: z.array(reference).min(1),
});
export type GameplayMemoryResult = z.infer<typeof gameplayMemoryResultSchema>;
