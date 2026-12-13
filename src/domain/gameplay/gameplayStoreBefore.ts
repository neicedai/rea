import { z } from "zod";

const reference = z.string().startsWith("/");

/** A retained actual byte read whose value survives until an original store. */
export const gameplayStoreBeforeReadSchema = z.strictObject({
  effect_point_id: z.string().min(1),
  write_ref: reference,
  write_byte_position: z.union([z.literal(0), z.literal(1)]),
  read_ref: reference,
  read_point_id: z.string().min(1),
  history: z.strictObject({
    // Membership of the complete proof, including joins and call contexts.
    point_ids: z.array(z.string().min(1)).min(2),
    transfer_refs: z.array(reference).min(1),
  }),
  qualification: z.enum([
    "conditional-trace-store-before",
    "local-discovery-store-before",
  ]),
  source_refs: z.array(reference).min(1),
});

export type GameplayStoreBeforeRead = z.infer<
  typeof gameplayStoreBeforeReadSchema
>;
