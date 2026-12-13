import { createHash } from "node:crypto";
import {
  nesPpuFixture,
  nesPpuFixtureOam,
  nesPpuFixtureState,
} from "../nesPpu.fixture.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { parseNesHeader } from "../nes.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { snesCartridgeFixture } from "../snes.fixture.js";
import { parseSnesRom } from "../snes.js";
import { mapSnesCpuAddress } from "../snesMapper.js";
import {
  discoverSnesCode,
  type SnesDiscoveryRoot,
} from "../snesCodeDiscoveryDerivation.js";
import { snesCodeDiscoveryReportSchema } from "../snesCodeDiscovery.js";
import { err, ok } from "../result.js";

type Segment = readonly [string, ...number[]];
const bodies = {
  "nes-unknown-adc": [
    ["read", 0xa5, 0x10],
    ["carry", 0x18],
    ["operation", 0x69, 1],
    ["store", 0x85, 0x10],
  ],
  "nes-known-adc": [
    ["seedValue", 0xa9, 1],
    ["seed", 0x85, 0x10],
    ["read", 0xa5, 0x10],
    ["carry", 0x18],
    ["operation", 0x69, 1],
    ["store", 0x85, 0x10],
  ],
  "nes-unknown-and": [
    ["read", 0xa5, 0x10],
    ["operation", 0x29, 15],
    ["store", 0x85, 0x10],
  ],
  "nes-register-inc": [
    ["read", 0xa6, 0x10],
    ["operation", 0xe8],
    ["store", 0x86, 0x10],
  ],
  "nes-copy-other": [
    ["seedValue", 0xa9, 1],
    ["sourceSeed", 0x85, 0x11],
    ["read", 0xa5, 0x11],
    ["store", 0x85, 0x10],
  ],
  "nes-same-value-overwrite": [
    ["seedValue", 0xa9, 1],
    ["seed", 0x85, 0x10],
    ["otherValue", 0xa0, 1],
    ["read", 0xa5, 0x10],
    ["carry", 0x18],
    ["operation", 0x69, 1],
    ["intervening", 0x84, 0x10],
    ["store", 0x85, 0x10],
  ],
  "nes-mirror-overwrite": [
    ["seedValue", 0xa9, 1],
    ["seed", 0x85, 0x10],
    ["otherValue", 0xa0, 1],
    ["read", 0xad, 0x10, 0],
    ["carry", 0x18],
    ["operation", 0x69, 1],
    ["intervening", 0x8c, 0x10, 8],
    ["store", 0x8d, 0x10, 0],
  ],
  "nes-call-cut": [
    ["read", 0xa5, 0x10],
    ["call", 0x20, 0x80, 0xc1],
    ["carry", 0x18],
    ["operation", 0x69, 1],
    ["store", 0x85, 0x10],
  ],
  "nes-phase-cut": [
    ["index", 0xa2, 0],
    ["read", 0xa5, 0x10],
    ["phase", 0x8e, 0x14, 0x40],
    ["afterPhase", 0xea],
    ["carry", 0x18],
    ["operation", 0x69, 1],
    ["store", 0x85, 0x10],
  ],
  "snes-unknown-adc8": [
    ["read", 0xad, 0, 9],
    ["carry", 0x18],
    ["operation", 0x69, 1],
    ["store", 0x8d, 0, 9],
  ],
  "snes-unknown-and8": [
    ["read", 0xad, 0, 9],
    ["operation", 0x29, 15],
    ["store", 0x8d, 0, 9],
  ],
  "snes-unknown-adc16": [
    ["word", 0xc2, 0x20],
    ["read", 0xad, 0, 9],
    ["carry", 0x18],
    ["operation", 0x69, 1, 0],
    ["store", 0x8d, 0, 9],
  ],
  "snes-known-adc16": [
    ["word", 0xc2, 0x20],
    ["seedValue", 0xa9, 255, 1],
    ["seed", 0x8d, 0, 9],
    ["read", 0xad, 0, 9],
    ["carry", 0x18],
    ["operation", 0x69, 1, 0],
    ["store", 0x8d, 0, 9],
  ],
  "snes-register-inc16": [
    ["wordIndex", 0xc2, 0x10],
    ["read", 0xae, 0, 9],
    ["operation", 0xe8],
    ["store", 0x8e, 0, 9],
  ],
  "snes-copy-other8": [
    ["seedValue", 0xa9, 1],
    ["sourceSeed", 0x8d, 2, 9],
    ["read", 0xad, 2, 9],
    ["store", 0x8d, 0, 9],
  ],
  "snes-same-value-overwrite8": [
    ["seedValue", 0xa9, 1],
    ["seed", 0x8d, 0, 9],
    ["otherValue", 0xa0, 1],
    ["read", 0xad, 0, 9],
    ["carry", 0x18],
    ["operation", 0x69, 1],
    ["intervening", 0x8c, 0, 9],
    ["store", 0x8d, 0, 9],
  ],
  "snes-partial-word": [
    ["word", 0xc2, 0x20],
    ["read", 0xad, 0, 9],
    ["carry", 0x18],
    ["operation", 0x69, 1, 0],
    ["byte", 0xe2, 0x20],
    ["intervening", 0x9c, 1, 9],
    ["wordAgain", 0xc2, 0x20],
    ["store", 0x8d, 0, 9],
  ],
  "snes-xba-crossslots": [
    ["word", 0xc2, 0x20],
    ["read", 0xad, 0, 9],
    ["operation", 0xeb],
    ["store", 0x8d, 0, 9],
  ],
  "snes-call-cut": [
    ["read", 0xad, 0, 9],
    ["call", 0x20, 0x80, 0x80],
    ["carry", 0x18],
    ["operation", 0x69, 1],
    ["store", 0x8d, 0, 9],
  ],
  "snes-phase-cut": [
    ["read", 0xad, 0, 9],
    ["phase", 0x8e, 0x0b, 0x42],
    ["carry", 0x18],
    ["operation", 0x69, 1],
    ["store", 0x8d, 0, 9],
  ],
  "snes-join-samevalue": [],
  "snes-foreign-root": [
    ["read", 0xad, 0, 9],
    ["firstStop", 0xdb],
  ],
  "snes-sty-copy": [
    ["seedValue", 0xa9, 1],
    ["sourceSeed", 0x8d, 2, 9],
    ["read", 0xac, 2, 9],
    ["store", 0x8c, 0, 9],
  ],
  "snes-stz-zero": [
    ["store", 0x9c, 0, 9],
    ["afterRead", 0xad, 0, 9],
  ],
  "snes-common-read-join": [],
  "snes-read-then-stz": [
    ["read", 0xad, 0, 9],
    ["guardMask", 0x29, 1],
    ["guard", 0xf0, 3],
    ["store", 0x9c, 0, 9],
    ["afterRead", 0xad, 0, 9],
  ],
  "nes-known-adc-reload": [
    ["seedValue", 0xa9, 1],
    ["seed", 0x85, 0x10],
    ["read", 0xa5, 0x10],
    ["carry", 0x18],
    ["operation", 0x69, 1],
    ["store", 0x85, 0x10],
    ["afterRead", 0xa5, 0x10],
  ],
  "snes-known-adc16-reload": [
    ["word", 0xc2, 0x20],
    ["seedValue", 0xa9, 255, 1],
    ["seed", 0x8d, 0, 9],
    ["read", 0xad, 0, 9],
    ["carry", 0x18],
    ["operation", 0x69, 1, 0],
    ["store", 0x8d, 0, 9],
    ["afterRead", 0xad, 0, 9],
  ],
} as const satisfies Readonly<Record<string, readonly Segment[]>>;

export type GameplayStateBehaviorKind = keyof typeof bodies;
export const gameplayStateBehaviorKinds = Object.keys(
  bodies,
) as GameplayStateBehaviorKind[];
type Emit = (label: string, ...bytes: number[]) => number;

function snesPhaseSetup(emit: Emit, bytes: Uint8Array) {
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
    emit(
      `configure-${address}`,
      0xa9,
      value,
      0x8d,
      address & 255,
      address >>> 8,
    );
  emit("index", 0xa2, 1);
  bytes[512 + 0x1200] = 7;
}
function snesJoinedBody(emit: Emit) {
  emit("input", 0xad, 0x18, 0x42);
  emit("inputMask", 0x29, 128);
  const fork = emit("fork", 0xf0, 0);
  emit("leftValue", 0xa9, 1);
  emit("leftStore", 0x8d, 0, 9);
  const jump = emit("jump", 0x80, 0),
    right = emit("rightValue", 0xa9, 1);
  emit("rightStore", 0x8d, 0, 9);
  const read = emit("read", 0xad, 0, 9);
  emit("carry", 0x18);
  emit("operation", 0x69, 1);
  emit("store", 0x8d, 0, 9);
  return [
    { address: fork + 1, value: right - fork - 2 },
    { address: jump + 1, value: read - jump - 2 },
  ];
}
function snesCommonReadBody(emit: Emit) {
  emit("read", 0xad, 0, 9);
  emit("mode", 0xae, 5, 9);
  emit("modeCompare", 0xe0, 0);
  const fork = emit("fork", 0xf0, 0);
  emit("left", 0xea);
  const jump = emit("jump", 0x80, 0),
    right = emit("right", 0xea, 0xea),
    store = emit("store", 0x8d, 0, 9);
  return [
    { address: fork + 1, value: right - fork - 2 },
    { address: jump + 1, value: store - jump - 2 },
  ];
}
function threshold(kind: GameplayStateBehaviorKind, emit: Emit, nes: boolean) {
  const wide = [
      "snes-unknown-adc16",
      "snes-known-adc16",
      "snes-known-adc16-reload",
      "snes-register-inc16",
      "snes-partial-word",
      "snes-xba-crossslots",
    ].includes(kind),
    operator = kind.includes("register-inc")
      ? 0xe0
      : kind === "snes-sty-copy"
        ? 0xc0
        : 0xc9,
    value =
      kind.includes("copy-other") || kind === "snes-sty-copy"
        ? 1
        : kind === "snes-stz-zero" || kind === "snes-read-then-stz"
          ? 0
          : kind === "snes-known-adc16" || kind === "snes-known-adc16-reload"
            ? 0
            : 2;
  emit(
    "compare",
    operator,
    value,
    ...(wide
      ? [
          kind === "snes-known-adc16" || kind === "snes-known-adc16-reload"
            ? 2
            : 0,
        ]
      : []),
  );
  emit("branch", 0xf0, 1);
  emit("stop", nes ? 2 : 0xdb, nes ? 2 : 0xdb);
  return wide ? (16 as const) : (8 as const);
}

/** Pure authored ROMs and event labels; no gameplay adaptation or expected certificates. */
export function gameplayStateBehaviorProgram(
  kind: GameplayStateBehaviorKind = "nes-unknown-adc",
) {
  const nes = kind.startsWith("nes-"),
    platform = nes ? ("nes" as const) : ("snes" as const),
    cartridge = nes
      ? nesPpuFixture([])
      : {
          bytes: snesCartridgeFixture({ copierHeader: true }),
          entry: 0x808000,
          programOffset: 512,
        },
    bytes = cartridge.bytes,
    root = cartridge.entry,
    program: number[] = [],
    addresses: Record<string, number> = {},
    emit: Emit = (label, ...values) => {
      const address = root + program.length;
      addresses[label] = address;
      program.push(...values);
      return address;
    };
  if (!nes) emit("decimal", 0xd8);
  if (kind === "snes-phase-cut") snesPhaseSetup(emit, bytes);
  let patches: { address: number; value: number }[] = [];
  if (kind === "snes-join-samevalue") patches = snesJoinedBody(emit);
  else if (kind === "snes-common-read-join") patches = snesCommonReadBody(emit);
  else for (const [label, ...values] of bodies[kind]) emit(label, ...values);
  if (kind === "snes-foreign-root") {
    while (program.length < 128) program.push(0xdb);
    emit("foreignRoot", 0xa9, 1);
    emit("store", 0x8d, 0, 9);
  }
  const width_bits = threshold(kind, emit, nes);
  for (const patch of patches) program[patch.address - root] = patch.value;
  bytes.set(program, cartridge.programOffset);
  if (kind.endsWith("call-cut")) bytes[cartridge.programOffset + 0x80] = 0x60;
  return {
    kind,
    platform,
    root,
    bytes,
    program,
    programOffset: cartridge.programOffset,
    addresses,
    width_bits,
  };
}

type Program = ReturnType<typeof gameplayStateBehaviorProgram>;
function nesRequest(fixture: Program, path: string) {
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
    ...(fixture.kind === "nes-phase-cut"
      ? { initial_ppu: nesPpuFixtureState({ oam: nesPpuFixtureOam() }) }
      : {}),
    branch_choices: [{ address: fixture.addresses.branch!, taken: true }],
  };
}
function snesRoots(fixture: Program): SnesDiscoveryRoot[] {
  const addresses =
    fixture.kind === "snes-foreign-root"
      ? [fixture.root, fixture.addresses.foreignRoot!]
      : [fixture.root];
  return addresses.map((address) => ({
    address,
    entry_source: "caller",
    context: { e: false, m: true, x: true, c: false },
    stack_pointer: 0x1ff0,
    data_bank: 0,
    direct_page: 0,
    interrupt_events: [],
    hdma_events: [],
  }));
}
/** The exact public request uses the same literal native configuration as raw capture. */
export function gameplayStateBehaviorRequest(
  kind: GameplayStateBehaviorKind,
  path: string,
) {
  const fixture = gameplayStateBehaviorProgram(kind);
  return fixture.platform === "nes"
    ? nesRequest(fixture, path)
    : {
        path,
        roots: snesRoots(fixture).map((root) => ({
          address: root.address,
          initial_cpu: root.context,
          initial_stack_pointer: root.stack_pointer,
          initial_data_bank: root.data_bank,
          initial_direct_page: root.direct_page,
          interrupt_events: root.interrupt_events,
          hdma_events: root.hdma_events,
        })),
        max_work_items: 128,
      };
}
async function nesRaw(fixture: Program) {
  const parsed = parseNesHeader(fixture.bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const path = `/synthetic/state-behavior-${fixture.kind}.nes`,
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
      limitations: ["Authored native state behavior; not observed gameplay."],
    });
  return {
    ...fixture,
    platform: "nes" as const,
    raw,
    native_request,
    rawSnapshot: JSON.stringify(raw),
  };
}
async function snesRaw(fixture: Program) {
  const parsed = parseSnesRom(fixture.bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const native_request = {
      roots: snesRoots(fixture),
      options: { maxWorkItems: 128 },
    },
    discovery = await discoverSnesCode(
      (address) => {
        const mapped = mapSnesCpuAddress(parsed.value, address);
        return mapped.status === "rom"
          ? ok({
              value: fixture.bytes[mapped.file_offset]!,
              file_offset: mapped.file_offset,
            })
          : err("Outside the state behavior fixture ROM");
      },
      native_request.roots,
      native_request.options,
    ),
    raw = snesCodeDiscoveryReportSchema.parse({
      cartridge: {
        artifact: {
          path: `/synthetic/state-behavior-${fixture.kind}.smc`,
          bytes: fixture.bytes.length,
          sha256: createHash("sha256").update(fixture.bytes).digest("hex"),
        },
        header: parsed.value,
        address_lookup: null,
        offset_lookup: null,
        limitations: ["Authored native state behavior; not observed gameplay."],
      },
      discovery: { ...discovery, status: "derived" },
    });
  return {
    ...fixture,
    platform: "snes" as const,
    raw,
    native_request,
    rawSnapshot: JSON.stringify(raw),
  };
}

/** Raw native source is separately callable against the frozen prior gameplay runtime. */
export async function gameplayStateBehaviorsRawFixture(
  kind: GameplayStateBehaviorKind = "nes-unknown-adc",
) {
  const fixture = gameplayStateBehaviorProgram(kind);
  return fixture.platform === "nes" ? nesRaw(fixture) : snesRaw(fixture);
}
export async function gameplayStateBehaviorsFixture(
  kind: GameplayStateBehaviorKind = "nes-unknown-adc",
) {
  const fixture = await gameplayStateBehaviorsRawFixture(kind);
  if (fixture.platform === "nes") {
    const { adaptNesTraceGameplaySource } =
      await import("./nesTraceGameplaySource.js");
    return { ...fixture, source: adaptNesTraceGameplaySource(fixture.raw) };
  }
  const { adaptSnesGameplaySource } = await import("./snesGameplaySource.js");
  return { ...fixture, source: adaptSnesGameplaySource(fixture.raw) };
}
