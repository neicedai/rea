import { snesGameplayFixtureBytes } from "./snesGameplay.fixture.js";
import { snesDraftCoverageFixture } from "./gameplayDraftCoverage.fixture.js";

export type SnesGameplayRegisterInputKind =
  | "tsb-byte"
  | "tsb-full"
  | "trb-byte"
  | "tsb-word-xba"
  | "trb-word-xba"
  | "tsb-constant"
  | "trb-constant"
  | "clobber"
  | "branch-boundary"
  | "call-boundary"
  | "phase-boundary"
  | "no-input"
  | "and-zero"
  | "non-a-update";

const configureDma = [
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
] as const;

function settings(kind: SnesGameplayRegisterInputKind) {
  const word = kind === "tsb-word-xba" || kind === "trb-word-xba",
    trb = kind.startsWith("trb"),
    constant = kind.endsWith("constant"),
    operation = kind === "non-a-update" ? "INC" : trb ? "TRB" : "TSB",
    threshold = word
      ? trb
        ? 0x0f7f
        : 0xf080
      : constant
        ? trb
          ? 0
          : 255
        : kind === "and-zero"
          ? 0
          : kind === "non-a-update"
            ? 1
            : trb
              ? 0x7f
              : 0x80;
  return {
    word,
    operation,
    threshold,
    opcode: operation === "TSB" ? 0x0c : operation === "TRB" ? 0x1c : 0xee,
    initial_all_ones: (trb && !constant) || kind === "tsb-constant",
  };
}

function profile(kind: SnesGameplayRegisterInputKind, root: number) {
  const program: number[] = [],
    emit = (...bytes: number[]) => {
      const address = root + program.length;
      program.push(...bytes);
      return address;
    },
    { word, operation, threshold, opcode, initial_all_ones } = settings(kind);
  if (kind === "phase-boundary") {
    for (const [address, value] of configureDma)
      emit(0xa9, value, 0x8d, address & 255, address >>> 8);
    emit(0xa2, 1);
  }
  if (word) emit(0xc2, 0x20);
  let initial_write_address: number;
  if (initial_all_ones) {
    emit(0xa9, 255, ...(word ? [255] : []));
    initial_write_address = emit(0x8d, 0, 9);
  } else initial_write_address = emit(0x9c, 0, 9);
  const input_address = kind === "no-input" ? null : emit(0xad, 0x18, 0x42);
  if (input_address === null) emit(0xa9, 0x80);
  else if (kind !== "tsb-full")
    emit(
      0x29,
      kind === "and-zero" ? 0 : word ? 0xf0 : 0x80,
      ...(word ? [0x80] : []),
    );
  const swap_address = word ? emit(0xeb) : null;
  if (kind === "clobber") emit(0xa9, 0x80);
  let boundary_address: number | null = null;
  if (kind === "branch-boundary") {
    boundary_address = emit(0xf0, 1);
    emit(0xea);
  } else if (kind === "call-boundary") {
    const target = root + 0x80;
    boundary_address = emit(0x20, target & 255, (target >>> 8) & 255);
  } else if (kind === "phase-boundary")
    boundary_address = emit(0x8e, 0x0b, 0x42);
  const update_address = emit(opcode, 0, 9),
    reload_address = emit(0xad, 0, 9),
    compare_address = emit(
      0xc9,
      threshold & 255,
      ...(word ? [threshold >>> 8] : []),
    ),
    branch_address = emit(0xd0, 1);
  emit(0xdb, 0xdb);
  return {
    kind,
    root,
    program,
    input_address,
    initial_write_address,
    swap_address,
    boundary_address,
    update_address,
    reload_address,
    compare_address,
    branch_address,
    ram_offset: 0x900,
    operation,
    width_bits: word ? (16 as const) : (8 as const),
    threshold,
  };
}

/** Native M8/X8 roots; word profiles select M16 themselves before accessing A/RAM. */
export function snesGameplayRegisterInputFixtureBytes(
  kind: SnesGameplayRegisterInputKind | "public" = "tsb-byte",
) {
  const { bytes } = snesGameplayFixtureBytes("flow-button"),
    profiles =
      kind === "public"
        ? [profile("tsb-byte", 0x808000), profile("trb-constant", 0x808100)]
        : [profile(kind, 0x808000)];
  for (const entry of profiles) {
    bytes.set(entry.program, 512 + entry.root - 0x808000);
    if (entry.kind === "call-boundary")
      bytes[512 + entry.root - 0x808000 + 0x80] = 0x60;
    if (entry.kind === "phase-boundary") bytes[512 + 0x1200] = 7;
  }
  return {
    ...profiles[0]!,
    fixture_kind: kind,
    bytes,
    profiles,
    extra_roots: profiles.slice(1).map((entry) => entry.root),
  };
}

export async function snesGameplayRegisterInputFixture(
  kind: SnesGameplayRegisterInputKind | "public" = "tsb-byte",
) {
  const fixture = snesGameplayRegisterInputFixtureBytes(kind),
    derived = await snesDraftCoverageFixture(fixture.bytes, [
      fixture.root,
      ...fixture.extra_roots,
    ]);
  return { ...fixture, ...derived };
}
