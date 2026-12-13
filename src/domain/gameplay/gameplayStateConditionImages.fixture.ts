import { createHash } from "node:crypto";
import {
  gameplayStateConditionChangeKinds,
  gameplayStateConditionChangeProgram,
  gameplayStateConditionChangeRequest,
  gameplayStateConditionChangeGame,
  gameplayStateConditionChangesRawFixture,
  type GameplayStateConditionChangeKind,
} from "./gameplayStateConditionChanges.fixture.js";
import type { CartridgeGameplayReport } from "./cartridgeGameplay.js";
import { parseSnesRom } from "../snes.js";
import { mapSnesCpuAddress } from "../snesMapper.js";
import { discoverSnesCode } from "../snesCodeDiscoveryDerivation.js";
import { snesCodeDiscoveryReportSchema } from "../snesCodeDiscovery.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { err, ok } from "../result.js";

export const gameplayStateConditionImageKinds = [
  ...gameplayStateConditionChangeKinds,
  "snes-io-bit-delta",
] as const;
export type GameplayStateConditionImageKind =
  (typeof gameplayStateConditionImageKinds)[number];
const reused = (
  kind: GameplayStateConditionImageKind,
): kind is GameplayStateConditionChangeKind => kind !== "snes-io-bit-delta";

/** Seventeen exact original programs; one authored independent IO-bit delta, all at the original budgets. */
export function gameplayStateConditionImageProgram(
  kind: GameplayStateConditionImageKind,
) {
  if (reused(kind)) return gameplayStateConditionChangeProgram(kind);
  const original = gameplayStateConditionChangeProgram("snes-io-bit-inc"),
    root = original.root,
    program = [
      0xad, 0x18, 0x42, 0x29, 1, 0x8d, 1, 9,
      // The actual target read is independent of the earlier IO read and its temporary RAM supplier.
      0xad,
      0, 9, 0xd8, 0x18, 0x6d, 1, 9, 0x8d, 0, 9, 0xad, 0, 9, 0xc9, 2, 0xf0, 1,
      0xdb, 0xdb,
    ],
    bytes = Buffer.from(original.bytes);
  bytes.set(program, 512);
  return {
    kind,
    platform: "snes" as const,
    root,
    program,
    bytes,
    width_bits: 8 as const,
    addresses: {
      input: root,
      mask: root + 3,
      sourceStore: root + 5,
      read: root + 8,
      decimal: root + 11,
      carry: root + 12,
      operation: root + 13,
      store: root + 16,
      afterRead: root + 19,
      compare: root + 22,
      branch: root + 24,
    },
  };
}

export function gameplayStateConditionImageRequest(
  kind: GameplayStateConditionImageKind,
  path: string,
) {
  return gameplayStateConditionChangeRequest(
    reused(kind) ? kind : "snes-io-bit-inc",
    path,
  );
}

export function gameplayStateConditionImageGame(
  report: CartridgeGameplayReport,
  kind: GameplayStateConditionImageKind,
) {
  return {
    ...gameplayStateConditionChangeGame(
      report,
      reused(kind) ? kind : "snes-io-bit-inc",
    ),
    id: kind,
    title: "Unannotated original old-value condition images",
  };
}

async function mixedRaw() {
  const literal = gameplayStateConditionImageProgram("snes-io-bit-delta"),
    path = "/synthetic/state-condition-snes-io-bit-delta.sfc",
    request = gameplayStateConditionImageRequest("snes-io-bit-delta", path),
    parsed = parseSnesRom(literal.bytes);
  if (
    !parsed.ok ||
    !("roots" in request) ||
    request.max_work_items === undefined
  )
    throw new Error("Expected authored SFC request");
  const roots = request.roots.map((root) => ({
      address: root.address,
      entry_source: "caller" as const,
      context: root.initial_cpu,
      stack_pointer: root.initial_stack_pointer,
      data_bank: root.initial_data_bank,
      direct_page: root.initial_direct_page,
      hdma_events: root.hdma_events,
      interrupt_events: root.interrupt_events,
    })),
    options = { maxWorkItems: request.max_work_items },
    discovery = await discoverSnesCode(
      (address) => {
        const mapped = mapSnesCpuAddress(parsed.value, address);
        return mapped.status === "rom"
          ? ok({
              value: literal.bytes[mapped.file_offset]!,
              file_offset: mapped.file_offset,
            })
          : err("Outside authored state-condition image ROM");
      },
      roots,
      options,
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
          "Authored independent IO-bit delta; not observed gameplay or executable old-value reachability.",
        ],
      },
      discovery: { ...discovery, status: "derived" },
    });
  return { raw, native_request: { roots, options } };
}

export async function gameplayStateConditionImagesRawFixture(
  kind: GameplayStateConditionImageKind,
) {
  const literal = gameplayStateConditionImageProgram(kind),
    actual = reused(kind)
      ? await gameplayStateConditionChangesRawFixture(kind)
      : await mixedRaw();
  return { ...actual, kind, literal, rawSnapshot: JSON.stringify(actual.raw) };
}

export async function gameplayStateConditionImagesFixture(
  kind: GameplayStateConditionImageKind,
) {
  const actual = await gameplayStateConditionImagesRawFixture(kind),
    source =
      actual.literal.platform === "nes"
        ? (
            await import("./nesTraceGameplaySource.js")
          ).adaptNesTraceGameplaySource(
            nesCodeTraceReportSchema.parse(actual.raw),
          )
        : (await import("./snesGameplaySource.js")).adaptSnesGameplaySource(
            snesCodeDiscoveryReportSchema.parse(actual.raw),
          );
  return { ...actual, source };
}
