import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesPpuFixture } from "../nesPpu.fixture.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";

const operations = [
  { name: "ASL", acc: 0x0a, memory: 0x06 },
  { name: "LSR", acc: 0x4a, memory: 0x46 },
  { name: "ROL", acc: 0x2a, memory: 0x26 },
  { name: "ROR", acc: 0x6a, memory: 0x66 },
] as const;
type Operation = (typeof operations)[number]["name"];
async function source(
  program: readonly number[],
  options?: { buttons?: number; max?: number },
) {
  const rom = nesPpuFixture([...program, 0x02]);
  const path = "/synthetic/input-bit-identities.nes";
  const { trace, header } = await deriveNesFixtureTrace(
    rom.bytes,
    rom.bytes.subarray(rom.prgOffset, rom.chrOffset),
    {
      path,
      initial: { mapper: 0 },
      cpu: { sp: 255 },
      initial_controllers: {
        model: "standard-controllers",
        strobe: true,
        buttons: [options?.buttons ?? null, null],
        dma_reads: "absent",
        oam_dma_pending: { status: "none" },
      },
      max_instructions: options?.max ?? 64,
    },
  );
  const report = nesCodeTraceReportSchema.parse({
    artifact: {
      path,
      bytes: rom.bytes.length,
      sha256: createHash("sha256").update(rom.bytes).digest("hex"),
    },
    header,
    code_trace: trace,
    limitations: ["Synthetic conditional trace, not observed hardware."],
  });
  return {
    trace,
    report,
    source: adaptNesTraceGameplaySource(report),
    entry: rom.entry,
  };
}
function integer(operation: Operation, value: number, carry: boolean): number {
  if (operation === "ASL") return (value * 2) % 256;
  if (operation === "LSR") return Math.floor(value / 2);
  if (operation === "ROL") return (value * 2 + Number(carry)) % 256;
  return Math.floor(value / 2) + Number(carry) * 128;
}
function literalMappings(operation: Operation, carry: boolean) {
  const mappings: [number, number][] = [];
  let examined = 0;
  for (let target = 0; target < 8; target++)
    for (let input = 0; input < 8; input++) {
      let equal = true;
      for (let value = 0; value < 256; value++) {
        examined++;
        if (
          ((integer(operation, value, carry) >> target) & 1) !==
          ((value >> input) & 1)
        )
          equal = false;
      }
      if (equal) mappings.push([input, target]);
    }
  return { mappings, examined };
}

it("proves moved input bits against full native-byte shift truth and selects the real final RMW write", async () => {
  let models = 0,
    examined = 0;
  for (const operation of operations)
    for (const carry of [false, true])
      for (const memory of [false, true]) {
        const { source: result, trace } = await source([
          carry ? 0x38 : 0x18,
          0xad,
          0x16,
          0x40,
          ...(memory
            ? [0x85, 0, operation.memory, 0]
            : [operation.acc, 0x85, 0]),
        ]);
        const final = memory
          ? trace.instructions.find((item) => item.mnemonic === operation.name)!
          : trace.instructions.findLast((item) => item.mnemonic === "STA")!;
        const write = `/code_trace/instructions/${final.index}/writes/${memory ? 1 : 0}`;
        const links = result.input_bit_links!.filter(
          (link) => link.write_ref === write,
        );
        const expected = literalMappings(operation.name, carry);
        examined += expected.examined;
        expect(
          links.map((link) => [link.source_bit, link.target_bit]),
          `${operation.name}/${carry}/${memory}`,
        ).toEqual(expected.mappings);
        expect(links).toHaveLength(7);
        for (const link of links) {
          expect(link.source_refs).toContain(link.input_ref);
          expect(link.source_refs).toContain(write);
          expect(link.source_refs).toContain(
            `/code_trace/instructions/${final.index}`,
          );
        }
        if (memory) {
          expect(final.writes).toHaveLength(2);
          expect(
            result.input_bit_links!.some(
              (link) =>
                link.write_ref ===
                `/code_trace/instructions/${final.index}/writes/0`,
            ),
          ).toBe(false);
        }
        models++;
      }
  expect(models).toBe(16);
  expect(examined).toBe(262144);
});

it("retains ordinary copy/mask provenance once, with the original raw-witness qualification", async () => {
  const program = [
    0xad, 0x16, 0x40, 0x29, 0xff, 0xaa, 0x86, 0, 0xa5, 0, 0x29, 1, 0x85, 1,
  ];
  const { source: result } = await source(program, { buttons: 1 });
  expect(result.input_bit_links).toEqual([]);
  expect(
    result.input_state_links!.map((link) => [
      link.address,
      link.relation,
      link.mask,
    ]),
  ).toEqual([
    [0, "local-masked-copy", 255],
    [1, "local-masked-copy", 1],
  ]);
  expect(
    new Set(result.input_state_links!.map((link) => link.input_ref)).size,
  ).toBe(1);
  const unknown = await source(program);
  expect(
    unknown.trace.instructions.find(
      (item) => item.mnemonic === "LDA" && item.addressing_mode === "zp",
    )!.data_reads[0]!.ram_origins,
  ).toEqual([]);
  expect(
    unknown.source.input_state_links!.map((link) => [link.address, link.mask]),
  ).toEqual([[0, 255]]);
  expect(unknown.source.input_bit_links).toEqual([]);
});

it("keeps the actual carry identity across a followed branch while a same-value carry write destroys it", async () => {
  const prefix = [0xa9, 0, 0x85, 0, 0xad, 0x16, 0x40, 0x4a];
  const { source: continued, trace } = await source(
    [...prefix, 0x90, 1, 0xea, 0x26, 0],
    { buttons: 0 },
  );
  const rotate = trace.instructions.find((item) => item.mnemonic === "ROL")!;
  const branch = trace.instructions.find((item) => item.mnemonic === "BCC")!;
  const links = continued.input_bit_links!.filter(
    (link) =>
      link.write_ref === `/code_trace/instructions/${rotate.index}/writes/1`,
  );
  expect(links).toHaveLength(1);
  expect(links[0]).toMatchObject({ source_bit: 0, target_bit: 0 });
  expect(links[0]!.source_refs).toContain(
    `/code_trace/instructions/${branch.index}`,
  );
  expect(branch.cpu_after.c).toBe(false);
  for (const clobber of [[0x18], [0x38], [0xc9, 0]]) {
    const { source: killed } = await source([...prefix, ...clobber, 0x26, 0], {
      buttons: 0,
    });
    expect(killed.input_bit_links).toEqual([]);
  }
  const cut = await source([...prefix, 0x26, 0], { max: 4 });
  expect(cut.trace.instructions.some((item) => item.mnemonic === "ROL")).toBe(
    false,
  );
  expect(cut.source.input_bit_links).toEqual([]);
});

it("ends the new input identity at calls, returns and jumps without borrowing a preserved carry value", async () => {
  const { entry } = nesPpuFixture([]);
  const low = (address: number) => [address & 255, address >> 8];
  const models = [
    [
      0xa9,
      0,
      0x85,
      0,
      0xad,
      0x16,
      0x40,
      0x4a,
      0x20,
      ...low(entry + 14),
      0x26,
      0,
      2,
      0xea,
      0x60,
    ],
    [
      0xa9,
      0,
      0x85,
      0,
      0x20,
      ...low(entry + 10),
      0x26,
      0,
      2,
      0xad,
      0x16,
      0x40,
      0x4a,
      0x60,
    ],
    [
      0xa9,
      0,
      0x85,
      0,
      0xad,
      0x16,
      0x40,
      0x4a,
      0x4c,
      ...low(entry + 12),
      0xea,
      0x26,
      0,
    ],
  ];
  for (const program of models) {
    const { source: result, trace } = await source(program, { buttons: 1 });
    expect(trace.instructions.some((item) => item.mnemonic === "ROL")).toBe(
      true,
    );
    expect(result.input_bit_links).toEqual([]);
  }
});

it("does not inherit input bits from a stale dummy-write witness or a same-value replacement", async () => {
  const original = await source(
    [0xa9, 0, 0x85, 0, 0xad, 0x16, 0x40, 0x4a, 0x26, 0, 0xa5, 0, 0x85, 1],
    { buttons: 0 },
  );
  const rotate = original.trace.instructions.find(
    (item) => item.mnemonic === "ROL",
  )!;
  const store = original.trace.instructions.findLast(
    (item) => item.mnemonic === "STA",
  )!;
  const output = `/code_trace/instructions/${store.index}/writes/0`;
  expect(
    original.source.input_bit_links!.some((link) => link.write_ref === output),
  ).toBe(true);
  const forged = structuredClone(original.report);
  if (forged.code_trace.status !== "derived")
    throw new Error("Expected actual trace");
  const read = forged.code_trace.instructions.find(
    (item) => item.mnemonic === "LDA" && item.addressing_mode === "zp",
  )!.data_reads[0]!;
  const origin = read.ram_origins[0]!;
  if (!("instruction_index" in origin))
    throw new Error("Expected actual instruction writer");
  expect(origin.instruction_index).toBe(rotate.index);
  expect(origin.write_index).toBe(1);
  origin.write_index = 0;
  expect(
    adaptNesTraceGameplaySource(forged).input_bit_links!.some(
      (link) => link.write_ref === output,
    ),
  ).toBe(false);
  const replaced = await source(
    [
      0xa9, 0, 0x85, 0, 0xad, 0x16, 0x40, 0x4a, 0x26, 0, 0xa9, 0, 0x85, 0, 0xa5,
      0, 0x85, 1,
    ],
    { buttons: 0 },
  );
  const replacement = replaced.trace.instructions.findLast(
    (item) => item.mnemonic === "STA",
  )!;
  expect(
    replaced.source.input_bit_links!.some(
      (link) =>
        link.write_ref ===
        `/code_trace/instructions/${replacement.index}/writes/0`,
    ),
  ).toBe(false);
  const inconsistent = structuredClone(original.report);
  if (inconsistent.code_trace.status !== "derived")
    throw new Error("Expected actual trace");
  const shifted = inconsistent.code_trace.instructions.find(
    (item) => item.mnemonic === "LSR",
  )!;
  shifted.bytes_hex = "EA";
  expect(adaptNesTraceGameplaySource(inconsistent).input_bit_links).toEqual([]);
});

it("retains actual two-read Boolean functions through memory, shifts and carry without calling formulas byte copies", async () => {
  const prefix = [0xad, 0x16, 0x40, 0x85, 0, 0xad, 0x16, 0x40, 0x85, 1];
  for (const model of [
    { body: [0x45, 0, 0x25, 1], table: 2 },
    { body: [0x45, 0, 0x25, 0], table: 4 },
    { body: [0x25, 0], table: 8 },
    { body: [0x45, 0], table: 6 },
    { body: [0x05, 0], table: 14 },
    { body: [0x45, 0, 0x49, 0xff], table: 9 },
    { body: [0xa5, 0, 0x49, 0xff, 0x25, 1], table: 2 },
  ]) {
    const { source: result, trace } = await source([
      ...prefix,
      ...model.body,
      0x85,
      2,
    ]);
    const store = trace.instructions.findLast(
      (item) => item.mnemonic === "STA",
    )!;
    const write_ref = `/code_trace/instructions/${store.index}/writes/0`;
    const pairs = result.input_pair_links!.filter(
      (pair) => pair.write_ref === write_ref,
    );
    expect(pairs).toHaveLength(8);
    expect(
      pairs.every(
        (pair) =>
          pair.truth_table === model.table &&
          pair.earlier_source_bit === pair.target_bit &&
          pair.later_source_bit === pair.target_bit,
      ),
    ).toBe(true);
    expect(
      result.input_state_links!.some((link) => link.write_ref === write_ref),
    ).toBe(false);
    expect(
      result.input_bit_links!.some((link) => link.write_ref === write_ref),
    ).toBe(false);
    for (const pair of pairs)
      expect(pair.source_refs).toEqual(
        expect.arrayContaining([
          pair.earlier_input_ref,
          pair.later_input_ref,
          write_ref,
        ]),
      );
  }
  const carried = await source([
    0xa9,
    0,
    0x85,
    3,
    ...prefix,
    0x45,
    0,
    0x25,
    1,
    0x29,
    1,
    0x4a,
    0x26,
    3,
    0xa5,
    3,
    0x85,
    4,
  ]);
  const result = carried.trace.instructions.findLast(
    (item) => item.mnemonic === "STA",
  )!;
  expect(
    carried.source.input_pair_links!.filter(
      (pair) =>
        pair.write_ref === `/code_trace/instructions/${result.index}/writes/0`,
    ),
  ).toMatchObject([
    {
      truth_table: 2,
      earlier_source_bit: 0,
      later_source_bit: 0,
      target_bit: 0,
    },
  ]);
});
