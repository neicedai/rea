import type { GameplaySource } from "./cartridgeGameplay.js";
import type { GameplayDraft } from "./gameplayExplanation.js";

/** The source owner assigns gaps to points; addresses and pointer text confer no scope. */
export function gameplayDraftCoverageIndex(source: GameplaySource) {
  const points = new Set(source.nodes.map((node) => node.point.id)),
    refs = new Set([...source.frontier_refs, ...source.pending_refs]),
    owners = new Map<string, ReadonlySet<string>>();
  for (const binding of source.coverage_ownership ?? []) {
    if (
      !refs.has(binding.source_ref) ||
      owners.has(binding.source_ref) ||
      binding.point_ids.some((point) => !points.has(point))
    )
      throw new TypeError(
        `Inconsistent gameplay coverage ownership ${binding.source_ref}`,
      );
    owners.set(binding.source_ref, new Set(binding.point_ids));
  }
  const unassigned = (values: readonly string[]) =>
    values.filter((ref) => (owners.get(ref)?.size ?? 0) === 0);
  const unassigned_frontier_refs = unassigned(source.frontier_refs),
    unassigned_pending_refs = unassigned(source.pending_refs);
  return (scope: ReadonlySet<string>): GameplayDraft["coverage"] => {
    const scoped = (values: readonly string[]) =>
      values.filter((ref) =>
        [...(owners.get(ref) ?? [])].some((point) => scope.has(point)),
      );
    return {
      source_status: source.status,
      frontier_refs: scoped(source.frontier_refs),
      pending_refs: scoped(source.pending_refs),
      unresolved_transfer_refs: [
        ...new Set(
          source.transfers
            .filter(
              (edge) =>
                scope.has(edge.from) &&
                (edge.admission === "unresolved" ||
                  (edge.admission === "followed" && edge.to === null)),
            )
            .map((edge) => edge.source_ref),
        ),
      ],
      unassigned_frontier_refs: [...unassigned_frontier_refs],
      unassigned_pending_refs: [...unassigned_pending_refs],
    };
  };
}
