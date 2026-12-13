import { expect, it } from "vitest";
import { parseNesHeader } from "./nes.js";
import { deriveNesCode } from "./nesCodeDerivation.js";
import { exploreNesCode } from "./nesCodeExplorationDerivation.js";
import { exploreNesCodeInputSchema } from "./nesCodeExploration.js";
import { nesCodeTraceSchema, traceNesCodeInputSchema } from "./nesCodeTrace.js";
import type { NesCodePath } from "./nesCodeTrace.js";
import {
  nesPpuFixture,
  nesPpuFixtureOam,
  nesPpuFixtureState,
} from "./nesPpu.fixture.js";
import { namco163RamFixture } from "./nesNamco163Ram.fixture.js";

const controllers = {
  model: "standard-controllers",
  buttons: [0, 0],
  strobe: true,
  dma_reads: "absent",
  oam_dma_pending: { status: "none" },
  next_event_index: 1000,
};
function request(
  program: readonly number[],
  extra: Record<string, unknown> = {},
) {
  const fixture = nesPpuFixture([...program, 0x02]),
    parsed = parseNesHeader(fixture.bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const input = traceNesCodeInputSchema.parse({
    path: "/literal/controller-updates.nes",
    initial: { mapper: 0 },
    initial_controllers: controllers,
    cpu: { sp: 0xfd },
    max_instructions: 32,
    ...extra,
  });
  return {
    fixture,
    input,
    header: parsed.value,
    prg: fixture.bytes.subarray(fixture.prgOffset, fixture.chrOffset),
  };
}
async function run(
  program: readonly number[],
  extra: Record<string, unknown> = {},
) {
  const selected = request(program, extra),
    trace = nesCodeTraceSchema.parse(
      await deriveNesCode(selected.header, selected.prg, selected.input),
    );
  if (trace.status !== "derived") throw new Error(trace.reason);
  return { ...selected, trace };
}
function controllerTrace(trace: NesCodePath) {
  const mapped = trace.mapper_trace;
  if (
    mapped.status !== "derived" ||
    !("controller_trace" in mapped) ||
    mapped.controller_trace === null
  )
    throw new Error("Missing controller replay");
  return mapped.controller_trace;
}
function eventKinds(mapped: NesCodePath["mapper_trace"]) {
  if (mapped.status !== "derived") throw new Error(mapped.reason);
  return mapped.steps.map((step) => {
    if (!("event" in step)) throw new Error("Expected an event replay step");
    return step.event.kind;
  });
}
const update = (
  index: number,
  address: number,
  buttons: unknown,
  port = 1,
) => ({
  before_instruction_index: index,
  expected_address: address,
  port,
  buttons,
});
function semanticOam(entry: number) {
  return {
    initial_ppu: nesPpuFixtureState({
      oam: {
        ...nesPpuFixtureOam(),
        dma_pending: { status: "pending", page: 0x82 },
      },
    }),
    initial_controllers: {
      ...controllers,
      oam_dma_pending: { status: "pending", page: 0x82 },
    },
    controller_updates: [update(0, entry, 1)],
  };
}

it("preserves repeated caller updates, two ports and partial live inputs while low strobe keeps its frozen report", async () => {
  const entry = nesPpuFixture().entry,
    selected = await run(
      [
        0xad, 0x16, 0x40, 0xa9, 0, 0x8d, 0x16, 0x40, 0xad, 0x16, 0x40, 0xa9, 1,
        0x8d, 0x16, 0x40, 0xad, 0x16, 0x40, 0xad, 0x17, 0x40,
      ],
      {
        controller_updates: [
          update(0, entry, 0),
          update(0, entry, { mask: 1, value: 1 }),
          update(0, entry, { mask: 1, value: 0 }, 2),
          update(3, entry + 8, 0),
        ],
      },
    ),
    reads = selected.trace.instructions.flatMap(
      (instruction) => instruction.data_reads,
    ),
    state = controllerTrace(selected.trace);
  expect(
    reads.map((read) => ("known_bits" in read ? read.known_bits.value : null)),
  ).toEqual([1, 1, 0, 0]);
  expect(reads[1]!.mapper_origins).toMatchObject([
    {
      live: { value: 0, origin: { kind: "buttons-event", index: 1005 } },
      serial_reports: [
        {
          buttons: { mask: 1, value: 1 },
          origin: {
            kind: "latch-write",
            index: 1004,
            buttons_origin: { kind: "buttons-event", index: 1001 },
          },
        },
      ],
    },
  ]);
  expect(selected.trace.controller_updates).toEqual({
    applied: [0, 1, 2, 5].map((mapper_event_index, update_index) => ({
      update_index,
      mapper_event_index,
      before_instruction_index: update_index === 3 ? 3 : 0,
    })),
    frontier: [],
    pending: { start: 4, count: 0 },
  });
  expect(
    state.operations
      .filter((operation) => operation.kind === "controller-buttons")
      .map((operation) => operation.port),
  ).toEqual([1, 1, 2, 1]);
  expect(state.final.buttons[0]).toMatchObject({
    value: 0,
    origin: { index: 1005 },
  });
});

it("preserves omission and explicit empty selection without introducing CPU clocks", async () => {
  const program = [0xad, 0x16, 0x40],
    bus = { model: "nmos-6502-bus", dma_reads: "absent" },
    omitted = await run(program, { initial_cpu_bus: bus }),
    empty = await run(program, {
      initial_cpu_bus: bus,
      controller_updates: [],
    }),
    changed = await run(program, {
      initial_cpu_bus: bus,
      controller_updates: [update(0, omitted.fixture.entry, 1)],
    });
  expect(omitted.trace).not.toHaveProperty("controller_updates");
  expect(empty.trace.controller_updates).toEqual({
    applied: [],
    frontier: [],
    pending: { start: 0, count: 0 },
  });
  const { controller_updates: _coverage, ...withoutCoverage } = empty.trace;
  expect(withoutCoverage).toEqual(omitted.trace);
  expect(changed.trace.cpu_bus!.final).toEqual(omitted.trace.cpu_bus!.final);
  const instruction = changed.trace.instructions[0]!;
  if (!("cpu_bus_cycles" in instruction))
    throw new Error("Missing CPU bus cycles");
  expect(instruction.cpu_bus_cycles).toHaveLength(4);
});

it("stops on a wrong expected PC and leaves the full unmatched suffix pending", async () => {
  const entry = nesPpuFixture().entry,
    { trace } = await run([0xea, 0xad, 0x16, 0x40], {
      controller_updates: [update(1, entry + 2, 1), update(2, entry + 4, 0)],
    });
  expect(trace.instructions).toHaveLength(1);
  expect(trace.stop).toMatchObject({
    reason: "controller-update-mismatch",
    address: entry + 1,
    bytes_hex: "",
  });
  expect(trace.controller_updates).toEqual({
    applied: [],
    frontier: [],
    pending: { start: 0, count: 2 },
  });
  expect(controllerTrace(trace).final.buttons).toEqual([0, 0]);
  expect(controllerTrace(trace).frontier).toEqual([]);
});

it("does not stage an update at an instruction-budget boundary", async () => {
  const entry = nesPpuFixture().entry,
    { trace } = await run([0xea, 0xad, 0x16, 0x40], {
      max_instructions: 1,
      controller_updates: [update(1, entry + 1, 1)],
    });
  expect(trace.stop.reason).toBe("instruction-budget");
  expect(trace.controller_updates).toEqual({
    applied: [],
    frontier: [],
    pending: { start: 0, count: 1 },
  });
  expect(controllerTrace(trace).frontier).toEqual([]);
});

it("keeps failed instruction samples in the unapplied frontier and injects once around branch-choice retry", async () => {
  const entry = nesPpuFixture().entry,
    controller_updates = [update(0, entry, 1), update(1, entry + 2, 0)];
  for (const program of [[0x02], [0xf0, 1]]) {
    const { trace } = await run(program, { controller_updates });
    expect(trace.instructions).toEqual([]);
    expect(trace.controller_updates).toEqual({
      applied: [],
      frontier: [{ update_index: 0, before_instruction_index: 0 }],
      pending: { start: 1, count: 1 },
    });
    const state = controllerTrace(trace);
    expect(state.final.buttons).toEqual([0, 0]);
    expect(state.final.next_event_index).toBe(1000);
    expect(state.operations).toEqual([]);
    expect(state.frontier).toMatchObject([
      { kind: "controller-buttons", effects: ["buttons-update"] },
    ]);
  }
  const retried = await run([0xf0, 1, 0xea], {
    controller_updates,
    branch_choices: [{ address: entry, taken: false }],
  });
  expect(retried.trace.branch_choices_used).toBe(1);
  expect(retried.trace.controller_updates!.applied).toHaveLength(2);
  expect(
    controllerTrace(retried.trace).operations.filter(
      (operation) => operation.kind === "controller-buttons",
    ),
  ).toHaveLength(2);
});

it("rejects nonempty updates without a controller model and reserves every scheduled device event before mutation", async () => {
  const entry = nesPpuFixture().entry,
    missing = request([0xea], {
      initial_controllers: null,
      controller_updates: [update(0, entry, 1)],
    });
  expect(
    await deriveNesCode(missing.header, missing.prg, missing.input),
  ).toMatchObject({
    status: "unsupported",
    reason: expect.stringContaining("requires initial_controllers"),
  });
  const base = request([0xea], {
    max_instructions: 1,
    initial_controllers: {
      ...controllers,
      next_event_index: Number.MAX_SAFE_INTEGER - 8,
    },
  });
  expect((await deriveNesCode(base.header, base.prg, base.input)).status).toBe(
    "derived",
  );
  const scheduled = traceNesCodeInputSchema.parse({
      ...base.input,
      controller_updates: [update(0, entry, 1)],
    }),
    snapshot = JSON.stringify(scheduled);
  expect(await deriveNesCode(base.header, base.prg, scheduled)).toMatchObject({
    status: "unsupported",
    reason: expect.stringContaining("event index"),
  });
  expect(JSON.stringify(scheduled)).toBe(snapshot);
  for (const profile of [
    {
      initial_ppu: nesPpuFixtureState({
        next_event_index: Number.MAX_SAFE_INTEGER - 8,
      }),
    },
    {
      initial_apu: {
        model: "apu-registers",
        frame_clocks: "explicit",
        next_event_index: Number.MAX_SAFE_INTEGER - 8,
      },
    },
  ]) {
    const device = request([0xea], {
      ...profile,
      max_instructions: 1,
      controller_updates: [update(0, entry, 1)],
    });
    expect(
      await deriveNesCode(device.header, device.prg, device.input),
    ).toMatchObject({
      status: "unsupported",
      reason: expect.stringContaining("event index"),
    });
  }
});

it("stages ordinal zero after automatic interrupt entry and matches the actual handler PC", async () => {
  const selected = request([0xea], {
      initial_cpu_bus: { model: "nmos-6502-bus", dma_reads: "absent" },
      initial_interrupts: {
        model: "nmos-6502-interrupts",
        external_irq: false,
        pending_irq: true,
        pending_nmi: false,
        nmi_edges: "absent",
      },
    }),
    handler = selected.fixture.entry + 0x20;
  selected.fixture.bytes.writeUInt16LE(
    handler,
    selected.fixture.prgOffset + selected.fixture.prgSize - 2,
  );
  selected.fixture.bytes.set(
    [0xad, 0x16, 0x40, 0x02],
    selected.fixture.programOffset + 0x20,
  );
  const input = traceNesCodeInputSchema.parse({
      ...selected.input,
      controller_updates: [update(0, handler, 1)],
    }),
    trace = nesCodeTraceSchema.parse(
      await deriveNesCode(selected.header, selected.prg, input),
    );
  if (trace.status !== "derived" || !("interrupts" in trace))
    throw new Error("Missing automatic entry");
  expect(trace.interrupts.entries).toHaveLength(1);
  expect(trace.instructions[0]!.address).toBe(handler);
  const range = trace.interrupts.entries[0]!.mapper_event_range;
  expect(trace.controller_updates!.applied).toEqual([
    {
      update_index: 0,
      before_instruction_index: 0,
      mapper_event_index: range.start + range.count,
    },
  ]);
  const wrong = traceNesCodeInputSchema.parse({
      ...input,
      controller_updates: [update(0, selected.fixture.entry, 1)],
    }),
    mismatch = nesCodeTraceSchema.parse(
      await deriveNesCode(selected.header, selected.prg, wrong),
    );
  if (mismatch.status !== "derived") throw new Error(mismatch.reason);
  expect(mismatch.stop.reason).toBe("controller-update-mismatch");
  expect(mismatch.controller_updates).toMatchObject({
    applied: [],
    frontier: [],
    pending: { start: 0, count: 1 },
  });
});

it("commits pending ordered DMA before staging updates and leaves updates pending if DMA cannot complete", async () => {
  const entry = nesPpuFixture().entry,
    extra = {
      initial_cpu_bus: { model: "nmos-6502-bus", dma_reads: "absent" },
      initial_cpu_dma: {
        model: "oam-cpu-dma",
        region: "ntsc",
        cpu_phase: "get",
      },
      initial_ppu: nesPpuFixtureState({
        oam: {
          ...nesPpuFixtureOam(),
          dma_pending: { status: "pending", page: 0x82 },
        },
      }),
      initial_controllers: {
        ...controllers,
        oam_dma_pending: { status: "pending", page: 0x82 },
      },
      controller_updates: [update(0, entry, 1)],
    },
    { trace } = await run([0xad, 0x16, 0x40], extra);
  if (!("cpu_dma" in trace)) throw new Error("Missing DMA result");
  expect(trace.cpu_dma.transfers).toHaveLength(1);
  const range = trace.cpu_dma.transfers[0]!.mapper_event_range;
  expect(trace.controller_updates!.applied[0]!.mapper_event_index).toBe(
    range.start + range.count,
  );
  const stopped = (
    await run([0xad, 0x16, 0x40], { ...extra, max_oam_dma_source_bytes: 0 })
  ).trace;
  expect(stopped.stop.reason).toBe("oam-dma-source-budget");
  expect(stopped.controller_updates).toEqual({
    applied: [],
    frontier: [],
    pending: { start: 0, count: 1 },
  });
  expect(
    controllerTrace(stopped).frontier.every(
      (operation) => operation.kind !== "controller-buttons",
    ),
  ).toBe(true);
});

it("places semantic OAM before due updates and leaves updates pending when its source budget fails", async () => {
  const entry = nesPpuFixture().entry,
    extra = semanticOam(entry),
    { trace } = await run([0xad, 0x16, 0x40], extra),
    mapped = trace.mapper_trace;
  expect(eventKinds(mapped)).toEqual([
    "oam-dma",
    "controller-buttons",
    "cpu-read",
  ]);
  expect(trace.controller_updates!.applied).toEqual([
    { update_index: 0, before_instruction_index: 0, mapper_event_index: 1 },
  ]);
  expect(trace.instructions[0]).toHaveProperty("oam_dma_reads.length", 256);
  expect(controllerTrace(trace).final.buttons[0]).toMatchObject({
    value: 1,
    origin: { kind: "buttons-event", index: 1001 },
  });
  const failed = (
    await run([0xad, 0x16, 0x40], {
      ...extra,
      max_oam_dma_source_bytes: 0,
    })
  ).trace;
  expect(failed.stop.reason).toBe("oam-dma-source-budget");
  expect(failed.controller_updates).toEqual({
    applied: [],
    frontier: [],
    pending: { start: 0, count: 1 },
  });
  const state = controllerTrace(failed);
  expect(state.final.buttons).toEqual([0, 0]);
  expect(state.final.oam_dma_pending).toEqual({
    status: "pending",
    page: 0x82,
  });
  expect(state.frontier).toEqual([]);
});

it("keeps completed semantic packets unapplied on later instruction failure or update mismatch", async () => {
  const entry = nesPpuFixture().entry,
    extra = semanticOam(entry);
  for (const scenario of [
    { program: [0x02], mismatch: false, reason: "unsupported-opcode" },
    { program: [0xf0, 1], mismatch: false, reason: "unknown-branch" },
    { program: [0xea], mismatch: true, reason: "controller-update-mismatch" },
  ]) {
    const { trace } = await run(scenario.program, {
        ...extra,
        controller_updates: [update(0, entry + Number(scenario.mismatch), 1)],
      }),
      mapped = trace.mapper_trace,
      state = controllerTrace(trace);
    expect(trace.stop.reason).toBe(scenario.reason);
    expect(trace.stop).toHaveProperty("oam_dma_reads.length", 256);
    expect(trace.instructions).toEqual([]);
    expect(mapped).toMatchObject({ steps: [] });
    expect(state.final.buttons).toEqual([0, 0]);
    expect(state.final.oam_dma_pending).toEqual({
      status: "pending",
      page: 0x82,
    });
    expect(state.final.next_event_index).toBe(1000);
    expect(state.frontier[0]).toMatchObject({
      kind: "oam-dma",
      event_index: 1000,
    });
    expect(trace.controller_updates!.applied).toEqual([]);
    expect(trace.controller_updates!.frontier).toHaveLength(
      scenario.mismatch ? 0 : 1,
    );
    expect(trace.controller_updates!.pending).toEqual({
      start: scenario.mismatch ? 0 : 1,
      count: scenario.mismatch ? 1 : 0,
    });
    if (mapped.status !== "derived" || !("ppu_trace" in mapped))
      throw new Error("Missing semantic PPU frontier");
    expect(mapped.ppu_trace.final.oam!.dma_pending).toEqual({
      status: "pending",
      page: 0x82,
    });
  }
  const timed = (
    await run([0x02], {
      ...extra,
      initial_cpu_bus: { model: "nmos-6502-bus", dma_reads: "absent" },
      initial_cpu_dma: {
        model: "oam-cpu-dma",
        region: "ntsc",
        cpu_phase: "get",
      },
    })
  ).trace;
  expect(timed.instructions).toEqual([]);
  expect(controllerTrace(timed).final.oam_dma_pending).toEqual({
    status: "none",
  });
  expect(timed.controller_updates!.frontier).toHaveLength(1);
});

it("orders controller-only and Namco shared pending queues before the same due update", async () => {
  const entry = nesPpuFixture().entry,
    only = (
      await run([0xad, 0x16, 0x40], {
        initial_controllers: {
          ...controllers,
          oam_dma_pending: { status: "pending", page: 0x82 },
        },
        controller_updates: [update(0, entry, 1)],
      })
    ).trace;
  expect(only.controller_updates!.applied[0]!.mapper_event_index).toBe(1);
  const onlyMapped = only.mapper_trace;
  expect(eventKinds(onlyMapped)).toEqual([
    "cpu-read",
    "controller-buttons",
    "cpu-read",
  ]);
  expect(controllerTrace(only).final.oam_dma_pending).toEqual({
    status: "none",
  });
  const fixture = namco163RamFixture("saturate");
  fixture.bytes.set(
    [0xad, 0x16, 0x40, 0x02],
    fixture.prgOffset + 15 * 8192 + 0x100,
  );
  const parsed = parseNesHeader(fixture.bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const input = traceNesCodeInputSchema.parse({
      path: "/literal/namco-shared-update.nes",
      initial: {
        ...fixture.initial,
        chip_ram: { ...fixture.initial.chip_ram, oam_dma_pending: 0x48 },
      },
      initial_controllers: {
        ...controllers,
        oam_dma_pending: { status: "pending", page: 0x48 },
      },
      controller_updates: [update(0, 0xe100, 1)],
      max_instructions: 1,
    }),
    trace = nesCodeTraceSchema.parse(
      await deriveNesCode(
        parsed.value,
        fixture.bytes.subarray(
          fixture.prgOffset,
          fixture.prgOffset + fixture.prgSize,
        ),
        input,
      ),
    );
  if (trace.status !== "derived" || trace.mapper_trace.status !== "derived")
    throw new Error("Missing Namco shared-queue trace");
  expect(eventKinds(trace.mapper_trace)).toEqual([
    "cpu-read",
    "controller-buttons",
    "cpu-read",
  ]);
  expect(trace.controller_updates!.applied[0]!.mapper_event_index).toBe(1);
  expect(trace.mapper_trace.final).toMatchObject({
    chip_ram: { address_port: 255, oam_dma_pending: "none" },
  });
  expect(controllerTrace(trace).final.oam_dma_pending).toEqual({
    status: "none",
  });
});

it("replays each exploration schedule independently and never searches another path for a matching address", async () => {
  const selected = request([0xf0, 3, 0xad, 0x16, 0x40, 0xad, 0x16, 0x40]),
    input = exploreNesCodeInputSchema.parse({
      ...selected.input,
      max_paths: 3,
      max_total_instructions: 16,
      controller_updates: [
        update(0, selected.fixture.entry, 1),
        update(1, selected.fixture.entry + 2, 0),
      ],
    }),
    result = await exploreNesCode(selected.header, selected.prg, input);
  if (result.status !== "derived") throw new Error(result.reason);
  expect(result.paths).toHaveLength(3);
  const traces = result.paths.map((path) => {
    if (path.trace.status !== "derived") throw new Error(path.trace.reason);
    return path.trace;
  });
  expect(traces[0]!.controller_updates).toMatchObject({
    applied: [],
    frontier: [{ update_index: 0 }],
    pending: { start: 1, count: 1 },
  });
  const [fallthrough, taken] = traces.slice(1);
  expect(
    fallthrough!.controller_updates!.applied.map((item) => item.update_index),
  ).toEqual([0, 1]);
  expect(taken!.stop.reason).toBe("controller-update-mismatch");
  expect(taken!.controller_updates).toMatchObject({
    applied: [{ update_index: 0, mapper_event_index: 0 }],
    frontier: [],
    pending: { start: 1, count: 1 },
  });
});

it("yields during a large same-instruction update group and preserves the original caller sequence on cancellation", async () => {
  const entry = nesPpuFixture().entry,
    selected = request([0xea], {
      controller_updates: Array.from({ length: 512 }, (_, value) =>
        update(0, entry, value & 255),
      ),
    }),
    snapshot = JSON.stringify(selected.input),
    controller = new AbortController(),
    timer = setTimeout(
      () => controller.abort(new Error("update cancellation")),
      0,
    );
  try {
    await expect(
      deriveNesCode(selected.header, selected.prg, selected.input, {
        signal: controller.signal,
      }),
    ).rejects.toThrow("update cancellation");
  } finally {
    clearTimeout(timer);
  }
  expect(JSON.stringify(selected.input)).toBe(snapshot);
});

it("retains a large stopped bus group without treating external events as CPU clocks or committed state", async () => {
  const entry = nesPpuFixture().entry,
    initial_cpu_bus = { model: "nmos-6502-bus", dma_reads: "absent" },
    count = 1024,
    baseline = (await run([0x02], { initial_cpu_bus })).trace,
    { trace } = await run([0x02], {
      initial_cpu_bus,
      controller_updates: Array.from({ length: count }, (_, value) =>
        update(0, entry, value & 255),
      ),
    });
  if (
    !("cpu_bus_frontier" in trace.stop) ||
    !("cpu_bus_frontier" in baseline.stop)
  )
    throw new Error("Missing attempted opcode bus frontier");
  expect(trace.stop.reason).toBe("unsupported-opcode");
  expect(trace.stop.cpu_bus_frontier.cycles).toEqual(
    baseline.stop.cpu_bus_frontier.cycles,
  );
  expect(trace.cpu_bus!.final).toEqual(baseline.cpu_bus!.final);
  expect(
    trace.stop.cpu_bus_frontier.mapper_events.filter(
      (event) => event.kind === "controller-buttons",
    ),
  ).toHaveLength(count);
  expect(trace.controller_updates!.applied).toEqual([]);
  expect(trace.controller_updates!.frontier).toHaveLength(count);
  expect(trace.controller_updates!.pending).toEqual({ start: count, count: 0 });
  const state = controllerTrace(trace);
  expect(state.final.buttons).toEqual([0, 0]);
  expect(state.final.next_event_index).toBe(1000);
  expect(state.operations).toEqual([]);
  expect(
    state.frontier.filter(
      (operation) => operation.kind === "controller-buttons",
    ),
  ).toHaveLength(count);
});

it("commits an actual update group larger than JavaScript spread argument limits without a synthetic cap", async () => {
  const entry = nesPpuFixture().entry,
    count = 150_000,
    selected = request([0xea], {
      max_instructions: 1,
      controller_updates: Array.from({ length: count }, (_, value) =>
        update(0, entry, value & 255),
      ),
    }),
    trace = await deriveNesCode(selected.header, selected.prg, selected.input);
  if (trace.status !== "derived") throw new Error(trace.reason);
  expect(trace.instructions).toHaveLength(1);
  expect(trace.stop.reason).toBe("instruction-budget");
  expect(trace.controller_updates!.applied).toHaveLength(count);
  expect(trace.controller_updates!.applied.at(-1)).toEqual({
    update_index: count - 1,
    before_instruction_index: 0,
    mapper_event_index: count - 1,
  });
  expect(trace.controller_updates!.frontier).toEqual([]);
  expect(trace.controller_updates!.pending).toEqual({ start: count, count: 0 });
  const mapped = trace.mapper_trace;
  if (mapped.status !== "derived") throw new Error(mapped.reason);
  expect(mapped.steps).toHaveLength(count);
  const state = controllerTrace(trace);
  expect(state.operations).toHaveLength(count);
  expect(state.final.buttons[0]).toMatchObject({
    value: (count - 1) & 255,
    origin: { kind: "buttons-event", index: 1000 + count - 1 },
  });
  expect(state.final.next_event_index).toBe(1000 + count);
}, 30_000);
