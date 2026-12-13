import { nesAddressSelectionConsumer } from "./gameplayAddressSelectionConsumers.fixture.js";
import { snesGameplayFixtureBytes } from "./snesGameplay.fixture.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import {
  consumer,
  project,
} from "./gameplayRegisterResultConsumers.fixture.js";
import type { GameplaySource } from "./cartridgeGameplay.js";

/** Real native producers consume the complete authored pointer program. */
export async function pointerConsumer(
  platform: "nes" | "snes",
  program: readonly number[],
  options: { flag?: "n" | "z"; input?: boolean } = {},
) {
  let source: GameplaySource;
  if (platform === "nes") {
    source = (await nesAddressSelectionConsumer(program, options.input)).source;
  } else {
    const bytes = snesGameplayFixtureBytes("threshold").bytes;
    bytes.fill(0xdb, 512, 768);
    bytes.set([7, 128, 7, 128], 768);
    source = (await snesStateChangeFixture(program, { bytes })).source;
  }
  const sample = consumer(project(source), options.flag),
    selections = sample.slice.address_selections,
    selection = selections[0];
  if (selections.length !== 1 || selection?.addressing_mode !== "indirect")
    throw new Error("Missing native pointer selection for the final result");
  return { ...sample, source, selection };
}

export const nesPointerCounter = [
  0xa9, 0, 0x85, 0x10, 0xa9, 0xc2, 0x85, 0x11, 0xad, 0x16, 0x40, 0x29, 1, 0xf0,
  10, 0xe6, 0x10, 0xa0, 0, 0xb1, 0x10, 0x84, 0x10, 0xd0, 1, 2, 2,
];
export const snesWordPointerCounter = [
  0xd8, 0xa9, 0, 0x85, 0x10, 0xa9, 0x81, 0x85, 0x11, 0xa9, 0x80, 0x85, 0x12,
  0xc2, 0x20, 0xe6, 0x10, 0xa0, 0, 0xb7, 0x10, 0xe2, 0x20, 0x10, 1, 0xdb, 0xdb,
];

export const nesPointerStages = [
  [
    "pointer-address",
    [
      0xa9, 2, 0x85, 0x12, 0xa9, 0xc2, 0x85, 0x13, 0xa2, 2, 0xa1, 0x10, 0xd0, 1,
      2, 2,
    ],
    [0x12, 0x13],
  ],
  [
    "data-address",
    [
      0xa9, 0, 0x85, 0x10, 0xa9, 0xc2, 0x85, 0x11, 0xa0, 2, 0xb1, 0x10, 0xd0, 1,
      2, 2,
    ],
    [0x10, 0x11],
  ],
] as const;
