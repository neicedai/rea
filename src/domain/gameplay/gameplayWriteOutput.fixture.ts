import { createHash } from "node:crypto";
import { nesPpuFixture } from "../nesPpu.fixture.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { snesCartridgeFixture } from "../snes.fixture.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import type { CartridgeGameplayReport } from "./cartridgeGameplay.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";

export const gameplayWriteOutputKinds = [
  "fc-copy",
  "fc-known-copy",
  "fc-partial-carry",
  "fc-unknown-rmw",
  "sfc-chain",
  "sfc-chain-and0",
  "sfc-overwrite",
  "sfc-opposed-bits",
  "sfc-partial-carry",
  "sfc-word",
  "sfc-word-xba",
  "sfc-word-rmw",
  "sfc-decimal",
  "sfc-unknown-carry",
  "sfc-unknown-decimal",
  "sfc-unknown-both",
  "sfc-partial-word",
] as const;
export type GameplayWriteOutputKind = (typeof gameplayWriteOutputKinds)[number];
type Step = readonly [string, ...number[]];
type Ram = (
  label: string,
  short: number,
  long: number,
  offset?: number,
) => Step;

function simpleProgram(
  kind: GameplayWriteOutputKind,
  input: Step,
  ram: Ram,
): readonly Step[] | null {
  if (kind === "fc-copy" || kind === "fc-known-copy")
    return [input, ["mask", 0x29, 1], ram("output", 0x85, 0x8d)];
  if (kind === "sfc-opposed-bits")
    return [
      input,
      ["mask", 0x29, 1],
      ram("seed", 0x85, 0x8d),
      ["shift", 0x0a],
      ["invert", 0x49, 2],
      ram("combine", 0x05, 0x0d),
      ram("output", 0x85, 0x8d, 1),
    ];
  if (kind === "sfc-partial-carry" || kind === "fc-partial-carry")
    return [
      input,
      ["mask", 0x29, 2],
      ["rotate", 0x6a],
      ram("output", 0x85, 0x8d),
    ];
  if (kind === "sfc-word-rmw")
    return [
      ["decimal", 0xd8],
      ["wide", 0xc2, 0x20],
      input,
      ram("seed", 0x85, 0x8d),
      ram("output", 0xe6, 0xee),
    ];
  if (kind === "sfc-partial-word")
    return [input, ["wide", 0xc2, 0x20], ram("output", 0x85, 0x8d)];
  return null;
}
function arithmeticProgram(
  kind: GameplayWriteOutputKind,
  input: Step,
  ram: Ram,
): readonly Step[] | null {
  if (kind === "sfc-word" || kind === "sfc-word-xba") {
    const steps: Step[] = [
      ["decimal", 0xd8],
      ["wide", 0xc2, 0x20],
      input,
      ["carry", 0x18],
      ["add", 0x69, 1, 0],
    ];
    if (kind === "sfc-word-xba") steps.push(["swap", 0xeb]);
    steps.push(ram("output", 0x85, 0x8d));
    return steps;
  }
  if (
    kind !== "sfc-decimal" &&
    kind !== "sfc-unknown-carry" &&
    kind !== "sfc-unknown-decimal" &&
    kind !== "sfc-unknown-both"
  )
    return null;
  const steps: Step[] = [];
  if (kind === "sfc-decimal") steps.push(["decimal", 0xf8]);
  else if (kind === "sfc-unknown-carry") steps.push(["decimal", 0xd8]);
  steps.push(input);
  if (kind !== "sfc-unknown-carry" && kind !== "sfc-unknown-both")
    steps.push(["carry", 0x18]);
  steps.push(["add", 0x69, 1], ram("output", 0x85, 0x8d));
  if (kind === "sfc-unknown-both")
    steps.push(
      ram("reload", 0xa5, 0xad),
      ["compare", 0xc9, 2],
      ["branch", 0xf0, 1],
      ["fallthrough", 0xdb],
    );
  return steps;
}
function chainProgram(
  kind: GameplayWriteOutputKind,
  nes: boolean,
  input: Step,
  ram: Ram,
): readonly Step[] {
  const steps: Step[] = [["decimal", 0xd8], input, ram("seed", 0x85, 0x8d)];
  if (kind === "sfc-overwrite") steps.push(["overwrite", 0x9c, 0, 9]);
  steps.push(
    ram("firstUpdate", 0xe6, 0xee),
    ram("firstRead", 0xa5, 0xad),
    ram("copy", 0x85, 0x8d, 1),
    ram("output", 0xe6, 0xee, 1),
    ram("finalRead", 0xa5, 0xad, 1),
  );
  if (kind === "sfc-chain-and0") steps.push(["mask", 0x29, 0]);
  steps.push(
    ["compare", 0xc9, kind === "sfc-chain-and0" ? 0 : 2],
    ["branch", 0xf0, 1],
    ["fallthrough", nes ? 2 : 0xdb],
  );
  return steps;
}

/** Authored ROM and public request selection; no CPU, supplier or formula is simulated. */
export function gameplayWriteOutputProgram(kind: GameplayWriteOutputKind) {
  const nes = kind.startsWith("fc-"),
    root = nes ? 0xc100 : 0x808000,
    program: number[] = [],
    addresses: Record<string, number> = { root },
    emit = ([label, ...bytes]: Step) => {
      addresses[label] = root + program.length;
      program.push(...bytes);
    },
    ram = (label: string, short: number, long: number, offset = 0): Step => [
      label,
      ...(nes ? [short, 0x10 + offset] : [long, offset, 9]),
    ],
    input: Step = ["input", 0xad, nes ? 0x16 : 0x18, nes ? 0x40 : 0x42];
  const steps =
    simpleProgram(kind, input, ram) ??
    arithmeticProgram(kind, input, ram) ??
    chainProgram(kind, nes, input, ram);
  for (const step of steps) emit(step);
  emit(["stop", nes ? 2 : 0xdb]);
  const rom = nes ? nesPpuFixture(program) : null,
    bytes = rom?.bytes ?? snesCartridgeFixture({ copierHeader: true });
  if (rom === null) bytes.set(program, 512);
  return {
    kind,
    platform: nes ? ("nes" as const) : ("snes" as const),
    root,
    program,
    addresses,
    bytes,
  };
}

export function gameplayWriteOutputRequest(
  kind: GameplayWriteOutputKind,
  path: string,
) {
  const literal = gameplayWriteOutputProgram(kind);
  return literal.platform === "nes"
    ? {
        path,
        initial: { mapper: 0 },
        cpu: {
          sp: 255,
          c: kind === "fc-partial-carry" ? null : false,
          d: false,
        },
        max_instructions: 64,
        initial_controllers: {
          model: "standard-controllers",
          strobe: true,
          buttons: [kind === "fc-known-copy" ? 1 : null, null],
          dma_reads: "absent",
          oam_dma_pending: { status: "none" },
        },
        ...(literal.addresses.branch === undefined
          ? {}
          : {
              branch_choices: [
                { address: literal.addresses.branch, taken: true },
              ],
            }),
      }
    : {
        path,
        roots: [
          {
            address: literal.root,
            initial_cpu: { e: false, m: true, x: true, c: null },
            initial_stack_pointer: 0x1ff0,
            initial_data_bank: 0,
            initial_direct_page: 0,
            interrupt_events: [],
            hdma_events: [],
          },
        ],
        max_work_items: 128,
      };
}

export function gameplayWriteOutputGame(
  report: CartridgeGameplayReport,
  literal: ReturnType<typeof gameplayWriteOutputProgram>,
): GameplayGameInput {
  const input = report.input_candidates.find(
    (input) =>
      input.cpu_address === (literal.platform === "nes" ? 0x4016 : 0x4218),
  );
  if (input === undefined)
    throw new Error("Missing original write-output input");
  const rule = report.conditional_rules.find(
    (rule) =>
      rule.branch.address === literal.addresses.branch &&
      rule.admission === "followed",
  );
  return {
    id: literal.kind,
    title: "Caller output hypothesis",
    objective: null,
    entry_point_ids: report.entry_points.flatMap((entry) =>
      entry.point_id === null ? [] : [entry.point_id],
    ),
    controls: [
      {
        id: "input",
        access_ref: input.access_ref,
        mask: null,
        button: "CallerInput",
        description: "Meaning remains unverified",
      },
    ],
    variables: [],
    outcomes:
      rule === undefined
        ? []
        : [
            {
              id: "candidate",
              edge_ref: rule.edge_ref,
              kind: "win",
              description: "Caller candidate; unverified meaning",
            },
          ],
  };
}

export async function gameplayWriteOutputFixture(
  kind: GameplayWriteOutputKind = "sfc-chain-and0",
) {
  const literal = gameplayWriteOutputProgram(kind),
    path = `/synthetic/write-output-${kind}.${literal.platform === "nes" ? "nes" : "sfc"}`,
    native_request = gameplayWriteOutputRequest(kind, path);
  if (literal.platform === "snes") {
    const sample = await snesStateChangeFixture(literal.program, {
      bytes: literal.bytes,
    });
    return {
      ...sample,
      literal,
      native_request,
      rawSnapshot: JSON.stringify(sample.raw),
      sourceSnapshot: JSON.stringify(sample.source),
    };
  }
  const rom = nesPpuFixture(literal.program),
    derived = await deriveNesFixtureTrace(
      rom.bytes,
      rom.bytes.subarray(rom.prgOffset, rom.chrOffset),
      native_request,
    ),
    raw = nesCodeTraceReportSchema.parse({
      artifact: {
        path,
        bytes: rom.bytes.length,
        sha256: createHash("sha256").update(rom.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: ["Authored output-formula fixture; not observed play."],
    }),
    source = adaptNesTraceGameplaySource(raw);
  return {
    raw,
    source,
    literal,
    native_request,
    rawSnapshot: JSON.stringify(raw),
    sourceSnapshot: JSON.stringify(source),
  };
}
