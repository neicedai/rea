import { gameplayComparisonMemoryFixture } from "./gameplayComparisonMemorySources.fixture.js";

export type GameplayStoredResultKind =
  | "arithmetic"
  | "word"
  | "word-xba"
  | "multi-store"
  | "other-load"
  | "new-arithmetic"
  | "changed-register"
  | "reload"
  | "other-branch";

function operandMode(kind: GameplayStoredResultKind) {
  switch (kind) {
    case "word":
      return { word: true, initial: 0x0201, threshold: 0x0202 };
    case "word-xba":
      return { word: true, initial: 0x0101, threshold: 0x0201 };
    case "changed-register":
      return { word: false, initial: 1, threshold: 3 };
    default:
      return { word: false, initial: 1, threshold: 2 };
  }
}

/** Authored literal programs distinguish value identity from a later RAM read. */
export function gameplayComparisonStoredResultProgram(
  platform: "nes" | "snes",
  kind: GameplayStoredResultKind,
) {
  const mode = operandMode(kind);
  if (platform === "nes" && mode.word)
    throw new Error("NES has no word accumulator");
  const nes = platform === "nes",
    root = nes ? 0xc100 : 0x808000,
    cell = nes ? 0x10 : 0x900,
    word = mode.word,
    program: number[] = [],
    addresses: Record<string, number> = { root },
    emit = (label: string, ...bytes: number[]) => {
      addresses[label] = root + program.length;
      program.push(...bytes);
    },
    immediate = (value: number) =>
      word ? [value & 255, value >>> 8] : [value],
    memory = (load: boolean, address: number) =>
      nes
        ? [load ? 0xa5 : 0x85, address]
        : [load ? 0xad : 0x8d, address & 255, address >>> 8];
  emit("decimal", 0xd8);
  emit("initial", 0xa9, ...immediate(mode.initial));
  emit("seed", ...memory(false, cell));
  if (kind === "other-load") {
    emit("otherInitial", 0xa9, 2);
    emit("otherSeed", ...memory(false, cell + 1));
  }
  emit("carry", 0x18);
  emit("load", ...memory(true, cell));
  emit("add", 0x69, ...immediate(1));
  let branchOperand: number | undefined;
  if (kind === "other-branch") {
    emit("branchInput", ...(nes ? [0xa2, 0] : [0xae, 0x18, 0x42]));
    emit("guard", 0xf0, 0);
    branchOperand = program.length - 1;
  }
  emit("output", ...memory(false, cell));
  if (kind === "multi-store") emit("secondOutput", ...memory(false, cell));
  if (kind === "other-branch") {
    emit("skip", 0xea);
    program[branchOperand!] = addresses.skip! - addresses.guard! - 2;
  }
  if (kind === "other-load") emit("laterLoad", ...memory(true, cell + 1));
  if (kind === "reload") emit("reload", ...memory(true, cell));
  if (kind === "new-arithmetic") {
    emit("laterCarry", 0x18);
    emit("laterAdd", 0x69, 0);
  }
  if (kind === "changed-register") emit("laterLiteral", 0xa9, 3);
  if (kind === "word-xba") emit("exchange", 0xeb);
  const threshold = mode.threshold;
  emit("compare", 0xc9, ...immediate(threshold));
  emit("branch", 0xf0, 1);
  emit("fallthrough", nes ? 2 : 0xdb);
  emit("stop", nes ? 2 : 0xdb);
  return { platform, kind, root, cell, word, program, addresses, threshold };
}

export async function gameplayComparisonStoredResultFixture(
  platform: "nes" | "snes",
  kind: GameplayStoredResultKind,
) {
  const literal = gameplayComparisonStoredResultProgram(platform, kind);
  return {
    ...(await gameplayComparisonMemoryFixture(literal.program, {
      platform,
      word: literal.word,
    })),
    literal,
  };
}
