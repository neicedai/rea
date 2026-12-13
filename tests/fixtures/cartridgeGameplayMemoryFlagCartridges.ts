import type { z } from "zod";
import type { traceNesCodeInputSchema } from "../../src/domain/nesCodeTrace.js";
import type { discoverSnesCodeInputSchema } from "../../src/domain/snesCodeDiscovery.js";
import type { CartridgeGameplayReport } from "../../src/domain/gameplay/cartridgeGameplay.js";
import type { GameplayGameInput } from "../../src/domain/gameplay/gameplayExplanation.js";
import { nesGameplayCartridge } from "./nesGameplayCartridge.js";
import { snesGameplayFixtureBytes } from "../../src/domain/gameplay/snesGameplay.fixture.js";
export type GameplayMemoryFlagKind = "zero" | "carry" | "word-negative";
function program(platform: "nes" | "snes", kind: GameplayMemoryFlagKind) {
  if (platform === "nes" && kind === "word-negative")
    throw new Error("2A03 memory operations are byte sized");
  const root = platform === "nes" ? 0x8000 : 0x808000,
    counter = platform === "nes" ? 0x600 : 0x900,
    input = platform === "nes" ? 0x4016 : 0x4218,
    mask = platform === "nes" ? 1 : 128,
    word = kind === "word-negative",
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
  emit("initial", 0xa9, word ? 255 : kind === "zero" ? 1 : 128);
  emit("seed", 0x8d, counter & 255, counter >>> 8);
  if (word) {
    emit("highInitial", 0xa9, 127);
    emit("highSeed", 0x8d, (counter + 1) & 255, (counter + 1) >>> 8);
  }
  emit("input", 0xad, input & 255, input >>> 8);
  emit("mask", 0x29, mask);
  emit("inputStore", 0x8d, (counter + 2) & 255, (counter + 2) >>> 8);
  emit("inputRead", 0xad, (counter + 2) & 255, (counter + 2) >>> 8);
  const guard = emit("guard", 0xf0, 0);
  if (word) emit("wordMode", 0xc2, 0x20);
  emit(
    "update",
    kind === "zero" ? 0xce : word ? 0xee : 0x0e,
    counter & 255,
    counter >>> 8,
  );
  emit("later", platform === "nes" ? 0x8d : 0x9c, counter & 255, counter >>> 8);
  emit("threshold", kind === "zero" ? 0xf0 : kind === "carry" ? 0xb0 : 0x30, 1);
  emit("fallthrough", stop);
  emit("result", 0xa9, ...(word ? [1, 0] : [1]));
  emit("candidate", 0x8d, (counter + 4) & 255, (counter + 4) >>> 8);
  const end = emit("stop", stop);
  bytes[guard - root + 1] = end - guard - 2;
  return {
    platform,
    kind,
    root,
    counter,
    mask,
    word,
    addresses,
    program: bytes,
  };
}
export function nesGameplayMemoryFlagCartridge(kind: GameplayMemoryFlagKind) {
  const fixture = nesGameplayCartridge(),
    code = program("nes", kind);
  fixture.bytes.fill(
    2,
    fixture.fileOffset(code.root),
    fixture.fileOffset(code.root + 128),
  );
  fixture.bytes.set(code.program, fixture.fileOffset(code.root));
  const request = {
    initial: fixture.initial,
    entry: code.root,
    cpu: { sp: 255, d: false, c: false },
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
export function snesGameplayMemoryFlagCartridge(kind: GameplayMemoryFlagKind) {
  const fixture = snesGameplayFixtureBytes("threshold"),
    code = program("snes", kind);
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
export type GameplayMemoryFlagCartridge =
  | ReturnType<typeof nesGameplayMemoryFlagCartridge>
  | ReturnType<typeof snesGameplayMemoryFlagCartridge>;
export function gameplayMemoryFlagGame(
  report: CartridgeGameplayReport,
  fixture: GameplayMemoryFlagCartridge,
): GameplayGameInput {
  const point = (key: string) => {
      const p = report.points.find((p) => p.address === fixture.addresses[key]);
      if (p === undefined)
        throw new Error(`Missing memory result point ${key}`);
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
        r.condition.memory_result?.effect_point_id === point("update").id,
    );
  if (input === undefined || outcome === undefined)
    throw new Error("Missing original memory input or result condition");
  return {
    id: `${fixture.platform}-${fixture.kind}`,
    title: "Caller proposed direct memory rule",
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
        address: fixture.counter,
        at_point_ids: [point("update").id],
        label: "CallerUpdate",
        description: "Meaning only at the real memory operation",
      },
      {
        id: "later",
        space: fixture.platform === "nes" ? "nes-ram" : "snes-wram",
        address: fixture.counter,
        at_point_ids: [point("later").id],
        label: "CallerLaterWrite",
        description: "Meaning only for the later write",
      },
    ],
    outcomes: [
      {
        id: "candidate",
        edge_ref: outcome.edge_ref,
        kind: "win",
        description: "Caller-proposed result, not verified play",
      },
    ],
  };
}
