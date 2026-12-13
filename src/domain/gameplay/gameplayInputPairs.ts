import { z } from "zod";
import type { GameplayAccess, GameplaySource } from "./cartridgeGameplay.js";
import {
  GameplayInputWriteBoundary,
  type GameplayInputWriteContext,
} from "./gameplayInputWriteBoundary.js";
import { gameplayText } from "./gameplayAllocationCollections.js";

const reference = z.string().startsWith("/");
const bit = z.number().int().min(0).max(7);
/** Rows 00,01,10,11 use bit indices 0,1,2,3; both input bits must matter. */
export const gameplayInputPairTruthTables = [
  1, 2, 4, 6, 7, 8, 9, 11, 13, 14,
] as const;
export const gameplayInputPairTruthTableSchema = z.union(
  gameplayInputPairTruthTables.map((table) => z.literal(table)),
);
const linkFields = {
  earlier_input_ref: reference,
  earlier_input_point_id: z.string().min(1),
  earlier_source_bit: bit,
  later_input_ref: reference,
  later_input_point_id: z.string().min(1),
  later_source_bit: bit,
  write_ref: reference,
  write_point_id: z.string().min(1),
};
export const gameplayInputPairLinkSchema = z.discriminatedUnion("relation", [
  z.strictObject({
    ...linkFields,
    space: z.literal("nes-ram"),
    address: z.number().int().min(0).max(2047),
    target_bit: bit,
    truth_table: gameplayInputPairTruthTableSchema,
    relation: z.literal("conditional-trace-bit-function"),
    source_refs: z.array(reference).min(1),
  }),
  z.strictObject({
    ...linkFields,
    space: z.literal("snes-wram"),
    address: z.number().int().min(0).max(0x1ffff),
    byte_position: z.union([z.literal(0), z.literal(1)]),
    target_bit: bit,
    truth_table: gameplayInputPairTruthTableSchema,
    relation: z.literal("local-path-bit-function"),
    source_refs: z.array(reference).min(1),
  }),
]);
export type GameplayInputPairLink = z.infer<typeof gameplayInputPairLinkSchema>;

/** Preserve the original two reads and their order; RAM names and scalar values never supply input identity. */
export function gameplayInputPairs(
  source: GameplaySource,
  accesses: ReadonlyMap<string, GameplayAccess>,
  candidates: readonly { access_ref: string; point_id: string }[],
  context: GameplayInputWriteContext,
): GameplayInputPairLink[] {
  const { allocation } = context;
  allocation?.reserve(
    256 +
      ((source.input_pair_links?.length ?? 0) +
        (source.input_bit_links?.length ?? 0)) *
        128,
    "input-pair-normalization-output",
  );
  const links = [...(source.input_pair_links ?? [])];
  if (links.length === 0) return links;
  const boundary = new GameplayInputWriteBoundary(
      source,
      accesses,
      candidates,
      context,
    ),
    seen = new Set(
      (source.input_bit_links ?? []).map(
        (link) =>
          gameplayText(
            allocation,
            "input-pair-normalization-key",
          )`${link.write_ref}:${link.target_bit}`,
      ),
    );
  for (const link of links) {
    allocation?.reserve(
      640 +
        (Array.isArray(link.source_refs) ? link.source_refs.length : 0) * 64,
      "input-pair-normalization-schema",
    );
    const key = gameplayText(
      allocation,
      "input-pair-normalization-key",
    )`${link.write_ref}:${link.target_bit}`;
    if (
      !gameplayInputPairLinkSchema.safeParse(link).success ||
      seen.has(key) ||
      !boundary.input(
        link.earlier_input_ref,
        link.earlier_input_point_id,
        link.source_refs,
      ) ||
      !boundary.input(
        link.later_input_ref,
        link.later_input_point_id,
        link.source_refs,
      ) ||
      link.earlier_input_ref === link.later_input_ref ||
      !boundary.ordered(
        link.earlier_input_point_id,
        link.later_input_point_id,
        true,
      ) ||
      !boundary.ordered(link.later_input_point_id, link.write_point_id) ||
      !boundary.write(link)
    )
      throw new TypeError(
        gameplayText(
          allocation,
          "input-pair-normalization-error",
        )`Inconsistent gameplay input-pair link ${link.write_ref}`,
      );
    seen.add(key);
  }
  return links;
}
