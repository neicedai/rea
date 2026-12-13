import type {
  GameplayAccess,
  GameplayInputLayoutDescriptor,
  GameplayInputLayoutHypothesis,
  GameplaySource,
} from "./cartridgeGameplay.js";
import { snesGameplayAutoInputLayout } from "./snesGameplayInputLayout.js";

export function gameplayInputLayouts(source: GameplaySource) {
  const hypotheses = new Map<string, GameplayInputLayoutHypothesis>();
  for (const hypothesis of source.input_layout_hypotheses ?? []) {
    if (
      source.platform !== "snes" ||
      source.operation !== "discover_snes_code" ||
      hypotheses.has(hypothesis.access_ref)
    )
      throw new TypeError(
        `Inconsistent gameplay input layout ${hypothesis.access_ref}`,
      );
    hypotheses.set(hypothesis.access_ref, hypothesis);
  }
  return hypotheses;
}

function matches(
  actual: GameplayInputLayoutHypothesis,
  expected: GameplayInputLayoutDescriptor,
): boolean {
  return (
    actual.layout === expected.layout &&
    actual.qualification === expected.qualification &&
    actual.channel === expected.channel &&
    actual.byte === expected.byte &&
    actual.connector === expected.connector &&
    actual.data_line === expected.data_line &&
    actual.buttons.length === expected.buttons.length &&
    actual.buttons.every(
      (button, index) =>
        button.button === expected.buttons[index]?.button &&
        button.mask === expected.buttons[index]?.mask,
    ) &&
    actual.prerequisites.length === expected.prerequisites.length &&
    actual.prerequisites.every(
      (premise, index) => premise === expected.prerequisites[index],
    )
  );
}

/** Hardware metadata is checked against the one producer-owned register table. */
export function gameplayInputLayoutsForRead(
  access: GameplayAccess,
  hypotheses: ReadonlyMap<string, GameplayInputLayoutHypothesis>,
): GameplayInputLayoutHypothesis[] {
  const hypothesis = hypotheses.get(access.source_ref);
  if (hypothesis === undefined) return [];
  const expected = snesGameplayAutoInputLayout(access.cpu_address);
  if (
    access.kind !== "read" ||
    access.purpose !== "data" ||
    access.space !== "io" ||
    expected === null ||
    !matches(hypothesis, expected) ||
    !hypothesis.source_refs.includes(access.source_ref)
  )
    throw new TypeError(
      `Inconsistent gameplay input layout ${access.source_ref}`,
    );
  return [hypothesis];
}
