import {
  nesStateChangeFixture,
  snesStateChangeFixture,
} from "./gameplayStateChanges.fixture.js";
import { projectCartridgeGameplayClues } from "./cartridgeGameplayProjection.js";
import { gameplayStateChanges } from "./gameplayStateChanges.js";

type Step = readonly [string, readonly (number | string)[]];
export type GameplayEffectControlNativeKind =
  | "mode"
  | "nes-join"
  | "nes-frontier"
  | "bra"
  | "brl"
  | "clones"
  | "unknown-sibling"
  | "prefix-cycle"
  | "bypass"
  | "same-target";
function nesSteps(kind: "nes-join" | "nes-frontier"): Step[] {
  return [
    ["input", [0xad, 0x16, 0x40]],
    ["mask", [0x29, 1]],
    ["outer", [0xf0, "right"]],
    ...(kind === "nes-join"
      ? ([
          ["increment", [0xe6, 0x10]],
          ["leftValue", [0xa9, 0]],
        ] satisfies Step[])
      : ([
          ["leftValue", [0xa9, 1]],
          ["leftStore", [0x85, 0x10]],
        ] satisfies Step[])),
    ...(kind === "nes-frontier"
      ? ([
          ["leftDelay", [0xea]],
          ["leftDelay2", [0xea]],
        ] satisfies Step[])
      : []),
    ["leftJump", [0x4c, "absolute:outside"]],
    ["right", [0xa9, kind === "nes-join" ? 0 : 2]],
    ...(kind === "nes-frontier"
      ? ([["rightStore", [0x85, 0x10]]] satisfies Step[])
      : []),
    ["rightJump", [0x4c, "absolute:outside"]],
    ...(kind === "nes-frontier"
      ? ([
          ["outside", [0xe6, 0x11]],
          ["tail", [0x4c, "absolute:tail"]],
        ] satisfies Step[])
      : ([["outside", [0x4c, "absolute:outside"]]] satisfies Step[])),
  ];
}
function snesSteps(
  kind: Exclude<
    GameplayEffectControlNativeKind,
    "mode" | "nes-join" | "nes-frontier"
  >,
): Step[] {
  const input: Step[] = [
    ["input", [0xad, 0x18, 0x42]],
    ["mask", [0x29, 0x80]],
  ];
  if (kind === "bra" || kind === "brl")
    return [
      ...input,
      ["outer", [0xf0, "other"]],
      ["increment", [0xee, 0, 9]],
      ["jump", kind === "bra" ? [0x80, "outside"] : [0x82, 1, 0]],
      ["other", [0xea]],
      ["outside", [0x80, 0xfe]],
    ];
  if (kind === "clones")
    return [
      ...input,
      ["outer", [0xf0, "left"]],
      ["right", [0xa9, 1]],
      ["rightStore", [0x8d, 0, 9]],
      ["rightExit", [0x80, "joined"]],
      ["left", [0xa9, 2]],
      ["leftStore", [0x8d, 0, 9]],
      ["joined", [0xee, 1, 9]],
      ["sharedLoad", [0xa9, 0]],
      ["sharedStore", [0x8d, 2, 9]],
      ["outside", [0xdb]],
    ];
  if (kind === "unknown-sibling")
    return [
      ...input,
      ["outer", [0xf0, "unknown"]],
      ["increment", [0xee, 0, 9]],
      ["jump", [0x80, "outside"]],
      ["unknown", [0x6c, 0, 7]],
      ["outside", [0x80, 0xfe]],
    ];
  if (kind === "prefix-cycle")
    return [
      ...input,
      ["outer", [0xf0, "outside"]],
      ["mode", [0xad, 5, 9]],
      ["modeMask", [0x29, 1]],
      ["inner", [0xd0, "mode"]],
      ["increment", [0xee, 0, 9]],
      ["outside", [0x80, "input"]],
    ];
  if (kind === "bypass")
    return [
      ...input,
      ["outer", [0xf0, "increment"]],
      ["other", [0xea]],
      ["increment", [0xee, 0, 9]],
      ["outside", [0x80, 0xfe]],
    ];
  return [
    ...input,
    ["outer", [0xf0, "joined"]],
    ["joined", [0xa9, 0]],
    ["sharedStore", [0x8d, 1, 9]],
    ["outside", [0x80, 0xfe]],
  ];
}
export function gameplayEffectControlProgram(
  platform: "nes" | "snes",
  kind: GameplayEffectControlNativeKind = "mode",
) {
  if (
    platform === "nes"
      ? kind !== "mode" && kind !== "nes-join" && kind !== "nes-frontier"
      : kind === "nes-join" || kind === "nes-frontier"
  )
    throw new Error(
      "This literal control fixture belongs to the other CPU model",
    );
  const root = platform === "nes" ? 0xc100 : 0x808000,
    steps: Step[] =
      kind === "nes-join" || kind === "nes-frontier"
        ? nesSteps(kind)
        : kind !== "mode"
          ? snesSteps(kind)
          : [
              [
                "input",
                [
                  0xad,
                  platform === "nes" ? 0x16 : 0x18,
                  platform === "nes" ? 0x40 : 0x42,
                ],
              ],
              ["mask", [0x29, platform === "nes" ? 1 : 0x80]],
              ["outer", [0xf0, "outside"]],
              ["mode", [0xad, 5, platform === "nes" ? 0 : 9]],
              ["modeMask", [0x29, 1]],
              ["inner", [0xf0, "joined"]],
              ["increment", platform === "nes" ? [0xe6, 0x10] : [0xee, 0, 9]],
              ["joined", [0xa9, 0]],
              ["sharedStore", platform === "nes" ? [0x85, 0x11] : [0x8d, 1, 9]],
              [
                "outside",
                platform === "nes" ? [0x4c, "absolute:input"] : [0x80, "input"],
              ],
            ],
    addresses: Record<string, number> = {};
  let length = 0;
  for (const [name, bytes] of steps) {
    addresses[name] = root + length;
    length += bytes.reduce<number>(
      (size, byte) =>
        size +
        (typeof byte === "string" && byte.startsWith("absolute:") ? 2 : 1),
      0,
    );
  }
  const program = steps.flatMap(([name, bytes]) =>
    bytes.flatMap((byte) =>
      typeof byte === "number"
        ? [byte]
        : byte.startsWith("absolute:")
          ? [
              addresses[byte.slice(9)]! & 255,
              (addresses[byte.slice(9)]! >>> 8) & 255,
            ]
          : (addresses[byte]! - addresses[name]! - bytes.length) & 255,
    ),
  );
  return { root, program, addresses };
}

/** Literal native discovery, with model-specific roots rather than a synthetic gameplay graph. */
export async function gameplayEffectControlsNativeFixture(
  platform: "nes" | "snes",
  kind: GameplayEffectControlNativeKind = "mode",
) {
  const encoded = gameplayEffectControlProgram(platform, kind),
    fixture =
      platform === "nes"
        ? await nesStateChangeFixture(encoded.program, "discovery")
        : await snesStateChangeFixture(encoded.program);
  const originalRaw = structuredClone(fixture.raw),
    originalSource = structuredClone(fixture.source),
    originalEffects = [...gameplayStateChanges(fixture.source).values()];
  return {
    ...encoded,
    ...fixture,
    originalRaw,
    originalSource,
    originalEffects,
    clues: projectCartridgeGameplayClues(fixture.source),
  };
}
