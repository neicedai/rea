import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayComparisonScenario } from "./gameplayComparison.js";

export type GameplayContextOwner = {
  allocation: GameplayAllocation | undefined;
  checkCancelled: (() => void) | undefined;
};
export function gameplayContextValuesEqual(
  left: unknown,
  right: unknown,
  owner: GameplayContextOwner,
): boolean {
  owner.allocation?.reserve(256, "comparison-context-values");
  const pending: [unknown, unknown][] = [[left, right]];
  while (pending.length > 0) {
    owner.checkCancelled?.();
    const [l, r] = pending.pop()!;
    if (l === r) continue;
    if (
      l === null ||
      r === null ||
      typeof l !== "object" ||
      typeof r !== "object" ||
      Array.isArray(l) !== Array.isArray(r)
    )
      return false;
    const lo = l as Record<string, unknown>,
      ro = r as Record<string, unknown>;
    for (const key in lo) {
      owner.checkCancelled?.();
      if (!Object.hasOwn(lo, key)) continue;
      if (!Object.hasOwn(ro, key)) return false;
      owner.allocation?.reserve(128, "comparison-context-value-pair");
      pending.push([lo[key], ro[key]]);
    }
    for (const key in ro) {
      owner.checkCancelled?.();
      if (Object.hasOwn(ro, key) && !Object.hasOwn(lo, key)) return false;
    }
  }
  return true;
}

/** Resolve original JSON before a report parser can fill omitted snapshot defaults. */
export function originalGameplayContextValue(
  scenario: GameplayComparisonScenario,
  reference: string,
  owner: GameplayContextOwner,
): unknown {
  owner.allocation?.reserve(
    128 + reference.length * 64,
    "comparison-context-snapshot-path",
  );
  let value: unknown = scenario.parent.normalized_result;
  for (const part of reference.slice(1).split("/")) {
    owner.checkCancelled?.();
    if (
      value === null ||
      typeof value !== "object" ||
      !Object.hasOwn(value, part)
    )
      return undefined;
    value = (value as Record<string, unknown>)[part];
  }
  return value;
}
