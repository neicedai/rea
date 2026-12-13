/** Estimated representation growth admitted by the application before allocation. */
export interface GameplayAllocation {
  reserve(bytes: number, phase: string): void;
  checkString?(codeUnits: number, phase: string): void;
}

/** Collect ordered unique references without first materializing their union.
 * Estimates include the set, result array, their slots and a retained UTF-16 value.
 * Pure domain callers may omit admission; the application supplies its policy. */
export function gameplayReferences(
  allocation: GameplayAllocation | undefined,
  phase: string,
  ...sources: Iterable<string>[]
): string[] {
  allocation?.reserve(2 * 128, phase);
  const seen = new Set<string>(),
    result: string[] = [];
  for (const source of sources)
    for (const reference of source) {
      if (seen.has(reference)) continue;
      allocation?.reserve(2 * 64 + reference.length * 2, phase);
      seen.add(reference);
      result.push(reference);
    }
  return result;
}
