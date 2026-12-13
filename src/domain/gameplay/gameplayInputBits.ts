import { z } from "zod";
import {
  GameplayInputWriteBoundary,
  type GameplayInputWriteContext,
} from "./gameplayInputWriteBoundary.js";
import type { GameplayAccess, GameplaySource } from "./cartridgeGameplay.js";
import { gameplayText } from "./gameplayAllocationCollections.js";

const reference = z.string().startsWith("/");
const bit = z.number().int().min(0).max(7);

const linkFields = {
  input_ref: reference,
  input_point_id: z.string().min(1),
  write_ref: reference,
  write_point_id: z.string().min(1),
};
/** Byte coordinates and source qualification belong to each original memory model. */
export const gameplayInputBitLinkSchema = z.discriminatedUnion("relation", [
  z.strictObject({
    ...linkFields,
    space: z.literal("nes-ram"),
    address: z.number().int().min(0).max(2047),
    source_bit: bit,
    target_bit: bit,
    relation: z.literal("conditional-trace-bit-copy"),
    source_refs: z.array(reference).min(1),
  }),
  z.strictObject({
    ...linkFields,
    space: z.literal("snes-wram"),
    address: z.number().int().min(0).max(0x1ffff),
    byte_position: z.union([z.literal(0), z.literal(1)]),
    source_bit: bit,
    target_bit: bit,
    relation: z.enum(["local-path-bit-copy", "local-path-bit-inversion"]),
    source_refs: z.array(reference).min(1),
  }),
]);
export type GameplayInputBitLink = z.infer<typeof gameplayInputBitLinkSchema>;
/** Admit producer-owned bit identities only at actual, definite physical result events. */
export function gameplayInputBits(
  source: GameplaySource,
  accesses: ReadonlyMap<string, GameplayAccess>,
  candidates: readonly { access_ref: string; point_id: string }[],
  context: GameplayInputWriteContext,
): GameplayInputBitLink[] {
  const { allocation } = context;
  allocation?.reserve(
    128 + (source.input_bit_links?.length ?? 0) * 64,
    "input-bit-normalization-output",
  );
  const links = [...(source.input_bit_links ?? [])];
  if (links.length === 0) return links;
  const boundary = new GameplayInputWriteBoundary(
      source,
      accesses,
      candidates,
      context,
    ),
    seen = new Set<string>();
  for (const link of links) {
    allocation?.reserve(
      512 +
        (Array.isArray(link.source_refs) ? link.source_refs.length : 0) * 64,
      "input-bit-normalization-schema",
    );
    const parsed = gameplayInputBitLinkSchema.safeParse(link),
      key = gameplayText(
        allocation,
        "input-bit-normalization-key",
      )`${link.write_ref}:${link.target_bit}`;
    if (
      !parsed.success ||
      seen.has(key) ||
      !boundary.input(link.input_ref, link.input_point_id, link.source_refs) ||
      !boundary.write(link) ||
      !boundary.ordered(link.input_point_id, link.write_point_id)
    )
      throw new TypeError(
        gameplayText(
          allocation,
          "input-bit-normalization-error",
        )`Inconsistent gameplay input-bit link ${link.write_ref}`,
      );
    seen.add(key);
  }
  return links;
}
