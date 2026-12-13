import type { z } from "zod";
import type { traceNesCodeInputSchema } from "../../src/domain/nesCodeTrace.js";
import type { discoverSnesCodeInputSchema } from "../../src/domain/snesCodeDiscovery.js";
import type { CartridgeGameplayReport } from "../../src/domain/gameplay/cartridgeGameplay.js";
import type { GameplayGameInput } from "../../src/domain/gameplay/gameplayExplanation.js";
import { nesGameplayCartridge } from "./nesGameplayCartridge.js";
import { snesGameplayFixtureBytes } from "../../src/domain/gameplay/snesGameplay.fixture.js";

type Kind =
  | "nes-pre-index"
  | "nes-post-wrap"
  | "sfc-long-word"
  | "sfc-index-history";
type Steps = [string, ...number[]][];
const steps: Record<Kind, Steps> = {
  "nes-pre-index": [
    ["root", 0xd8],
    ["pointerLow", 0xa9, 0x83],
    ["seedLow", 0x85, 0x21],
    ["pointerHigh", 0xa9, 0x80],
    ["seedHigh", 0x85, 0x22],
    ["indexInput", 0xad, 0x16, 0x40],
    ["indexMask", 0x29, 1],
    ["selector", 0xaa],
    ["lookup", 0xa1, 0x20],
    ["laterPointer", 0x84, 0x21],
    ["threshold", 0x30, 1],
    ["fallthrough", 2],
    ["result", 0xa9, 1],
    ["candidate", 0x8d, 0x0c, 6],
    ["stop", 2],
  ],
  "nes-post-wrap": [
    ["root", 0xd8],
    ["pointerLow", 0xa9, 0xfe],
    ["seedLow", 0x85, 0xff],
    ["pointerHigh", 0xa9, 0x82],
    ["seedHigh", 0x85, 0],
    ["update", 0xe6, 0xff],
    ["selector", 0xa0, 1],
    ["lookup", 0xb1, 0xff],
    ["laterPointer", 0x86, 0xff],
    ["threshold", 0xf0, 1],
    ["fallthrough", 2],
    ["result", 0xa9, 1],
    ["candidate", 0x8d, 0x0c, 6],
    ["stop", 2],
  ],
  "sfc-long-word": [
    ["root", 0xd8],
    ["pointerLow", 0xa9, 0],
    ["seedLow", 0x85, 0x20],
    ["pointerHigh", 0xa9, 0x81],
    ["seedHigh", 0x85, 0x21],
    ["pointerBank", 0xa9, 0x7f],
    ["seedBank", 0x85, 0x22],
    ["update", 0xe6, 0x22],
    ["wideData", 0xc2, 0x20],
    ["lookup", 0xa7, 0x20],
    ["laterPointer", 0x64, 0x22],
    ["threshold", 0x30, 1],
    ["fallthrough", 0xdb],
    ["result", 0xa9, 1, 0],
    ["candidate", 0x8d, 0x0c, 9],
    ["stop", 0xdb],
  ],
  "sfc-index-history": [
    ["root", 0xd8],
    ["pointerLow", 0xa9, 0xff],
    ["seedLow", 0x85, 0x20],
    ["pointerHigh", 0xa9, 0x80],
    ["seedHigh", 0x85, 0x21],
    ["indexLow", 0xa9, 1],
    ["seedIndexLow", 0x8d, 0, 9],
    ["seedIndexHigh", 0x8d, 1, 9],
    ["wideIndex", 0xc2, 0x10],
    ["selector", 0xac, 0, 9],
    ["lookup", 0xb1, 0x20],
    ["laterMode", 0xe2, 0x10],
    ["laterPointer", 0x64, 0x20],
    ["laterIndex", 0x9c, 0, 9],
    ["threshold", 0x30, 1],
    ["fallthrough", 0xdb],
    ["result", 0xa9, 1],
    ["candidate", 0x8d, 0x0c, 9],
    ["stop", 0xdb],
  ],
};
const modes = {
  "nes-pre-index": {
    root: 0x8000,
    pointer_cells: [0x21, 0x22],
    pointer_width_bits: 16,
    data_width_bits: 8,
    index_width_bits: 8,
    index_stage: "pointer-address",
    index_register: "x",
    flag: "n",
    data_addresses: [0x8083],
    data_values: [128],
    later_pointer_cell: 0x21,
    update_cell: null,
  },
  "nes-post-wrap": {
    root: 0x8000,
    pointer_cells: [0xff, 0],
    pointer_width_bits: 16,
    data_width_bits: 8,
    index_width_bits: 8,
    index_stage: "data-address",
    index_register: "y",
    flag: "z",
    data_addresses: [0x8300],
    data_values: [0],
    later_pointer_cell: 0xff,
    update_cell: 0xff,
  },
  "sfc-long-word": {
    root: 0x808000,
    pointer_cells: [0x20, 0x21, 0x22],
    pointer_width_bits: 24,
    data_width_bits: 16,
    index_width_bits: null,
    index_stage: null,
    index_register: null,
    flag: "n",
    data_addresses: [0x808100, 0x808101],
    data_values: [0, 128],
    later_pointer_cell: 0x22,
    update_cell: 0x22,
  },
  "sfc-index-history": {
    root: 0x808000,
    pointer_cells: [0x20, 0x21],
    pointer_width_bits: 16,
    data_width_bits: 8,
    index_width_bits: 16,
    index_stage: "data-address",
    index_register: "y",
    flag: "n",
    data_addresses: [0x008200],
    data_values: [128],
    later_pointer_cell: 0x20,
    update_cell: null,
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
  return { kind, ...mode, addresses, program: Uint8Array.from(bytes) };
}
export function nesGameplayPointerSelectionCartridge(
  kind: "nes-pre-index" | "nes-post-wrap",
) {
  const code = program(kind),
    native = nesGameplayCartridge();
  native.bytes.fill(
    2,
    native.fileOffset(code.root),
    native.fileOffset(code.root + 128),
  );
  native.bytes.set(code.program, native.fileOffset(code.root));
  native.bytes[native.fileOffset(code.data_addresses[0])] = code.data_values[0];
  const request = {
    initial: { mapper: 0 },
    entry: code.root,
    cpu: { sp: 255, x: 0, y: 0, c: false, d: false },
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
export function snesGameplayPointerSelectionCartridge(
  kind: "sfc-long-word" | "sfc-index-history",
) {
  const code = program(kind),
    native = snesGameplayFixtureBytes("threshold");
  native.bytes.fill(0xdb, 512, 768);
  native.bytes.set(code.program, 512);
  native.bytes.set([0, 128], 512 + 0x100);
  native.bytes[512 + 0x200] = 128;
  const request = {
    roots: [
      {
        address: code.root,
        initial_cpu: {
          e: false,
          m: true,
          x: kind === "sfc-long-word" ? null : true,
          c: false,
        },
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
export type GameplayPointerCartridge =
  | ReturnType<typeof nesGameplayPointerSelectionCartridge>
  | ReturnType<typeof snesGameplayPointerSelectionCartridge>;

export function gameplayPointerSelectionGame(
  report: CartridgeGameplayReport,
  fixture: GameplayPointerCartridge,
): GameplayGameInput {
  const point = (key: string) => {
    const found = report.points.find(
      (point) => point.address === fixture.addresses[key],
    );
    if (found === undefined) throw new Error(`Missing pointer point ${key}`);
    return found;
  };
  const rule = report.conditional_rules.find(
    (rule) =>
      rule.branch.id === point("threshold").id && rule.admission === "followed",
  );
  if (rule === undefined)
    throw new Error("Missing original pointer-result branch");
  const controls: GameplayGameInput["controls"] = [],
    variables: GameplayGameInput["variables"] = [];
  if (fixture.kind === "nes-pre-index") {
    const input = report.input_candidates.find(
      (input) => input.point_id === point("indexInput").id,
    );
    if (input === undefined)
      throw new Error("Missing original whole index read");
    controls.push(
      {
        id: "index-input",
        access_ref: input.access_ref,
        mask: null,
        button: "CallerIndexByte",
        description: "Byte address source; influence unverified",
      },
      {
        id: "exact-bit",
        access_ref: input.access_ref,
        mask: 1,
        button: "CallerExactBit",
        description: "Independent proposed bit meaning",
      },
    );
  }
  const variable = (id: string, address: number, key: string, label: string) =>
    variables.push({
      id,
      space: fixture.platform === "nes" ? "nes-ram" : "snes-wram",
      address,
      at_point_ids: [point(key).id],
      label,
      description: "Caller meaning at the original physical event only",
    });
  for (const [position, address] of fixture.pointer_cells.entries())
    variable(
      `pointer-${position}`,
      address,
      "lookup",
      ["CallerPointerLow", "CallerPointerHigh", "CallerPointerBank"][position]!,
    );
  variable(
    "later-pointer",
    fixture.later_pointer_cell,
    "laterPointer",
    "CallerLaterPointer",
  );
  if (fixture.update_cell !== null)
    variable(
      "pointer-update",
      fixture.update_cell,
      "update",
      "CallerPointerUpdate",
    );
  if (fixture.kind === "sfc-index-history") {
    variable("index-low", 0x900, "selector", "CallerIndexLow");
    variable("index-high", 0x901, "selector", "CallerIndexHigh");
    variable("later-index", 0x900, "laterIndex", "CallerLaterIndex");
  }
  return {
    id: fixture.kind,
    title: "Caller proposed pointer-selected rule",
    objective: null,
    entry_point_ids: [point("root").id],
    controls,
    variables,
    outcomes: [
      {
        id: "candidate",
        edge_ref: rule.edge_ref,
        kind: "win",
        description: "Caller proposed pointer result; unverified meaning",
      },
    ],
  };
}
