import { z } from "zod";

/** Known immutable code entry, without selecting an analysis event or granting continuity. */
export const gameplayControlTargetFrontierSchema = z
  .strictObject({
    edge_ref: z.string().startsWith("/"),
    from_point_id: z.string().min(1),
    model: z.literal("nes-2a03"),
    qualification: z.literal("local-discovery-rom-code-target"),
    cpu_address: z.number().int().min(0).max(0xffff),
    file_offsets: z
      .array(z.number().int().min(0).max(Number.MAX_SAFE_INTEGER))
      .min(1)
      .max(3),
    candidate_point_ids: z
      .array(z.string().min(1))
      .min(2)
      .meta({ uniqueItems: true }),
    source_refs: z
      .array(z.string().startsWith("/"))
      .min(3)
      .meta({ uniqueItems: true }),
  })
  .superRefine((value, issues) => {
    if (
      new Set(value.candidate_point_ids).size !==
        value.candidate_point_ids.length ||
      new Set(value.source_refs).size !== value.source_refs.length ||
      !value.source_refs.includes(value.edge_ref)
    )
      issues.addIssue({
        code: "custom",
        message:
          "A code-only frontier retains all distinct original candidates and its original edge proof.",
      });
  })
  .describe(
    "A provider-certified ROM code entry with an unresolved analysis event. Candidate point IDs do not grant event reachability, variable meanings, or continuation; the original transfer remains unresolved and this fact can only end a local proof before that code entry.",
  );
export type GameplayControlTargetFrontier = z.infer<
  typeof gameplayControlTargetFrontierSchema
>;
