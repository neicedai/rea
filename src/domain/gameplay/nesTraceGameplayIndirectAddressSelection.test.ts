import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import {
  nesPpuFixture,
  nesPpuFixtureOam,
  nesPpuFixtureState,
} from "../nesPpu.fixture.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import { nesTraceGameplayMemoryFlowIndex } from "./nesTraceGameplayMemoryFlow.js";
import {
  captureNesTraceGameplayIndirectAddressSelection,
  nesTraceGameplayIndirectRead,
} from "./nesTraceGameplayIndirectAddressSelection.js";
import {
  gameplayValueNodeInputs,
  type GameplayIndirectAddressSelection,
  type GameplayValueByte,
} from "./gameplayValueProvenance.js";

type Selection = Extract<
  GameplayIndirectAddressSelection,
  { model: "nes-2a03" }
>;
const ref = (index: number) => "/code_trace/instructions/" + index;
const readRef = (index: number, byte = 0) => ref(index) + "/data_reads/" + byte;
const writeRef = (index: number, byte = 0) => ref(index) + "/writes/" + byte;
function resolve(raw: unknown, pointer: string): unknown {
  let value = raw;
  for (const token of pointer.slice(1).split("/")) {
    const key = token.replaceAll("~1", "/").replaceAll("~0", "~");
    expect(value !== null && typeof value === "object", pointer).toBe(true);
    expect(Object.hasOwn(value as object, key), pointer).toBe(true);
    value = Reflect.get(value as object, key);
  }
  expect(value, pointer).not.toBeUndefined();
  return value;
}
async function scenario(
  program: readonly number[],
  extra: Record<string, unknown> = {},
) {
  const rom = nesPpuFixture([...program, 2]);
  for (const address of [0xc200, 0xc201, 0xc300])
    rom.bytes[rom.programOffset + address - rom.entry] = 7;
  rom.bytes[rom.programOffset + 0x80] = 0x60;
  const digest = createHash("sha256").update(rom.bytes).digest("hex"),
    path = "/synthetic/nes-pointer-selection.nes",
    derived = await deriveNesFixtureTrace(
      rom.bytes,
      rom.bytes.subarray(rom.prgOffset, rom.chrOffset),
      {
        path,
        initial: { mapper: 0 },
        cpu: { sp: 255, c: false, d: false },
        max_instructions: 64,
        ...extra,
      },
    ),
    raw = nesCodeTraceReportSchema.parse({
      artifact: { path, bytes: rom.bytes.length, sha256: digest },
      header: derived.header,
      code_trace: derived.trace,
      limitations: [
        "Authored native conditional ROM pointer selection, not observed play or bit influence.",
      ],
    });
  if (raw.code_trace.status !== "derived")
    throw new Error(raw.code_trace.reason);
  const snapshot = structuredClone(raw),
    source = adaptNesTraceGameplaySource(raw),
    values = source.value_provenance,
    selections =
      values?.address_selections?.filter(
        (selection): selection is Selection =>
          selection.addressing_mode === "indirect" &&
          selection.model === "nes-2a03",
      ) ?? [];
  expect(raw).toEqual(snapshot);
  expect(createHash("sha256").update(rom.bytes).digest("hex")).toBe(digest);
  for (const selection of selections) {
    for (const pointer of selection.source_refs) resolve(raw, pointer);
    for (const slot of selection.pointer.reads) {
      expect(resolve(raw, slot.read_ref)).toMatchObject({
        address: slot.cpu_address,
      });
      expect(
        source.nodes
          .flatMap((node) => node.accesses)
          .find((access) => access.source_ref === slot.read_ref)?.purpose,
      ).toBe("transfer");
      expect(
        source.memory_flows!.some((flow) => flow.read_ref === slot.read_ref),
      ).toBe(false);
      expect(
        values!.nodes.some(
          (node) => node.kind === "read" && node.read_ref === slot.read_ref,
        ),
      ).toBe(false);
      if (slot.flow !== null) {
        expect(slot.flow.read_ref).toBe(slot.read_ref);
        expect(resolve(raw, slot.flow.write_ref)).toMatchObject({
          address: slot.flow.address,
        });
        for (const pointer of slot.flow.source_refs) resolve(raw, pointer);
      }
    }
    expect(selection.reads).toHaveLength(1);
    expect(selection.reads[0].read_ref).toMatch(/\/data_reads\/2$/u);
    expect(resolve(raw, selection.reads[0].read_ref)).toMatchObject({
      address: selection.reads[0].cpu_address,
      file_offset: selection.reads[0].file_offset,
    });
  }
  return { raw, trace: raw.code_trace, source, values, selections };
}
type Sample = Awaited<ReturnType<typeof scenario>>;
function selected(sample: Sample) {
  const value = sample.selections[0];
  if (value === undefined)
    throw new Error("Missing original ROM pointer selection");
  return value;
}
function ancestry(sample: Sample, source: GameplayValueByte) {
  const nodes = new Map(sample.values!.nodes.map((node) => [node.id, node])),
    pending = [source],
    seen = new Set<string>(),
    found = [];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (seen.has(next.node_id)) continue;
    seen.add(next.node_id);
    const node = nodes.get(next.node_id);
    if (node === undefined) throw new Error("Missing retained source identity");
    found.push(node);
    pending.push(...gameplayValueNodeInputs(node));
  }
  return found;
}
const setup = [0xa9, 0, 0x85, 0x20, 0xa9, 0xc2, 0x85, 0x21];

it.each([
  ["LDA", 0xa1, 0xb1],
  ["ADC", 0x61, 0x71],
  ["SBC", 0xe1, 0xf1],
  ["AND", 0x21, 0x31],
  ["ORA", 0x01, 0x11],
  ["EOR", 0x41, 0x51],
  ["CMP", 0xc1, 0xd1],
] as const)(
  "keeps %s's pointer accesses separate from pre-X/post-Y and its sole numeric operand",
  async (operator, izx, izy) => {
    for (const [mode, opcode, load] of [
      ["izx", izx, 0xa6],
      ["izy", izy, 0xa4],
    ] as const) {
      const base = mode === "izx" ? 0x21 : 0x20,
        sample = await scenario(
          [
            0xa9,
            mode === "izx" ? 1 : 0,
            0x85,
            base,
            0xa9,
            0xc2,
            0x85,
            base + 1,
            load,
            2,
            0xa9,
            3,
            opcode,
            0x20,
            0xd0,
            1,
            2,
            2,
          ],
          { initial_ram: [{ address: 2, value: 1 }] },
        ),
        packet = selected(sample),
        instruction = sample.trace.instructions.find(
          (step) => step.mnemonic === operator && step.addressing_mode === mode,
        )!;
      expect(sample.selections).toHaveLength(1);
      expect(packet).toMatchObject({
        point_id: "nes-trace:" + instruction.index,
        qualification: "conditional-trace-rom-pointer-read",
        pointer: { width_bits: 16 },
        index: {
          width_bits: 8,
          register: mode === "izx" ? "x" : "y",
          stage: mode === "izx" ? "pointer-address" : "data-address",
          before: [{ value: 1 }],
        },
      });
      expect(packet.pointer.reads.map((slot) => slot.cpu_address)).toEqual([
        base,
        base + 1,
      ]);
      expect(packet.reads[0].cpu_address).toBe(0xc201);
      expect(packet.pointer.reads.map((slot) => slot.flow?.write_ref)).toEqual([
        writeRef(1),
        writeRef(3),
      ]);
      expect(
        ancestry(sample, packet.index.sources[0]!)
          .filter((node) => node.kind === "read")
          .map((node) => node.read_ref),
      ).toEqual([readRef(4)]);
      expect(
        sample.values!.nodes.flatMap((node) =>
          node.point_id === packet.point_id && node.kind === "read"
            ? [node.read_ref]
            : [],
        ),
      ).toEqual([readRef(instruction.index, 2)]);
    }
  },
);

it("preserves zero-page wraps and page-crossing operands without treating dummy bus actions as pointer reads", async () => {
  for (const [mode, program, target] of [
    [
      "izx",
      [0xa9, 0, 0x85, 255, 0xa9, 0xc2, 0x85, 0, 0xa2, 1, 0xa1, 254],
      0xc200,
    ],
    [
      "izy",
      [0xa9, 0xff, 0x85, 255, 0xa9, 0xc2, 0x85, 0, 0xa0, 1, 0xb1, 255],
      0xc300,
    ],
  ] as const) {
    const sample = await scenario([...program, 0xd0, 1, 2, 2]),
      packet = selected(sample),
      instruction = sample.trace.instructions.find(
        (step) => step.addressing_mode === mode,
      )!;
    expect(instruction.data_reads).toHaveLength(3);
    expect(packet.pointer.reads.map((slot) => slot.cpu_address)).toEqual([
      255, 0,
    ]);
    expect(packet.reads[0].cpu_address).toBe(target);
  }
});

it("retains input-derived pointer writers but uses an unrelated same-value overwrite as the last writer", async () => {
  for (const overwrite of [false, true]) {
    const sample = await scenario(
        [
          0xad,
          0x16,
          0x40,
          0x29,
          1,
          0x85,
          0x20,
          ...(overwrite ? [0xa9, 1, 0x85, 0x20] : []),
          0xa9,
          0xc2,
          0x85,
          0x21,
          0xa0,
          0,
          0xb1,
          0x20,
          0xd0,
          1,
          2,
          2,
        ],
        {
          initial_controllers: {
            model: "standard-controllers",
            strobe: true,
            buttons: [1, null],
            dma_reads: "absent",
            oam_dma_pending: { status: "none" },
          },
        },
      ),
      packet = selected(sample),
      flow = packet.pointer.reads[0].flow!,
      store = sample
        .values!.stores.flatMap((store) => store.writes)
        .find((write) => write.write_ref === flow.write_ref)!;
    expect(packet.reads[0].cpu_address).toBe(0xc201);
    expect(flow.write_ref).toBe(writeRef(overwrite ? 4 : 2));
    expect(
      ancestry(sample, store.source).some(
        (node) => node.kind === "read" && node.read_ref === readRef(0),
      ),
    ).toBe(!overwrite);
    if (overwrite)
      expect(
        sample.source.input_state_links!.some(
          (link) => link.write_ref === writeRef(2),
        ),
      ).toBe(true);
  }
});

it("keeps initial pointer reads and a native initial index without inventing writer or register sources", async () => {
  const sample = await scenario([0xb1, 0x20, 0xd0, 1, 2, 2], {
      cpu: { y: 1, sp: 255, c: false, d: false },
      initial_ram: [
        { address: 0x20, value: 0 },
        { address: 0x21, value: 0xc2 },
      ],
    }),
    packet = selected(sample);
  expect(packet.index.sources).toEqual([null]);
  expect(packet.index.before).toEqual([{ value: 1, bits: null }]);
  expect(packet.pointer.reads.map((slot) => slot.flow)).toEqual([null, null]);
  expect(packet.pointer.reads.map((slot) => slot.read_ref)).toEqual([
    readRef(0),
    readRef(0, 1),
  ]);
});

it("omits ROM selection for unresolved pointer/index or a RAM target, retaining the original numeric read", async () => {
  for (const [program, extra] of [
    [
      [0xa0, 0, 0xb1, 0x20, 0x85, 0x40],
      { initial_ram: [{ address: 0x21, value: 0xc2 }] },
    ],
    [
      [...setup, 0xad, 0x16, 0x40, 0x29, 1, 0xa8, 0xb1, 0x20, 0x85, 0x40],
      {
        initial_controllers: {
          model: "standard-controllers",
          strobe: true,
          buttons: [null, null],
          dma_reads: "absent",
          oam_dma_pending: { status: "none" },
        },
      },
    ],
    [[0xa9, 0, 0x85, 0x20, 0x85, 0x21, 0xa0, 0, 0xb1, 0x20, 0x85, 0x40], {}],
  ] as const) {
    const sample = await scenario(program, extra),
      instruction = sample.trace.instructions.find(
        (step) => step.addressing_mode === "izy",
      )!;
    expect(sample.selections).toEqual([]);
    expect(instruction.data_reads).toHaveLength(3);
    expect(instruction.data_reads[2]!.file_offset).toBeNull();
    expect(sample.values!.nodes).toContainEqual(
      expect.objectContaining({
        kind: "read",
        read_ref: readRef(instruction.index, 2),
      }),
    );
  }
});

it("binds an RMW pointer only to its final write and leaves ordinary dataflows independent", async () => {
  const sample = await scenario([
      ...setup,
      0xe6,
      0x20,
      0xa0,
      0,
      0xb1,
      0x20,
      0x85,
      0x40,
      0xa5,
      0x40,
      0xd0,
      1,
      2,
      2,
    ]),
    packet = selected(sample),
    scan = nesTraceGameplayMemoryFlowIndex(sample.trace),
    update = sample.trace.instructions.find((step) => step.mnemonic === "INC")!,
    later = sample.trace.instructions.find(
      (step) => step.mnemonic === "LDA" && step.addressing_mode === "zp",
    )!;
  expect(packet.pointer.reads[0].flow!.write_ref).toBe(
    writeRef(update.index, 1),
  );
  expect(packet.pointer.reads[0].flow!.write_ref).not.toBe(
    writeRef(update.index),
  );
  expect(sample.source.memory_flows).toEqual(scan.dataflows);
  expect(sample.source.memory_flows!.map((flow) => flow.read_ref)).toEqual([
    readRef(update.index),
    readRef(later.index),
  ]);
  expect(scan.pointerflows.size).toBe(2);
});

it("keeps phase/call cuts separate from fresh pointer reads and permits a fresh post-phase index load", async () => {
  for (const corridor of [
    [0x8e, 0x14, 0x40, 0xea],
    [0x8e, 0x14, 0x40, 0xea, 0xa4, 2],
    [0x20, 0x80, 0xc1],
  ]) {
    const sample = await scenario(
        [...setup, 0xa2, 0, 0xa4, 2, ...corridor, 0xb1, 0x20, 0xd0, 1, 2, 2],
        {
          initial_ram: [{ address: 2, value: 1 }],
          initial_ppu: nesPpuFixtureState({ oam: nesPpuFixtureOam() }),
        },
      ),
      packet = selected(sample);
    expect(packet.pointer.reads.every((slot) => slot.flow !== null)).toBe(true);
    expect(packet.index.before[0].value).toBe(1);
    if (corridor.length === 6) expect(packet.index.sources[0]).not.toBeNull();
    else expect(packet.index.sources).toEqual([null]);
  }
});

it("preserves pointer access identity when the raw boundary loses or ambiguously names a writer", async () => {
  const sample = await scenario([...setup, 0xa0, 1, 0xb1, 0x20, 0xd0, 1, 2, 2]);
  for (const kind of ["absent", "multiple", "wrong-writer"] as const) {
    const raw = structuredClone(sample.raw),
      trace = raw.code_trace;
    if (trace.status !== "derived") throw new Error("Missing authored trace");
    const instruction = trace.instructions.find(
        (step) => step.addressing_mode === "izy",
      )!,
      read = instruction.data_reads[0]!;
    if (kind === "absent") read.ram_origins = [];
    else if (kind === "multiple")
      read.ram_origins = [...read.ram_origins, ...read.ram_origins];
    else
      read.ram_origins = [
        {
          region: "internal-ram",
          byte_index: 0,
          ram_address: 0x20,
          instruction_index: 0,
          write_index: 0,
        },
      ];
    const snapshot = structuredClone(raw),
      source = adaptNesTraceGameplaySource(raw),
      packet = source.value_provenance!.address_selections!.find(
        (selection) => selection.addressing_mode === "indirect",
      );
    if (packet?.addressing_mode !== "indirect")
      throw new Error("Missing pointer reads");
    expect(packet.pointer.reads[0].flow).toBeNull();
    expect(packet.pointer.reads[0].read_ref).toBe(readRef(instruction.index));
    expect(packet.pointer.reads[1].flow).not.toBeNull();
    expect(raw).toEqual(snapshot);
  }
});

it("rejects malformed/unofficial/non-ROM shapes and precharges new representations without changing the parent", async () => {
  const sample = await scenario([...setup, 0xa0, 1, 0xb1, 0x20, 0xd0, 1, 2, 2]),
    instruction = sample.trace.instructions.find(
      (step) => step.addressing_mode === "izy",
    )!;
  for (const mode of [
    "mode",
    "unofficial",
    "short",
    "pointer-order",
    "non-ROM",
    "write",
  ] as const) {
    const bad = structuredClone(instruction);
    if (mode === "mode") bad.addressing_mode = "abs";
    else if (mode === "unofficial") bad.encoding = "unofficial";
    else if (mode === "short") bad.data_reads.pop();
    else if (mode === "pointer-order") bad.data_reads.reverse();
    else if (mode === "non-ROM") bad.data_reads[2]!.file_offset = null;
    else
      bad.writes.push({ address: 0x20, value: 0, preceded_by_cpu_write: null });
    expect(nesTraceGameplayIndirectRead(bad)).toBeUndefined();
  }
  expect(
    captureNesTraceGameplayIndirectAddressSelection(instruction, 0, undefined, {
      pointerFlows: undefined,
      allocation: undefined,
    }),
  ).toBeUndefined();
  for (const phase of [
    "nes-physical-flow-index",
    "nes-pointer-flow-entry",
    "nes-value-pointer-selection",
    "gameplay-address-selection-proof",
  ]) {
    const snapshot = structuredClone(sample.raw),
      failure = new Error(phase);
    expect(() =>
      adaptNesTraceGameplaySource(sample.raw, {
        reserve(_bytes, current) {
          if (current === phase) throw failure;
        },
      }),
    ).toThrow(failure);
    expect(sample.raw).toEqual(snapshot);
  }
});
