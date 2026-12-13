import { createHash } from "node:crypto";
import { gameplayComparisonMemoryFixture } from "./gameplayComparisonMemorySources.fixture.js";
import { gameplayComparisonStoredResultProgram } from "./gameplayComparisonStoredResults.fixture.js";
import {
  nesPpuFixture,
  nesPpuFixtureOam,
  nesPpuFixtureState,
} from "../nesPpu.fixture.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";

export type GameplayStoredDependencyKind =
  | "new-arithmetic"
  | "logical"
  | "shifts"
  | "word-carry-borrow"
  | "word-shifts"
  | "word-xba-mix"
  | "high-selection"
  | "reload"
  | "identity"
  | "independent"
  | "branch"
  | "call"
  | "phase";
function mode(kind: GameplayStoredDependencyKind) {
  switch (kind) {
    case "shifts":
      return { initial: 0x40, threshold: 0x41 };
    case "word-shifts":
      return { initial: 0x8180, threshold: 0x0181 };
    case "word-carry-borrow":
      return { initial: 0x0100, threshold: 0x01ff };
    case "word-xba-mix":
      return { initial: 0x0101, threshold: 0x0402 };
    case "high-selection":
      return { initial: 0x00ff, threshold: 2 };
    case "logical":
      return { initial: 0x11, threshold: 0 };
    default:
      return { initial: 0x11, threshold: 0x12 };
  }
}

function transformationSteps(
  kind: GameplayStoredDependencyKind,
  emit: (label: string, ...bytes: number[]) => void,
) {
  if (kind === "logical") {
    emit("mask", 0x29, 15);
    emit("annihilator", 0x29, 0);
  }
  if (kind === "shifts" || kind === "word-shifts")
    for (const [label, opcode] of [
      ["asl", 0x0a],
      ["lsr", 0x4a],
      ["rol", 0x2a],
      ["ror", 0x6a],
    ] as const)
      emit(label, opcode);
  if (kind === "word-carry-borrow") {
    emit("carryAdd", 0x69, 0xff, 0);
    emit("noBorrow", 0x38);
    emit("borrowSubtract", 0xe9, 1, 0);
  }
  if (kind === "word-xba-mix") {
    emit("exchange", 0xeb);
    emit("asl", 0x0a);
  }
  if (kind === "high-selection") {
    emit("narrow", 0xe2, 0x20);
    emit("exchange", 0xeb);
    emit("asl", 0x0a);
  }
  if (kind === "independent") emit("independentLiteral", 0xa9, 0x12);
  if (kind === "branch") {
    emit("flag", 0xa2, 0);
    emit("guard", 0xf0, 0);
  }
  if (kind === "call") emit("call", 0x20, 0x80, 0xc1);
  if (kind === "phase") {
    emit("dmaPage", 0xa2, 0);
    emit("dmaTrigger", 0x8e, 0x14, 0x40);
    emit("dmaContinuation", 0xea);
  }
  if (["independent", "branch", "call", "phase"].includes(kind)) {
    emit("laterCarry", 0x18);
    emit("laterAdd", 0x69, 0);
  }
}

/** Literal instructions retain structural consumption, including an AND0 annihilator. */
export function gameplayComparisonStoredDependencyProgram(
  platform: "nes" | "snes",
  kind: GameplayStoredDependencyKind,
) {
  if (kind === "new-arithmetic" || kind === "reload" || kind === "identity") {
    const original = gameplayComparisonStoredResultProgram(
        platform,
        kind === "identity" ? "arithmetic" : kind,
      ),
      addresses: Record<string, number> = {
        ...original.addresses,
        beforeAdd: original.addresses.add!,
      };
    return {
      ...original,
      kind,
      addresses,
    };
  }
  const nes = platform === "nes",
    word = kind.startsWith("word") || kind === "high-selection",
    root = nes ? 0xc100 : 0x808000,
    cell = nes ? 0x10 : 0x900,
    config = mode(kind),
    program: number[] = [],
    addresses: Record<string, number> = { root },
    emit = (label: string, ...bytes: number[]) => {
      addresses[label] = root + program.length;
      program.push(...bytes);
    },
    immediate = (value: number) =>
      word ? [value & 255, value >>> 8] : [value],
    memory = (load: boolean) =>
      nes
        ? [load ? 0xa5 : 0x85, cell]
        : [load ? 0xad : 0x8d, cell & 255, cell >>> 8];
  if (nes && word) throw new Error("NES has no word accumulator");
  emit("decimal", 0xd8);
  emit("initial", 0xa9, ...immediate(config.initial));
  emit("seed", ...memory(false));
  emit("carry", 0x18);
  emit("load", ...memory(true));
  emit("beforeAdd", 0x69, ...immediate(1));
  emit("output", ...memory(false));
  transformationSteps(kind, emit);
  emit(
    "compare",
    0xc9,
    ...(kind === "high-selection"
      ? [config.threshold]
      : immediate(config.threshold)),
  );
  emit("branch", 0xf0, 1);
  emit("fallthrough", nes ? 2 : 0xdb);
  emit("stop", nes ? 2 : 0xdb);
  if (kind === "call") {
    while (program.length < 0x80) program.push(2);
    emit("helper", 0x60);
  }
  return {
    platform,
    kind,
    root,
    cell,
    word,
    program,
    addresses,
    threshold: config.threshold,
  };
}

export async function gameplayComparisonStoredDependencyFixture(
  platform: "nes" | "snes",
  kind: GameplayStoredDependencyKind,
) {
  const literal = gameplayComparisonStoredDependencyProgram(platform, kind);
  if (kind !== "call" && kind !== "phase")
    return {
      ...(await gameplayComparisonMemoryFixture(literal.program, {
        platform,
        word: literal.word,
      })),
      literal,
    };
  if (platform !== "nes")
    throw new Error("This authored call/phase case uses the NES native trace");
  const rom = nesPpuFixture(literal.program),
    path = `/synthetic/stored-dependency-${kind}.nes`,
    native = await deriveNesFixtureTrace(
      rom.bytes,
      rom.bytes.subarray(rom.prgOffset, rom.chrOffset),
      {
        path,
        initial: { mapper: 0 },
        cpu: { sp: 255, c: false, d: false },
        max_instructions: 64,
        ...(kind === "phase"
          ? {
              initial_ppu: nesPpuFixtureState({ oam: nesPpuFixtureOam() }),
              initial_controllers: {
                model: "standard-controllers",
                strobe: true,
                buttons: [1, null],
                dma_reads: "absent",
                oam_dma_pending: { status: "none" },
              },
            }
          : {}),
      },
    ),
    raw = nesCodeTraceReportSchema.parse({
      artifact: {
        path,
        bytes: rom.bytes.length,
        sha256: createHash("sha256").update(rom.bytes).digest("hex"),
      },
      header: native.header,
      code_trace: native.trace,
      limitations: ["Authored conditional trace, not observed play."],
    }),
    rawSnapshot = JSON.stringify(raw),
    source = adaptNesTraceGameplaySource(raw),
    report = projectCartridgeGameplay(source, `ev_${"a".repeat(64)}`);
  return { raw, rawSnapshot, source, report, literal };
}
