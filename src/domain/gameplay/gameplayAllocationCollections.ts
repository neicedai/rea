import type { GameplayAllocation } from "./gameplayAllocation.js";

/** Traverse reference groups without allocating an intermediate flattened array. */
export function* gameplayReferenceValues<T>(
  values: Iterable<T>,
  select: (value: T) => Iterable<string>,
): Generator<string> {
  for (const value of values) yield* select(value);
}

/** Admit the UTF-16 result before the native join allocates it. */
export function gameplayJoin(
  allocation: GameplayAllocation | undefined,
  phase: string,
  values: readonly string[],
  separator: string,
): string {
  let length = Math.max(0, values.length - 1) * separator.length;
  for (const value of values) length += value.length;
  allocation?.checkString?.(length, phase);
  allocation?.reserve(64 + length * 2, phase);
  return values.join(separator);
}

/** Preserve template interpolation while admitting its complete string first. */
export function gameplayText(
  allocation: GameplayAllocation | undefined,
  phase: string,
) {
  return (
    parts: TemplateStringsArray,
    ...values: (string | number | boolean | null | undefined)[]
  ): string => {
    allocation?.reserve(128 + (parts.length + values.length) * 64, phase);
    const fragments: string[] = [];
    for (const [index, part] of parts.entries()) {
      fragments.push(part);
      if (index < values.length) fragments.push(String(values[index]));
    }
    return gameplayJoin(allocation, phase, fragments, "");
  };
}
