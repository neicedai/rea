import { createHash } from "node:crypto";
import {
  gameplayHardwareUseProgram,
  gameplayHardwareUseRequest,
  gameplayHardwareUsesRawFixture,
  type GameplayHardwareUseKind,
} from "./gameplayHardwareUses.fixture.js";
import {
  gameplayStateBehaviorProgram,
  gameplayStateBehaviorRequest,
  gameplayStateBehaviorsRawFixture,
  type GameplayStateBehaviorKind,
} from "./gameplayStateBehaviors.fixture.js";
import { snesGameplayEffectControlCartridge } from "../../../tests/fixtures/cartridgeGameplayEffectControlCartridges.js";
import { parseSnesRom } from "../snes.js";
import { parseNesHeader } from "../nes.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { mapSnesCpuAddress } from "../snesMapper.js";
import { discoverSnesCode } from "../snesCodeDiscoveryDerivation.js";
import { snesCodeDiscoveryReportSchema } from "../snesCodeDiscovery.js";
import { err, ok } from "../result.js";
import type { CartridgeGameplayReport } from "./cartridgeGameplay.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";

const hardwareKinds = [
  "nes-oam-input",
  "nes-oam-partial-start",
  "nes-oam-unverified",
  "nes-oam-overwrite",
  "snes-dma-same-value",
  "snes-dma-word",
] as const satisfies readonly GameplayHardwareUseKind[];
const stateKinds = [
  "nes-unknown-adc",
  "nes-known-adc-reload",
  "nes-copy-other",
  "snes-unknown-adc16",
  "snes-known-adc16-reload",
  "snes-partial-word",
  "snes-xba-crossslots",
  "snes-call-cut",
  "snes-read-then-stz",
] as const satisfies readonly GameplayStateBehaviorKind[];
export const gameplayStateUseClueKinds = [
  ...hardwareKinds,
  ...stateKinds,
  "sfc-game-mode",
  "sfc-dynamic-rhs",
  "nes-bit-set-test",
] as const;
export type GameplayStateUseClueKind =
  (typeof gameplayStateUseClueKinds)[number];
function hardware(
  kind: GameplayStateUseClueKind,
): kind is (typeof hardwareKinds)[number] {
  return hardwareKinds.some((original) => original === kind);
}

/** Retains the existing profiles; only the dedicated bit-test program is new. */
export function gameplayStateUseClueProgram(kind: GameplayStateUseClueKind) {
  if (hardware(kind)) return gameplayHardwareUseProgram(kind);
  if (kind === "sfc-game-mode")
    return { ...snesGameplayEffectControlCartridge(kind), kind };
  if (kind === "sfc-dynamic-rhs") {
    const original = snesGameplayEffectControlCartridge("sfc-game-mode"),
      program = [
        0xa9, 1, 0x8d, 0, 9, 0xa9, 2, 0x8d, 1, 9, 0xee, 0, 9, 0xee, 1, 9, 0xad,
        0, 9, 0xcd, 1, 9, 0x90, 1, 0xdb, 0xdb,
      ],
      bytes = Buffer.from(original.bytes),
      addresses: Record<string, number> = {
        store: original.root + 10,
        secondStore: original.root + 13,
        read: original.root + 16,
        compare: original.root + 19,
        branch: original.root + 22,
      };
    bytes.fill(0xdb, 512, 768);
    bytes.set(program, 512);
    return { ...original, kind, program, bytes, addresses };
  }
  if (kind === "nes-bit-set-test") {
    const original = gameplayStateBehaviorProgram("nes-unknown-adc"),
      program = [
        0xa5, 0x10, 0x09, 0x80, 0x85, 0x10, 0xa9, 0x80, 0x24, 0x10, 0xf0, 1, 2,
        2,
      ],
      bytes = Buffer.from(original.bytes),
      addresses: Record<string, number> = {
        read: original.root,
        operation: original.root + 2,
        store: original.root + 4,
        literal: original.root + 6,
        compare: original.root + 8,
        branch: original.root + 10,
      };
    bytes.set(program, original.programOffset);
    return {
      ...original,
      kind,
      bytes,
      program,
      addresses,
    };
  }
  return gameplayStateBehaviorProgram(kind);
}

/** Preserve the original 64-instruction or 128-work-item native request. */
export function gameplayStateUseClueRequest(
  kind: GameplayStateUseClueKind,
  path: string,
) {
  if (hardware(kind)) return gameplayHardwareUseRequest(kind, path);
  if (kind === "nes-bit-set-test")
    return gameplayStateBehaviorRequest("nes-unknown-adc", path);
  if (kind !== "sfc-game-mode" && kind !== "sfc-dynamic-rhs")
    return gameplayStateBehaviorRequest(kind, path);
  const literal = gameplayStateUseClueProgram(kind);
  return {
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

async function bitRaw() {
  const literal = gameplayStateUseClueProgram("nes-bit-set-test"),
    parsed = parseNesHeader(literal.bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const path = "/synthetic/state-use-bit-set-test.nes",
    native_request = gameplayStateUseClueRequest("nes-bit-set-test", path),
    derived = await deriveNesFixtureTrace(
      literal.bytes,
      literal.bytes.subarray(
        parsed.value.prgRom.offset,
        parsed.value.prgRom.offset + parsed.value.prgRom.size,
      ),
      native_request,
    ),
    raw = nesCodeTraceReportSchema.parse({
      artifact: {
        path,
        bytes: literal.bytes.length,
        sha256: createHash("sha256").update(literal.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: ["Authored bit-update use; not observed gameplay."],
    });
  return {
    platform: "nes" as const,
    raw,
    rawSnapshot: JSON.stringify(raw),
    native_request,
    public_request: native_request,
  };
}

export function gameplayStateUseClueGame(
  report: CartridgeGameplayReport,
  kind: GameplayStateUseClueKind,
): GameplayGameInput {
  return {
    id: kind,
    title: "Unannotated original state uses",
    objective: null,
    entry_point_ids: report.entry_points.flatMap((entry) =>
      entry.point_id === null ? [] : [entry.point_id],
    ),
    controls: [],
    variables: [],
    outcomes: [],
  };
}

async function modeRaw(kind: "sfc-game-mode" | "sfc-dynamic-rhs") {
  const literal = gameplayStateUseClueProgram(kind),
    parsed = parseSnesRom(literal.bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const path = "/synthetic/sfc-state-changes.smc",
    public_request = gameplayStateUseClueRequest(kind, path),
    native_request = {
      roots: [
        {
          address: literal.root,
          entry_source: "caller" as const,
          context: { e: false, m: true, x: true, c: null },
          stack_pointer: 0x1ff0,
          data_bank: 0,
          direct_page: 0,
          interrupt_events: [],
          hdma_events: [],
        },
      ],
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
          : err("Outside the literal state-change fixture ROM");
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
        limitations: ["Literal discovered source, not observed play."],
      },
      discovery: { ...discovery, status: "derived" },
    });
  return {
    platform: "snes" as const,
    raw,
    rawSnapshot: JSON.stringify(raw),
    native_request,
    public_request,
  };
}

/** This factory does not evaluate a gameplay adapter or a test runner. */
export async function gameplayStateUseCluesRawFixture(
  kind: GameplayStateUseClueKind,
) {
  const literal = gameplayStateUseClueProgram(kind),
    original = hardware(kind)
      ? await gameplayHardwareUsesRawFixture(kind)
      : kind === "sfc-game-mode" || kind === "sfc-dynamic-rhs"
        ? await modeRaw(kind)
        : kind === "nes-bit-set-test"
          ? await bitRaw()
          : await gameplayStateBehaviorsRawFixture(kind);
  return { ...original, kind, literal };
}

export async function gameplayStateUseCluesFixture(
  kind: GameplayStateUseClueKind,
) {
  const original = await gameplayStateUseCluesRawFixture(kind);
  if (original.platform === "nes") {
    const { adaptNesTraceGameplaySource } =
      await import("./nesTraceGameplaySource.js");
    return { ...original, source: adaptNesTraceGameplaySource(original.raw) };
  }
  const { adaptSnesGameplaySource } = await import("./snesGameplaySource.js");
  return { ...original, source: adaptSnesGameplaySource(original.raw) };
}
