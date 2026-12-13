import { snesGameplayFixtureBytes } from "./snesGameplay.fixture.js";
import { gameplayComparisonStateFixture } from "./gameplayComparisonStatePredicate.fixture.js";

export type SnesGameplayStatusValueKind =
  | "after-extension"
  | "initial-extension"
  | "hidden-high"
  | "unknown-high"
  | "opaque-high"
  | "xy-narrow"
  | "call-boundary";
type Step = readonly [string, ...number[]];

/** Pure authored bytes: status changes preserve physical A, unlike index narrowing. */
export function snesGameplayStatusValueProgram(
  kind: SnesGameplayStatusValueKind,
) {
  const root = 0x808000,
    high = kind === "hidden-high" ? 0xa5 : kind === "opaque-high" ? 0x1f : 0,
    steps: readonly Step[] =
      kind === "after-extension"
        ? [
            ["lowLiteral", 0xa9, 1],
            ["seed", 0x8d, 0, 9],
            ["increment", 0xee, 0, 9],
            ["firstWide", 0xc2, 0x20],
            ["highLiteral", 0xa9, 0, 0],
            ["narrow", 0xe2, 0x20],
            ["reload", 0xad, 0, 9],
            ["wide", 0xc2, 0x20],
            ["compare", 0xc9, 2, 0],
            ["branch", 0xf0, 1],
            ["fallthrough", 0xdb],
            ["stop", 0xdb],
          ]
        : kind === "xy-narrow"
          ? [
              ["highLiteral", 0xa9, 1, 0x80],
              ["seed", 0x8d, 0, 9],
              ["wideIndex", 0xc2, 0x10],
              ["indexLoad", 0xae, 0, 9],
              ["narrowIndex", 0xe2, 0x10],
              ["wideIndexAgain", 0xc2, 0x10],
              ["transfer", 0x8a],
              ["compare", 0xc9, 1, 0],
              ["branch", 0xf0, 1],
              ["fallthrough", 0xdb],
              ["stop", 0xdb],
            ]
          : [
              ...(kind === "unknown-high"
                ? []
                : kind === "opaque-high"
                  ? [["opaqueHigh", 0x3b] as const]
                  : [
                      ["highLiteral", 0xa9, 0, high] as const,
                      ["narrow", 0xe2, 0x20] as const,
                    ]),
              ["lowLiteral", 0xa9, 1],
              ["seed", 0x8d, 0, 9],
              ["increment", 0xee, 0, 9],
              ["reload", 0xad, 0, 9],
              ...(kind === "call-boundary"
                ? [["call", 0x20, 0x80, 0x80] as const]
                : []),
              ["wide", 0xc2, 0x20],
              ["compare", 0xc9, 2, high],
              ["branch", 0xf0, 1],
              ["fallthrough", 0xdb],
              ["stop", 0xdb],
            ],
    program: number[] = [],
    addresses: Record<string, number> = { root };
  for (const [label, ...bytes] of steps) {
    addresses[label] = root + program.length;
    program.push(...bytes);
  }
  return {
    kind,
    root,
    program,
    addresses,
    initial_m:
      kind === "after-extension" ||
      kind === "opaque-high" ||
      kind === "unknown-high",
    expected_high: high,
    helper:
      kind === "call-boundary"
        ? { address: 0x808080, program: [0xea, 0x60] }
        : null,
  };
}

export async function snesGameplayStatusValueFixture(
  kind: SnesGameplayStatusValueKind,
) {
  const literal = snesGameplayStatusValueProgram(kind),
    bytes = snesGameplayFixtureBytes("threshold").bytes;
  if (literal.helper !== null)
    bytes.set(
      literal.helper.program,
      512 + literal.helper.address - literal.root,
    );
  return {
    ...(await gameplayComparisonStateFixture(literal.program, {
      word: !literal.initial_m,
      bytes,
    })),
    literal,
  };
}
