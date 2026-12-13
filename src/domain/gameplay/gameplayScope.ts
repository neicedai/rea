import type { GameplaySource } from "./cartridgeGameplay.js";

/** Qualified source points, including shared routines, remain distinct from game identity. */
export function gameplayScopeIndex(source: GameplaySource) {
  const outgoing = new Map<string, string[]>();
  for (const edge of source.transfers) {
    if (edge.admission !== "followed" || edge.to === null) continue;
    const targets = outgoing.get(edge.from);
    if (targets === undefined) outgoing.set(edge.from, [edge.to]);
    else targets.push(edge.to);
  }
  return (entries: readonly string[]): Set<string> => {
    const visited = new Set<string>();
    const pending = [...entries];
    for (let cursor = 0; cursor < pending.length; cursor++) {
      const point = pending[cursor]!;
      if (visited.has(point)) continue;
      visited.add(point);
      for (const next of outgoing.get(point) ?? [])
        if (!visited.has(next)) pending.push(next);
    }
    return visited;
  };
}
