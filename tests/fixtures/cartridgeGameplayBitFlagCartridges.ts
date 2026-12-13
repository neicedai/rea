import type { z } from "zod";
import type { traceNesCodeInputSchema } from "../../src/domain/nesCodeTrace.js";
import type { discoverSnesCodeInputSchema } from "../../src/domain/snesCodeDiscovery.js";
import type { CartridgeGameplayReport } from "../../src/domain/gameplay/cartridgeGameplay.js";
import type { GameplayGameInput } from "../../src/domain/gameplay/gameplayExplanation.js";
import { nesGameplayCartridge } from "./nesGameplayCartridge.js";
import { snesGameplayFixtureBytes } from "../../src/domain/gameplay/snesGameplay.fixture.js";

export type GameplayBitFlagKind = "negative" | "overflow";
function program(
  platform: "nes" | "snes",
  kind: GameplayBitFlagKind,
  word: boolean,
) {
  if (platform === "nes" && word)
    throw new Error("2A03 operands are byte sized");
  const root = platform === "nes" ? 0x8000 : 0x808000,
    counter = platform === "nes" ? 0x600 : 0x900,
    input = platform === "nes" ? 0x4016 : 0x4218,
    mask = platform === "nes" ? 1 : 128,
    stop = platform === "nes" ? 2 : 0xdb,
    bytes: number[] = [],
    addresses: Record<string, number> = {};
  const emit = (name: string, ...values: number[]) => {
    const address = root + bytes.length;
    addresses[name] = address;
    bytes.push(...values);
    return address;
  };
  emit("root", 0xd8);
  emit("carry", 0x18);
  emit("overflow", 0xb8);
  emit("initial", 0xa9, word ? 255 : kind === "negative" ? 127 : 63);
  emit("seed", 0x8d, counter & 255, counter >>> 8);
  if (word) {
    emit("highInitial", 0xa9, kind === "negative" ? 127 : 63);
    emit("highSeed", 0x8d, (counter + 1) & 255, (counter + 1) >>> 8);
  }
  emit("input", 0xad, input & 255, input >>> 8);
  emit("mask", 0x29, mask);
  emit("inputStore", 0x8d, (counter + 2) & 255, (counter + 2) >>> 8);
  emit("inputRead", 0xad, (counter + 2) & 255, (counter + 2) >>> 8);
  const guard = emit("guard", 0xf0, 0);
  if (word) emit("wordMode", 0xc2, 0x20);
  emit("update", 0xee, counter & 255, counter >>> 8);
  emit("bit", 0x2c, counter & 255, counter >>> 8);
  emit("later", platform === "nes" ? 0x8d : 0x9c, counter & 255, counter >>> 8);
  if (word) emit("byteMode", 0xe2, 0x20);
  emit("threshold", kind === "negative" ? 0x30 : 0x70, 1);
  emit("fallthrough", stop);
  emit("result", 0xa9, 1);
  emit("candidate", 0x8d, (counter + 4) & 255, (counter + 4) >>> 8);
  const end = emit("stop", stop);
  bytes[guard - root + 1] = end - guard - 2;
  return {
    platform,
    kind,
    word,
    root,
    counter,
    mask,
    addresses,
    program: bytes,
  };
}
export function nesGameplayBitFlagCartridge(kind: GameplayBitFlagKind) {
  const fixture = nesGameplayCartridge(),
    code = program("nes", kind, false);
  fixture.bytes.fill(
    2,
    fixture.fileOffset(code.root),
    fixture.fileOffset(code.root + 128),
  );
  fixture.bytes.set(code.program, fixture.fileOffset(code.root));
  const request = {
    initial: fixture.initial,
    entry: code.root,
    cpu: { sp: 255, d: false, c: false, v: false },
    max_instructions: 96,
    initial_controllers: {
      model: "standard-controllers",
      buttons: [1, null],
      strobe: true,
      ports: [{}, {}],
      dma_reads: "absent",
      oam_dma_pending: { status: "none" },
    },
  } satisfies Omit<z.input<typeof traceNesCodeInputSchema>, "path">;
  return { ...code, platform: "nes" as const, bytes: fixture.bytes, request };
}
export function snesGameplayBitFlagCartridge(
  kind: GameplayBitFlagKind,
  word = false,
) {
  const fixture = snesGameplayFixtureBytes("threshold"),
    code = program("snes", kind, word);
  fixture.bytes.fill(0xdb, 512, 768);
  fixture.bytes.set(code.program, 512);
  const request = {
    roots: [
      {
        address: code.root,
        initial_cpu: { e: false, m: true, x: true, c: false },
        initial_decimal_mode: false,
        initial_stack_pointer: 0x1ff0,
        initial_direct_page: 0,
        initial_data_bank: 0,
        hdma_events: [],
        interrupt_events: [],
      },
    ],
    max_work_items: 256,
  } satisfies Omit<z.input<typeof discoverSnesCodeInputSchema>, "path">;
  return { ...code, platform: "snes" as const, bytes: fixture.bytes, request };
}
export type GameplayBitFlagCartridge =
  | ReturnType<typeof nesGameplayBitFlagCartridge>
  | ReturnType<typeof snesGameplayBitFlagCartridge>;
export function gameplayBitFlagGame(
  report: CartridgeGameplayReport,
  fixture: GameplayBitFlagCartridge,
): GameplayGameInput {
  const point = (key: string) => {
      const p = report.points.find((p) => p.address === fixture.addresses[key]);
      if (p === undefined) throw new Error(`Missing bit flag point ${key}`);
      return p;
    },
    input = report.input_candidates.find(
      (i) => i.point_id === point("input").id,
    ),
    outcome = report.conditional_rules.find(
      (r) =>
        r.branch.id === point("threshold").id &&
        r.admission === "followed" &&
        r.outcome === "branch-taken" &&
        r.condition.predicate?.kind === "bit-test" &&
        r.condition.predicate.expression === "operand",
    );
  if (input === undefined || outcome === undefined)
    throw new Error("Missing original input or BIT operand condition");
  return {
    id: `${fixture.platform}-${fixture.kind}-${fixture.word ? "word" : "byte"}`,
    title: "Caller proposed state-bit rule",
    entry_point_ids: [point("root").id],
    objective: null,
    controls: [
      {
        id: "exact",
        access_ref: input.access_ref,
        mask: fixture.mask,
        button: "CallerAction",
        description: "Only this original input bit",
      },
      {
        id: "whole",
        access_ref: input.access_ref,
        mask: null,
        button: "WholeInput",
        description: "Whole-byte interpretation",
      },
    ],
    variables: [
      {
        id: "update",
        space: fixture.platform === "nes" ? "nes-ram" : "snes-wram",
        address: fixture.counter + Number(fixture.word),
        at_point_ids: [point("update").id],
        label: "CallerUpdate",
        description: "Meaning only at the original update",
      },
      {
        id: "later",
        space: fixture.platform === "nes" ? "nes-ram" : "snes-wram",
        address: fixture.counter + Number(fixture.word),
        at_point_ids: [point("later").id],
        label: "CallerLaterWrite",
        description: "Meaning only at the later physical write",
      },
    ],
    outcomes: [
      {
        id: "candidate",
        edge_ref: outcome.edge_ref,
        kind: "win",
        description: "Caller proposed result, not verified play",
      },
    ],
  };
}
