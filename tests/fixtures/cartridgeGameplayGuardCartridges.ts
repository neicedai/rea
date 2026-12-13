import { snesGameplayFixtureBytes } from "../../src/domain/gameplay/snesGameplay.fixture.js";
import { nesGameplayCartridge } from "./nesGameplayCartridge.js";

type Kind = "guarded" | "overwrite-status" | "call-boundary" | "repeated";

/** Literal machine paths; the earlier status test is not a claim about current game mode. */
function program(root: number, snes: boolean, kind: Kind) {
  const bytes: number[] = [],
    emit = (...instruction: number[]) => {
      const address = root + bytes.length;
      bytes.push(...instruction);
      return address;
    },
    status = snes ? 0x901 : 1,
    counter = snes ? 0x900 : 0,
    result = snes ? 0x902 : 2,
    opcodes = snes
      ? { load: 0xad, store: 0x8d, increment: 0xee }
      : { load: 0xa5, store: 0x85, increment: 0xe6 },
    memory = (opcode: number, address: number) =>
      snes ? emit(opcode, address & 255, address >>> 8) : emit(opcode, address),
    patch = (branch: number, target: number) => {
      bytes[branch - root + 1] = (target - branch - 2) & 255;
    };
  emit(0xa9, 1);
  const status_write = memory(opcodes.store, status);
  emit(0xa9, 2);
  const counter_write = memory(opcodes.store, counter);
  if (kind === "repeated") emit(0xa2, 2);
  const status_read = memory(opcodes.load, status);
  emit(0xc9, 1);
  const status_guard = emit(0xd0, 0);
  let overwrite: number | null = null,
    call: number | null = null;
  if (kind === "overwrite-status") {
    emit(0xa9, 0);
    overwrite = memory(opcodes.store, status);
  }
  if (kind === "call-boundary")
    call = emit(0x20, (root + 0xe0) & 255, ((root + 0xe0) >>> 8) & 255);
  const input_read = emit(0xad, snes ? 0x18 : 0x16, snes ? 0x42 : 0x40);
  emit(0x29, snes ? 0x80 : 1);
  const input_guard = emit(0xf0, 0),
    increment = memory(opcodes.increment, counter);
  let skip = root + bytes.length;
  if (kind === "repeated") {
    skip = emit(0xca);
    patch(emit(0xd0, 0), status_read);
  }
  const threshold_read = memory(opcodes.load, counter);
  emit(0xc9, kind === "repeated" ? 4 : 3);
  const threshold = emit(0xd0, 0);
  emit(0xa9, 1);
  const candidate_write = memory(opcodes.store, result),
    end = emit(snes ? 0xdb : 0x02);
  patch(status_guard, kind === "repeated" ? skip : end);
  patch(input_guard, kind === "repeated" ? skip : end);
  patch(threshold, end);
  return {
    bytes,
    root,
    addresses: {
      status_write,
      counter_write,
      status_read,
      status_guard,
      overwrite,
      call,
      input_read,
      input_guard,
      increment,
      threshold_read,
      threshold,
      candidate_write,
    },
    cells: { status, counter, result },
  };
}

export function nesGameplayGuardCartridge(kind: Kind = "guarded") {
  const fixture = nesGameplayCartridge(),
    body = program(0x8000, false, kind);
  fixture.bytes.fill(
    0x02,
    fixture.fileOffset(0x8000),
    fixture.fileOffset(0x8100),
  );
  fixture.bytes.set(body.bytes, fixture.fileOffset(body.root));
  fixture.bytes[fixture.fileOffset(0x80e0)] = 0x60;
  return {
    ...body,
    bytes: fixture.bytes,
    request: {
      initial: fixture.initial,
      entry: body.root,
      cpu: { sp: 255 },
      max_instructions: 64,
      initial_controllers: {
        model: "standard-controllers" as const,
        strobe: true,
        buttons: [1, null],
        ports: [{}, {}],
        dma_reads: "absent" as const,
        oam_dma_pending: { status: "none" as const },
      },
    },
  };
}

export function snesGameplayGuardCartridge(
  kind: Kind = "guarded",
  independent = false,
) {
  const fixture = snesGameplayFixtureBytes("threshold"),
    profiles = [
      program(0x808000, true, kind),
      ...(independent ? [program(0x808100, true, kind)] : []),
    ];
  for (const profile of profiles) {
    fixture.bytes.fill(
      0xdb,
      512 + profile.root - 0x808000,
      512 + profile.root - 0x808000 + 256,
    );
    fixture.bytes.set(profile.bytes, 512 + profile.root - 0x808000);
    fixture.bytes[512 + profile.root - 0x808000 + 0xe0] = 0x60;
  }
  return {
    ...profiles[0]!,
    bytes: fixture.bytes,
    profiles,
    request: {
      roots: profiles.map((profile) => ({
        address: profile.root,
        initial_cpu: { e: false, m: true, x: true, c: null },
        initial_stack_pointer: 0x1ff0,
        initial_data_bank: 0,
        initial_direct_page: 0,
        interrupt_events: [],
        hdma_events: [],
      })),
      max_work_items: 256,
    },
  };
}
