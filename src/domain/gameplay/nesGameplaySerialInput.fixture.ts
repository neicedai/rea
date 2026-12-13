import { createHash } from "node:crypto";
import { nesControllerBankFixture } from "../nesControllers.fixture.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";

export type NesGameplaySerialInputKind =
  | "packed"
  | "unknown-buttons"
  | "unobserved"
  | "overwrite"
  | "carry-clobber"
  | "interrupt";

function literal(kind: NesGameplaySerialInputKind, entry: number) {
  const program: number[] = [],
    emit = (...bytes: number[]) => {
      const address = entry + program.length;
      program.push(...bytes);
      return address;
    };
  emit(0xa9, 0, 0x85, 0x10); // This root initializes its own counter.
  emit(0xa9, 1, 0x8d, 0x16, 0x40, 0x85, 0);
  emit(0x4a, 0x8d, 0x16, 0x40); // Clear strobe; sentinel 01 is already in RAM00.
  const input_read = emit(0xad, 0x16, 0x40),
    shift = emit(0x4a);
  if (kind === "carry-clobber") emit(0x18);
  let interrupt_boundary: number | null = null;
  if (kind === "interrupt") {
    interrupt_boundary = emit(0x58, 0xea);
    emit(0x02); // IRQ acceptance intervenes before this unapplied boundary.
  }
  const handler_offset = program.length,
    rotate = emit(0x26, 0);
  let loop_branch: number | null = null;
  if (kind !== "interrupt") {
    loop_branch = emit(0x90, 0);
    program[loop_branch - entry + 1] = (input_read - (loop_branch + 2)) & 255;
  }
  const overwrite = kind === "overwrite" ? emit(0xa9, 0x96, 0x85, 0) : null,
    packet_read = emit(0xa5, 0),
    input_mask = emit(0x29, kind === "interrupt" ? 1 : 0x80),
    input_branch = emit(0xf0, 2),
    increment = emit(0xe6, 0x10),
    threshold_read = emit(0xa5, 0x10),
    threshold_compare = emit(0xc9, 1),
    threshold_branch = emit(0xd0, 4);
  emit(0xa9, 1);
  const outcome_write = emit(0x85, 0x11);
  emit(0x02);
  return {
    program,
    addresses: {
      entry,
      input_read,
      shift,
      rotate,
      loop_branch,
      packet_read,
      input_mask,
      input_branch,
      increment,
      threshold_read,
      threshold_compare,
      threshold_branch,
      outcome_write,
      overwrite,
      interrupt_boundary,
      handler: kind === "interrupt" ? entry + handler_offset : null,
    },
  };
}

/** The existing executable poller supplies its cartridge; these roots keep CPU/device assumptions explicit. */
export function nesGameplaySerialInputFixtureBytes(
  kind: NesGameplaySerialInputKind = "packed",
) {
  const fixture = nesControllerBankFixture(),
    { program, addresses } = literal(kind, fixture.entry),
    uncertain = kind === "unknown-buttons" || kind === "unobserved",
    interrupt = kind === "interrupt";
  fixture.bytes.set(program, fixture.programOffset);
  if (addresses.handler !== null)
    fixture.bytes.writeUInt16LE(
      addresses.handler,
      fixture.prgOffset + fixture.prgSize - 2,
    );
  const request = {
    initial: fixture.initial,
    entry: fixture.entry,
    cpu: { sp: 0xff, i: true },
    initial_controllers: {
      model: "standard-controllers" as const,
      buttons: [
        kind === "unknown-buttons" ? null : kind === "carry-clobber" ? 0 : 0x69,
        null,
      ],
      dma_reads:
        kind === "unobserved" ? ("unobserved" as const) : ("absent" as const),
      oam_dma_pending: { status: "none" as const },
    },
    branch_choices: uncertain
      ? [{ address: addresses.input_branch, taken: false }]
      : [],
    max_instructions: 128,
    ...(interrupt
      ? {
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
  return { ...fixture, kind, program, addresses, request };
}

export async function nesGameplaySerialInputFixture(
  kind: NesGameplaySerialInputKind = "packed",
) {
  const fixture = nesGameplaySerialInputFixtureBytes(kind),
    path = `/synthetic/serial-gameplay-${kind}.nes`,
    derived = await deriveNesFixtureTrace(
      fixture.bytes,
      fixture.bytes.subarray(fixture.prgOffset, fixture.chrOffset),
      { ...fixture.request, path },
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
        "Literal conditional serial packing; no observed gameplay or confirmed game meaning.",
      ],
    });
  return { ...fixture, raw, source: adaptNesTraceGameplaySource(raw) };
}
