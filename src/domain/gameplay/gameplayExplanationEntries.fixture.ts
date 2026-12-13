import {
  gameplayVerificationRoutesFixture,
  gameplayVerificationRouteProgram,
  gameplayVerificationRouteRequest,
} from "./gameplayVerificationRoutes.fixture.js";
import {
  gameplayInputDataRouteFixture,
  gameplayInputDataRouteProgram,
  gameplayInputDataRouteRequest,
  gameplayInputDataRouteGame,
} from "./gameplayInputDataRoutes.fixture.js";
import {
  gameplayStateUpdateRelationFixture,
  gameplayStateUpdateRelationProgram,
  gameplayStateUpdateRelationRequest,
  gameplayStateUpdateRelationGame,
} from "./gameplayStateUpdateRelations.fixture.js";
import {
  snesGameplayEffectControlCartridge,
  gameplayEffectControlGame,
} from "../../../tests/fixtures/cartridgeGameplayEffectControlCartridges.js";
import type { CartridgeGameplayReport } from "./cartridgeGameplay.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";

export const gameplayExplanationEntryKinds = [
  "sfc-game-mode",
  "sfc-rejoin-clones",
  "nes-copy-other",
  "sfc-chain-and0",
  "sfc-unknown-both",
  "fc-direct-copy",
  "fc-register-flag",
] as const;
export type GameplayExplanationEntryKind =
  (typeof gameplayExplanationEntryKinds)[number];

/** Existing authored programs only; this reader feature adds no ROM or CPU behavior. */
export function gameplayExplanationEntryProgram(
  kind: GameplayExplanationEntryKind,
) {
  if (kind === "sfc-game-mode" || kind === "sfc-rejoin-clones")
    return {
      ...gameplayVerificationRouteProgram(
        kind === "sfc-game-mode" ? "sfc-mode" : "sfc-clones",
      ),
      kind,
    };
  if (kind === "nes-copy-other")
    return gameplayStateUpdateRelationProgram(kind);
  return gameplayInputDataRouteProgram(kind);
}

export function gameplayExplanationEntryRequest(
  kind: GameplayExplanationEntryKind,
  path: string,
) {
  if (kind === "sfc-game-mode" || kind === "sfc-rejoin-clones")
    return gameplayVerificationRouteRequest(
      kind === "sfc-game-mode" ? "sfc-mode" : "sfc-clones",
      path,
    );
  if (kind === "nes-copy-other")
    return gameplayStateUpdateRelationRequest(kind, path);
  return gameplayInputDataRouteRequest(kind, path);
}

export function gameplayExplanationEntryGame(
  report: CartridgeGameplayReport,
  kind: GameplayExplanationEntryKind,
): GameplayGameInput {
  if (kind === "sfc-game-mode" || kind === "sfc-rejoin-clones") {
    const game = gameplayEffectControlGame(
      report,
      snesGameplayEffectControlCartridge(kind),
    );
    if (kind === "sfc-game-mode") {
      const action = game.controls[0]!;
      game.controls.push(
        { ...action, id: "other-mask", mask: 1, button: "OtherMask" },
        { ...action, id: "whole", mask: null, button: "WholeInput" },
      );
    }
    return game;
  }
  if (kind === "nes-copy-other")
    return gameplayStateUpdateRelationGame(
      report,
      gameplayStateUpdateRelationProgram(kind),
    );
  return gameplayInputDataRouteGame(
    report,
    gameplayInputDataRouteProgram(kind),
  );
}

/** Reuses actual native/raw factories and preserves their original source snapshots. */
export async function gameplayExplanationEntryFixture(
  kind: GameplayExplanationEntryKind,
) {
  if (kind === "sfc-game-mode" || kind === "sfc-rejoin-clones") {
    const original = await gameplayVerificationRoutesFixture(
      kind === "sfc-game-mode" ? "sfc-mode" : "sfc-clones",
    );
    return { ...original, profile: kind };
  }
  if (kind === "nes-copy-other")
    return {
      ...(await gameplayStateUpdateRelationFixture(kind)),
      profile: kind,
    };
  return { ...(await gameplayInputDataRouteFixture(kind)), profile: kind };
}
