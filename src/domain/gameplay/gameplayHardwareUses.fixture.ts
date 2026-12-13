import { createHash } from "node:crypto";
import { nesPpuFixture, nesPpuFixtureState } from "../nesPpu.fixture.js";
import { parseNesHeader } from "../nes.js";
import { deriveNesCode } from "../nesCodeDerivation.js";
import {
  nesCodeTraceReportSchema,
  nesCodeTraceSchema,
  traceNesCodeInputSchema,
} from "../nesCodeTrace.js";
import { snesCartridgeFixture } from "../snes.fixture.js";
import { parseSnesRom } from "../snes.js";
import { mapSnesCpuAddress } from "../snesMapper.js";
import {
  discoverSnesCode,
  type SnesDiscoveryRoot,
} from "../snesCodeDiscoveryDerivation.js";
import { snesCodeDiscoveryReportSchema } from "../snesCodeDiscovery.js";
import { err, ok } from "../result.js";
import type { CartridgeGameplayReport } from "./cartridgeGameplay.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";

export const gameplayHardwareUseKinds = [
  "nes-oam",
  "nes-oam-timed",
  "nes-oam-partial-start",
  "nes-oam-unverified",
  "nes-oam-overwrite",
  "nes-oam-frontier",
  "nes-oam-input",
  "snes-dma",
  "snes-dma-same-value",
  "snes-direct-read",
  "snes-dma-reverse",
  "snes-dma-word",
] as const;
export type GameplayHardwareUseKind = (typeof gameplayHardwareUseKinds)[number];
type Emit = (name: string, ...bytes: number[]) => void;

function nesProgram(kind: GameplayHardwareUseKind, emit: Emit) {
  for (const [name, address, value] of [
    ["tile", 0x200, 0x2a],
    ["attributes", 0x201, 0xff],
    ["x", 0x202, 0x20],
    ["y", 0x203, 0x30],
  ] as const) {
    emit(`${name}-value`, 0xa9, value);
    emit(name, 0x8d, address & 255, address >>> 8);
  }
  if (kind === "nes-oam-overwrite") {
    emit("replacement-value", 0xa9, 0x20);
    emit("replacement", 0x8d, 2, 2);
  }
  if (kind === "nes-oam-input") {
    emit("input", 0xad, 0x16, 0x40);
    emit("input-mask", 0x29, 1);
    emit("input-store", 0x8d, 2, 2);
  }
  emit("page", 0xa9, 2);
  emit("trigger", 0x8d, 0x14, 0x40);
  if (kind !== "nes-oam-timed") emit("consumer", 0xea);
  emit("stop", 2);
}

function snesProgram(kind: GameplayHardwareUseKind, emit: Emit) {
  const word = kind === "snes-dma-word";
  emit("decimal", 0xd8);
  if (word) emit("wide", 0xc2, 0x20);
  emit("value", 0xa9, ...(word ? [0x34, 0x12] : [0x33]));
  emit("seed", 0x8d, 0, 9);
  if (word) emit("narrow", 0xe2, 0x20);
  if (kind === "snes-dma-same-value") {
    emit("replacement-value", 0xa9, 0x33);
    emit("replacement", 0x8d, 0, 9);
  }
  if (kind === "snes-direct-read") {
    emit("direct-read", 0xad, 0, 9);
    emit("direct-output", 0x8d, 0x18, 0x21);
  } else {
    const control = kind === "snes-dma-reverse" ? 0x80 : word ? 1 : 0;
    for (const [offset, value] of [
      control,
      0x18,
      0,
      9,
      0x7e,
      word ? 2 : 1,
      0,
    ].entries()) {
      emit(`channel-${offset}-value`, 0xa9, value);
      emit(`channel-${offset}`, 0x8f, offset, 0x43, 0);
    }
    emit("enable-value", 0xa9, 1);
    emit("enable", 0x8f, 0x0b, 0x42, 0);
    emit("consumer", 0xea);
  }
  emit("stop", 0xdb);
}

/** Tiny explicit CPU writes leave the rest of the real 256-byte NES DMA page unknown. */
export function gameplayHardwareUseProgram(kind: GameplayHardwareUseKind) {
  const nes = kind.startsWith("nes-"),
    rom = nes ? nesPpuFixture([]) : null,
    root = rom?.entry ?? 0x808000,
    bytes = rom?.bytes ?? snesCartridgeFixture({ copierHeader: true }),
    programOffset = rom?.programOffset ?? 512,
    addresses: Record<string, number> = { root },
    program: number[] = [],
    emit: Emit = (name, ...instruction) => {
      addresses[name] = root + program.length;
      program.push(...instruction);
    };
  if (nes) nesProgram(kind, emit);
  else snesProgram(kind, emit);
  bytes.set(program, programOffset);
  return {
    kind,
    platform: nes ? ("nes" as const) : ("snes" as const),
    root,
    bytes,
    program,
    programOffset,
    addresses,
    oam_start: kind === "nes-oam-partial-start" ? { mask: 3, value: 1 } : 253,
  };
}

function snesRoot(root: number): SnesDiscoveryRoot {
  return {
    address: root,
    entry_source: "caller",
    context: { e: false, m: true, x: true, c: false },
    stack_pointer: 0x1ff0,
    data_bank: 0,
    direct_page: 0,
    decimal_mode: false,
    hdma_enable: 0,
    interrupt_events: [],
    hdma_events: [],
  };
}

/** Original public request, including the explicit device qualifications, without running native code. */
export function gameplayHardwareUseRequest(
  kind: GameplayHardwareUseKind,
  path: string,
) {
  const literal = gameplayHardwareUseProgram(kind);
  if (literal.platform === "nes")
    return {
      path,
      initial: { mapper: 0 },
      cpu: { sp: 255, c: false, d: false },
      max_instructions: 64,
      ...(kind === "nes-oam-input"
        ? {
            initial_controllers: {
              model: "standard-controllers",
              strobe: true,
              buttons: [1, null],
              dma_reads: "absent",
              oam_dma_pending: { status: "none" },
            },
          }
        : {}),
      initial_ppu: nesPpuFixtureState({
        oam: {
          model: "oam-memory",
          address: literal.oam_start,
          retention: kind === "nes-oam-unverified" ? "unobserved" : "stable",
          reads: "supported",
          address_writes: "uncorrupted",
          dma_pending: { status: "none" },
        },
      }),
      ...(kind === "nes-oam-timed"
        ? {
            initial_cpu_bus: {
              model: "nmos-6502-bus",
              dma_reads: "absent",
              next_cycle_index: 0,
            },
            initial_cpu_dma: {
              model: "oam-cpu-dma",
              region: "ntsc",
              cpu_phase: "get",
            },
          }
        : {}),
      ...(kind === "nes-oam-frontier" ? { max_oam_dma_source_bytes: 0 } : {}),
    };
  const selected = snesRoot(literal.root);
  return {
    path,
    roots: [
      {
        address: selected.address,
        initial_cpu: selected.context,
        initial_stack_pointer: selected.stack_pointer,
        initial_data_bank: selected.data_bank,
        initial_direct_page: selected.direct_page,
        initial_decimal_mode: selected.decimal_mode,
        initial_hdma_enable: selected.hdma_enable,
        interrupt_events: selected.interrupt_events,
        hdma_events: selected.hdma_events,
      },
    ],
    max_work_items: 128,
  };
}

async function nesRaw(literal: ReturnType<typeof gameplayHardwareUseProgram>) {
  const parsed = parseNesHeader(literal.bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const path = `/synthetic/hardware-${literal.kind}.nes`,
    rom = nesPpuFixture(literal.program),
    public_request = gameplayHardwareUseRequest(literal.kind, path),
    native_request = traceNesCodeInputSchema.parse(public_request),
    trace = nesCodeTraceSchema.parse(
      await deriveNesCode(
        parsed.value,
        literal.bytes.subarray(rom.prgOffset, rom.chrOffset),
        native_request,
      ),
    ),
    raw = nesCodeTraceReportSchema.parse({
      artifact: {
        path,
        bytes: literal.bytes.length,
        sha256: createHash("sha256").update(literal.bytes).digest("hex"),
      },
      header: parsed.value,
      code_trace: trace,
      limitations: ["Authored DMA consumption sample, not observed gameplay."],
    });
  return {
    ...literal,
    platform: "nes" as const,
    native_request,
    public_request,
    raw,
    rawSnapshot: JSON.stringify(raw),
  };
}

async function snesRaw(literal: ReturnType<typeof gameplayHardwareUseProgram>) {
  const parsed = parseSnesRom(literal.bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const path = `/synthetic/hardware-${literal.kind}.sfc`,
    native_request = {
      roots: [snesRoot(literal.root)],
      options: { maxWorkItems: 128 },
    },
    discovery = await discoverSnesCode(
      (address) => {
        const mapped = mapSnesCpuAddress(parsed.value, address);
        return mapped.status === "rom"
          ? ok({
              value: literal.bytes[mapped.file_offset]!,
              file_offset: mapped.file_offset,
            })
          : err("Outside the DMA consumption fixture ROM");
      },
      native_request.roots,
      native_request.options,
    ),
    raw = snesCodeDiscoveryReportSchema.parse({
      cartridge: {
        artifact: {
          path,
          bytes: literal.bytes.length,
          sha256: createHash("sha256").update(literal.bytes).digest("hex"),
        },
        header: parsed.value,
        address_lookup: null,
        offset_lookup: null,
        limitations: [
          "Authored DMA consumption sample, not observed gameplay.",
        ],
      },
      discovery: { ...discovery, status: "derived" },
    });
  return {
    ...literal,
    platform: "snes" as const,
    native_request,
    public_request: gameplayHardwareUseRequest(literal.kind, path),
    raw,
    rawSnapshot: JSON.stringify(raw),
  };
}

/** The raw factories never import the gameplay adapters, so old-runtime baselines stay independent. */
export async function gameplayHardwareUsesRawFixture(
  kind: GameplayHardwareUseKind,
) {
  const literal = gameplayHardwareUseProgram(kind);
  return literal.platform === "nes" ? nesRaw(literal) : snesRaw(literal);
}

export async function gameplayHardwareUsesFixture(
  kind: GameplayHardwareUseKind,
) {
  const raw = await gameplayHardwareUsesRawFixture(kind);
  if (raw.platform === "nes") {
    const { adaptNesTraceGameplaySource } =
      await import("./nesTraceGameplaySource.js");
    return { ...raw, source: adaptNesTraceGameplaySource(raw.raw) };
  }
  const { adaptSnesGameplaySource } = await import("./snesGameplaySource.js");
  return { ...raw, source: adaptSnesGameplaySource(raw.raw) };
}

export function gameplayHardwareUseGame(
  report: CartridgeGameplayReport,
  kind: GameplayHardwareUseKind,
): GameplayGameInput {
  return {
    id: kind,
    title: "Caller buffer-use hypothesis",
    objective: null,
    entry_point_ids: report.entry_points.flatMap((entry) =>
      entry.point_id === null ? [] : [entry.point_id],
    ),
    controls: [],
    variables: report.state_changes.flatMap((effect, position) =>
      effect.writes.flatMap((write) =>
        write.address === null ||
        (write.space !== "nes-ram" && write.space !== "snes-wram")
          ? []
          : [
              {
                id: `source-${position}-${write.source_ref}`,
                space: write.space,
                address: write.address,
                at_point_ids: [write.point_id],
                label: "Caller source buffer",
                description:
                  "Only this original write is labelled; gameplay meaning unverified",
              },
            ],
      ),
    ),
    outcomes: [],
  };
}
