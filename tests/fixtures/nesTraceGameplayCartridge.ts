import { nesGameplayCartridge } from "./nesGameplayCartridge.js";

export type NesTraceGameplayFixtureKind =
  | "held-a"
  | "serial-start"
  | "ambiguous"
  | "tail"
  | "released-a"
  | "unknown-choice"
  | "zero-offset"
  | "store-load"
  | "historical-state"
  | "interrupt-barrier"
  | "memory-flow"
  | "memory-flow-irq"
  | "masked-store"
  | "stored-input-condition"
  | "stored-input-overwritten";

function storedInputCondition(kind: NesTraceGameplayFixtureKind) {
  if (kind !== "stored-input-condition" && kind !== "stored-input-overwritten")
    return null;
  const overwritten = kind === "stored-input-overwritten";
  return {
    body: [
      0xad,
      0x16,
      0x40,
      0x29,
      1,
      0x8d,
      2,
      8,
      ...(overwritten ? [0xa9, 1, 0x8d, 2, 0x10] : []),
      0xa5,
      2,
      0xc9,
      1,
      0xd0,
      4,
      0xa9,
      1,
      0x85,
      3,
      0x60,
    ],
    addresses: {
      input_store: 0x8025,
      reload: overwritten ? 0x802d : 0x8028,
      compare: overwritten ? 0x802f : 0x802a,
      branch: overwritten ? 0x8031 : 0x802c,
      outcome_write: overwritten ? 0x8035 : 0x8030,
      overwrite: overwritten ? 0x802a : null,
    },
  };
}

function memoryFlowRoutine(irq: boolean): number[] {
  return irq
    ? [0xa9, 2, 0x8d, 0xfd, 1, 0xa2, 0xff, 0x9a, 0x58, 0xea, 0x02]
    : [
        0xa9,
        2,
        0x8d,
        0,
        8, // First physical write through a mirror.
        0xa5,
        0,
        0x8d,
        0,
        0x10, // Same-value overwrite must replace that writer.
        0xad,
        0,
        0x18,
        0xa2,
        7,
        0x86,
        0, // Read the second writer, then overwrite.
        0xc9,
        2,
        0xf0,
        0, // A still holds the historical read, not current RAM7.
        0xad,
        0,
        8,
        0xe6,
        0,
        0xad,
        0,
        0x10, // RMW dummy7/final8, then read8.
        0x85,
        1,
        0xad,
        1,
        8, // Unconditional write/read of another physical cell.
        0xc9,
        8,
        0xf0,
        0, // Reloading another cell makes that actual read the state subject.
        0xa5,
        2, // Unknown initial RAM has no instruction writer.
        0xa2,
        0xfd,
        0x9a,
        0xa9,
        9,
        0x8d,
        0xfd,
        1,
        0x48,
        0xad,
        0xfd,
        1,
        // The same-value PHA replaces a data writer but is not a gameplay flow.
        0x91,
        0, // Unknown Y leaves pointer reads in the uncommitted frontier.
      ];
}
function applyMemoryFlowFixture(
  fixture: ReturnType<typeof nesGameplayCartridge>,
  kind: NesTraceGameplayFixtureKind,
): void {
  if (kind !== "memory-flow" && kind !== "memory-flow-irq") return;
  fixture.bytes.set(
    memoryFlowRoutine(kind === "memory-flow-irq"),
    fixture.fileOffset(0x8000),
  );
  if (kind === "memory-flow-irq") {
    fixture.bytes.set([0xad, 0xfd, 1, 0x02], fixture.fileOffset(0x8050));
    fixture.bytes.writeUInt16LE(0x8050, fixture.fileOffset(0xbffe));
  }
}
function serialReports(kind: NesTraceGameplayFixtureKind) {
  return kind === "serial-start"
    ? [
        {
          position: 3,
          buttons: 8,
          origin: { kind: "initial-report" as const, port: 1 as const },
        },
      ]
    : kind === "tail"
      ? [
          {
            position: 8,
            buttons: 0,
            origin: { kind: "initial-report" as const, port: 1 as const },
          },
        ]
      : [
          {
            position: 0,
            buttons: 3,
            origin: { kind: "initial-report" as const, port: 1 as const },
          },
          {
            position: 1,
            buttons: 3,
            origin: { kind: "initial-report" as const, port: 1 as const },
          },
        ];
}
/** One conditional authored input/counter routine; these are modeled pads, not observed play. */
export function nesTraceGameplayCartridge(
  kind: NesTraceGameplayFixtureKind = "held-a",
) {
  const fixture = nesGameplayCartridge();
  fixture.bytes[fixture.fileOffset(0x800f)] = 0x60;
  let input_branch = fixture.addresses.input_branch;
  let increment = fixture.addresses.increment;
  const stored = storedInputCondition(kind);
  if (stored !== null)
    fixture.bytes.set(stored.body, fixture.fileOffset(0x8020));
  applyMemoryFlowFixture(fixture, kind);
  if (kind === "masked-store")
    fixture.bytes.set(
      [0xad, 0x16, 0x40, 0x29, 1, 0x8d, 2, 8, 0x60],
      fixture.fileOffset(0x8020),
    );
  if (kind === "zero-offset") {
    fixture.bytes.set(
      [0xad, 0x16, 0x40, 0x29, 1, 0xf0, 0, 0xe6, 0, 0x60],
      fixture.fileOffset(0x8020),
    );
  } else if (kind === "store-load") {
    fixture.bytes.set(
      [0xad, 0x16, 0x40, 0x85, 2, 0xa5, 2, 0x29, 1, 0xf0, 2, 0xe6, 0, 0x60],
      fixture.fileOffset(0x8020),
    );
    input_branch = 0x8029;
    increment = 0x802b;
  }
  if (kind === "historical-state") {
    fixture.bytes.set(
      [0xa5, 0, 0xa2, 7, 0x86, 0, 0xc9, 2, 0xf0, 2, 0xe6, 1, 0x60],
      fixture.fileOffset(0x8020),
    );
    input_branch = 0x8028;
  } else if (kind === "interrupt-barrier") {
    fixture.bytes.set(
      [0xad, 0x16, 0x40, 0x29, 1, 0x58, 0xea, 0xc9, 1, 0x60],
      fixture.fileOffset(0x8000),
    );
    fixture.bytes.set(
      [0xc9, 1, 0xf0, 0, 0xe6, 0, 0x02],
      fixture.fileOffset(0x8050),
    );
    fixture.bytes.writeUInt16LE(0x8050, fixture.fileOffset(0xbffe));
    input_branch = 0x8052;
  }
  const request = {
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
      buttons: [
        kind === "unknown-choice" ? null : kind === "released-a" ? 0 : 1,
        null,
      ],
      strobe: ["serial-start", "ambiguous", "tail"].includes(kind)
        ? false
        : true,
      ports: [{ serial_reports: serialReports(kind) }, {}],
      dma_reads: "absent" as const,
      oam_dma_pending: { status: "none" as const },
    },
    branch_choices:
      kind === "unknown-choice"
        ? [{ address: input_branch, taken: false }]
        : [],
    max_instructions: 64,
    ...(["interrupt-barrier", "memory-flow-irq"].includes(kind)
      ? {
          cpu: {
            a: null,
            x: null,
            y: null,
            sp: 0xff,
            c: null,
            z: null,
            n: null,
            v: null,
            i: true,
          },
          initial_cpu_bus: {
            model: "nmos-6502-bus" as const,
            dma_reads: "absent" as const,
          },
          initial_interrupts: {
            model: "nmos-6502-interrupts" as const,
            external_irq: true,
            nmi_edges: "absent" as const,
            pending_irq: false,
            pending_nmi: false,
          },
        }
      : {}),
  };
  return {
    bytes: fixture.bytes,
    request,
    fileOffset: fixture.fileOffset,
    addresses: {
      ...fixture.addresses,
      input_branch,
      increment,
      root_return: 0x800f,
      masked_store: 0x8025,
    },
    expected: {
      input_button:
        kind === "serial-start"
          ? "Start"
          : ["ambiguous", "tail"].includes(kind)
            ? null
            : "A",
    },
    stored_input_condition: stored?.addresses ?? null,
  };
}
