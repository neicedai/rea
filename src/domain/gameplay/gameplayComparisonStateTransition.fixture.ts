import { gameplayComparisonStateFixture } from "./gameplayComparisonStatePredicate.fixture.js";

/** Literal native programs include wrap and unchanged truth, without forcing known branches. */
export const gameplayComparisonTransitionCases = [
  {
    name: "NES increment equality",
    platform: "nes",
    word: false,
    program: [
      0xa9, 1, 0x85, 0x10, 0xe6, 0x10, 0xa5, 0x10, 0xc9, 2, 0xf0, 1, 2, 2,
    ],
    before: 1,
    after: 2,
    before_satisfies: false,
    operator: "eq",
  },
  {
    name: "SFC byte wrap inequality",
    platform: "snes",
    word: false,
    program: [
      0xa9, 255, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0xc9, 3, 0xd0, 1, 0xdb,
      0xdb,
    ],
    before: 255,
    after: 0,
    before_satisfies: true,
    operator: "ne",
  },
  {
    name: "SFC word decrement wrap unsigned greater or equal",
    platform: "snes",
    word: true,
    program: [
      0xa9, 0, 0, 0x8d, 0, 9, 0xce, 0, 9, 0xad, 0, 9, 0xc9, 255, 255, 0xb0, 1,
      0xdb, 0xdb,
    ],
    before: 0,
    after: 65535,
    before_satisfies: false,
    operator: "unsigned-ge",
  },
  {
    name: "SFC word increment unsigned less",
    platform: "snes",
    word: true,
    program: [
      0xa9, 1, 0, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0xc9, 3, 0, 0x90, 1, 0xdb,
      0xdb,
    ],
    before: 1,
    after: 2,
    before_satisfies: true,
    operator: "unsigned-lt",
  },
  {
    name: "NES decrement to zero",
    platform: "nes",
    word: false,
    program: [
      0xa9, 1, 0x85, 0x10, 0xc6, 0x10, 0xa5, 0x10, 0xc9, 0, 0xf0, 1, 2, 2,
    ],
    before: 1,
    after: 0,
    before_satisfies: false,
    operator: "eq",
  },
  {
    name: "SFC word increment wraps to zero",
    platform: "snes",
    word: true,
    program: [
      0xa9, 255, 255, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0xc9, 0, 0, 0xf0, 1,
      0xdb, 0xdb,
    ],
    before: 65535,
    after: 0,
    before_satisfies: false,
    operator: "eq",
  },
] as const;

export async function gameplayComparisonTransitionFixture(
  entry: (typeof gameplayComparisonTransitionCases)[number],
) {
  return {
    ...(await gameplayComparisonStateFixture(entry.program, {
      platform: entry.platform,
      word: entry.word,
    })),
    entry,
  };
}
