import { createHash } from "node:crypto";
import {
  nesPpuFixture,
  nesPpuFixtureOam,
  nesPpuFixtureState,
} from "../nesPpu.fixture.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { parseNesHeader } from "../nes.js";
import { parseSnesRom } from "../snes.js";
import { mapSnesCpuAddress } from "../snesMapper.js";
import {
  discoverSnesCode,
  type SnesDiscoveryRoot,
} from "../snesCodeDiscoveryDerivation.js";
import { snesCodeDiscoveryReportSchema } from "../snesCodeDiscovery.js";
import { err, ok } from "../result.js";
import { snesGameplayFixtureBytes } from "./snesGameplay.fixture.js";

export const gameplayBitTestKinds = [
  "nes-zp",
  "nes-abs",
  "nes-dual",
  "nes-zero",
  "nes-rom",
  "nes-same-address",
  "nes-late-write",
  "nes-call",
  "nes-phase",
  "snes-memory8",
  "snes-memory16",
  "snes-immediate8",
  "snes-immediate16",
  "snes-immediate-zero",
  "snes-dual",
  "snes-same-address",
  "snes-rom",
  "snes-xba",
  "snes-word-sep",
  "snes-partial-high",
  "snes-replace-z",
  "snes-preserve-nv",
  "snes-carry",
  "snes-call",
  "snes-phase",
  "snes-unknown-width",
] as const;
export type GameplayBitTestKind = (typeof gameplayBitTestKinds)[number];
type Emit = (name: string, ...bytes: number[]) => number;

function nesProgram(
  kind: GameplayBitTestKind,
  emit: Emit,
  bytes: Uint8Array,
  placement: { root: number; programOffset: number },
) {
  const { root, programOffset } = placement;
  emit("seedValue", 0xa9, 1);
  emit("seed", 0x85, 0x10);
  if (kind === "nes-dual") {
    emit("operandInput", 0xad, 0x17, 0x40);
    emit("operandMask", 0x29, 1);
    emit("operandStore", 0x85, 0x10);
  }
  if (kind === "nes-phase") emit("index", 0xa2, 0);
  emit("input", 0xad, 0x16, 0x40);
  emit("mask", 0x29, kind === "nes-zero" ? 0 : 1);
  if (kind === "nes-call") {
    emit("call", 0x20, 0x80, root >>> 8);
    bytes[programOffset + 0x80] = 0x60;
  }
  if (kind === "nes-phase") emit("phase", 0x8e, 0x14, 0x40, 0xea);
  if (kind === "nes-zp") emit("bit", 0x24, 0x10);
  else if (kind === "nes-same-address") emit("bit", 0x2c, 0x16, 0x40);
  else if (kind === "nes-rom") {
    emit("bit", 0x2c, 0, (root + 0x100) >>> 8);
    bytes[programOffset + 0x100] = 1;
  } else emit("bit", 0x2c, 0x10, 0);
  if (kind === "nes-late-write") emit("later", 0x84, 0x10);
  emit("branch", 0xf0, 1);
  emit("stop", 2, 2);
}
function snesPhase(emit: Emit, bytes: Uint8Array) {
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
    emit(`phase-${address}`, 0xa9, value, 0x8d, address & 255, address >>> 8);
  emit("index", 0xa2, 1);
  bytes[512 + 0x1200] = 7;
}
function snesProgram(kind: GameplayBitTestKind, emit: Emit, bytes: Uint8Array) {
  const word = [
    "snes-memory16",
    "snes-immediate16",
    "snes-word-sep",
    "snes-xba",
  ].includes(kind);
  if (kind === "snes-phase") snesPhase(emit, bytes);
  if (word) emit("word", 0xc2, 0x20);
  if (kind !== "snes-unknown-width") {
    emit("seedValue", 0xa9, 0xff, ...(word ? [0xff] : []));
    emit("seed", 0x8d, 0, 9);
  }
  if (kind === "snes-dual") {
    emit("operandInput", 0xad, 0x19, 0x42);
    emit("operandMask", 0x29, 0x80);
    emit("operandStore", 0x8d, 0, 9);
  }
  if (kind === "snes-partial-high") emit("unknownHigh", 0x68);
  emit("input", 0xad, 0x18, 0x42);
  if (kind !== "snes-unknown-width")
    emit("mask", 0x29, 0x80, ...(word ? [0x10] : []));
  if (kind === "snes-xba") {
    emit("swap", 0xeb);
    emit("byte", 0xe2, 0x20);
  }
  if (kind === "snes-partial-high") emit("word", 0xc2, 0x20);
  if (kind === "snes-call") {
    emit("call", 0x20, 0x80, 0x80);
    bytes[512 + 0x80] = 0x60;
  }
  if (kind === "snes-phase") emit("phase", 0x8e, 0x0b, 0x42);
  if (kind.startsWith("snes-immediate"))
    emit(
      "bit",
      0x89,
      kind === "snes-immediate-zero" ? 0 : 0x80,
      ...(word ? [0x10] : []),
    );
  else if (kind === "snes-same-address") emit("bit", 0x2c, 0x18, 0x42);
  else emit("bit", 0x2c, 0, kind === "snes-rom" ? 0x80 : 9);
  snesAfter(kind, emit);
}
function snesAfter(kind: GameplayBitTestKind, emit: Emit) {
  if (kind === "snes-word-sep") emit("byte", 0xe2, 0x20);
  if (kind === "snes-replace-z") emit("replacement", 0xa9, 0);
  if (kind === "snes-preserve-nv") emit("immediate", 0x89, 0);
  if (kind === "snes-carry") emit("carry", 0x18);
  emit(
    "branch",
    kind === "snes-preserve-nv" ? 0x70 : kind === "snes-carry" ? 0x90 : 0xf0,
    1,
  );
  emit("stop", 0xdb, 0xdb);
}

/** Pure encoded programs; raw captures never load the gameplay adapter under development. */
export function gameplayBitTestProgram(kind: GameplayBitTestKind = "nes-zp") {
  const platform = kind.startsWith("nes-")
      ? ("nes" as const)
      : ("snes" as const),
    original =
      platform === "nes"
        ? nesPpuFixture([])
        : {
            ...snesGameplayFixtureBytes("subject-bit"),
            entry: 0x808000,
            programOffset: 512,
          },
    root = original.entry,
    bytes = original.bytes,
    program: number[] = [],
    addresses: Record<string, number> = {},
    emit: Emit = (name, ...values) => {
      const address = root + program.length;
      addresses[name] = address;
      program.push(...values);
      return address;
    };
  if (platform === "nes")
    nesProgram(kind, emit, bytes, {
      root,
      programOffset: original.programOffset,
    });
  else snesProgram(kind, emit, bytes);
  bytes.set(program, original.programOffset);
  return { platform, kind, root, bytes, program, addresses };
}
function nesRequest(
  fixture: ReturnType<typeof gameplayBitTestProgram>,
  path: string,
) {
  return {
    path,
    initial: { mapper: 0 },
    cpu: { sp: 255, c: false, d: false, y: 0 },
    max_instructions: 64,
    initial_controllers: {
      model: "standard-controllers",
      strobe: true,
      buttons: [null, null],
      dma_reads: "absent",
      oam_dma_pending: { status: "none" },
    },
    ...(fixture.kind === "nes-phase"
      ? { initial_ppu: nesPpuFixtureState({ oam: nesPpuFixtureOam() }) }
      : {}),
    branch_choices: [{ address: fixture.addresses.branch!, taken: true }],
  };
}
function snesRoot(
  fixture: ReturnType<typeof gameplayBitTestProgram>,
): SnesDiscoveryRoot {
  return {
    address: fixture.root,
    entry_source: "caller",
    context: {
      e: false,
      m: fixture.kind === "snes-unknown-width" ? null : true,
      x: true,
      c: false,
    },
    stack_pointer: 0x1ff0,
    data_bank: 0,
    direct_page: 0,
    interrupt_events: [],
    hdma_events: [],
  };
}
/** Public payload from the same explicit native options; no analysis is performed here. */
export function gameplayBitTestRequest(
  kind: GameplayBitTestKind,
  path: string,
) {
  const fixture = gameplayBitTestProgram(kind);
  if (fixture.platform === "nes") return nesRequest(fixture, path);
  const root = snesRoot(fixture);
  return {
    path,
    roots: [
      {
        address: root.address,
        initial_cpu: root.context,
        initial_stack_pointer: root.stack_pointer,
        initial_data_bank: root.data_bank,
        initial_direct_page: root.direct_page,
        interrupt_events: root.interrupt_events,
        hdma_events: root.hdma_events,
      },
    ],
    max_work_items: 128,
  };
}
async function nesRaw(fixture: ReturnType<typeof gameplayBitTestProgram>) {
  const parsed = parseNesHeader(fixture.bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const path = `/synthetic/bit-tests-${fixture.kind}.nes`,
    native_request = nesRequest(fixture, path),
    derived = await deriveNesFixtureTrace(
      fixture.bytes,
      fixture.bytes.subarray(
        parsed.value.prgRom.offset,
        parsed.value.prgRom.offset + parsed.value.prgRom.size,
      ),
      native_request,
    ),
    raw = nesCodeTraceReportSchema.parse({
      artifact: {
        path,
        bytes: fixture.bytes.length,
        sha256: createHash("sha256").update(fixture.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: [
        "Authored native BIT test, not observed gameplay or verified meaning.",
      ],
    });
  return {
    ...fixture,
    platform: "nes" as const,
    native_request,
    raw,
    rawSnapshot: JSON.stringify(raw),
  };
}
async function snesRaw(fixture: ReturnType<typeof gameplayBitTestProgram>) {
  const parsed = parseSnesRom(fixture.bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const root = snesRoot(fixture),
    native_request = { roots: [root], options: { maxWorkItems: 128 } },
    discovery = await discoverSnesCode(
      (address) => {
        const mapped = mapSnesCpuAddress(parsed.value, address);
        return mapped.status === "rom"
          ? ok({
              value: fixture.bytes[mapped.file_offset]!,
              file_offset: mapped.file_offset,
            })
          : err("Outside the BIT test fixture ROM");
      },
      native_request.roots,
      native_request.options,
    ),
    raw = snesCodeDiscoveryReportSchema.parse({
      cartridge: {
        artifact: {
          path: `/synthetic/bit-tests-${fixture.kind}.smc`,
          bytes: fixture.bytes.length,
          sha256: createHash("sha256").update(fixture.bytes).digest("hex"),
        },
        header: parsed.value,
        address_lookup: null,
        offset_lookup: null,
        limitations: [
          "Authored native BIT test, not observed gameplay or verified meaning.",
        ],
      },
      discovery: { ...discovery, status: "derived" },
    });
  return {
    ...fixture,
    platform: "snes" as const,
    native_request,
    raw,
    rawSnapshot: JSON.stringify(raw),
  };
}
export async function gameplayBitTestsRawFixture(
  kind: GameplayBitTestKind = "nes-zp",
) {
  const fixture = gameplayBitTestProgram(kind);
  return fixture.platform === "nes" ? nesRaw(fixture) : snesRaw(fixture);
}
export async function gameplayBitTestsFixture(
  kind: GameplayBitTestKind = "nes-zp",
) {
  const fixture = await gameplayBitTestsRawFixture(kind);
  if (fixture.platform === "nes") {
    const { adaptNesTraceGameplaySource } =
      await import("./nesTraceGameplaySource.js");
    return { ...fixture, source: adaptNesTraceGameplaySource(fixture.raw) };
  }
  const { adaptSnesGameplaySource } = await import("./snesGameplaySource.js");
  return { ...fixture, source: adaptSnesGameplaySource(fixture.raw) };
}
