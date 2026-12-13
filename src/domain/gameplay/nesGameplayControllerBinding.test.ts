import { expect, it } from "vitest";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesPpuFixture } from "../nesPpu.fixture.js";
import { NesCpuIoBus } from "../nesCpuIoBus.js";
import { nesCpuIoStateSchema, readNesHeldController } from "../nesCpuIo.js";
import type { NesDataRead } from "../nesCodeTrace.js";
import {
  nesControllersStateSchema,
  type NesControllersState,
} from "../nesControllers.js";
import type { GameplayInputBinding } from "./cartridgeGameplay.js";
import { nesGameplayControllerBinding } from "./nesGameplayControllerBinding.js";

const buttons = ["A", "B", "Select", "Start", "Up", "Down", "Left", "Right"];
const controls = (
  position = 0,
  strobe: boolean | null = false,
): NesControllersState =>
  nesControllersStateSchema.parse({
    model: "standard-controllers",
    buttons: [null, null],
    strobe,
    dma_reads: "absent",
    oam_dma_pending: { status: "none" },
    ports: [1, 2].map((port) => ({
      serial_reports: [
        {
          position,
          buttons: null,
          origin: { kind: "initial-report", port },
        },
      ],
    })),
  });
async function source(
  program: number[],
  initialControllers: unknown = controls(),
) {
  const fixture = nesPpuFixture([...program, 0x60]),
    result = await deriveNesFixtureTrace(
      fixture.bytes,
      fixture.bytes.subarray(fixture.prgOffset, fixture.chrOffset),
      {
        path: "/synthetic/controller-binding.nes",
        initial: { mapper: 0 },
        initial_controllers: initialControllers,
        max_instructions: 64,
      },
    );
  return result.trace.instructions.flatMap((instruction, index) =>
    instruction.data_reads.flatMap((read, readIndex) =>
      read.address !== 0x4016 && read.address !== 0x4017
        ? []
        : [
            {
              read,
              ref: `/code_trace/instructions/${index}/data_reads/${readIndex}`,
            },
          ],
    ),
  );
}
function referencesExist(
  read: NesDataRead,
  ref: string,
  binding: GameplayInputBinding,
) {
  for (const pointer of binding.source_refs) {
    expect(pointer.startsWith(ref)).toBe(true);
    let value: unknown = read;
    for (const part of pointer.slice(ref.length).split("/").slice(1)) {
      expect(value, pointer).not.toBeNull();
      expect(typeof value, pointer).toBe("object");
      value = (value as Record<string, unknown>)[part];
    }
    expect(value, pointer).not.toBeUndefined();
  }
}
function projected(read: NesDataRead) {
  const bus = new NesCpuIoBus(
      nesCpuIoStateSchema.parse({
        model: "2a03-io",
        controller_clocking: "contiguous",
        active_controller: 0,
      }),
    ),
    direct = bus.project(read, 100, 31, false);
  bus.state = direct.state;
  const held = readNesHeldController({
      kind: "controller-hold",
      address: 0x4016,
      held: bus.state.held_controller!,
    }),
    heldRead: NesDataRead = {
      address: held.address,
      value: held.value,
      ...("known_bits" in held ? { known_bits: held.known_bits } : {}),
      file_offset: null,
      ram_origins: [],
      mapper_origins: [{ ...held.source, byte_index: 0 }],
    };
  return {
    direct: direct.read,
    held: heldRead,
    wrappedHeld: bus.project(heldRead, 101, 31, false).read,
  };
}
it("binds all eight serial positions independently on both ports from an actual source trace and leaves tail bits unnamed", async () => {
  const reads = await source(
    Array.from({ length: 9 }, () => [
      0xad, 0x16, 0x40, 0xad, 0x17, 0x40,
    ]).flat(),
  );
  expect(reads).toHaveLength(18);
  for (const [index, { read, ref }] of reads.entries()) {
    const binding = nesGameplayControllerBinding(read, ref),
      position = Math.floor(index / 2);
    if (position === 8) expect(binding).toBeNull();
    else {
      expect(binding).toMatchObject({
        access_ref: ref,
        model: "standard-controllers",
        port: index % 2 === 0 ? 1 : 2,
        button: buttons[position],
        mask: 1,
        qualification: "conditional-trace-sample",
      });
      referencesExist(read, ref, binding!);
    }
  }
});
it("uses live A at high strobe and admits unknown strobe only when every branch still names A", async () => {
  for (const strobe of [true, null] as const) {
    const { read, ref } = (
      await source([0xad, 0x16, 0x40], controls(0, strobe))
    )[0]!;
    expect(nesGameplayControllerBinding(read!, ref!)).toMatchObject({
      button: "A",
    });
  }
  const uncertain = controls(1, null);
  uncertain.buttons = [0, 0];
  for (const port of uncertain.ports) port.serial_reports[0]!.buttons = 0;
  const { read, ref } = (await source([0xad, 0x16, 0x40], uncertain))[0]!;
  expect(read).toMatchObject({ known_bits: { mask: 1, value: 0 } });
  expect(nesGameplayControllerBinding(read!, ref!)).toBeNull();
});
it("does not name equal numeric bits from ambiguous serial positions", async () => {
  const ambiguous = controls();
  ambiguous.buttons = [0, 0];
  ambiguous.ports[0]!.serial_reports = [0, 1].map((position) => ({
    position,
    buttons: 0,
    origin: { kind: "initial-report", port: 1 },
  }));
  const { read, ref } = (await source([0xad, 0x16, 0x40], ambiguous))[0]!;
  expect(read).toMatchObject({ known_bits: { mask: 1, value: 0 } });
  expect(nesGameplayControllerBinding(read!, ref!)).toBeNull();
});
it("preserves complete CPU-I/O and held-controller source paths produced from a real controller read", async () => {
  const { read, ref } = (await source([0xad, 0x16, 0x40], controls(3)))[0]!,
    samples = projected(read!);
  for (const sample of Object.values(samples)) {
    const binding = nesGameplayControllerBinding(sample, ref!);
    expect(binding).toMatchObject({
      port: 1,
      button: "Start",
      qualification: "conditional-trace-sample",
    });
    referencesExist(sample, ref!, binding!);
  }
  expect(
    nesGameplayControllerBinding(samples.wrappedHeld, ref!)!.source_refs,
  ).toContain(
    `${ref}/mapper_origins/0/device_source/held/source/serial_reports/0/origin`,
  );
});
it("rejects conflicting address/port or byte origins instead of trusting sampled values", async () => {
  const { read, ref } = (await source([0xad, 0x16, 0x40], controls(3)))[0]!;
  for (const change of [
    (sample: NesDataRead) => {
      sample.address = 0x4017;
    },
    (sample: NesDataRead) => {
      sample.file_offset = 16;
    },
    (sample: NesDataRead) => {
      sample.mapper_origins[0]!.byte_index = 1;
    },
    (sample: NesDataRead) => {
      sample.mapper_origins.push(structuredClone(sample.mapper_origins[0]!));
    },
    (sample: NesDataRead) => {
      const origin = sample.mapper_origins[0]!;
      if (origin.kind === "standard-controller") origin.live.origin.port = 2;
    },
    (sample: NesDataRead) => {
      const origin = sample.mapper_origins[0]!;
      if (origin.kind === "standard-controller")
        origin.serial_reports[0]!.origin.port = 2;
    },
  ]) {
    const sample = structuredClone(read!);
    change(sample);
    expect(nesGameplayControllerBinding(sample, ref!)).toBeNull();
  }
  expect(
    nesGameplayControllerBinding({ ...read!, value: 255 }, ref!),
  ).toMatchObject({ button: "Start" });
});
it("rejects open-bus wrappers and missing held source even when a pin value is known", async () => {
  const { read, ref } = (await source([0xad, 0x16, 0x40], controls(3)))[0]!,
    samples = projected(read!);
  for (const operation of [
    "open-bus",
    "external-open-bus",
    "apu-status",
  ] as const) {
    const sample = structuredClone(samples.direct),
      origin = sample.mapper_origins[0]!;
    if (origin.kind !== "cpu-io")
      throw new Error("Missing actual CPU-I/O wrapper");
    origin.operation = operation;
    expect(nesGameplayControllerBinding(sample, ref!)).toBeNull();
  }
  const held = structuredClone(samples.held),
    origin = held.mapper_origins[0]!;
  if (origin.kind !== "held-controller")
    throw new Error("Missing production held source");
  origin.held.source = null;
  origin.held.pin_value = { mask: 1, value: 1 };
  expect(nesGameplayControllerBinding(held, ref!)).toBeNull();
  const wrongAddress = structuredClone(samples.held),
    wrong = wrongAddress.mapper_origins[0]!;
  if (wrong.kind !== "held-controller")
    throw new Error("Missing production held source");
  wrong.address = 0x4017;
  expect(nesGameplayControllerBinding(wrongAddress, ref!)).toBeNull();
});
