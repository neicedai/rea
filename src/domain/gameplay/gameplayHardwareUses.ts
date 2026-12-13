import { z } from "zod";

const reference = z.string().startsWith("/");
const point = z.string().min(1);
const writerFields = {
  point_id: point,
  write_ref: reference,
  write_byte_position: z.union([z.literal(0), z.literal(1)]).nullable(),
};
const common = {
  read_ref: reference,
  read_point_id: point,
  transfer_ref: reference,
  context: z
    .strictObject({
      point_id: point,
      phase: z.enum(["before", "after", "transfer"]),
    })
    .nullable(),
  unknown_reasons: z.array(
    z.enum([
      "source-not-ram",
      "source-writer-unproved",
      "destination-unverified",
      "destination-address-unknown",
      "destination-field-unknown",
      "transfer-unverified",
      "scope-context-unproved",
    ]),
  ),
  source_refs: z.array(reference).min(1),
};
const status = z.enum(["written", "unverified"]);

/** A hardware byte consumer is separate from CPU operands and execution continuations. */
export const gameplayHardwareUseSchema = z.discriminatedUnion("qualification", [
  z.strictObject({
    ...common,
    qualification: z.literal("conditional-trace-hardware-use"),
    source_writer: z
      .strictObject({
        ...writerFields,
        qualification: z.literal("conditional-trace-last-writer"),
      })
      .nullable(),
    destination: z.strictObject({
      kind: z.literal("nes-oam"),
      operation_ref: reference.nullable(),
      start_address_ref: reference.nullable(),
      address: z.number().int().min(0).max(255).nullable(),
      sprite_index: z.number().int().min(0).max(63).nullable(),
      field: z.enum(["y", "tile-index", "attributes", "x"]).nullable(),
      destination_mask: z.union([z.literal(227), z.literal(255)]).nullable(),
      status,
    }),
  }),
  z.strictObject({
    ...common,
    qualification: z.literal("local-discovery-hardware-use"),
    source_writer: z
      .strictObject({
        ...writerFields,
        qualification: z.enum([
          "local-path-last-writer",
          "local-join-last-writer",
        ]),
      })
      .nullable(),
    destination: z.strictObject({
      kind: z.literal("snes-bbus"),
      address: z.number().int().min(0x2100).max(0x21ff),
      write_ref: reference.nullable(),
      status,
    }),
  }),
]);

export type GameplayHardwareUse = z.infer<typeof gameplayHardwareUseSchema>;

export function gameplayHardwareUseSourceMatches(
  source: { platform: string; operation: string },
  use: GameplayHardwareUse,
): boolean {
  return use.qualification === "conditional-trace-hardware-use"
    ? source.platform === "nes" && source.operation === "trace_nes_code"
    : source.platform === "snes" && source.operation === "discover_snes_code";
}
