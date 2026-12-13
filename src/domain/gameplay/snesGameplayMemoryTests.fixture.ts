import { createHash } from "node:crypto";
import { parseSnesRom } from "../snes.js";
import { mapSnesCpuAddress } from "../snesMapper.js";
import {
  discoverSnesCode,
  type SnesDiscoveryRoot,
} from "../snesCodeDiscoveryDerivation.js";
import { snesCodeDiscoveryReportSchema } from "../snesCodeDiscovery.js";
import { err, ok } from "../result.js";
import { snesGameplayFixtureBytes } from "./snesGameplay.fixture.js";

export const snesGameplayMemoryTestKinds = [
  "tsb",
  "trb",
  "zero-tsb",
  "zero-trb",
  "full-tsb",
  "full-trb",
  "word-tsb",
  "word-trb",
  "byte-xba",
  "port",
  "unknown-old",
  "same-address",
  "partial-high",
  "and-zero",
  "known",
  "replace-z",
  "preserve-z",
  "replace-a",
  "nop",
  "call",
  "branch",
  "phase",
  "rom",
  "unknown-width",
  "unknown-carry",
  "cancel-carry",
  "io-operand",
] as const;
export type SnesGameplayMemoryTestKind =
  (typeof snesGameplayMemoryTestKinds)[number];

type Emit = (...bytes: number[]) => number;
function phasePrelude(
  kind: SnesGameplayMemoryTestKind,
  emit: Emit,
  bytes: Uint8Array,
) {
  if (kind !== "phase") return;
  for (const [address, value] of [
    [0x420c, 0],
    [0x2181, 4],
    [0x2182, 9],
    [0x2183, 0],
    [0x4300, 0],
    [0x4301, 0x80],
    [0x4302, 0],
    [0x4303, 0x92],
    [0x4304, 0x80],
    [0x4305, 1],
    [0x4306, 0],
  ] as const)
    emit(0xa9, value, 0x8d, address & 255, address >>> 8);
  emit(0xa2, 1);
  bytes[512 + 0x1200] = 7;
}
function initialMemory(
  kind: SnesGameplayMemoryTestKind,
  emit: Emit,
  wide: boolean,
) {
  let seed: number | null = null;
  if (["tsb", "trb"].includes(kind)) {
    emit(0xa9, 0x10);
    seed = emit(0x8d, 0, 9);
  } else if (kind.startsWith("zero-") || kind === "port")
    seed = emit(0x9c, 0, 9);
  else if (
    ![
      "unknown-old",
      "same-address",
      "rom",
      "unknown-width",
      "io-operand",
    ].includes(kind)
  ) {
    emit(0xa9, kind === "known" ? 1 : 255, ...(wide ? [255] : []));
    seed = emit(0x8d, 0, 9);
  }
  if (kind === "port") {
    emit(0xa9, 255, 0x8d, 1, 9);
    for (const [address, value] of [
      [0x2181, 0],
      [0x2182, 9],
      [0x2183, 0],
    ] as const)
      emit(0xa9, value, 0x8d, address & 255, address >>> 8);
  }
  if (kind === "same-address") {
    emit(0xad, 0x18, 0x42, 0x29, 128);
    seed = emit(0x8d, 0, 9);
  }
  return seed;
}
function accumulator(
  kind: SnesGameplayMemoryTestKind,
  emit: Emit,
  swapped: boolean,
) {
  let input: number | null = null,
    inputMask: number | null = null;
  if (kind === "partial-high") emit(0x68, 0xe2, 0x20);
  if (kind === "known") emit(0xa9, 1);
  else if (kind !== "unknown-width") {
    input = emit(0xad, 0x18, 0x42);
    if (!["tsb", "trb"].includes(kind))
      inputMask = emit(
        0x29,
        kind === "and-zero" ? 0 : swapped ? 0xf0 : 128,
        ...(swapped ? [128] : []),
      );
  }
  const swap = swapped ? emit(0xeb) : null;
  if (kind === "byte-xba") emit(0xe2, 0x20);
  if (kind === "partial-high") emit(0xc2, 0x20);
  if (kind === "replace-a") emit(0xa9, 128);
  if (["unknown-carry", "cancel-carry"].includes(kind)) {
    emit(0xd8, 0x69, 0);
    if (kind === "cancel-carry") emit(0x29, 0);
  }
  return { input, inputMask, swap };
}
function beforeTest(
  kind: SnesGameplayMemoryTestKind,
  emit: Emit,
  bytes: Uint8Array,
) {
  const beforeNop = kind === "nop" ? emit(0xea) : null;
  if (kind === "call") {
    emit(0x20, 0x80, 0x80);
    bytes[512 + 0x80] = 0x60;
  }
  if (kind === "branch") emit(0xf0, 1, 0xea);
  if (kind === "phase") emit(0x8e, 0x0b, 0x42);
  return beforeNop;
}
function afterTest(kind: SnesGameplayMemoryTestKind, emit: Emit) {
  if (["word-tsb", "word-trb"].includes(kind)) emit(0xe2, 0x20);
  if (kind === "replace-z") emit(0xa9, 0);
  if (kind === "preserve-z") emit(0x18, 0xb8);
  const afterNop = kind === "nop" ? emit(0xea) : null,
    branch = emit(0xf0, 1);
  emit(0xdb, 0xdb);
  return { afterNop, branch };
}
function target(kind: SnesGameplayMemoryTestKind) {
  if (kind === "io-operand") return [0x18, 0x42];
  return kind === "port" ? [0x80, 0x21] : kind === "rom" ? [0, 0x80] : [0, 9];
}

/** Direct original memory tests; neither branch consumes the writeback as its Z operand. */
export function snesGameplayMemoryTestProgram(
  kind: SnesGameplayMemoryTestKind = "tsb",
) {
  const original = snesGameplayFixtureBytes("predicate-tsb"),
    root = original.root,
    program: number[] = [],
    emit: Emit = (...bytes) => {
      const address = root + program.length;
      program.push(...bytes);
      return address;
    },
    word = ["word-tsb", "word-trb", "partial-high"].includes(kind),
    swapped = ["word-tsb", "word-trb", "byte-xba"].includes(kind),
    operation = kind.endsWith("trb") ? ("TRB" as const) : ("TSB" as const);
  phasePrelude(kind, emit, original.bytes);
  if (word || swapped) emit(0xc2, 0x20);
  const seed = initialMemory(kind, emit, word || swapped),
    input = accumulator(kind, emit, swapped),
    beforeNop = beforeTest(kind, emit, original.bytes),
    update = emit(operation === "TSB" ? 0x0c : 0x1c, ...target(kind)),
    tail = afterTest(kind, emit);
  original.bytes.set(program, 512);
  return {
    kind,
    root,
    program,
    bytes: original.bytes,
    width_bits:
      kind === "unknown-width" ? null : word ? (16 as const) : (8 as const),
    operation,
    addresses: { seed, ...input, beforeNop, update, ...tail },
  };
}

/** Raw native discovery is separately callable while a new gameplay adapter is being implemented. */
export async function snesGameplayMemoryTestsRawFixture(
  kind: SnesGameplayMemoryTestKind = "tsb",
) {
  const fixture = snesGameplayMemoryTestProgram(kind),
    parsed = parseSnesRom(fixture.bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const root: SnesDiscoveryRoot = {
      address: fixture.root,
      entry_source: "caller",
      context: {
        e: false,
        m: kind === "unknown-width" ? null : true,
        x: true,
        c: null,
      },
      stack_pointer: 0x1ff0,
      data_bank: 0,
      direct_page: 0,
      interrupt_events: [],
      hdma_events: [],
    },
    discovery = await discoverSnesCode(
      (address) => {
        const mapped = mapSnesCpuAddress(parsed.value, address);
        return mapped.status === "rom"
          ? ok({
              value: fixture.bytes[mapped.file_offset]!,
              file_offset: mapped.file_offset,
            })
          : err("Outside the direct memory-test fixture ROM");
      },
      [root],
      { maxWorkItems: 128 },
    ),
    raw = snesCodeDiscoveryReportSchema.parse({
      cartridge: {
        artifact: {
          path: `/synthetic/memory-test-${kind}.smc`,
          bytes: fixture.bytes.length,
          sha256: createHash("sha256").update(fixture.bytes).digest("hex"),
        },
        header: parsed.value,
        address_lookup: null,
        offset_lookup: null,
        limitations: ["Literal native memory test, not observed gameplay."],
      },
      discovery: { ...discovery, status: "derived" },
    });
  return { ...fixture, raw, rawSnapshot: JSON.stringify(raw) };
}

export async function snesGameplayMemoryTestsFixture(
  kind: SnesGameplayMemoryTestKind = "tsb",
) {
  const fixture = await snesGameplayMemoryTestsRawFixture(kind);
  const { adaptSnesGameplaySource } = await import("./snesGameplaySource.js");
  return { ...fixture, source: adaptSnesGameplaySource(fixture.raw) };
}
