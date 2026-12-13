import { createHash } from "node:crypto";
import {
  gameplayStateUseClueProgram,
  gameplayStateUseClueRequest,
  gameplayStateUseCluesRawFixture,
  type GameplayStateUseClueKind,
} from "./gameplayStateUseClues.fixture.js";
import {
  gameplayWriteOutputProgram,
  gameplayWriteOutputRequest,
  type GameplayWriteOutputKind,
} from "./gameplayWriteOutput.fixture.js";
import {
  gameplayHardwareUseProgram,
  gameplayHardwareUseRequest,
} from "./gameplayHardwareUses.fixture.js";
import { parseNesHeader } from "../nes.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { parseSnesRom } from "../snes.js";
import { mapSnesCpuAddress } from "../snesMapper.js";
import { discoverSnesCode } from "../snesCodeDiscoveryDerivation.js";
import { snesCodeDiscoveryReportSchema } from "../snesCodeDiscovery.js";
import { err, ok } from "../result.js";
import type { CartridgeGameplayReport } from "./cartridgeGameplay.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";

const useKinds = [
  "nes-oam-input",
  "nes-oam-overwrite",
  "nes-oam-unverified",
  "snes-dma-word",
  "snes-dma-same-value",
  "sfc-game-mode",
] as const satisfies readonly GameplayStateUseClueKind[];
const dataKinds = [
  "sfc-chain",
  "sfc-chain-and0",
  "sfc-overwrite",
  "sfc-unknown-both",
  "sfc-word-xba",
  "sfc-partial-word",
] as const satisfies readonly GameplayWriteOutputKind[];
export const gameplayInputStateUseKinds = [
  ...useKinds,
  ...dataKinds,
  "nes-oam-ignored-attributes",
  "nes-bit-input-set-test",
] as const;
export type GameplayInputStateUseKind =
  (typeof gameplayInputStateUseKinds)[number];
type NewKind = "nes-oam-ignored-attributes" | "nes-bit-input-set-test";
function oldUse(
  kind: GameplayInputStateUseKind,
): kind is (typeof useKinds)[number] {
  return useKinds.some((original) => original === kind);
}
function authored(kind: GameplayInputStateUseKind): kind is NewKind {
  return (
    kind === "nes-oam-ignored-attributes" || kind === "nes-bit-input-set-test"
  );
}

function newProgram(kind: NewKind) {
  const original = gameplayHardwareUseProgram("nes-oam-input"),
    program =
      kind === "nes-bit-input-set-test"
        ? // The first RAM read independently preserves target-before; it is not the input's value supplier.
          [
            0xa5, 0x10, 0xad, 0x16, 0x40, 0x09, 0x80, 0x85, 0x10, 0xa9, 0x80,
            0x24, 0x10, 0xf0, 1, 2, 2,
          ]
        : [
            ...original.program.slice(
              0,
              original.addresses["input-store"]! - original.root,
            ),
            0x0a,
            0x0a,
            0x8d,
            1,
            2,
            ...original.program.slice(
              original.addresses["input-store"]! - original.root + 3,
            ),
          ],
    addresses: Record<string, number> =
      kind === "nes-bit-input-set-test"
        ? {
            targetRead: original.root,
            input: original.root + 2,
            operation: original.root + 5,
            output: original.root + 7,
            literal: original.root + 9,
            compare: original.root + 11,
            branch: original.root + 13,
          }
        : Object.fromEntries(
            Object.entries(original.addresses).map(([key, address]) => [
              key,
              address + (address >= original.addresses["input-store"]! ? 2 : 0),
            ]),
          ),
    bytes = Buffer.from(original.bytes);
  bytes.set(program, original.programOffset);
  if (kind === "nes-oam-ignored-attributes")
    addresses.output = addresses["input-store"]!;
  return { ...original, kind, program, bytes, addresses };
}

/** Twelve unchanged native profiles and two explicitly authored consumer-projection examples. */
export function gameplayInputStateUseProgram(kind: GameplayInputStateUseKind) {
  if (oldUse(kind)) return { ...gameplayStateUseClueProgram(kind), kind };
  return authored(kind) ? newProgram(kind) : gameplayWriteOutputProgram(kind);
}
export function gameplayInputStateUseRequest(
  kind: GameplayInputStateUseKind,
  path: string,
) {
  if (oldUse(kind)) return gameplayStateUseClueRequest(kind, path);
  return authored(kind)
    ? gameplayHardwareUseRequest("nes-oam-input", path)
    : gameplayWriteOutputRequest(kind, path);
}
export function gameplayInputStateUseGame(
  report: CartridgeGameplayReport,
  kind: GameplayInputStateUseKind,
): GameplayGameInput {
  return {
    id: kind,
    title: "Unannotated original input-to-use model",
    objective: null,
    entry_point_ids: report.entry_points.flatMap((entry) =>
      entry.point_id === null ? [] : [entry.point_id],
    ),
    controls: [],
    variables: [],
    outcomes: [],
  };
}

async function nesRaw(kind: NewKind) {
  const literal = newProgram(kind),
    parsed = parseNesHeader(literal.bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const path = `/synthetic/input-state-use-${kind}.nes`,
    native_request = gameplayInputStateUseRequest(kind, path),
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
      limitations: [
        "Authored input consumer-projection model; not observed gameplay.",
      ],
    });
  return {
    platform: "nes" as const,
    literal,
    native_request,
    raw,
    rawSnapshot: JSON.stringify(raw),
  };
}
async function snesRaw(kind: (typeof dataKinds)[number]) {
  const literal = gameplayWriteOutputProgram(kind),
    parsed = parseSnesRom(literal.bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const path = `/synthetic/input-state-use-${kind}.sfc`,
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
          : err("Outside the authored input-to-use ROM");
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
          "Existing authored input source program; not observed gameplay.",
        ],
      },
      discovery: { ...discovery, status: "derived" },
    });
  return {
    platform: "snes" as const,
    literal,
    native_request,
    raw,
    rawSnapshot: JSON.stringify(raw),
  };
}
export async function gameplayInputStateUsesRawFixture(
  kind: GameplayInputStateUseKind,
) {
  const original = oldUse(kind)
    ? await gameplayStateUseCluesRawFixture(kind)
    : authored(kind)
      ? await nesRaw(kind)
      : await snesRaw(kind);
  return { ...original, kind };
}
export async function gameplayInputStateUsesFixture(
  kind: GameplayInputStateUseKind,
) {
  const original = await gameplayInputStateUsesRawFixture(kind);
  if (original.platform === "nes") {
    const { adaptNesTraceGameplaySource } =
      await import("./nesTraceGameplaySource.js");
    return { ...original, source: adaptNesTraceGameplaySource(original.raw) };
  }
  const { adaptSnesGameplaySource } = await import("./snesGameplaySource.js");
  return { ...original, source: adaptSnesGameplaySource(original.raw) };
}
