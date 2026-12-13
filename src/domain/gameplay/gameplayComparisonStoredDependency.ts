import { z } from "zod";
import { gameplayComparisonStoredResultSchema } from "./gameplayComparisonStoredResult.js";

/** A later numeric recipe consumes a stored result; its output need not depend on it. */
export const gameplayComparisonStoredDependencySchema =
  gameplayComparisonStoredResultSchema
    .safeExtend({
      transformation_path_indices: z
        .array(z.number().int().nonnegative())
        .min(1)
        .meta({ uniqueItems: true })
        .describe(
          "Positions of original post-store arithmetic/logical/unary output bytes in operand_path, in comparison-to-source order. Every other prefix step and the stored-source tail is identity transport.",
        ),
    })
    .superRefine((packet, context) => {
      let previous = -1;
      for (const index of packet.transformation_path_indices) {
        if (index <= previous || index >= packet.operand_path.length - 1)
          context.addIssue({
            code: "custom",
            path: ["transformation_path_indices"],
            message:
              "Transformation positions are distinct increasing path indices before the original stored-result endpoint.",
          });
        previous = index;
      }
    })
    .describe(
      "One comparison operand byte structurally consumes an exact previously stored result byte through at least one supported original operation after that store and before the comparison on its qualified sequential history. Paths use the canonical per-output-byte numeric recipes. This does not establish value equality with RAM, Boolean influence, counterfactual effects, a RAM reload, a target-before value or gameplay meaning. Constant-output recipes such as AND #0 can still consume an operand structurally.",
    );
export type GameplayComparisonStoredDependency = z.infer<
  typeof gameplayComparisonStoredDependencySchema
>;
export const gameplayComparisonStoredDependenciesSchema = z
  .array(gameplayComparisonStoredDependencySchema)
  .min(1)
  .describe(
    "Positive original stored-result numeric-recipe witnesses, separate from unchanged-result identity and actual RAM-read/last-writer facts. Each independent write and selected comparison byte remains distinct; omission leaves the relation unknown.",
  );
