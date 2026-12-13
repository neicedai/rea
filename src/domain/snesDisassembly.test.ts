import { describe, expect, it } from "vitest";
import { err, ok } from "./result.js";
import {
  disassembleSnesCode,
  disassembleSnesCodeInputSchema,
  snesDisassemblySchema,
  snesInstructionSchema,
} from "./snesDisassembly.js";
import type { SnesCpuByteReader } from "./snesCpu.js";

const reader =
  (bytes: readonly number[], start = 0x008000): SnesCpuByteReader =>
  (address) => {
    const value = bytes[address - start];
    return value === undefined
      ? err("not mapped ROM")
      : ok({ file_offset: 512 + address - start, value });
  };

describe("sequential SNES code prefixes", () => {
  it("propagates width-control instructions and stops at a retained long call", () => {
    const report = disassembleSnesCode(
      reader([
        0x18, 0xfb, 0xc2, 0x30, 0xa9, 0x34, 0x12, 0xa2, 0x78, 0x56, 0xe2, 0x30,
        0xa9, 0x9a, 0x22, 0x00, 0x80, 0xc0, 0xea,
      ]),
      {
        startAddress: 0x8000,
        entrySource: "reset-vector",
        instructionCount: 64,
      },
    );
    expect(
      report.instructions.map((instruction) => [
        instruction.mnemonic,
        instruction.length,
        instruction.operand_text,
      ]),
    ).toEqual([
      ["CLC", 1, ""],
      ["XCE", 1, ""],
      ["REP", 2, "#$30"],
      ["LDA", 3, "#$1234"],
      ["LDX", 3, "#$5678"],
      ["SEP", 2, "#$30"],
      ["LDA", 2, "#$9A"],
      ["JSL", 4, "$C08000"],
    ]);
    expect(report.final_cpu).toEqual({ e: false, m: true, x: true, c: true });
    expect(report).toMatchObject({
      termination: "control-flow-boundary",
      frontier: { address: 0x800e },
      instructions: expect.any(Array),
    });
    expect(snesDisassemblySchema.parse(report)).toEqual(report);
  });

  it("retains the previous prefix and refuses unknown M/X immediates", () => {
    for (const opcode of [0xa9, 0xa2]) {
      const report = disassembleSnesCode(reader([0xea, opcode, 0x34, 0x12]), {
        startAddress: 0x8000,
        entrySource: "caller",
        instructionCount: 64,
      });
      expect(
        report.instructions.map((instruction) => instruction.mnemonic),
      ).toEqual(["NOP"]);
      expect(report).toMatchObject({
        termination: "unknown-width",
        frontier: {
          address: 0x8001,
          required_flag: opcode === 0xa9 ? "m" : "x",
          source_bytes: [
            { cpu_address: 0x8001, file_offset: 513, value: opcode },
          ],
        },
      });
    }
  });

  it("does not fetch beyond count or any control-flow boundary", () => {
    let reads = 0;
    const report = disassembleSnesCode(
      (address) => {
        reads += 1;
        return reader([0xea, 0xa9, 0x00])(address);
      },
      { startAddress: 0x8000, entrySource: "caller", instructionCount: 1 },
    );
    expect(reads).toBe(1);
    expect(report).toMatchObject({
      termination: "instruction-limit",
      frontier: { address: 0x8001, source_bytes: [] },
    });
    for (const code of [
      [0xd0, 0xfe],
      [0x20, 0x00, 0x90],
      [0x6c, 0x00, 0x90],
      [0x60],
      [0x00, 0x42],
      [0xcb],
      [0xdb],
    ]) {
      const boundary = disassembleSnesCode(reader(code), {
        startAddress: 0x8000,
        entrySource: "caller",
        instructionCount: 64,
      });
      expect(boundary.termination).toBe("control-flow-boundary");
      expect(boundary.instructions).toHaveLength(1);
    }
  });

  it("reports an unmapped starting byte and an already decoded bank cycle", () => {
    expect(
      disassembleSnesCode(() => err("WRAM is not immutable ROM"), {
        startAddress: 0x7e8000,
        entrySource: "caller",
        instructionCount: 64,
      }),
    ).toMatchObject({
      instructions: [],
      termination: "unmapped-source",
      frontier: { address: 0x7e8000, source_bytes: [] },
    });
    const cycle = disassembleSnesCode(
      (address) =>
        ok({
          value: (address & 1) === 0 ? 0xa9 : 0x00,
          file_offset: address & 0xffff,
        }),
      {
        startAddress: 0x400000,
        entrySource: "caller",
        initialCpu: { e: true },
        instructionCount: 65536,
      },
    );
    expect(cycle.instructions).toHaveLength(32768);
    expect(cycle).toMatchObject({
      termination: "bank-cycle",
      frontier: { address: 0x400000, source_bytes: [] },
    });
  });
});

describe("SNES decode assumptions", () => {
  it("rejects mismatched original byte coordinates, length, opcode and successor", () => {
    const instruction = disassembleSnesCode(reader([0xea]), {
      startAddress: 0x8000,
      entrySource: "caller",
      instructionCount: 1,
    }).instructions[0];
    if (instruction === undefined)
      throw new Error("Expected original NOP bytes");
    for (const change of [
      { opcode: 0x00 },
      { length: 2 },
      { next_address: 0x18001 },
      {
        source_bytes: [{ cpu_address: 0x8001, file_offset: 512, value: 0xea }],
      },
      { context_after: { e: true, m: null, x: true, c: null } },
    ])
      expect(
        snesInstructionSchema.safeParse({ ...instruction, ...change }).success,
      ).toBe(false);
  });

  it("rejects contradictory caller modes and real PC limits while preserving explicit nulls", () => {
    expect(
      disassembleSnesCodeInputSchema.safeParse({
        path: "game.sfc",
        initial_cpu: { e: true, m: false },
      }).success,
    ).toBe(false);
    expect(
      disassembleSnesCodeInputSchema.safeParse({
        path: "game.sfc",
        initial_cpu: { e: true, x: false },
      }).success,
    ).toBe(false);
    for (const input of [
      { instruction_count: 65537 },
      { instruction_count: 0 },
      { start_address: 0x1000000 },
      { max_file_bytes: 32767 },
    ])
      expect(
        disassembleSnesCodeInputSchema.safeParse({ path: "game.sfc", ...input })
          .success,
      ).toBe(false);
    expect(
      disassembleSnesCodeInputSchema.parse({
        path: "game.sfc",
        initial_cpu: { m: null },
      }),
    ).toMatchObject({ instruction_count: 64, initial_cpu: { m: null } });
    const report = disassembleSnesCode(reader([0xa9, 0x00]), {
      startAddress: 0x8000,
      entrySource: "reset-vector",
      initialCpu: { c: false },
      instructionCount: 64,
    });
    expect(report.initial_cpu).toEqual({ e: null, m: null, x: null, c: false });
    expect(report.termination).toBe("unknown-width");
  });
});
