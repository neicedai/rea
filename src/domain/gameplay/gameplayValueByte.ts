import { z } from "zod";

/** A selected byte keeps its original immutable numeric-node identity. */
export const gameplayValueByteSchema = z.strictObject({
  node_id: z.string().min(1),
  byte_position: z.union([z.literal(0), z.literal(1)]),
});
export type GameplayValueByte = z.infer<typeof gameplayValueByteSchema>;
