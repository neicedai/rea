import { expect, it } from "vitest";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesPpuFixture } from "../nesPpu.fixture.js";
import { gameplayCallContextSchema } from "./gameplayCallContext.js";
import { nesTraceGameplayCallContexts } from "./nesTraceGameplayCallContexts.js";

async function nested(overwrite = false) {
  const fixture = nesPpuFixture(),
    code = Array<number>(32).fill(0xea),
    entry = fixture.entry;
  code.splice(0, 5, 0x20, (entry + 8) & 255, (entry + 8) >> 8, 0xea, 0x02);
  code.splice(8, 4, 0x20, (entry + 16) & 255, (entry + 16) >> 8, 0x60);
  code.splice(
    16,
    overwrite ? 6 : 3,
    ...(overwrite
      ? [0xa9, (entry + 10) & 255, 0x8d, 0xfd, 0x09, 0x60]
      : [0xe6, 0x10, 0x60]),
  );
  fixture.bytes.set(code, fixture.programOffset);
  return deriveNesFixtureTrace(
    fixture.bytes,
    fixture.bytes.subarray(fixture.prgOffset, fixture.chrOffset),
    {
      path: "/synthetic/nested-stack-context.nes",
      initial: { mapper: 0 },
      cpu: { sp: 0 },
      initial_ram: [{ address: 0x10, value: 0 }],
      max_instructions: 32,
    },
  );
}

it("proves nested returns in byte order, including physical stack wraparound", async () => {
  const { trace } = await nested(),
    result = nesTraceGameplayCallContexts(trace);
  expect(trace.stop.reason).toBe("unsupported-opcode");
  expect(result.control_boundary_point_ids).toEqual([]);
  expect(result.call_contexts).toHaveLength(2);
  for (const context of result.call_contexts)
    expect(gameplayCallContextSchema.parse(context)).toEqual(context);
  const [inner, outer] = result.call_contexts;
  expect(inner).toMatchObject({
    call_point_id: "nes-trace:1",
    entry_point_id: "nes-trace:2",
    return_point_id: "nes-trace:3",
    continuation_point_id: "nes-trace:4",
    stack_pairs: [
      { byte_position: 0, address: 0x1fd },
      { byte_position: 1, address: 0x1fe },
    ],
  });
  expect(outer).toMatchObject({
    call_point_id: "nes-trace:0",
    return_point_id: "nes-trace:4",
    continuation_point_id: "nes-trace:5",
    stack_pairs: [
      { byte_position: 0, address: 0x1ff },
      { byte_position: 1, address: 0x100 },
    ],
  });
  expect(outer!.stack_pairs[0].write_ref).toBe(
    "/code_trace/instructions/0/writes/1",
  );
  expect(outer!.stack_pairs[1].write_ref).toBe(
    "/code_trace/instructions/0/writes/0",
  );
});

it("rejects stale claimed call origins after an actual same-value physical mirror overwrite", async () => {
  const { trace } = await nested(true),
    returned = trace.instructions.find(
      (instruction) => instruction.mnemonic === "RTS",
    )!;
  expect(returned.next_address).toBe(trace.instructions[1]!.address + 3);
  expect(returned.data_reads[0]!.ram_origins).toMatchObject([
    { instruction_index: 3, write_index: 0, ram_address: 0x1fd },
  ]);
  expect(nesTraceGameplayCallContexts(trace).call_contexts).toEqual([]);
  returned.data_reads[0]!.ram_origins = [
    {
      region: "internal-ram",
      ram_address: 0x1fd,
      byte_index: 0,
      instruction_index: 1,
      write_index: 1,
    },
  ];
  expect(nesTraceGameplayCallContexts(trace).call_contexts).toEqual([]);
});

it("requires the top frame, known restored SP and both exact original return-byte origins", async () => {
  const { trace } = await nested();
  const edits = [
    (copy: typeof trace) => {
      copy.instructions[3]!.cpu_after.sp = null;
    },
    (copy: typeof trace) => {
      copy.instructions[3]!.data_reads[0]!.ram_origins[0]!.byte_index = 1;
    },
    (copy: typeof trace) => {
      copy.instructions[3]!.data_reads[1]!.ram_origins = [];
    },
    (copy: typeof trace) => {
      copy.instructions[1]!.writes[1]!.value = 0;
    },
    (copy: typeof trace) => {
      copy.instructions[3]!.next_address = copy.instructions[0]!.address + 3;
    },
    (copy: typeof trace) => {
      copy.instructions[2]!.next_address++;
    },
  ];
  for (const edit of edits) {
    const copy = structuredClone(trace);
    edit(copy);
    expect(nesTraceGameplayCallContexts(copy).call_contexts).toEqual([]);
  }
});

it("does not promote a completed RTS without an examined continuation", async () => {
  const { trace } = await nested();
  trace.instructions.length = 5;
  trace.stop.address = trace.instructions[4]!.next_address;
  const result = nesTraceGameplayCallContexts(trace);
  expect(result.call_contexts.map((context) => context.call_point_id)).toEqual([
    "nes-trace:1",
  ]);
});

it("uses committed source DMA phase ownership and admits native and proof growth", async () => {
  const { trace } = await nested(),
    phases = new Set<string>();
  nesTraceGameplayCallContexts(trace, {
    reserve(_bytes, phase) {
      phases.add(phase);
    },
  });
  for (const phase of [
    "nes-source-call-indices",
    "nes-source-call-frame",
    "nes-source-call-writer",
    "nes-source-call-stack-pair",
    "nes-source-call-context",
    "nes-source-call-proof",
  ]) {
    expect(phases.has(phase)).toBe(true);
    expect(() =>
      nesTraceGameplayCallContexts(trace, {
        reserve(_bytes, current) {
          if (current === phase) throw new Error(phase);
        },
      }),
    ).toThrow(phase);
  }
  const instruction = trace.instructions[2]!;
  trace.instructions[2] = {
    ...instruction,
    mapper_event_range: { start: 0, count: 1 },
    oam_dma_reads: Array.from({ length: 256 }, (_, address) => ({
      address,
      value: null,
      file_offset: null,
      ram_origins: [],
      mapper_origins: [],
    })),
  };
  expect(nesTraceGameplayCallContexts(trace)).toEqual({
    call_contexts: [],
    control_boundary_point_ids: ["nes-trace:2"],
  });
});
