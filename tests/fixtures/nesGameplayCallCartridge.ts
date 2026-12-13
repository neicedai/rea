import { nesGameplayCartridge } from "./nesGameplayCartridge.js";

export type NesGameplayCallFixtureKind =
  | "repeated-poll"
  | "sequential-updates"
  | "same-value-overwrite"
  | "same-value-return-overwrite";

/** Literal nested polling calls. Button states and gameplay names are caller assumptions. */
export function nesGameplayCallCartridge(
  kind: NesGameplayCallFixtureKind = "repeated-poll",
) {
  const fixture = nesGameplayCartridge(),
    overwrite = kind === "same-value-overwrite" ? [0xa9, 4, 0x85, 0] : [];
  fixture.bytes.fill(
    0x02,
    fixture.fileOffset(0x8000),
    fixture.fileOffset(0x8080),
  );
  fixture.bytes.set(
    [
      0xa2,
      0xff,
      0x9a, // Establish an actual stack frame.
      0xa9,
      2,
      0x85,
      0, // Counter starts at two.
      0xa2,
      2,
      0x20,
      0x20,
      0x80,
      0xca,
      0xd0,
      0xfa, // Two poll calls, distinct trace events.
      ...overwrite,
      0xa5,
      0,
      0xc9,
      4,
      0xd0,
      4,
      0xa9,
      1,
      0x85,
      1,
      0x02,
    ],
    fixture.fileOffset(0x8000),
  );
  fixture.bytes.set(
    [
      0xad,
      0x16,
      0x40,
      0x29,
      1,
      0xf0,
      kind === "sequential-updates" ? 6 : 3,
      0x20,
      0x40,
      0x80,
      ...(kind === "sequential-updates" ? [0x20, 0x40, 0x80] : []),
      0x60,
    ],
    fixture.fileOffset(0x8020),
  );
  fixture.bytes.set(
    [
      0xe6,
      0,
      ...(kind === "same-value-return-overwrite"
        ? [0xa9, 0x29, 0x8d, 0xfc, 1] // Same byte/return target; a different physical writer.
        : []),
      0x60,
    ],
    fixture.fileOffset(0x8040),
  );
  return {
    bytes: fixture.bytes,
    fileOffset: fixture.fileOffset,
    request: {
      initial: fixture.initial,
      entry: 0x8000,
      cpu: {
        a: null,
        x: null,
        y: null,
        sp: null,
        c: null,
        z: null,
        n: null,
        v: null,
      },
      initial_controllers: {
        model: "standard-controllers" as const,
        buttons: [1, null],
        strobe: true,
        ports: [{}, {}],
        dma_reads: "absent" as const,
        oam_dma_pending: { status: "none" as const },
      },
      branch_choices: [] as { address: number; taken: boolean }[],
      max_instructions: 64,
    },
    addresses: {
      counter_initialization: 0x8005,
      outer_call: 0x8009,
      loop_branch: 0x800d,
      threshold_read: 0x800f + overwrite.length,
      threshold_compare: 0x8011 + overwrite.length,
      threshold_branch: 0x8013 + overwrite.length,
      candidate_write: 0x8017 + overwrite.length,
      counter_overwrite: kind === "same-value-overwrite" ? 0x8011 : null,
      input_read: 0x8020,
      input_branch: 0x8025,
      inner_call: 0x8027,
      poll_return: kind === "sequential-updates" ? 0x802d : 0x802a,
      increment: 0x8040,
      update_return: kind === "same-value-return-overwrite" ? 0x8047 : 0x8042,
      return_overwrite: kind === "same-value-return-overwrite" ? 0x8044 : null,
    },
  };
}
