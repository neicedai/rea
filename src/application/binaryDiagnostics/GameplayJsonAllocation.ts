import { constants } from "node:buffer";

import { AnalysisResourceConstraintError } from "../../domain/analysisErrorCore.js";
import type { GameplayAllocation } from "../../domain/gameplay/gameplayAllocation.js";

type Member = { readonly key?: string; readonly value: unknown };
type Frame = { readonly value: object; readonly members: Iterator<Member> };

function stringBytes(value: string, phase: string, operation: string): number {
  let encodedUnits = 2;
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (
      code === 34 ||
      code === 92 ||
      code === 8 ||
      code === 9 ||
      code === 10 ||
      code === 12 ||
      code === 13
    )
      encodedUnits += 2;
    else if (code < 32) encodedUnits += 6;
    else if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        encodedUnits += 2;
        index++;
      } else encodedUnits += 6;
    } else encodedUnits += code >= 0xdc00 && code <= 0xdfff ? 6 : 1;
  }
  if (encodedUnits > constants.MAX_STRING_LENGTH)
    throw new AnalysisResourceConstraintError(
      operation,
      "memory",
      "A canonical gameplay JSON string exceeds the runtime's string representation limit.",
      {
        boundary: "cartridge-gameplay-json-string",
        phase,
        encoded_string_code_units: encodedUnits,
        max_string_code_units: constants.MAX_STRING_LENGTH,
      },
    );
  return 64 + 2 * value.length + 2 * encodedUnits;
}

function* members(value: object): Generator<Member> {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++)
      yield { value: value[index] };
  } else {
    for (const key in value)
      if (Object.hasOwn(value, key))
        yield { key, value: Reflect.get(value, key) };
  }
}

/** Admit a native JSON clone/serialization pass before that pass allocates.
 * Walk one member at a time, counting shared values at every actual occurrence.
 * Only active ancestors are tracked: aliases are not mistaken for free copies. */
export function reserveGameplayJson(
  value: unknown,
  allocation: GameplayAllocation,
  phase: string,
  options: number | { copies?: number; operation?: string } = 1,
): void {
  const copies = typeof options === "number" ? options : (options.copies ?? 1),
    operation =
      typeof options === "number"
        ? "analyze_cartridge_gameplay"
        : (options.operation ?? "analyze_cartridge_gameplay");
  if (!Number.isSafeInteger(copies) || copies < 1)
    throw new RangeError(
      "Gameplay JSON passes must be a positive safe integer.",
    );
  allocation.reserve(2 * 128 * copies, phase);
  const ancestors = new Set<object>(),
    frames: Frame[] = [];
  let selected: Member | undefined = { value };
  for (;;) {
    if (selected !== undefined) {
      const current = selected.value;
      const object = typeof current === "object" && current !== null;
      const bytes =
        (object
          ? 128
          : typeof current === "string"
            ? stringBytes(current, phase, operation)
            : 64) +
        (selected.key === undefined
          ? 0
          : stringBytes(selected.key, phase, operation));
      allocation.reserve(bytes * copies, phase);
      if (object) {
        // This is admission, not boundary validation. Existing JSON schemas own
        // cyclic/unsupported-value diagnostics, so do not recurse a cycle here.
        if (!ancestors.has(current)) {
          ancestors.add(current);
          frames.push({ value: current, members: members(current) });
        }
      }
    }
    selected = undefined;
    while (frames.length > 0) {
      const frame = frames[frames.length - 1]!;
      const next = frame.members.next();
      if (!next.done) {
        selected = next.value;
        break;
      }
      ancestors.delete(frame.value);
      frames.pop();
    }
    if (selected === undefined) return;
  }
}
