import { snesDraftCoverageFixture } from "./gameplayDraftCoverage.fixture.js";
import { snesGameplayRegisterInputFixtureBytes } from "./snesGameplayRegisterInput.fixture.js";

export type SnesGameplayInputResultKind =
  | "tsb-byte"
  | "trb-byte"
  | "tsb-word-xba"
  | "trb-word-xba"
  | "tsb-partial"
  | "trb-partial"
  | "unknown-old"
  | "tsb-constant"
  | "trb-constant"
  | "port";

export interface SnesGameplayInputResultProfile {
  kind: SnesGameplayInputResultKind;
  root: number;
  program: readonly number[];
  input_address: number;
  seed_input_address: number | null;
  initial_write_address: number | null;
  swap_address: number | null;
  update_address: number;
  reload_address: number;
  compare_address: number;
  branch_address: number;
  ram_offset: number;
  operand_ram_offset: number;
  result_ram_offset: number;
  operation: "TSB" | "TRB";
  width_bits: 8 | 16;
  threshold: number;
}

function originalProfile(
  kind: Exclude<
    SnesGameplayInputResultKind,
    "tsb-partial" | "trb-partial" | "unknown-old" | "port"
  >,
  root: number,
): SnesGameplayInputResultProfile {
  const original = snesGameplayRegisterInputFixtureBytes(kind).profiles[0]!,
    delta = root - original.root,
    operation =
      original.operation === "TSB"
        ? "TSB"
        : original.operation === "TRB"
          ? "TRB"
          : null;
  if (original.input_address === null || operation === null)
    throw new Error("Expected an actual TSB/TRB input profile");
  return {
    kind,
    root,
    program: original.program,
    input_address: original.input_address + delta,
    seed_input_address: null,
    initial_write_address: original.initial_write_address + delta,
    swap_address:
      original.swap_address === null ? null : original.swap_address + delta,
    update_address: original.update_address + delta,
    reload_address: original.reload_address + delta,
    compare_address: original.compare_address + delta,
    branch_address: original.branch_address + delta,
    ram_offset: original.ram_offset,
    operand_ram_offset: original.ram_offset,
    result_ram_offset: original.ram_offset,
    operation,
    width_bits: original.width_bits,
    threshold: original.threshold,
  };
}

function additionalProfile(
  kind: "tsb-partial" | "trb-partial" | "unknown-old" | "port",
  root: number,
): SnesGameplayInputResultProfile {
  const program: number[] = [],
    emit = (...bytes: number[]) => {
      const address = root + program.length;
      program.push(...bytes);
      return address;
    },
    trb = kind === "trb-partial";
  let seed_input_address: number | null = null,
    initial_write_address: number | null = null;
  if (kind.endsWith("partial")) {
    seed_input_address = emit(0xad, 0x19, 0x42);
    emit(trb ? 0x09 : 0x29, trb ? 0xf0 : 0x0f);
    initial_write_address = emit(0x8d, 0, 9);
  } else if (kind === "port") {
    initial_write_address = emit(0x9c, 0, 9);
    // The destination's prior FF differs from the actually read operand at 0900.
    emit(0xa9, 0xff, 0x8d, 1, 9);
    for (const [address, value] of [
      [0x2181, 0],
      [0x2182, 9],
      [0x2183, 0],
    ] as const)
      emit(0xa9, value, 0x8d, address & 255, address >>> 8);
  }
  const input_address = emit(0xad, 0x18, 0x42);
  if (!kind.endsWith("partial")) emit(0x29, 0x80);
  const update_address = emit(
      trb ? 0x1c : 0x0c,
      kind === "port" ? 0x80 : 0,
      kind === "port" ? 0x21 : 9,
    ),
    result_ram_offset = kind === "port" ? 0x901 : 0x900,
    reload_address = emit(0xad, result_ram_offset & 255, 9),
    threshold = trb ? 0x7f : 0x80,
    compare_address = emit(0xc9, threshold),
    branch_address = emit(0xd0, 1);
  emit(0xdb, 0xdb);
  return {
    kind,
    root,
    program,
    input_address,
    seed_input_address,
    initial_write_address,
    swap_address: null,
    update_address,
    reload_address,
    compare_address,
    branch_address,
    ram_offset: result_ram_offset,
    operand_ram_offset: 0x900,
    result_ram_offset,
    operation: trb ? "TRB" : "TSB",
    width_bits: 8,
    threshold,
  };
}

function profile(kind: SnesGameplayInputResultKind, root: number) {
  return kind === "tsb-partial" ||
    kind === "trb-partial" ||
    kind === "unknown-old" ||
    kind === "port"
    ? additionalProfile(kind, root)
    : originalProfile(kind, root);
}

/** Separate actual roots preserve copy, inverted and saturated-result evidence. */
export function snesGameplayInputResultFixtureBytes(
  kind: SnesGameplayInputResultKind | "public" = "tsb-byte",
) {
  const { bytes } = snesGameplayRegisterInputFixtureBytes(),
    profiles =
      kind === "public"
        ? [
            profile("tsb-byte", 0x808000),
            profile("trb-byte", 0x808100),
            profile("trb-constant", 0x808200),
          ]
        : [profile(kind, 0x808000)];
  for (const entry of profiles)
    bytes.set(entry.program, 512 + entry.root - 0x808000);
  return {
    ...profiles[0]!,
    fixture_kind: kind,
    bytes,
    profiles,
    extra_roots: profiles.slice(1).map((entry) => entry.root),
  };
}

export async function snesGameplayInputResultFixture(
  kind: SnesGameplayInputResultKind | "public" = "tsb-byte",
) {
  const fixture = snesGameplayInputResultFixtureBytes(kind),
    derived = await snesDraftCoverageFixture(fixture.bytes, [
      fixture.root,
      ...fixture.extra_roots,
    ]);
  return { ...fixture, ...derived };
}
