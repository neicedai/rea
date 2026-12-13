import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import type { z } from "zod";

import { createEvidence, type Evidence } from "../../domain/evidence.js";
import { cartridgeGameplayComparisonReportSchema } from "../../domain/gameplay/gameplayComparison.js";
import { nesCodeTraceReportSchema } from "../../domain/nesCodeTrace.js";
import {
  nesPpuFixture,
  nesPpuFixtureState,
} from "../../domain/nesPpu.fixture.js";
import { deriveNesFixtureTrace } from "../../domain/nesSource.fixture.js";
import { NES_CARTRIDGE_PROVIDER } from "../InvestigationProviders.js";
import { compareCartridgeGameplayValidated } from "./CartridgeGameplayComparisonService.js";

type Report = z.infer<typeof nesCodeTraceReportSchema>;

function authenticate(report: Report, parameters: Evidence["parameters"]) {
  return createEvidence(
    {
      path: report.artifact.path,
      sha256: report.artifact.sha256,
      format: "nes",
      architecture: "6502",
    },
    NES_CARTRIDGE_PROVIDER,
    {
      operation: "trace_nes_code",
      parameters,
      result: report,
      confidence: "derived",
      limitations: report.limitations,
    },
  );
}

/** Literal bytes run through the production CPU/device derivation, then the application boundary. */
async function source(
  fixture: ReturnType<typeof nesPpuFixture>,
  selected: Record<string, unknown> = {},
) {
  const derived = await deriveNesFixtureTrace(
    fixture.bytes,
    fixture.bytes.subarray(fixture.prgOffset, fixture.chrOffset),
    {
      path: "/alignment-source.nes",
      initial: { mapper: 0 },
      entry: fixture.entry,
      cpu: { sp: 255, i: true },
      max_instructions: 64,
      ...selected,
    },
  );
  const report = nesCodeTraceReportSchema.parse({
    artifact: {
      path: derived.input.path,
      bytes: fixture.bytes.length,
      sha256: createHash("sha256").update(fixture.bytes).digest("hex"),
    },
    header: derived.header,
    code_trace: derived.trace,
    limitations: [
      "Literal conditional source derivation; no physical gameplay observation.",
    ],
  });
  return {
    parent: authenticate(report, derived.input),
    report,
    trace: derived.trace,
  };
}

function compare(left: Evidence, right: Evidence = left) {
  const result = compareCartridgeGameplayValidated({ left, right });
  if (!result.ok) throw result.error;
  return cartridgeGameplayComparisonReportSchema.parse(
    result.value.normalized_result,
  );
}

const bus = {
  model: "nmos-6502-bus",
  dma_reads: "absent",
  next_cycle_index: 100,
};
const oam = () =>
  nesPpuFixtureState({
    oam: {
      model: "oam-memory",
      address: 0,
      retention: "stable",
      reads: "supported",
      address_writes: "uncorrupted",
      dma_pending: { status: "none" },
    },
  });

it("stops at a genuinely different MMC3 PRG view even when the fixed-bank CPU address, bytes and physical ROM offsets agree", async () => {
  const fixture = nesPpuFixture([0xea, 0x02], { mapper: 4 }),
    initial = { mapper: 4, bank_select: 6, banks: [0, 2, 4, 5, 6, 7, 0, 1] },
    left = await source(fixture, { initial }),
    right = await source(fixture, {
      initial: { ...initial, bank_select: 0x46 },
    }),
    l = left.trace.instructions[0]!,
    r = right.trace.instructions[0]!;
  expect(l.address).toBe(r.address);
  expect(l.bytes_hex).toBe(r.bytes_hex);
  expect(l.file_offsets).toEqual(r.file_offsets);
  expect(l.prg_view).not.toEqual(r.prg_view);
  const report = compare(left.parent, right.parent);
  expect(report.alignment).toMatchObject({
    paired_instruction_count: 0,
    boundary: {
      reason: "instruction-identity",
      left_index: 0,
      right_index: 0,
      left_ref: "/code_trace/instructions/0",
      right_ref: "/code_trace/instructions/0",
      left_instruction: {
        address: l.address,
        bytes_hex: l.bytes_hex,
        file_offsets: l.file_offsets,
        prg_view: l.prg_view,
      },
      right_instruction: {
        address: r.address,
        bytes_hex: r.bytes_hex,
        file_offsets: r.file_offsets,
        prg_view: r.prg_view,
      },
    },
  });
  expect(report.paired_events).toEqual([]);
  expect(report.suffixes.left.point_ids).toContain("nes-trace:0");
  expect(report.suffixes.right.point_ids).toContain("nes-trace:0");
});

it("leaves actual code fetched from caller-seeded RAM outside the synchronized ROM prefix", async () => {
  const original = await source(nesPpuFixture([0x02]), {
    entry: 0x200,
    initial_ram: [
      { address: 0x200, value: 0xea },
      { address: 0x201, value: 0x02 },
    ],
  });
  expect(original.trace.instructions[0]).toMatchObject({
    address: 0x200,
    bytes_hex: "ea",
    file_offsets: [null],
  });
  expect(original.trace.instructions[0]!.ram_origins.length).toBeGreaterThan(0);
  const report = compare(original.parent);
  expect(report.alignment).toMatchObject({
    paired_instruction_count: 0,
    boundary: {
      reason: "unsupported-code-source",
      left_index: 0,
      right_index: 0,
    },
  });
  expect(report.paired_events).toEqual([]);
  expect(report.suffixes.left.point_ids).toContain("nes-trace:0");
});

it("rejects a missing ROM fetch offset in an authenticated boundary report without inventing a RAM origin", async () => {
  const original = await source(nesPpuFixture([0xea, 0x02])),
    boundary = nesCodeTraceReportSchema.parse(
      original.parent.normalized_result,
    );
  if (boundary.code_trace.status !== "derived")
    throw new Error(boundary.code_trace.reason);
  boundary.code_trace.instructions[0]!.file_offsets = [null];
  boundary.limitations.push(
    "Authenticated boundary variant with an omitted ROM offset; this variant does not claim an independent CPU derivation.",
  );
  const variant = authenticate(boundary, original.parent.parameters),
    report = compare(original.parent, variant);
  expect(boundary.code_trace.instructions[0]!.ram_origins).toEqual([]);
  expect(report.alignment).toMatchObject({
    paired_instruction_count: 0,
    boundary: {
      reason: "unsupported-code-source",
      right_instruction: { file_offsets: [null] },
    },
  });
  expect(report.paired_events).toEqual([]);
  expect(original.trace.instructions[0]!.file_offsets).not.toContain(null);
});

it("stops before a production semantic OAM packet even when no cycle-level cpu_dma model was selected", async () => {
  const fixture = nesPpuFixture([0xa9, 0x82, 0x8d, 0x14, 0x40, 0xea, 0x02]),
    original = await source(fixture, { initial_ppu: oam() }),
    transfer = original.trace.instructions.find(
      (instruction) => "oam_dma_reads" in instruction,
    )!;
  expect("cpu_dma" in original.trace).toBe(false);
  expect(transfer).toBeDefined();
  if (!("oam_dma_reads" in transfer))
    throw new Error("Missing semantic DMA packet");
  expect(transfer.oam_dma_reads).toHaveLength(256);
  const report = compare(original.parent);
  expect(report.alignment).toMatchObject({
    paired_instruction_count: transfer.index,
    boundary: {
      reason: "dma-boundary",
      left_index: transfer.index,
      right_index: transfer.index,
      left_ref: `/code_trace/instructions/${transfer.index}/oam_dma_reads`,
      right_ref: `/code_trace/instructions/${transfer.index}/oam_dma_reads`,
    },
  });
  expect(
    report.paired_events.some((event) => event.ordinal >= transfer.index),
  ).toBe(false);
});

it("prioritizes a committed automatic IRQ entry at the last instruction boundary over both-ended", async () => {
  const fixture = nesPpuFixture([0x58, 0xea, 0xea, 0x02]);
  fixture.bytes.writeUInt16LE(
    fixture.entry + 0x100,
    fixture.prgOffset + fixture.prgSize - 2,
  );
  fixture.bytes[fixture.programOffset + 0x100] = 0x02;
  const original = await source(fixture, {
    initial_cpu_bus: bus,
    initial_interrupts: {
      model: "nmos-6502-interrupts",
      external_irq: true,
      nmi_edges: "absent",
      pending_irq: false,
      pending_nmi: false,
    },
  });
  if (!("interrupts" in original.trace))
    throw new Error("Missing production interrupt records");
  expect(original.trace.interrupts.entries).toHaveLength(1);
  const entry = original.trace.interrupts.entries[0]!;
  expect(entry.before_instruction_index).toBe(
    original.trace.instructions.length,
  );
  expect(entry.before_instruction_index).toBeGreaterThan(0);
  expect(entry.writes).toHaveLength(3);
  const report = compare(original.parent);
  expect(report.alignment).toMatchObject({
    paired_instruction_count: original.trace.instructions.length,
    boundary: {
      reason: "interrupt-boundary",
      left_index: null,
      right_index: null,
      left_ref: "/code_trace/interrupts/entries/0",
      right_ref: "/code_trace/interrupts/entries/0",
    },
  });
  expect(report.suffixes.left.point_ids).toContain("nes-trace:interrupt:0");
});

it("prioritizes a complete source OAM DMA transfer before the final unsupported opcode over both-ended", async () => {
  const original = await source(
    nesPpuFixture([0xa9, 0x82, 0x8d, 0x14, 0x40, 0x02]),
    {
      initial_ppu: oam(),
      initial_cpu_bus: bus,
      initial_cpu_dma: {
        model: "oam-cpu-dma",
        region: "ntsc",
        cpu_phase: "get",
      },
    },
  );
  if (!("cpu_dma" in original.trace))
    throw new Error("Missing production OAM transfer");
  expect(original.trace.cpu_dma.transfers).toHaveLength(1);
  const entry = original.trace.cpu_dma.transfers[0]!;
  expect(entry.before_instruction_index).toBe(
    original.trace.instructions.length,
  );
  expect(entry.before_instruction_index).toBeGreaterThan(0);
  expect(entry.writes).toHaveLength(256);
  const report = compare(original.parent);
  expect(report.alignment).toMatchObject({
    paired_instruction_count: original.trace.instructions.length,
    boundary: {
      reason: "dma-boundary",
      left_index: null,
      right_index: null,
      left_ref: "/code_trace/cpu_dma/transfers/0",
      right_ref: "/code_trace/cpu_dma/transfers/0",
    },
  });
});

function pendingDmc() {
  const origin = { kind: "initial-state" };
  return {
    model: "apu-registers",
    frame_clocks: "cpu-ordered",
    dmc_reads: "explicit",
    registers: Object.fromEntries(
      [
        [0x4010, 128],
        [0x4012, 32],
        [0x4013, 0],
        [0x4015, 16],
        [0x4017, 64],
      ].map(([address, value]) => [address!, { value, origin }]),
    ),
    dmc_remaining: { value: { min: 1, max: 1 }, origin },
    dmc_irq: { value: false, origin },
    frame_irq: { value: false, origin },
    frame_sequencer: {
      region: "ntsc",
      cpu_phase: "get",
      position: { min: 0, max: 0 },
      five_step: false,
      reset_delay: { min: 0, max: 0 },
      clock_block: 0,
    },
    dmc: {
      model: "dmc-reader-output",
      region: "ntsc",
      clocks: "cpu-ordered",
      current_address: 0xc800,
      buffer: { status: "empty" },
      shift: 0,
      bits_remaining: 8,
      silence: true,
      level: 64,
      timer_remaining: 428,
      cpu_timing: {
        model: "2a03-dmc-dma",
        stop: { status: "none" },
        request: { status: "pending", type: "load", delay: 0 },
      },
    },
  };
}

it("prioritizes a committed DMC sample at an empty final instruction prefix over both-ended", async () => {
  const fixture = nesPpuFixture([0x02]);
  fixture.bytes[fixture.prgOffset + 0x4800] = 129;
  const original = await source(fixture, {
    initial_cpu_bus: bus,
    initial_apu: pendingDmc(),
  });
  if (original.trace.cpu_bus === null || !("dmc" in original.trace.cpu_bus))
    throw new Error("Missing production DMC transfer");
  expect(original.trace.instructions).toEqual([]);
  expect(original.trace.cpu_bus.dmc.transfers).toHaveLength(1);
  expect(original.trace.cpu_bus.dmc.transfers[0]).toMatchObject({
    before_instruction_index: original.trace.instructions.length,
    outcome: "sample",
  });
  const report = compare(original.parent);
  expect(report.alignment).toMatchObject({
    paired_instruction_count: 0,
    boundary: {
      reason: "dma-boundary",
      left_index: null,
      right_index: null,
      left_ref: "/code_trace/cpu_bus/dmc/transfers/0",
      right_ref: "/code_trace/cpu_bus/dmc/transfers/0",
    },
  });
});

it("never realigns later shared ROM reads after two actual controller scenarios take divergent paths", async () => {
  const fixture = nesPpuFixture([
      0xad, 0x16, 0x40, 0x29, 1, 0xf0, 4, 0xe6, 0x10, 0xea, 0xea, 0xa5, 0x10,
      0x02,
    ]),
    controllers = {
      model: "standard-controllers",
      strobe: true,
      buttons: [1, null],
      dma_reads: "absent",
      oam_dma_pending: { status: "none" },
    },
    left = await source(fixture, {
      initial_controllers: controllers,
      initial_ram: [{ address: 0x10, value: 2 }],
    }),
    right = await source(fixture, {
      initial_controllers: { ...controllers, buttons: [0, null] },
      initial_ram: [{ address: 0x10, value: 2 }],
    }),
    l = left.trace.instructions.find(
      (instruction) => instruction.address === fixture.entry + 11,
    )!,
    r = right.trace.instructions.find(
      (instruction) => instruction.address === fixture.entry + 11,
    )!;
  expect(l.index).not.toBe(r.index);
  expect(l.file_offsets).toEqual(r.file_offsets);
  expect(l.data_reads[0]!.value).toBe(3);
  expect(r.data_reads[0]!.value).toBe(2);
  const report = compare(left.parent, right.parent);
  expect(report.alignment).toMatchObject({
    paired_instruction_count: 3,
    boundary: { reason: "continuation-divergence" },
  });
  expect(
    report.paired_events.some((event) => event.address === l.address),
  ).toBe(false);
  expect(report.suffixes.left.point_ids).toContain(`nes-trace:${l.index}`);
  expect(report.suffixes.right.point_ids).toContain(`nes-trace:${r.index}`);
  expect(report.suffixes.left.effects).toContainEqual(
    expect.objectContaining({
      operation: "increment",
      writes: [
        expect.objectContaining({ value: 2 }),
        expect.objectContaining({ value: 3 }),
      ],
    }),
  );
  expect(report.suffixes.right.effects).toEqual([]);
});
