import { expect, it } from "vitest";
import {
  decodeSnesInstruction,
  type SnesCpuDecodeContext,
  type SnesInstruction,
} from "./snesCpu.js";
import { ok } from "./result.js";
import { snesWrittenConditionMask } from "./snesWrittenConditionMask.js";

const native: SnesCpuDecodeContext = { e: false, m: false, x: false, c: false };
function instruction(opcode: number, operand = 0, context = native) {
  const bytes = [opcode, operand, 0, 0];
  const result = decodeSnesInstruction(
    (address) =>
      ok({ file_offset: address - 0x8000, value: bytes[address - 0x8000]! }),
    0x8000,
    context,
  );
  if (!result.ok) throw new Error(`Missing literal instruction ${opcode}`);
  return result.value;
}

// WDC opcode-grid flag effects, in opcode order. REP/SEP here have operand 00.
// Hex digits encode only C/Z/N/V, independently of decoder context changes.
const opcodeMasks = [
  "0606267606702676",
  "0666267616602676",
  "0606e676f676e676",
  "0666e6761666e676",
  "f606067606700676",
  "0666067606060676",
  "0f0f0f7f6f700f7f",
  "0fff0f7f0f660f7f",
  "0000000062600000",
  "0000000060060000",
  "6666666666666666",
  "0666666686666666",
  "7707776767607767",
  "0777076707000767",
  "7f0f7f6f6f067f6f",
  "0fff0f6f0f610f6f",
].join("");

it("classifies every opcode's architectural flag writes in byte, word and emulation decoding", () => {
  expect(opcodeMasks).toHaveLength(256);
  for (const context of [
    native,
    { ...native, m: true, x: true },
    { e: true, m: true, x: true, c: true },
  ] as const)
    for (let opcode = 0; opcode < 256; opcode++) {
      const decoded = instruction(opcode, 0, context);
      expect(
        snesWrittenConditionMask(decoded),
        `opcode ${opcode.toString(16)}`,
      ).toBe(Number.parseInt(opcodeMasks[opcode]!, 16));
    }
});

it("selects REP/SEP writes from every actual immediate without treating width or D/I bits as C/Z/N/V", () => {
  for (let operand = 0; operand < 256; operand++) {
    let expected = 0;
    for (const [pbit, supportBit] of [
      [1, 1],
      [2, 2],
      [128, 4],
      [64, 8],
    ])
      if ((operand & pbit!) !== 0) expected |= supportBit!;
    for (const opcode of [0xc2, 0xe2])
      expect(snesWrittenConditionMask(instruction(opcode, operand))).toBe(
        expected,
      );
  }
});

it("does not hide real NZ writes when width or the resulting value is unchanged or unknown", () => {
  const unknown = { e: null, m: null, x: null, c: null };
  for (let opcode = 0; opcode < 256; opcode++) {
    const decoded: SnesInstruction = {
      ...instruction(opcode),
      context_before: unknown,
      context_after: unknown,
    };
    expect(snesWrittenConditionMask(decoded)).toBe(
      Number.parseInt(opcodeMasks[opcode]!, 16),
    );
  }
  expect(snesWrittenConditionMask(instruction(0x18))).toBe(1); // already-clear C
  expect(snesWrittenConditionMask(instruction(0xa9, 0))).toBe(6); // known zero load
  expect(snesWrittenConditionMask(instruction(0xaa))).toBe(6); // even an equal TAX
  expect(snesWrittenConditionMask(instruction(0x89, 0))).toBe(2); // known zero BIT
});

it("keeps unsupported writers and missing status encodings unknown without mutating source instructions", () => {
  const original = instruction(0xea);
  const snapshot = structuredClone(original);
  expect(
    snesWrittenConditionMask({ ...original, mnemonic: "FUTURE_WRITER" }),
  ).toBeNull();
  const status = instruction(0xc2);
  expect(
    snesWrittenConditionMask({
      ...status,
      source_bytes: status.source_bytes.slice(0, 1),
    }),
  ).toBeNull();
  expect(snesWrittenConditionMask(original)).toBe(0);
  expect(original).toEqual(snapshot);
  expect(snesWrittenConditionMask(instruction(0x28))).toBe(15); // status pull writes all
  expect(snesWrittenConditionMask(instruction(0x08))).toBe(0); // push changes no CNZV
});
