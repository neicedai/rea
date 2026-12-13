import { expect, it } from "vitest";
import { discoverSnesCode } from "./snesCodeDiscoveryDerivation.js";
import { snesCodeDiscoverySchema } from "./snesCodeDiscovery.js";
import { err, ok } from "./result.js";

const literal = (wordEnable = false) => {
  const program = [
    [0x420c, 0],
    [0x2181, 0],
    [0x2182, 4],
    [0x2183, 0],
    [0x4300, 0],
    [0x4301, 0x80],
    [0x4302, 0],
    [0x4303, 0x92],
    [0x4304, 0x80],
    [0x4305, 1],
    [0x4306, 0],
    [0x420b, 1],
  ].flatMap(([address, value]) => [
    0xa9,
    value!,
    0x8f,
    address! & 255,
    address! >>> 8,
    0,
  ]);
  if (wordEnable)
    program.splice(-6, 6, 0xc2, 0x20, 0xa9, 1, 0, 0x8d, 0x0b, 0x42);
  const next = 0x808000 + program.length;
  program.push(0x22, 0, 4, 0x7e, 0xdb);
  return {
    next,
    program,
    roots: [
      {
        address: 0x808000,
        entry_source: "caller" as const,
        context: { e: false, m: true, x: true, c: false },
        stack_pointer: 0x1ff0,
        data_bank: 0,
        direct_page: 0,
        interrupt_events: [],
        hdma_events: [],
      },
    ],
  };
};

it("reads a ROM boundary opcode before MDMA and never refetches it when decoding the call", async () => {
  const { next, program, roots } = literal();
  let opcodes = 0,
    transfers = 0;
  const graph = snesCodeDiscoverySchema.parse(
    await discoverSnesCode(
      (address) => {
        if (address === next && ++opcodes !== 1)
          throw new Error("Refetched a retained opcode");
        if (address === 0x809200) {
          expect(opcodes).toBe(1);
          transfers++;
          return ok({ value: 0x6b, file_offset: address });
        }
        const value = program[address - 0x808000];
        return value === undefined
          ? err("Outside literal ROM")
          : ok({ value, file_offset: address });
      },
      roots,
      { maxWorkItems: 128 },
    ),
  );
  expect(opcodes).toBe(1);
  expect(transfers).toBe(1);
  expect(graph.prefetches[0]!.byte).toMatchObject({
    cpu_address: next,
    value: 0x22,
    source: "rom",
  });
  expect(
    graph.edges.some(
      (edge) =>
        edge.kind === "return" &&
        edge.admission === "followed" &&
        edge.frame_index !== null &&
        edge.target_address === next + 4,
    ),
  ).toBe(true);
});

it("cancels immediately after the boundary read without reading any MDMA source byte", async () => {
  const { next, program, roots } = literal();
  const controller = new AbortController();
  const cancellation = new Error("Cancel at the retained CPU boundary read");
  let opcodes = 0,
    transfers = 0;
  await expect(
    discoverSnesCode(
      (address) => {
        if (address === next) {
          opcodes++;
          controller.abort(cancellation);
        }
        if (address === 0x809200) {
          transfers++;
          return ok({ value: 0x6b, file_offset: address });
        }
        const value = program[address - 0x808000];
        return value === undefined
          ? err("Outside literal ROM")
          : ok({ value, file_offset: address });
      },
      roots,
      { maxWorkItems: 128, signal: controller.signal },
    ),
  ).rejects.toBe(cancellation);
  expect(opcodes).toBe(1);
  expect(transfers).toBe(0);
});

it("completes the word store's high write and MDMA before fetching the next ROM opcode", async () => {
  const { next, program, roots } = literal(true);
  let opcodes = 0,
    transfers = 0;
  const graph = snesCodeDiscoverySchema.parse(
    await discoverSnesCode(
      (address) => {
        if (address === next) opcodes++;
        if (address === 0x809200) {
          expect(opcodes).toBe(0);
          transfers++;
          return ok({ value: 0x6b, file_offset: address });
        }
        const value = program[address - 0x808000];
        return value === undefined
          ? err("Outside literal ROM")
          : ok({ value, file_offset: address });
      },
      roots,
      { maxWorkItems: 128 },
    ),
  );
  expect(opcodes).toBe(1);
  expect(transfers).toBe(1);
  expect(graph.prefetches).toEqual([]);
  expect(graph.dma_triggers[0]!.grace_write).toMatchObject({
    cpu_address: 0x420c,
    value: 0,
    byte_index: 1,
    definite: true,
  });
  expect(
    graph.edges.some(
      (e) =>
        e.kind === "return" &&
        e.target_address === next + 4 &&
        e.frame_index !== null &&
        e.admission === "followed",
    ),
  ).toBe(true);
});

it("cancels during word-triggered MDMA without reading the post-transfer opcode", async () => {
  const { next, program, roots } = literal(true);
  const controller = new AbortController();
  const reason = new Error("Cancel after the first word-triggered DMA read");
  let opcodes = 0,
    transfers = 0;
  await expect(
    discoverSnesCode(
      (address) => {
        if (address === next) opcodes++;
        if (address === 0x809200) {
          transfers++;
          controller.abort(reason);
          return ok({ value: 0x6b, file_offset: address });
        }
        const value = program[address - 0x808000];
        return value === undefined
          ? err("Outside literal ROM")
          : ok({ value, file_offset: address });
      },
      roots,
      { maxWorkItems: 128, signal: controller.signal },
    ),
  ).rejects.toBe(reason);
  expect(opcodes).toBe(0);
  expect(transfers).toBe(1);
});
