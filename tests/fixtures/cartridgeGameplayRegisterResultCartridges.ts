import type { z } from "zod";
import type { traceNesCodeInputSchema } from "../../src/domain/nesCodeTrace.js";
import type { discoverSnesCodeInputSchema } from "../../src/domain/snesCodeDiscovery.js";
import type { CartridgeGameplayReport } from "../../src/domain/gameplay/cartridgeGameplay.js";
import type { GameplayGameInput } from "../../src/domain/gameplay/gameplayExplanation.js";
import { nesGameplayCartridge } from "./nesGameplayCartridge.js";
import { snesGameplayFixtureBytes } from "../../src/domain/gameplay/snesGameplay.fixture.js";

type Kind = "counter-sign" | "input-zero" | "word-zero" | "word-history";
type Steps = [string, ...number[]][];
const steps: Record<Kind, Steps> = {
  "counter-sign": [
    ["root", 0xd8],
    ["guardInput", 0xad, 0x16, 0x40],
    ["guardMask", 0x29, 1],
    ["guardStore", 0x8d, 8, 6],
    ["guardRead", 0xad, 8, 6],
    ["guard", 0xf0, 0],
    ["initial", 0xa9, 1],
    ["seed", 0x8d, 0, 6],
    ["update", 0xee, 0, 6],
    ["selector", 0xae, 0, 6],
    ["lookup", 0xbd, 0xff, 0x82],
    ["laterCounter", 0x8c, 0, 6],
    ["threshold", 0x30, 1],
    ["fallthrough", 2],
    ["result", 0xa9, 1],
    ["candidate", 0x8d, 0x0c, 6],
    ["stop", 2],
  ],
  "input-zero": [
    ["root", 0xd8],
    ["selectorInput", 0xad, 0x16, 0x40],
    ["selectorMask", 0x29, 1],
    ["selector", 0xaa],
    ["lookup", 0xbd, 0, 0x83],
    ["threshold", 0xf0, 1],
    ["fallthrough", 2],
    ["result", 0xa9, 1],
    ["candidate", 0x8d, 0x0c, 6],
    ["stop", 2],
  ],
  "word-zero": [
    ["root", 0xd8],
    ["initial", 0xa9, 1, 0],
    ["seed", 0x8d, 0, 9],
    ["selector", 0xac, 0, 9],
    ["lookup", 0xb9, 0, 0x81],
    ["laterCounter", 0x9c, 0, 9],
    ["threshold", 0xf0, 1],
    ["fallthrough", 0xdb],
    ["result", 0xa9, 1, 0],
    ["candidate", 0x8d, 0x0c, 9],
    ["stop", 0xdb],
  ],
  "word-history": [
    ["root", 0xd8],
    ["guardInput", 0xad, 0x18, 0x42],
    ["guardMask", 0x29, 0x80],
    ["guardStore", 0x8d, 8, 9],
    ["guardRead", 0xad, 8, 9],
    ["guard", 0xf0, 0],
    ["mode", 0xc2, 0x30],
    ["initial", 0xa9, 1, 0],
    ["seed", 0x8d, 0, 9],
    ["update", 0xee, 0, 9],
    ["selector", 0xac, 0, 9],
    ["lookup", 0xbe, 0, 0x81],
    ["laterMode", 0xe2, 0x10],
    ["laterCounter", 0x9c, 0, 9],
    ["threshold", 0x30, 1],
    ["fallthrough", 0xdb],
    ["result", 0xa9, 1, 0],
    ["candidate", 0x8d, 0x0c, 9],
    ["stop", 0xdb],
  ],
};
const modes = {
  "counter-sign": {
    root: 0x8000,
    counter: 0x600,
    width_bits: 8,
    index_width_bits: 8,
    flag: "n",
    register: "a",
  },
  "input-zero": {
    root: 0x8000,
    counter: 0x600,
    width_bits: 8,
    index_width_bits: 8,
    flag: "z",
    register: "a",
  },
  "word-zero": {
    root: 0x808000,
    counter: 0x900,
    width_bits: 16,
    index_width_bits: 8,
    flag: "z",
    register: "a",
  },
  "word-history": {
    root: 0x808000,
    counter: 0x900,
    width_bits: 16,
    index_width_bits: 16,
    flag: "n",
    register: "x",
  },
} as const;
function program(kind: Kind) {
  const mode = modes[kind],
    addresses: Record<string, number> = {},
    bytes: number[] = [];
  for (const [key, ...instruction] of steps[kind]) {
    addresses[key] = mode.root + bytes.length;
    bytes.push(...instruction);
  }
  if (addresses.guard !== undefined)
    bytes[addresses.guard - mode.root + 1] =
      addresses.stop! - addresses.guard - 2;
  return { kind, ...mode, addresses, program: Uint8Array.from(bytes) };
}
export function nesGameplayRegisterResultCartridge(
  kind: "counter-sign" | "input-zero",
) {
  const code = program(kind),
    native = nesGameplayCartridge();
  native.bytes.fill(
    2,
    native.fileOffset(code.root),
    native.fileOffset(code.root + 128),
  );
  native.bytes.set(code.program, native.fileOffset(code.root));
  native.bytes[native.fileOffset(0x8300)] = 0;
  native.bytes[native.fileOffset(0x8301)] = kind === "counter-sign" ? 0x80 : 0;
  const request = {
    initial: { mapper: 0 },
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
export function snesGameplayRegisterResultCartridge(
  kind: "word-zero" | "word-history",
) {
  const code = program(kind),
    native = snesGameplayFixtureBytes("threshold");
  native.bytes.fill(0xdb, 512, 768);
  native.bytes.set(code.program, 512);
  native.bytes.set(
    kind === "word-history" ? [0, 0, 1, 0x80] : [0, 0, 0, 0],
    512 + 0x100,
  );
  const request = {
    roots: [
      {
        address: code.root,
        initial_cpu: { e: false, m: kind !== "word-zero", x: true, c: false },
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
export type GameplayRegisterResultCartridge =
  | ReturnType<typeof nesGameplayRegisterResultCartridge>
  | ReturnType<typeof snesGameplayRegisterResultCartridge>;

export function gameplayRegisterResultGame(
  report: CartridgeGameplayReport,
  fixture: GameplayRegisterResultCartridge,
): GameplayGameInput {
  const point = (key: string) => {
      const found = report.points.find(
        (p) => p.address === fixture.addresses[key],
      );
      if (found === undefined)
        throw new Error(`Missing original result point ${key}`);
      return found;
    },
    outcome = report.conditional_rules.find(
      (r) =>
        r.branch.id === point("threshold").id && r.admission === "followed",
    ),
    controls: GameplayGameInput["controls"] = [],
    variables: GameplayGameInput["variables"] = [];
  if (outcome === undefined)
    throw new Error("Missing original register-result branch");
  for (const key of ["guardInput", "selectorInput"] as const) {
    if (fixture.addresses[key] === undefined) continue;
    const input = report.input_candidates.find(
      (i) => i.point_id === point(key).id,
    );
    if (input === undefined) throw new Error("Missing original result input");
    if (key === "guardInput")
      controls.push({
        id: "guard",
        access_ref: input.access_ref,
        mask: fixture.platform === "nes" ? 1 : 128,
        button: "CallerGate",
        description: "Caller guard meaning only",
      });
    else {
      controls.push({
        id: "index-input",
        access_ref: input.access_ref,
        mask: null,
        button: "CallerIndexByte",
        description: "Byte used for selection; no counterfactual claim",
      });
      controls.push({
        id: "exact-bit",
        access_ref: input.access_ref,
        mask: 1,
        button: "CallerExactBit",
        description: "Separate bit meaning, still unverified",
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
      description: "Meaning at the original selected point only",
    });
  if (fixture.kind !== "input-zero") {
    variable("selector", fixture.counter, "selector", "CallerSelector");
    variable(
      "later-counter",
      fixture.counter,
      "laterCounter",
      "CallerLaterCounter",
    );
    if (fixture.index_width_bits === 16)
      variable(
        "selector-high",
        fixture.counter + 1,
        "selector",
        "CallerSelectorHigh",
      );
    if (fixture.addresses.update !== undefined)
      variable("update", fixture.counter, "update", "CallerCounterUpdate");
  }
  return {
    id: fixture.kind,
    title: "Caller proposed load-result rule",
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
