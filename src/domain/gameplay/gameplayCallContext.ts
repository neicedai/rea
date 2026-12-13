import { z } from "zod";

const point = z.string().min(1);
const reference = z.string().startsWith("/");
const physicalByte = z.strictObject({
  write_ref: reference,
  read_ref: reference,
  origin_ref: reference,
});
const nesByte = physicalByte.extend({
  address: z.number().int().min(0x100).max(0x1ff),
});
const snesByte = physicalByte.extend({
  address: z.number().int().min(0).max(0x1fff),
});
const nesPairs = z
  .tuple([
    nesByte.extend({ byte_position: z.literal(0) }),
    nesByte.extend({ byte_position: z.literal(1) }),
  ])
  .meta({ minItems: 2, maxItems: 2 });
const snesNearPairs = z
  .tuple([
    snesByte.extend({ byte_position: z.literal(0) }),
    snesByte.extend({ byte_position: z.literal(1) }),
  ])
  .meta({ minItems: 2, maxItems: 2 });
const snesLongPairs = z
  .tuple([
    snesByte.extend({ byte_position: z.literal(0) }),
    snesByte.extend({ byte_position: z.literal(1) }),
    snesByte.extend({ byte_position: z.literal(2) }),
  ])
  .meta({ minItems: 3, maxItems: 3 });
type Pairs = readonly {
  address: number;
  write_ref: string;
  read_ref: string;
  origin_ref: string;
}[];
function* pairReferences(pairs: Pairs): Generator<string> {
  for (const pair of pairs) {
    yield pair.write_ref;
    yield pair.read_ref;
    yield pair.origin_ref;
  }
}
function proof(
  source_refs: readonly string[],
  required: Iterable<string>,
  issues: z.RefinementCtx,
): void {
  const references = new Set(source_refs);
  if (references.size !== source_refs.length)
    issues.addIssue({
      code: "custom",
      message: "Call proof references must be unique.",
    });
  for (const reference of required)
    if (!references.has(reference))
      issues.addIssue({
        code: "custom",
        message:
          "Call proof must retain every original identity and return-byte reference.",
      });
}
function distinctCells(pairs: Pairs, issues: z.RefinementCtx): void {
  if (new Set(pairs.map((pair) => pair.address)).size !== pairs.length)
    issues.addIssue({
      code: "custom",
      path: ["stack_pairs"],
      message: "Every saved return byte must occupy a distinct stack cell.",
    });
}
/** One original NES JSR/RTS pair retains its existing conditional-trace contract. */
export const nesGameplayCallContextSchema = z
  .strictObject({
    qualification: z.literal("conditional-trace-call-return"),
    call_point_id: point,
    entry_point_id: point,
    return_point_id: point,
    continuation_point_id: point,
    call_ref: reference,
    return_ref: reference,
    continuation_address: z.number().int().min(0).max(65535),
    stack_pairs: nesPairs,
    source_refs: z.array(reference).min(1),
  })
  .superRefine((context, issues) => {
    proof(
      context.source_refs,
      [
        context.call_ref,
        context.return_ref,
        ...pairReferences(context.stack_pairs),
      ],
      issues,
    );
    distinctCells(context.stack_pairs, issues);
  });
export type NesGameplayCallContext = z.infer<
  typeof nesGameplayCallContextSchema
>;

const snesExit = z.strictObject({
  return_point_id: point,
  continuation_point_id: point,
  return_ref: reference,
  return_edge_ref: reference,
  continuation_address: z.number().int().min(0).max(0xffffff),
  source_refs: z.array(reference).min(1),
});
function refineExit(
  exit: z.infer<typeof snesExit> & { stack_pairs: Pairs },
  issues: z.RefinementCtx,
): void {
  proof(
    exit.source_refs,
    [
      exit.return_ref,
      exit.return_edge_ref,
      ...pairReferences(exit.stack_pairs),
    ],
    issues,
  );
  distinctCells(exit.stack_pairs, issues);
}
const snesNearExit = snesExit
  .extend({ stack_pairs: snesNearPairs })
  .superRefine(refineExit);
const snesLongExit = snesExit
  .extend({ stack_pairs: snesLongPairs })
  .superRefine(refineExit);
export const snesGameplayCallExitSchema = z.union([snesNearExit, snesLongExit]);
export type SnesGameplayCallExit = z.infer<typeof snesGameplayCallExitSchema>;
const snesContext = z.strictObject({
  qualification: z.literal("local-discovery-call-return"),
  call_point_id: point,
  entry_point_id: point,
  call_ref: reference,
  call_edge_ref: reference,
  frame_ref: reference,
  source_refs: z.array(reference).min(1),
});
type SnesContext = z.infer<typeof snesContext> & {
  returns: readonly SnesGameplayCallExit[];
};
function refineSnes(context: SnesContext, issues: z.RefinementCtx): void {
  proof(
    context.source_refs,
    [context.call_ref, context.call_edge_ref, context.frame_ref],
    issues,
  );
  const returnPoints = new Set<string>(),
    returnEdges = new Set<string>();
  for (const exit of context.returns) {
    if (
      returnPoints.has(exit.return_point_id) ||
      returnEdges.has(exit.return_edge_ref)
    )
      issues.addIssue({
        code: "custom",
        path: ["returns"],
        message:
          "Each return exit must have one original point and transfer identity.",
      });
    returnPoints.add(exit.return_point_id);
    returnEdges.add(exit.return_edge_ref);
    proof(
      exit.source_refs,
      [context.call_ref, context.call_edge_ref, context.frame_ref],
      issues,
    );
    proof(context.source_refs, exit.source_refs, issues);
  }
}
const snesNearContext = snesContext.extend({
  call_kind: z.literal("JSR"),
  returns: z.array(snesNearExit).min(1),
});
const snesLongContext = snesContext.extend({
  call_kind: z.literal("JSL"),
  returns: z.array(snesLongExit).min(1),
});
/** One SFC call owns its protected frame; each encoding advertises its exact saved-byte tuple. */
export const snesGameplayCallContextSchema = z.discriminatedUnion("call_kind", [
  snesNearContext.superRefine(refineSnes),
  snesLongContext.superRefine(refineSnes),
]);
export type SnesGameplayCallContext = z.infer<
  typeof snesGameplayCallContextSchema
>;
export const gameplayCallContextSchema = z.union([
  nesGameplayCallContextSchema,
  snesGameplayCallContextSchema,
]);
export type GameplayCallContext = z.infer<typeof gameplayCallContextSchema>;
function refineVisit(
  context: SnesContext & { traversed_return_edge_ref?: string },
  issues: z.RefinementCtx,
): void {
  refineSnes(context, issues);
  if (
    context.traversed_return_edge_ref !== undefined &&
    !context.returns.some(
      (exit) => exit.return_edge_ref === context.traversed_return_edge_ref,
    )
  )
    issues.addIssue({
      code: "custom",
      path: ["traversed_return_edge_ref"],
      message: "A traversed exit must belong to this exact call owner.",
    });
}
/** Only the region walk may select an exit it actually traversed. */
export const gameplayRegionCallContextSchema = z.union([
  nesGameplayCallContextSchema,
  z.discriminatedUnion("call_kind", [
    snesNearContext
      .extend({ traversed_return_edge_ref: reference.exactOptional() })
      .superRefine(refineVisit),
    snesLongContext
      .extend({ traversed_return_edge_ref: reference.exactOptional() })
      .superRefine(refineVisit),
  ]),
]);
export type GameplayRegionCallContext = z.infer<
  typeof gameplayRegionCallContextSchema
>;
