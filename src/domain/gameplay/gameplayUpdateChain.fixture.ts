import { createHash } from "node:crypto";
import { nesPpuFixture } from "../nesPpu.fixture.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";

const input = [0xad, 0x18, 0x42, 0x29, 0x80, 0x8d, 0, 9];
const terminal = [0xad, 0, 9, 0xc9, 0x81, 0xd0, 1, 0xdb, 0xdb];
export const gameplayUpdateChainPrograms = {
  "nes-two-updates": [
    0xad, 0x16, 0x40, 0x29, 1, 0x85, 2, 0xe6, 2, 0xc6, 2, 0xa5, 2, 0xc9, 1,
    0xf0, 1, 0xea, 2,
  ],
  "sfc-two-updates": [
    ...input,
    0xee,
    0,
    9,
    0xce,
    0,
    9,
    0xad,
    0,
    9,
    0xc9,
    0x80,
    0xd0,
    1,
    0xdb,
    0xdb,
  ],
  "sfc-word-fanin": [
    ...input,
    0xa9,
    0,
    0x8d,
    1,
    9,
    0xc2,
    0x20,
    0xee,
    0,
    9,
    0xad,
    0,
    9,
    0xc9,
    0x81,
    0,
    0xd0,
    1,
    0xdb,
    0xdb,
  ],
  "sfc-overwrite": [
    ...input,
    0xa9,
    0x80,
    0x8d,
    0,
    9,
    0xa9,
    0x80,
    0x8d,
    0,
    9,
    0xee,
    0,
    9,
    ...terminal,
  ],
  "sfc-stack-transit": [...input, 0x48, 0x68, 0xee, 0, 9, ...terminal],
  "sfc-conflicting-join": [
    ...input,
    0xae,
    0,
    9,
    0xad,
    0x19,
    0x42,
    0xf0,
    0,
    0x8e,
    0,
    9,
    0xa9,
    0,
    0xee,
    0,
    9,
    ...terminal,
  ],
  "sfc-port": [
    ...input,
    0xa9,
    0,
    0x8d,
    0x81,
    0x21,
    0xa9,
    9,
    0x8d,
    0x82,
    0x21,
    0xa9,
    0,
    0x8d,
    0x83,
    0x21,
    0xee,
    0x80,
    0x21,
    0xad,
    1,
    9,
    0xc9,
    0x81,
    0xd0,
    1,
    0xdb,
    0xdb,
  ],
  "sfc-constant-bit": [
    ...input,
    0xa9,
    0xff,
    0x0c,
    0,
    9,
    0xad,
    0,
    9,
    0xc9,
    0xff,
    0xd0,
    1,
    0xdb,
    0xdb,
  ],
} as const;
export type GameplayUpdateChainFixtureKind =
  keyof typeof gameplayUpdateChainPrograms;

/** Literal producers supply the facts; this fixture makes no claim about bit influence. */
export async function gameplayUpdateChainFixture(
  kind: GameplayUpdateChainFixtureKind,
) {
  const program = gameplayUpdateChainPrograms[kind];
  if (kind !== "nes-two-updates") {
    const derived = await snesStateChangeFixture(program);
    return {
      ...derived,
      root: 0x808000,
      terminal_branch: 0x808000 + program.length - 4,
      terminal_read:
        0x808000 + program.length - (kind === "sfc-word-fanin" ? 10 : 9),
    };
  }
  const rom = nesPpuFixture(program),
    path = "/synthetic/nes-update-chain.nes",
    derived = await deriveNesFixtureTrace(
      rom.bytes,
      rom.bytes.subarray(rom.prgOffset, rom.chrOffset),
      {
        path,
        initial: { mapper: 0 },
        initial_controllers: {
          model: "standard-controllers",
          strobe: true,
          buttons: [1, null],
          dma_reads: "absent",
          oam_dma_pending: { status: "none" },
        },
        max_instructions: 64,
      },
    ),
    raw = nesCodeTraceReportSchema.parse({
      artifact: {
        path,
        bytes: rom.bytes.length,
        sha256: createHash("sha256").update(rom.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: [
        "Literal conditional controller sample, not observed play or bit-influence proof.",
      ],
    });
  return {
    raw,
    source: adaptNesTraceGameplaySource(raw),
    root: rom.entry,
    terminal_branch: rom.entry + program.length - 4,
    terminal_read: rom.entry + program.length - 8,
  };
}
