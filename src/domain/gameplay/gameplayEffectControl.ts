import { z } from "zod";

const reference = z.string().startsWith("/"),
  point = z.string().min(1),
  points = z.array(point).min(1).meta({ uniqueItems: true }),
  references = z.array(reference).min(1).meta({ uniqueItems: true });

/** A local reachability gate is separate from direct effect ownership and path order. */
export const gameplayEffectControlIdentitySchema = z.strictObject({
  guard_edge_ref: reference,
  effect_point_id: point,
  qualification: z.literal("local-discovery-rom-outcome-gate"),
});
export type GameplayEffectControlIdentity = z.infer<
  typeof gameplayEffectControlIdentitySchema
>;

/** Original events stay distinct even when immutable ROM coordinates supply a code frontier. */
export const gameplayEffectControlSchema = gameplayEffectControlIdentitySchema
  .extend({
    opposite_edge_ref: reference,
    region_point_ids: points,
    boundary_point_ids: z.array(point).meta({ uniqueItems: true }),
    boundary_transfer_refs: z.array(reference).meta({ uniqueItems: true }),
    witness_point_ids: points,
    witness_transfer_refs: references,
    transfer_refs: references.min(2),
    source_refs: references.min(2),
  })
  .superRefine((packet, issues) => {
    const region = new Set(packet.region_point_ids),
      boundary = new Set(packet.boundary_point_ids),
      proof = new Set(packet.source_refs),
      transfers = new Set(packet.transfer_refs);
    if (
      packet.guard_edge_ref === packet.opposite_edge_ref ||
      packet.witness_transfer_refs[0] !== packet.guard_edge_ref ||
      packet.witness_point_ids.at(-1) !== packet.effect_point_id ||
      packet.witness_point_ids.length !== packet.witness_transfer_refs.length ||
      !region.has(packet.effect_point_id) ||
      packet.boundary_point_ids.length +
        packet.boundary_transfer_refs.length ===
        0
    )
      issues.addIssue({
        code: "custom",
        message:
          "A gate retains its original selected path to the named effect.",
      });
    for (const field of [
      "region_point_ids",
      "boundary_point_ids",
      "boundary_transfer_refs",
      "witness_point_ids",
      "witness_transfer_refs",
      "transfer_refs",
      "source_refs",
    ] as const)
      if (new Set(packet[field]).size !== packet[field].length)
        issues.addIssue({
          code: "custom",
          path: [field],
          message:
            "Original gate identities and proof references must be unique.",
        });
    if (
      packet.region_point_ids.some((id) => boundary.has(id)) ||
      packet.witness_point_ids.some((id) => !region.has(id))
    )
      issues.addIssue({
        code: "custom",
        message: "The actual witness ends before the shared code frontier.",
      });
    for (const ref of [
      packet.guard_edge_ref,
      packet.opposite_edge_ref,
      ...packet.boundary_transfer_refs,
      ...packet.witness_transfer_refs,
    ])
      if (!transfers.has(ref) || !proof.has(ref))
        issues.addIssue({
          code: "custom",
          message:
            "A gate retains both outcomes and every original witness transfer.",
        });
    for (const ref of packet.transfer_refs)
      if (!proof.has(ref))
        issues.addIssue({
          code: "custom",
          path: ["source_refs"],
          message: "Every examined local transfer remains in the gate proof.",
        });
  })
  .meta({
    anyOf: [
      { properties: { boundary_point_ids: { minItems: 1 } } },
      { properties: { boundary_transfer_refs: { minItems: 1 } } },
    ],
  });
export type GameplayEffectControl = z.infer<typeof gameplayEffectControlSchema>;

export function gameplayEffectControlIdentityMatches(
  left?: GameplayEffectControlIdentity,
  right?: GameplayEffectControlIdentity,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  return (
    left.guard_edge_ref === right.guard_edge_ref &&
    left.effect_point_id === right.effect_point_id &&
    left.qualification === right.qualification
  );
}
