import { createHash } from "node:crypto";
import { gameplayComparisonMemoryFixture } from "./gameplayComparisonMemorySources.fixture.js";
import { nesPpuFixture } from "../nesPpu.fixture.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { indexGameplayPlayGuideFacts } from "./gameplayPlayGuideFacts.js";
import { labelIndex } from "./gameplayDraftLabels.js";
import type { GameplayStoredComparisonQuery } from "./gameplayStoredComparisonBindings.js";
import type {
  GameplaySource,
  CartridgeGameplayReport,
} from "./cartridgeGameplay.js";

export type GameplaySymbolicRecipeKind =
  | "unknown-carry"
  | "decimal-true"
  | "unknown-decimal-checkpoint"
  | "opaque-high-sibling"
  | "partial-read-sibling";
type Step = readonly [string, ...number[]];
const programs: Record<GameplaySymbolicRecipeKind, readonly Step[]> = {
  "unknown-carry": [
    ["initial", 0xa9, 0x40],
    ["output", 0x85, 0x10],
    ["operation", 0x2a],
    ["compare", 0xc9, 0x80],
    ["branch", 0xd0, 1],
    ["fallthrough", 2],
    ["stop", 2],
  ],
  "decimal-true": [
    ["initial", 0xa9, 9],
    ["output", 0x8d, 0, 9],
    ["decimal", 0xf8],
    ["carry", 0x18],
    ["operation", 0x69, 1],
    ["compare", 0xc9, 0x10],
    ["branch", 0xf0, 1],
    ["fallthrough", 0xdb],
    ["stop", 0xdb],
  ],
  "unknown-decimal-checkpoint": [
    ["initial", 0xa9, 9],
    ["output", 0x8d, 0, 9],
    ["carry", 0x18],
    ["operation", 0x69, 1],
    ["compare", 0xc9, 0x10],
    ["branch", 0xf0, 1],
    ["fallthrough", 0xdb],
    ["stop", 0xdb],
  ],
  "opaque-high-sibling": [
    ["decimal", 0xd8],
    ["carry", 0x18],
    ["initial", 0xa9, 0x12],
    ["output", 0x8d, 0, 9],
    ["wide", 0xc2, 0x20],
    ["operation", 0x69, 1, 0],
    ["compare", 0xc9, 0x13, 0],
    ["branch", 0xf0, 1],
    ["fallthrough", 0xdb],
    ["stop", 0xdb],
  ],
  "partial-read-sibling": [
    ["input", 0xad, 0x18, 0x42],
    ["mask", 0x29, 15],
    ["partialOutput", 0x8d, 1, 9],
    ["initial", 0xa9, 0x12],
    ["output", 0x8d, 0, 9],
    ["decimal", 0xd8],
    ["carry", 0x18],
    ["operation", 0x6d, 1, 9],
    ["compare", 0xc9, 0],
    ["branch", 0xd0, 1],
    ["fallthrough", 0xdb],
    ["stop", 0xdb],
  ],
};
/** Native samples preserve all unknown inputs; branch choices never refill raw facts. */
export function gameplaySymbolicRecipeProgram(
  kind: GameplaySymbolicRecipeKind,
) {
  const platform =
      kind === "unknown-carry" ? ("nes" as const) : ("snes" as const),
    root = platform === "nes" ? 0xc100 : 0x808000,
    addresses: Record<string, number> = { root },
    program: number[] = [];
  for (const [label, ...bytes] of programs[kind]) {
    addresses[label] = root + program.length;
    program.push(...bytes);
  }
  return {
    kind,
    platform,
    root,
    addresses,
    program,
    cell: platform === "nes" ? 0x10 : 0x900,
  };
}

export function gameplaySymbolicRecipeQuery(sample: {
  source: GameplaySource;
  report: CartridgeGameplayReport;
}): GameplayStoredComparisonQuery {
  const scope = new Set(sample.source.nodes.map((node) => node.point.id)),
    labels = labelIndex(undefined, new Map()),
    index = indexGameplayPlayGuideFacts({
      clues: sample.report,
      scope,
      labels,
      owners: [],
      statements: [],
      game: undefined,
    });
  return { scope, labels, index };
}

export async function gameplaySymbolicRecipeFixture(
  kind: GameplaySymbolicRecipeKind,
) {
  const literal = gameplaySymbolicRecipeProgram(kind);
  if (literal.platform === "snes")
    return {
      ...(await gameplayComparisonMemoryFixture(literal.program)),
      literal,
    };
  const rom = nesPpuFixture(literal.program),
    path = "/synthetic/symbolic-recipe-unknown-carry.nes",
    derived = await deriveNesFixtureTrace(
      rom.bytes,
      rom.bytes.subarray(rom.prgOffset, rom.chrOffset),
      {
        path,
        initial: { mapper: 0 },
        cpu: { sp: 255, c: null, d: false },
        max_instructions: 64,
        branch_choices: [{ address: literal.addresses.branch, taken: true }],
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
      limitations: ["Authored conditional trace, not observed play."],
    }),
    rawSnapshot = JSON.stringify(raw),
    source = adaptNesTraceGameplaySource(raw),
    report = projectCartridgeGameplay(source, `ev_${"a".repeat(64)}`);
  return { raw, rawSnapshot, source, report, literal };
}
