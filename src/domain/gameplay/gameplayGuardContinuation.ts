import { z } from "zod";
import type {
  CartridgeGameplayReport,
  GameplayNode,
  GameplayTransfer,
} from "./cartridgeGameplay.js";
import {
  gameplayRegionCallContextSchema,
  type GameplayRegionCallContext,
} from "./gameplayCallContext.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";

const reference = z.string().startsWith("/");
export const gameplayGuardPathIdentitySchema = z.strictObject({
  from_edge_ref: reference,
  to_edge_ref: reference,
  qualification: z.enum([
    "conditional-trace-path-order",
    "local-discovery-path-order",
  ]),
});
export type GameplayGuardPathIdentity = z.infer<
  typeof gameplayGuardPathIdentitySchema
>;

/** Identity is independent of wording, shared cells and proof-reference membership. */
export function gameplayGuardPathIdentityMatches(
  left?: GameplayGuardPathIdentity,
  right?: GameplayGuardPathIdentity,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  return (
    left.from_edge_ref === right.from_edge_ref &&
    left.to_edge_ref === right.to_edge_ref &&
    left.qualification === right.qualification
  );
}

/** Adjacent conditions retain path order without claiming exclusive control dependence. */
export const gameplayGuardContinuationSchema = gameplayGuardPathIdentitySchema
  .extend({
    corridor_point_ids: z.array(z.string().min(1)).meta({ uniqueItems: true }),
    transfer_refs: z.array(reference).min(1).meta({ uniqueItems: true }),
    call_contexts: z
      .array(gameplayRegionCallContextSchema)
      .min(1)
      .exactOptional(),
    source_refs: z.array(reference).min(2).meta({ uniqueItems: true }),
  })
  .superRefine((packet, issues) => {
    const proof = new Set(packet.source_refs),
      points = new Set(packet.corridor_point_ids),
      transfers = new Set(packet.transfer_refs),
      calls = new Set<string>();
    if (
      packet.from_edge_ref === packet.to_edge_ref ||
      packet.transfer_refs[0] !== packet.from_edge_ref ||
      packet.transfer_refs.includes(packet.to_edge_ref) ||
      packet.transfer_refs.length !== packet.corridor_point_ids.length + 1
    )
      issues.addIssue({
        code: "custom",
        path: ["transfer_refs"],
        message:
          "The corridor starts at its original outcome and ends before the next condition's outcome.",
      });
    if (
      proof.size !== packet.source_refs.length ||
      points.size !== packet.corridor_point_ids.length ||
      transfers.size !== packet.transfer_refs.length
    )
      issues.addIssue({
        code: "custom",
        message:
          "Continuation points, transfers and proof references must be unique.",
      });
    for (const context of packet.call_contexts ?? []) {
      if (
        !points.has(context.call_point_id) ||
        calls.has(context.call_point_id)
      )
        issues.addIssue({
          code: "custom",
          path: ["call_contexts"],
          message: "Every call proof must own one visited corridor call.",
        });
      calls.add(context.call_point_id);
      for (const ref of context.source_refs)
        if (!proof.has(ref))
          issues.addIssue({
            code: "custom",
            path: ["source_refs"],
            message: "Continuation proof must retain the original call proof.",
          });
    }
    for (const ref of [
      packet.from_edge_ref,
      packet.to_edge_ref,
      ...packet.transfer_refs,
    ])
      if (!proof.has(ref))
        issues.addIssue({
          code: "custom",
          path: ["source_refs"],
          message:
            "Continuation proof must retain both original conditions and every followed transfer.",
        });
  });
export type GameplayGuardContinuation = z.infer<
  typeof gameplayGuardContinuationSchema
>;

type Rule = CartridgeGameplayReport["conditional_rules"][number];
export type GameplayGuardCorridor = {
  from: GameplayTransfer;
  terminal: string;
  point_ids: string[];
  transfers: GameplayTransfer[];
  call_contexts: GameplayRegionCallContext[];
};
function* conditionReferences(rule: Rule): Generator<string> {
  yield rule.edge_ref;
  yield rule.branch.analysis_ref;
  if (rule.branch.instruction_ref !== null) yield rule.branch.instruction_ref;
  yield* rule.condition.predicate_refs;
  yield* rule.condition.producer_refs;
  for (const subject of rule.condition.subjects) {
    yield* subject.source_refs;
    if (subject.access_ref !== null) yield subject.access_ref;
  }
}

/** The region owner supplies the actual visited corridor; references never discover it. */
export function gameplayGuardContinuation(
  rules: { from: Rule; to: Rule },
  corridor: GameplayGuardCorridor,
  owner: {
    qualification: GameplayGuardContinuation["qualification"];
    nodes: ReadonlyMap<string, GameplayNode>;
    allocation?: GameplayAllocation | undefined;
  },
): GameplayGuardContinuation {
  const { allocation } = owner;
  allocation?.reserve(
    1024 +
      (corridor.point_ids.length +
        corridor.transfers.length +
        corridor.call_contexts.length) *
        128,
    "gameplay-guard-continuation",
  );
  function* pathReferences() {
    for (const id of corridor.point_ids) {
      const point = owner.nodes.get(id)!.point;
      yield point.analysis_ref;
      if (point.instruction_ref !== null) yield point.instruction_ref;
    }
    for (const transfer of corridor.transfers) yield transfer.source_ref;
    for (const context of corridor.call_contexts) yield* context.source_refs;
  }
  return {
    from_edge_ref: rules.from.edge_ref,
    to_edge_ref: rules.to.edge_ref,
    qualification: owner.qualification,
    corridor_point_ids: corridor.point_ids,
    transfer_refs: corridor.transfers.map((transfer) => transfer.source_ref),
    ...(corridor.call_contexts.length === 0
      ? {}
      : { call_contexts: corridor.call_contexts }),
    source_refs: gameplayReferences(
      allocation,
      "gameplay-guard-continuation-proof",
      conditionReferences(rules.from),
      conditionReferences(rules.to),
      pathReferences(),
    ),
  };
}
