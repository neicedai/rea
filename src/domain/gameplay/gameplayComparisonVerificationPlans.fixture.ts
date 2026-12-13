import { createHash } from "node:crypto";
import { parseNesHeader } from "../nes.js";
import { deriveNesCode } from "../nesCodeDerivation.js";
import {
  nesCodeTraceSchema,
  nesCodeTraceReportSchema,
  traceNesCodeInputSchema,
  type NesCodePath,
} from "../nesCodeTrace.js";
import {
  cartridgeGameplayRuleContrastCartridge,
  cartridgeGameplayRuleContrastGame,
} from "../../../tests/fixtures/cartridgeGameplayRuleContrastCartridge.js";

export const gameplayComparisonVerificationPlanKinds = [
  "opposite-branches",
  "same-branch",
  "caller-choices",
] as const;
export type GameplayComparisonVerificationPlanKind =
  (typeof gameplayComparisonVerificationPlanKinds)[number];
export type GameplayComparisonVerificationPlanSide = "left" | "right";

/** Reuse the original authored ROM exactly; no favorable suffix or reload is added. */
export function gameplayComparisonVerificationPlanProgram(
  kind: GameplayComparisonVerificationPlanKind,
) {
  const fixture = cartridgeGameplayRuleContrastCartridge(
    kind === "same-branch" ? "same-branch" : "opposite-branches",
  );
  return {
    ...fixture,
    kind,
    platform: "nes" as const,
    root: fixture.request.entry,
    programOffset: fixture.fileOffset(fixture.request.entry),
    program: [
      ...fixture.bytes.subarray(
        fixture.fileOffset(fixture.request.entry),
        fixture.fileOffset(fixture.addresses.common_end) + 5,
      ),
    ],
  };
}

/** Caller requests differ only at the selected original input or explicit branch choice. */
export function gameplayComparisonVerificationPlanRequest(
  kind: GameplayComparisonVerificationPlanKind,
  side: GameplayComparisonVerificationPlanSide,
  path: string,
) {
  const fixture = gameplayComparisonVerificationPlanProgram(kind),
    buttons = kind === "caller-choices" ? null : side === "left" ? 1 : 0;
  return {
    ...fixture.request,
    path,
    controller_updates: fixture.request.controller_updates.map((update) => ({
      ...update,
      buttons,
    })),
    ...(kind === "caller-choices"
      ? {
          branch_choices: [
            { address: fixture.addresses.branch, taken: side === "right" },
          ],
        }
      : {}),
  };
}

/** Native-only raw capture has no Vitest dependency and never evaluates a gameplay adapter. */
export async function gameplayComparisonVerificationPlanRawFixture(
  kind: GameplayComparisonVerificationPlanKind,
  side: GameplayComparisonVerificationPlanSide,
) {
  const literal = gameplayComparisonVerificationPlanProgram(kind),
    path = `/synthetic/verification-${kind}.nes`,
    parsed = parseNesHeader(literal.bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const public_request = gameplayComparisonVerificationPlanRequest(
      kind,
      side,
      path,
    ),
    native_request = traceNesCodeInputSchema.parse(public_request),
    trace = nesCodeTraceSchema.parse(
      await deriveNesCode(
        parsed.value,
        literal.bytes.subarray(16, 16 + 16384),
        native_request,
      ),
    );
  if (trace.status !== "derived") throw new Error(trace.reason);
  const raw = nesCodeTraceReportSchema.parse({
    artifact: {
      path,
      bytes: literal.bytes.length,
      sha256: createHash("sha256").update(literal.bytes).digest("hex"),
    },
    header: parsed.value,
    code_trace: trace,
    limitations: [
      "Authored conditional comparison; gameplay meanings remain unverified.",
    ],
  });
  return {
    ...literal,
    side,
    public_request,
    native_request,
    trace,
    raw,
    rawSnapshot: JSON.stringify(raw),
  };
}

export function gameplayComparisonVerificationPlanGame(
  left: NesCodePath,
  right: NesCodePath,
  kind: GameplayComparisonVerificationPlanKind,
) {
  const literal = gameplayComparisonVerificationPlanProgram(kind),
    { id, title, ...l } = cartridgeGameplayRuleContrastGame(
      left,
      literal,
      "Left",
    ),
    {
      id: _id,
      title: _title,
      ...r
    } = cartridgeGameplayRuleContrastGame(right, literal, "Right");
  return { id, title, left: l, right: r };
}

/** Gameplay adaptation is explicitly later than raw native acquisition. */
export async function gameplayComparisonVerificationPlansFixture(
  kind: GameplayComparisonVerificationPlanKind,
) {
  const [left, right] = await Promise.all([
      gameplayComparisonVerificationPlanRawFixture(kind, "left"),
      gameplayComparisonVerificationPlanRawFixture(kind, "right"),
    ]),
    { adaptNesTraceGameplaySource } =
      await import("./nesTraceGameplaySource.js");
  return {
    kind,
    left: { ...left, source: adaptNesTraceGameplaySource(left.raw) },
    right: { ...right, source: adaptNesTraceGameplaySource(right.raw) },
    game: gameplayComparisonVerificationPlanGame(left.trace, right.trace, kind),
  };
}
