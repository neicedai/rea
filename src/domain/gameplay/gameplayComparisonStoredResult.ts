import { z } from "zod";
import {
  gameplayValueByteSchema,
  gameplayValueProvenanceSchema,
} from "./gameplayValueProvenance.js";

const point = z.string().min(1),
  reference = z.string().startsWith("/"),
  position = z.union([z.literal(0), z.literal(1)]),
  path = z.array(gameplayValueByteSchema).min(1);
const sameByte = (
  left: z.infer<typeof gameplayValueByteSchema> | undefined,
  right: z.infer<typeof gameplayValueByteSchema>,
) =>
  left?.node_id === right.node_id && left.byte_position === right.byte_position;

/** Co-consumption of an original register result, independently of any RAM read. */
export const gameplayComparisonStoredResultSchema = z
  .strictObject({
    comparison_id: point,
    comparison_point_id: point,
    role: z.enum(["lhs", "rhs"]),
    operand_byte_position: position,
    operand_source: gameplayValueByteSchema,
    effect_point_id: point,
    write_ref: reference,
    write_byte_position: position,
    stored_source: gameplayValueByteSchema,
    shared_source: gameplayValueByteSchema,
    operand_path: path,
    store_path: path,
    history: z.strictObject({
      point_ids: z.array(point).min(2).meta({ uniqueItems: true }),
      transfer_refs: z.array(reference).min(1).meta({ uniqueItems: true }),
    }),
    qualification: gameplayValueProvenanceSchema.shape.qualification,
    order_qualification: z.enum([
      "conditional-trace-path-order",
      "local-discovery-path-order",
    ]),
    source_refs: z.array(reference).min(1).meta({ uniqueItems: true }),
  })
  .superRefine((packet, context) => {
    const validPath = (
      values: typeof packet.operand_path,
      source: typeof packet.operand_source,
    ) =>
      sameByte(values[0], source) &&
      sameByte(values.at(-1), packet.shared_source) &&
      new Set(values.map((value) => value.node_id)).size === values.length;
    if (
      !validPath(packet.operand_path, packet.operand_source) ||
      !validPath(packet.store_path, packet.stored_source)
    )
      context.addIssue({
        code: "custom",
        path: ["shared_source"],
        message:
          "Both original transport paths end at the exact shared result byte without cycles.",
      });
    const history = packet.history;
    if (
      history.point_ids[0] !== packet.effect_point_id ||
      history.point_ids.at(-1) !== packet.comparison_point_id ||
      history.transfer_refs.length !== history.point_ids.length - 1 ||
      new Set(history.point_ids).size !== history.point_ids.length ||
      new Set(history.transfer_refs).size !== history.transfer_refs.length
    )
      context.addIssue({
        code: "custom",
        path: ["history"],
        message:
          "Original history runs strictly from the store to the comparison through distinct actual sequential events.",
      });
    if (
      (packet.qualification === "conditional-trace-register-value") !==
        (packet.order_qualification === "conditional-trace-path-order") ||
      !packet.source_refs.includes(packet.write_ref) ||
      history.transfer_refs.some((ref) => !packet.source_refs.includes(ref)) ||
      new Set(packet.source_refs).size !== packet.source_refs.length
    )
      context.addIssue({
        code: "custom",
        path: ["source_refs"],
        message:
          "Stored-result evidence retains its exact write, original order witnesses and matching value/history qualifications.",
      });
  })
  .describe(
    "One original comparison input byte is the same register result previously stored by an exact definite RAM write on a qualified sequential history. This is not a RAM reload, a latest-writer relation, a target-before value, Boolean influence or gameplay meaning.",
  );
export type GameplayComparisonStoredResult = z.infer<
  typeof gameplayComparisonStoredResultSchema
>;
export const gameplayComparisonStoredResultsSchema = z
  .array(gameplayComparisonStoredResultSchema)
  .min(1)
  .describe(
    "Positive original stored-result/comparison-input associations. Each independent write event remains distinct; omission leaves an association unknown.",
  );
