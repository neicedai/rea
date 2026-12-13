/** One authored NROM update routine; RAM names carry no commercial-game meaning. */
export function nesGameplayCartridge() {
  const prgOffset = 16;
  const bytes = Buffer.alloc(prgOffset + 16384 + 8192);
  bytes.set([0x4e, 0x45, 0x53, 0x1a, 1, 1]);
  bytes.fill(0x02, prgOffset, prgOffset + 16384);
  const main = [
    0xa2, 0xff, 0x9a, 0xa9, 2, 0x8d, 0, 8, 0xa9, 0, 0x85, 1, 0x20, 0x20, 0x80,
    0x4c, 0x0f, 0x80,
  ];
  const tick = [
    0xad, 0x16, 0x40, 0x29, 1, 0xf0, 12, 0xe6, 0, 0xa5, 0, 0xc9, 3, 0x90, 4,
    0xa9, 1, 0x85, 1, 0x60,
  ];
  bytes.set(main, prgOffset);
  bytes.set(tick, prgOffset + 0x20);
  for (const offset of [0x3ffa, 0x3ffc, 0x3ffe])
    bytes.writeUInt16LE(0x8000, prgOffset + offset);
  return {
    bytes,
    roots: [0x8000],
    initial: { mapper: 0 } as const,
    max_nodes: 128,
    max_work_items: 512,
    addresses: {
      counter_initialization: 0x8005,
      state_initialization: 0x800a,
      call: 0x800c,
      loop: 0x800f,
      input_read: 0x8020,
      mask: 0x8023,
      input_branch: 0x8025,
      increment: 0x8027,
      threshold_compare: 0x802b,
      threshold_branch: 0x802d,
      state_assignment: 0x8031,
      return: 0x8033,
    },
    fileOffset: (address: number) => prgOffset + address - 0x8000,
  };
}

/** Literal input-copy paths and deliberate local provenance barriers. */
export function nesGameplayInputStateProgram(
  kind: "copies" | "branch" | "call",
): number[] {
  if (kind === "branch")
    return [0xad, 0x16, 0x40, 0x29, 1, 0xf0, 0, 0x85, 2, 0x60];
  if (kind === "call")
    return [0xad, 0x16, 0x40, 0x20, 0x29, 0x80, 0x85, 2, 0x60, 0x60];
  return [
    0xad,
    0x16,
    0x40,
    0x85,
    2,
    0xaa,
    0x86,
    3, // Raw input and register copies.
    0xa5,
    2,
    0x29,
    1,
    0x8d,
    4,
    8,
    0xa8,
    0x84,
    5, // Physical RAM copy, then masked copies.
    0x29,
    0,
    0x85,
    6, // Zero mask retires the input dependency.
    0xad,
    0x16,
    0x40,
    0xa9,
    1,
    0x85,
    7, // Same-numeric constant is independent.
    0xad,
    0x16,
    0x40,
    0x49,
    1,
    0x85,
    8, // Unsupported transform is not a copy.
    0xad,
    0x17,
    0x40,
    0x29,
    0xff,
    0x85,
    9, // AND FF stays an explicit masked copy.
    0xe6,
    2,
    0xa5,
    2,
    0x85,
    10,
    0x60, // RMW and reloaded modified RAM are not input copies.
  ];
}

/** Exact local provenance paths, including deliberately unsupported crossings. */
export function nesGameplayProvenanceCartridge(
  kind:
    | "store-load"
    | "replaced-read"
    | "clobber"
    | "branch-join"
    | "call-boundary"
    | "raw-sign"
    | "masked-sign"
    | "compare-sign",
) {
  const fixture = nesGameplayCartridge();
  const bodies = {
    "store-load": [0xad, 0x16, 0x40, 0x85, 2, 0xa5, 2, 0x29, 1],
    "replaced-read": [
      0xad, 0x16, 0x40, 0x85, 2, 0xad, 0x17, 0x40, 0x85, 2, 0xa5, 2, 0x29, 1,
    ],
    clobber: [0xad, 0x16, 0x40, 0xa9, 1, 0x29, 1],
    "branch-join": [0xad, 0x16, 0x40, 0xf0, 0, 0x29, 1],
    "call-boundary": [0xad, 0x16, 0x40, 0x20, 0x40, 0x80, 0x29, 1],
    "raw-sign": [0xad, 0x16, 0x40],
    "masked-sign": [0xad, 0x16, 0x40, 0x29, 1],
    "compare-sign": [0xad, 0x16, 0x40, 0x29, 1, 0xc9, 0x80],
  };
  const body = bodies[kind];
  fixture.bytes.fill(
    0x02,
    fixture.fileOffset(0x8020),
    fixture.fileOffset(0x8041),
  );
  fixture.bytes.set(
    [...body, kind.endsWith("sign") ? 0x30 : 0xf0, 2, 0xe6, 0, 0x60],
    fixture.fileOffset(0x8020),
  );
  fixture.bytes[fixture.fileOffset(0x8040)] = 0x60;
  return {
    ...fixture,
    addresses: {
      ...fixture.addresses,
      provenance_branch: 0x8020 + body.length,
    },
  };
}
