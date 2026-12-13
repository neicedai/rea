import type { NesCodePath } from "../nesCodeTrace.js";
import {
  gameplayComparisonVerificationPlanGame,
  gameplayComparisonVerificationPlansFixture,
  type GameplayComparisonVerificationPlanKind,
} from "./gameplayComparisonVerificationPlans.fixture.js";

export {
  gameplayComparisonVerificationPlanKinds as gameplaySourceInputRouteKinds,
  gameplayComparisonVerificationPlanProgram as gameplaySourceInputRouteProgram,
  gameplayComparisonVerificationPlanRequest as gameplaySourceInputRouteRequest,
  gameplayComparisonVerificationPlanRawFixture as gameplaySourceInputRouteRawFixture,
} from "./gameplayComparisonVerificationPlans.fixture.js";
export type GameplaySourceInputRouteKind =
  GameplayComparisonVerificationPlanKind;
export type GameplaySourceInputRouteAnnotations = "none" | "no-controls";

/** Only annotations change; original native bytes, requests and source choices stay intact. */
export function gameplaySourceInputRouteGame(
  left: NesCodePath,
  right: NesCodePath,
  kind: GameplaySourceInputRouteKind,
  annotations: GameplaySourceInputRouteAnnotations = "none",
) {
  const game = gameplayComparisonVerificationPlanGame(left, right, kind);
  for (const side of ["left", "right"] as const) {
    game[side].controls = [];
    if (annotations === "none") {
      game[side].variables = [];
      game[side].outcomes = [];
    }
  }
  return game;
}

export function gameplaySourceInputRouteSingleGame(
  trace: NesCodePath,
  kind: GameplaySourceInputRouteKind,
  side: "left" | "right",
  annotations: GameplaySourceInputRouteAnnotations = "none",
) {
  const game = gameplaySourceInputRouteGame(trace, trace, kind, annotations);
  return { id: game.id, title: game.title, ...game[side] };
}

/** Existing native acquisition is reused; no source input role or route is manufactured. */
export async function gameplaySourceInputRoutesFixture(
  kind: GameplaySourceInputRouteKind,
) {
  const fixture = await gameplayComparisonVerificationPlansFixture(kind);
  return {
    ...fixture,
    game: gameplaySourceInputRouteGame(
      fixture.left.trace,
      fixture.right.trace,
      kind,
    ),
  };
}
