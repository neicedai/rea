import type { z } from "zod";
import type { traceNesCodeInputSchema } from "../../src/domain/nesCodeTrace.js";
import type { discoverSnesCodeInputSchema } from "../../src/domain/snesCodeDiscovery.js";
import type { CartridgeGameplayReport } from "../../src/domain/gameplay/cartridgeGameplay.js";
import type { GameplayGameInput } from "../../src/domain/gameplay/gameplayExplanation.js";
import { nesGameplayCartridge } from "./nesGameplayCartridge.js";
import { snesGameplayFixtureBytes } from "../../src/domain/gameplay/snesGameplay.fixture.js";

export type GameplayAddressKind =
  | "ram-counter"
  | "input-index"
  | "word-value"
  | "long-index";
const modes = {
  "ram-counter": {
    nes: true,
    word: false,
    long: false,
    root: 0x8000,
    counter: 0x600,
    stop: 2,
    guard: { input: [0x16, 0x40], mask: 1 },
    initial: [1],
    lookup: [0xbd, 0xff, 0x82],
    laterCounter: 0x8c,
    laterIndex: [0xa2, 0],
    comparison: [7],
    result: [1],
  },
  "input-index": {
    nes: true,
    word: false,
    long: false,
    root: 0x8000,
    counter: 0x600,
    stop: 2,
    guard: null,
    initial: [],
    lookup: [0xbd, 0, 0x83],
    laterCounter: 0x8c,
    laterIndex: [0xa2, 0],
    comparison: [7],
    result: [1],
  },
  "word-value": {
    nes: false,
    word: true,
    long: false,
    root: 0x808000,
    counter: 0x900,
    stop: 0xdb,
    guard: null,
    initial: [1, 0],
    lookup: [0xb9, 0, 0x81],
    laterCounter: 0x9c,
    laterIndex: [0xa0, 0],
    comparison: [0x34, 0x12],
    result: [1, 0],
  },
  "long-index": {
    nes: false,
    word: false,
    long: true,
    root: 0x808000,
    counter: 0x900,
    stop: 0xdb,
    guard: { input: [0x18, 0x42], mask: 128 },
    initial: [0],
    lookup: [0xbf, 0, 0x81, 0x80],
    laterCounter: 0x9c,
    laterIndex: [0xa2, 0, 0],
    comparison: [7],
    result: [1],
  },
};
function program(kind: GameplayAddressKind) {
  const mode = modes[kind],
    { nes, root, counter, word, long, stop } = mode,
    output = counter + 4,
    bytes: number[] = [],
    addresses: Record<string, number> = {};
  const emit = (key: string, ...values: number[]) => {
    const address = root + bytes.length;
    addresses[key] = address;
    bytes.push(...values);
    return address;
  };
  emit("root", 0xd8);
  let guard: number | undefined;
  if (mode.guard !== null) {
    emit("guardInput", 0xad, ...mode.guard.input);
    emit("guardMask", 0x29, mode.guard.mask);
    emit("guardStore", 0x8d, (counter + 8) & 255, (counter + 8) >>> 8);
    emit("guardRead", 0xad, (counter + 8) & 255, (counter + 8) >>> 8);
    guard = emit("guard", 0xf0, 0);
  }
  if (kind === "input-index") {
    emit("selectorInput", 0xad, 0x16, 0x40);
    emit("selectorMask", 0x29, 1);
    emit("selector", 0xaa);
  } else {
    emit("initial", 0xa9, ...mode.initial);
    emit("seed", 0x8d, counter & 255, counter >>> 8);
    if (long) {
      emit("highInitial", 0xa9, 1);
      emit("highSeed", 0x8d, (counter + 1) & 255, (counter + 1) >>> 8);
      emit("wideModes", 0xc2, 0x30);
    }
    if (!word) emit("update", 0xee, counter & 255, counter >>> 8);
    if (long) emit("byteData", 0xe2, 0x20);
    emit("selector", word ? 0xac : 0xae, counter & 255, counter >>> 8);
  }
  emit("lookup", ...mode.lookup);
  if (kind !== "input-index")
    emit("laterCounter", mode.laterCounter, counter & 255, counter >>> 8);
  emit("laterIndex", ...mode.laterIndex);
  emit("output", 0x8d, output & 255, output >>> 8);
  emit("comparison", 0xc9, ...mode.comparison);
  emit("threshold", 0xf0, 1);
  emit("fallthrough", stop);
  emit("result", 0xa9, ...mode.result);
  emit("candidate", 0x8d, (counter + 12) & 255, (counter + 12) >>> 8);
  const end = emit("stop", stop);
  if (guard !== undefined) bytes[guard - root + 1] = end - guard - 2;
  return {
    kind,
    nes,
    root,
    counter,
    output,
    word,
    long,
    addresses,
    program: bytes,
  };
}
export function nesGameplayAddressSelectionCartridge(
  kind: "ram-counter" | "input-index",
) {
  const native = nesGameplayCartridge(),
    code = program(kind);
  native.bytes.fill(
    2,
    native.fileOffset(code.root),
    native.fileOffset(code.root + 128),
  );
  native.bytes.set(code.program, native.fileOffset(code.root));
  native.bytes.set([7, 7, 9], native.fileOffset(0x8300));
  const request = {
    initial: native.initial,
    entry: code.root,
    cpu: { sp: 255, y: 0, c: false, d: false },
    max_instructions: 128,
    initial_controllers: {
      model: "standard-controllers",
      buttons: [1, null],
      strobe: true,
      ports: [{}, {}],
      dma_reads: "absent",
      oam_dma_pending: { status: "none" },
    },
  } satisfies Omit<z.input<typeof traceNesCodeInputSchema>, "path">;
  return { ...code, platform: "nes" as const, bytes: native.bytes, request };
}
export function snesGameplayAddressSelectionCartridge(
  kind: "word-value" | "long-index",
) {
  const native = snesGameplayFixtureBytes("threshold"),
    code = program(kind);
  native.bytes.fill(0xdb, 512, 768);
  native.bytes.set(code.program, 512);
  native.bytes.set([0, 0x34, 0x12], 512 + 0x100);
  native.bytes[512 + 0x201] = 7;
  const request = {
    roots: [
      {
        address: code.root,
        initial_cpu: { e: false, m: !code.word, x: true, c: false },
        initial_decimal_mode: false,
        initial_stack_pointer: 0x1ff0,
        initial_direct_page: 0,
        initial_data_bank: 0,
        hdma_events: [],
        interrupt_events: [],
      },
    ],
    max_work_items: 512,
  } satisfies Omit<z.input<typeof discoverSnesCodeInputSchema>, "path">;
  return { ...code, platform: "snes" as const, bytes: native.bytes, request };
}
export type GameplayAddressCartridge =
  | ReturnType<typeof nesGameplayAddressSelectionCartridge>
  | ReturnType<typeof snesGameplayAddressSelectionCartridge>;
export function gameplayAddressSelectionGame(
  report: CartridgeGameplayReport,
  fixture: GameplayAddressCartridge,
): GameplayGameInput {
  const point = (key: string) => {
      const point = report.points.find(
        (p) => p.address === fixture.addresses[key],
      );
      if (point === undefined) throw new Error(`Missing lookup point ${key}`);
      return point;
    },
    outcome = report.conditional_rules.find(
      (r) =>
        r.branch.id === point("threshold").id && r.admission === "followed",
    );
  if (outcome === undefined)
    throw new Error("Missing original lookup threshold");
  const controls: GameplayGameInput["controls"] = [],
    variables: GameplayGameInput["variables"] = [];
  for (const key of ["guardInput", "selectorInput"] as const) {
    if (fixture.addresses[key] === undefined) continue;
    const input = report.input_candidates.find(
      (i) => i.point_id === point(key).id,
    );
    if (input === undefined) throw new Error("Missing original lookup input");
    if (key === "guardInput")
      controls.push({
        id: "guard",
        access_ref: input.access_ref,
        mask: fixture.platform === "nes" ? 1 : 128,
        button: "CallerGate",
        description: "Caller meaning only for this guard bit",
      });
    else {
      controls.push({
        id: "index-input",
        access_ref: input.access_ref,
        mask: null,
        button: "CallerIndexByte",
        description:
          "Original byte used by the selector calculation; not counterfactual influence",
      });
      controls.push({
        id: "exact-bit",
        access_ref: input.access_ref,
        mask: 1,
        button: "CallerExactBit",
        description: "Separate proposed bit interpretation",
      });
    }
  }
  const variable = (id: string, address: number, key: string, label: string) =>
    variables.push({
      id,
      space: fixture.platform === "nes" ? "nes-ram" : "snes-wram",
      address,
      at_point_ids: [point(key).id],
      label,
      description: "Meaning only at the selected original analysis point",
    });
  if (fixture.kind !== "input-index") {
    variable("selector", fixture.counter, "selector", "CallerSelector");
    variable(
      "later-counter",
      fixture.counter,
      "laterCounter",
      "CallerLaterCounter",
    );
    if (fixture.long)
      variable(
        "selector-high",
        fixture.counter + 1,
        "selector",
        "CallerSelectorHigh",
      );
    if (fixture.addresses.update !== undefined)
      variable("update", fixture.counter, "update", "CallerCounterUpdate");
  }
  variable("output", fixture.output, "output", "CallerOutput");
  return {
    id: fixture.kind,
    title: "Caller proposed indexed rule",
    entry_point_ids: [point("root").id],
    objective: null,
    controls,
    variables,
    outcomes: [
      {
        id: "candidate",
        edge_ref: outcome.edge_ref,
        kind: "win",
        description: "Caller proposed result; unverified meaning",
      },
    ],
  };
}
