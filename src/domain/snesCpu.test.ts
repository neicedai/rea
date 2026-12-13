import { describe, expect, it } from "vitest";
import { err, ok } from "./result.js";
import {
  advanceSnesProgramCounter,
  decodeSnesInstruction,
  initialSnesDecodeContext,
  type SnesCpuByteReader,
  type SnesCpuDecodeContext,
} from "./snesCpu.js";

const native8: SnesCpuDecodeContext = { e: false, m: true, x: true, c: true };
const bytesAt = (
  bytes: readonly number[],
  start = 0x128000,
): SnesCpuByteReader => {
  const source = new Map(
    bytes.map((value, index) => [
      advanceSnesProgramCounter(start, index),
      { value, file_offset: 512 + index },
    ]),
  );
  return (address) => {
    const byte = source.get(address);
    return byte === undefined ? err("outside fixture ROM") : ok(byte);
  };
};
const decode = (
  bytes: readonly number[],
  context = native8,
  start = 0x128000,
) => {
  const result = decodeSnesInstruction(bytesAt(bytes, start), start, context);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};

describe("65C816 opcode matrix", () => {
  it("covers all 256 documented encodings with independent WDC matrix mnemonic and byte-count goldens", () => {
    // WDC March 2024, Table 5-4. Counts assume M=X=1; no production table is imported.
    const mnemonics = [
      "BRK ORA COP ORA TSB ORA ASL ORA PHP ORA ASL PHD TSB ORA ASL ORA",
      "BPL ORA ORA ORA TRB ORA ASL ORA CLC ORA INC TCS TRB ORA ASL ORA",
      "JSR AND JSL AND BIT AND ROL AND PLP AND ROL PLD BIT AND ROL AND",
      "BMI AND AND AND BIT AND ROL AND SEC AND DEC TSC BIT AND ROL AND",
      "RTI EOR WDM EOR MVP EOR LSR EOR PHA EOR LSR PHK JMP EOR LSR EOR",
      "BVC EOR EOR EOR MVN EOR LSR EOR CLI EOR PHY TCD JML EOR LSR EOR",
      "RTS ADC PER ADC STZ ADC ROR ADC PLA ADC ROR RTL JMP ADC ROR ADC",
      "BVS ADC ADC ADC STZ ADC ROR ADC SEI ADC PLY TDC JMP ADC ROR ADC",
      "BRA STA BRL STA STY STA STX STA DEY BIT TXA PHB STY STA STX STA",
      "BCC STA STA STA STY STA STX STA TYA STA TXS TXY STZ STA STZ STA",
      "LDY LDA LDX LDA LDY LDA LDX LDA TAY LDA TAX PLB LDY LDA LDX LDA",
      "BCS LDA LDA LDA LDY LDA LDX LDA CLV LDA TSX TYX LDY LDA LDX LDA",
      "CPY CMP REP CMP CPY CMP DEC CMP INY CMP DEX WAI CPY CMP DEC CMP",
      "BNE CMP CMP CMP PEI CMP DEC CMP CLD CMP PHX STP JML CMP DEC CMP",
      "CPX SBC SEP SBC CPX SBC INC SBC INX SBC NOP XBA CPX SBC INC SBC",
      "BEQ SBC SBC SBC PEA SBC INC SBC SED SBC PLX XCE JSR SBC INC SBC",
    ].flatMap((row) => row.split(" "));
    const lengths = [
      "2222222212113334",
      "2222222213113334",
      "3242222212113334",
      "2222222213113334",
      "1222322212113334",
      "2222322213114334",
      "1232222212113334",
      "2222222213113334",
      "2232222212113334",
      "2222222213113334",
      "2222222212113334",
      "2222222213113334",
      "2222222212113334",
      "2222222213113334",
      "2222222212113334",
      "2222322213113334",
    ].flatMap((row) => [...row].map(Number));
    expect(mnemonics).toHaveLength(256);
    expect(lengths).toHaveLength(256);
    for (let opcode = 0; opcode < 256; opcode += 1) {
      const instruction = decode([opcode, 0x34, 0x12, 0x56]);
      expect({
        opcode,
        mnemonic: instruction.mnemonic,
        length: instruction.length,
      }).toEqual({
        opcode,
        mnemonic: mnemonics[opcode],
        length: lengths[opcode],
      });
      expect(instruction.source_bytes).toEqual(
        [opcode, 0x34, 0x12, 0x56]
          .slice(0, lengths[opcode])
          .map((value, index) => ({
            cpu_address: 0x128000 + index,
            file_offset: 512 + index,
            value,
          })),
      );
    }
  });
});

describe("65C816 immutable byte decoding", () => {
  it("uses M or X for each variable immediate width and reads no guessed operand", () => {
    for (const [opcodes, flag] of [
      [[0x09, 0x29, 0x49, 0x69, 0x89, 0xa9, 0xc9, 0xe9], "m"],
      [[0xa0, 0xa2, 0xc0, 0xe0], "x"],
    ] as const) {
      for (const opcode of opcodes) {
        expect(
          decode([opcode, 0x34, 0x12], { ...native8, [flag]: false })
            .operand_text,
        ).toBe("#$1234");
        let reads = 0;
        const unknown = decodeSnesInstruction(
          (address) => {
            reads += 1;
            return bytesAt([opcode, 0x34, 0x12])(address);
          },
          0x128000,
          { ...native8, [flag]: null },
        );
        expect(unknown).toMatchObject({
          ok: false,
          error: {
            reason: "unknown-width",
            required_flag: flag,
            source_bytes: [{ value: opcode }],
          },
        });
        expect(reads).toBe(1);
      }
    }
    expect(
      decode([0xc2, 0x30], { e: null, m: null, x: null, c: null }).length,
    ).toBe(2);
    expect(
      decode([0xe2, 0x30], { e: null, m: null, x: null, c: null }).length,
    ).toBe(2);
  });

  it("preserves program bank across instruction-byte and relative-PC wrap", () => {
    const instruction = decode([0x5c, 0x34, 0x12, 0x56], native8, 0x12fffe);
    expect(instruction.source_bytes.map((byte) => byte.cpu_address)).toEqual([
      0x12fffe, 0x12ffff, 0x120000, 0x120001,
    ]);
    expect(instruction.next_address).toBe(0x120002);
    expect(instruction.flow).toEqual({
      kind: "jump",
      targets: [0x561234],
      indirect: false,
    });
    expect(decode([0xd0, 0xfe], native8, 0x12ffff).flow.targets).toEqual([
      0x12ffff, 0x120001,
    ]);
    expect(decode([0x82, 0xfd, 0xff], native8, 0x128000).flow.targets).toEqual([
      0x128000,
    ]);
  });

  it("retains partial byte provenance when the following instruction byte is not ROM", () => {
    const result = decodeSnesInstruction(
      bytesAt([0x22, 0x34]),
      0x128000,
      native8,
    );
    expect(result).toMatchObject({
      ok: false,
      error: {
        address: 0x128000,
        reason: "unmapped-source",
        required_flag: null,
        source_bytes: [
          { value: 0x22, file_offset: 512 },
          { value: 0x34, file_offset: 513 },
        ],
        message: expect.stringContaining("$128002"),
      },
    });
  });

  it("distinguishes near/long/direct/indirect control transfers without reading pointers", () => {
    expect(decode([0x20, 0x34, 0x12]).flow).toEqual({
      kind: "call",
      targets: [0x121234],
      indirect: false,
    });
    expect(decode([0x22, 0x34, 0x12, 0x56]).flow).toEqual({
      kind: "call",
      targets: [0x561234],
      indirect: false,
    });
    for (const opcode of [0x6c, 0x7c, 0xdc, 0xfc])
      expect(decode([opcode, 0x34, 0x12]).flow).toEqual({
        kind: opcode === 0xfc ? "call" : "jump",
        targets: [],
        indirect: true,
      });
    for (const opcode of [0x40, 0x60, 0x6b])
      expect(decode([opcode]).flow.kind).toBe("return");
    for (const opcode of [0x00, 0x02])
      expect(decode([opcode, 0x42]).flow.kind).toBe("interrupt");
    expect(decode([0xcb]).flow.kind).toBe("wait");
    expect(decode([0xdb]).flow.kind).toBe("stop");
  });

  it("formats 65816-only addressing and block move bank order", () => {
    expect(decode([0x03, 0x34]).operand_text).toBe("$34,S");
    expect(decode([0x13, 0x34]).operand_text).toBe("($34,S),Y");
    expect(decode([0xa7, 0x34]).operand_text).toBe("[$34]");
    expect(decode([0xb7, 0x34]).operand_text).toBe("[$34],Y");
    expect(decode([0x44, 0x12, 0x56]).operand_text).toBe("$56,$12");
    expect(decode([0x54, 0x12, 0x56]).operand_text).toBe("$56,$12");
    expect(decode([0xf4, 0x34, 0x12]).operand_text).toBe("#$1234");
  });
});

describe("65C816 decode-context ownership", () => {
  it("gives reset-only defaults and preserves supplied-context omissions", () => {
    expect(initialSnesDecodeContext("reset-vector")).toEqual({
      e: true,
      m: true,
      x: true,
      c: null,
    });
    expect(initialSnesDecodeContext("caller")).toEqual({
      e: null,
      m: null,
      x: null,
      c: null,
    });
    expect(initialSnesDecodeContext("reset-vector", { c: false })).toEqual({
      e: null,
      m: null,
      x: null,
      c: false,
    });
    expect(initialSnesDecodeContext("caller", { e: true })).toEqual({
      e: true,
      m: true,
      x: true,
      c: null,
    });
  });

  it("exchanges carry and emulation and joins possible forced widths", () => {
    expect(
      decode([0xfb], { e: true, m: true, x: true, c: false }).context_after,
    ).toEqual({ e: false, m: true, x: true, c: true });
    expect(
      decode([0xfb], { e: false, m: false, x: false, c: true }).context_after,
    ).toEqual({ e: true, m: true, x: true, c: false });
    expect(
      decode([0xfb], { e: false, m: false, x: true, c: null }).context_after,
    ).toEqual({ e: null, m: null, x: true, c: false });
  });

  it("keeps emulation widths forced and native/unknown status restoration unknown", () => {
    expect(
      decode([0xc2, 0x31], { e: true, m: true, x: true, c: true })
        .context_after,
    ).toEqual({ e: true, m: true, x: true, c: false });
    expect(
      decode([0xc2, 0x30], { e: null, m: true, x: true, c: true })
        .context_after,
    ).toEqual({ e: null, m: null, x: null, c: true });
    expect(
      decode([0xe2, 0x31], { e: false, m: false, x: false, c: false })
        .context_after,
    ).toEqual({ e: false, m: true, x: true, c: true });
    for (const opcode of [0x28, 0x40]) {
      expect(decode([opcode], native8).context_after).toEqual({
        e: false,
        m: null,
        x: null,
        c: null,
      });
      expect(
        decode([opcode], { e: true, m: true, x: true, c: true }).context_after,
      ).toEqual({ e: true, m: true, x: true, c: null });
    }
  });

  it("invalidates carry for arithmetic, compare and shift without executing data", () => {
    for (const opcode of [0x69, 0xe9, 0x0a, 0x4a, 0x2a, 0x6a, 0xc9, 0xe0, 0xc0])
      expect(decode([opcode, 0x34], native8).context_after.c).toBeNull();
    expect(decode([0x18], native8).context_after.c).toBe(false);
    expect(decode([0x38], { ...native8, c: null }).context_after.c).toBe(true);
    expect(decode([0xa9, 0x34], native8).context_after.c).toBe(true);
  });
});
