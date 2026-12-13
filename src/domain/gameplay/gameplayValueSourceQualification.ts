import type { CartridgeGameplayReport } from "./cartridgeGameplay.js";
import type {
  GameplayValueProvenance,
  GameplayValueMemoryTest,
} from "./gameplayValueProvenance.js";

/** A value qualification belongs to its original platform and source operation. */
export function gameplayValueSourceQualificationMatches(
  source: CartridgeGameplayReport["source"] | undefined,
  qualification: GameplayValueProvenance["qualification"] | null | undefined,
): boolean {
  return (
    source !== undefined &&
    (qualification === "conditional-trace-register-value"
      ? source.platform === "nes" && source.operation === "trace_nes_code"
      : qualification === "local-discovery-register-value" &&
        source.platform === "snes" &&
        source.operation === "discover_snes_code")
  );
}

/** Legacy tests keep their old synthetic boundary; BIT requires a known matching source. */
export function gameplayMemoryTestSourceMatches(
  test: GameplayValueMemoryTest,
  source: CartridgeGameplayReport["source"] | undefined,
  qualification: GameplayValueProvenance["qualification"] | null | undefined,
): boolean {
  return "operator" in test
    ? gameplayValueSourceQualificationMatches(source, qualification) &&
        (!("operand_sources" in test) || source?.platform === "snes")
    : qualification === "local-discovery-register-value" &&
        (source === undefined ||
          gameplayValueSourceQualificationMatches(source, qualification));
}
