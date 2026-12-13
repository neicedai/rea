import { z } from "zod";
import {
  gameplayValueByteSchema,
  gameplayValueProvenanceSchema,
} from "./gameplayValueProvenance.js";

const reference = z.string().startsWith("/"),
  bytePosition = z.union([z.literal(0), z.literal(1)]);

/** One structural comparison-operand recipe, ending at its actual RAM read's last writer. */
export const gameplayComparisonMemorySourceSchema = z
  .strictObject({
    comparison_id: z.string().min(1),
    role: z.enum(["lhs", "rhs"]),
    operand_byte_position: bytePosition,
    operand_source: gameplayValueByteSchema,
    read_ref: reference,
    read_point_id: z.string().min(1),
    effect_point_id: z.string().min(1),
    write_ref: reference,
    write_byte_position: bytePosition
      .nullable()
      .describe(
        "Original final-write byte coordinate; null retains an unspecified coordinate.",
      ),
    value_path: z
      .array(gameplayValueByteSchema)
      .min(1)
      .meta({ uniqueItems: true }),
    qualification: gameplayValueProvenanceSchema.shape.qualification,
    memory_qualification: z.enum([
      "conditional-trace-last-writer",
      "local-path-last-writer",
      "local-join-last-writer",
    ]),
    source_refs: z.array(reference).min(1).meta({ uniqueItems: true }),
  })
  .superRefine((packet, context) => {
    const first = packet.value_path[0]!,
      last = packet.value_path.at(-1)!;
    if (
      first === undefined ||
      last === undefined ||
      first.node_id !== packet.operand_source.node_id ||
      first.byte_position !== packet.operand_source.byte_position ||
      last.byte_position !== 0
    )
      context.addIssue({
        code: "custom",
        path: ["value_path"],
        message:
          "A comparison source path starts at its selected operand byte and ends at an actual byte read.",
      });
    const nodes = new Set<string>();
    for (const source of packet.value_path) {
      if (nodes.has(source.node_id))
        context.addIssue({
          code: "custom",
          path: ["value_path"],
          message: "A comparison source witness cannot traverse a value cycle.",
        });
      nodes.add(source.node_id);
    }
    if (
      (packet.qualification === "conditional-trace-register-value") !==
        (packet.memory_qualification === "conditional-trace-last-writer") ||
      !packet.source_refs.includes(packet.read_ref) ||
      !packet.source_refs.includes(packet.write_ref) ||
      new Set(packet.source_refs).size !== packet.source_refs.length
    )
      context.addIssue({
        code: "custom",
        path: ["source_refs"],
        message:
          "A comparison source retains its distinct actual read/write proof and matching memory/value qualification.",
      });
  })
  .describe(
    "One positive structural numeric-operand witness to an actual RAM read's last final definite writer. It does not prove Boolean influence, guaranteed execution, address-source causality, or completeness; absent records remain unknown.",
  );
export type GameplayComparisonMemorySource = z.infer<
  typeof gameplayComparisonMemorySourceSchema
>;
/** The report owns omission; a present collection contains positive witnesses only. */
export const gameplayComparisonMemorySourcesSchema = z
  .array(gameplayComparisonMemorySourceSchema)
  .min(1)
  .describe(
    "Positive structural comparison-byte source witnesses ending at each actual RAM read's exact last final definite writer. These are numeric recipes, not Boolean influence or guaranteed execution; omission leaves unrepresented sources unknown.",
  );
