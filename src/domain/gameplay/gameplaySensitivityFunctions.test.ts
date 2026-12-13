import { expect, it } from "vitest";
import { snesAddBits } from "../snesByteBits.js";
import type { GameplayEffect } from "./cartridgeGameplay.js";
import type { GameplayValueFlagOperation } from "./gameplayValueProvenance.js";
import { GameplaySensitivityFunctions } from "./gameplaySensitivityFunctions.js";

type Arithmetic = Extract<GameplayValueFlagOperation, { kind: "arithmetic" }>;
const fact = () => ({ value: null, bits: null });
const literal = (value: number, width: number) =>
  Array.from({ length: width }, (_, bit) => (value >>> bit) & 1);
function arithmetic(
  width: 8 | 16,
  options: {
    subtract?: boolean;
    carry?: boolean | null;
    decimal?: boolean | null;
    model?: Arithmetic["model"];
  } = {},
): Arithmetic {
  const common = {
    id: "pure-arithmetic",
    point_id: "pure-producer",
    source_refs: ["/pure/producer"],
    kind: "arithmetic" as const,
    operator: options.subtract ? ("SBC" as const) : ("ADC" as const),
    carry_in: options.carry === undefined ? false : options.carry,
    decimal_mode: options.decimal === undefined ? false : options.decimal,
    model: options.model ?? "snes-65c816",
  };
  return width === 8
    ? {
        ...common,
        width_bits: 8,
        left: [{ node_id: "left", byte_position: 0 }],
        right: [{ node_id: "right", byte_position: 0 }],
        before: [fact()],
        operand: [fact()],
        result: [fact()],
      }
    : {
        ...common,
        width_bits: 16,
        left: [
          { node_id: "left", byte_position: 0 },
          { node_id: "left", byte_position: 1 },
        ],
        right: [
          { node_id: "right", byte_position: 0 },
          { node_id: "right", byte_position: 1 },
        ],
        before: [fact(), fact()],
        operand: [fact(), fact()],
        result: [fact(), fact()],
      };
}
function flags(source: Arithmetic, left: number, right: number) {
  const functions = new GameplaySensitivityFunctions(4),
    operands = {
      left: literal(left, source.width_bits),
      right: literal(right, source.width_bits),
      inputs: [],
    },
    result = functions.operation(source, operands),
    assignment = new Map<number, boolean>();
  let value = 0;
  for (const [bit, term] of result.entries())
    if (functions.f.evaluate(term, assignment)) value |= 1 << bit;
  const tested = (flag: "c" | "z" | "n" | "v") =>
    functions.f.evaluate(
      functions.operationFlag(source, operands, flag),
      assignment,
    );
  return {
    value,
    carry: tested("c"),
    zero: tested("z"),
    negative: tested("n"),
    overflow: tested("v"),
    functions,
  };
}
function assertOracle(source: Arithmetic, left: number, right: number) {
  const full = 2 ** source.width_bits - 1,
    expected = snesAddBits(
      { known_mask: full, value: left },
      { known_mask: full, value: right },
      source.carry_in,
      source.operator === "SBC",
      source.width_bits,
      source.model === "snes-65c816" && source.decimal_mode
        ? { decimal: true }
        : {},
    ),
    actual = flags(source, left, right);
  expect({
    value: actual.value,
    carry: actual.carry,
    zero: actual.zero,
    negative: actual.negative,
    overflow: actual.overflow,
  }).toEqual({
    value: expected.bits.value,
    carry: expected.carry,
    zero: expected.conditions.zero,
    negative: expected.conditions.negative,
    overflow: expected.conditions.overflow,
  });
  expect(
    actual.functions.assumptions.map(({ parameter, value }) => [
      parameter,
      value,
    ]),
  ).toEqual([
    ["model", source.model],
    ["carry_in", source.carry_in],
    ...(source.model === "snes-65c816"
      ? [["decimal_mode", source.decimal_mode]]
      : []),
  ]);
}

it.each(["same description", Object.freeze({ id: "same description" })])(
  "uses exact parameter keys rather than identical descriptions in paired witnesses: %o",
  (description) => {
    const functions = new GameplaySensitivityFunctions<typeof description>(8),
      key = {},
      otherKey = {},
      first = functions.parameter(key, description),
      second = functions.parameter(otherKey, description);
    expect(functions.parameter(key, description)).toBe(first);
    expect(second).not.toBe(first);
    const root = functions.f.and(first[0]!, second[0]!),
      result = functions.sensitivity(root, key);
    expect([
      result.sensitive_mask,
      result.insensitive_mask,
      result.unknown_mask,
    ]).toEqual([1, 254, 0]);
    expect(result.witnesses).toHaveLength(1);
    expect(result.witnesses[0]!.other_values).toEqual([
      { parameter: description, value: 1 },
    ]);
    expect(result.witnesses[0]!.zero.truth).toBe(false);
    expect(result.witnesses[0]!.one.truth).toBe(true);
    expect(functions.parameters.map((entry) => entry.key)).toEqual([
      key,
      otherKey,
    ]);
    expect(
      functions.sensitivity(functions.f.xor(first[0]!, first[0]!), key)
        .insensitive_mask,
    ).toBe(255);
  },
);

it("shares only the same opaque key/width and reports reasons only from final function support", () => {
  const functions = new GameplaySensitivityFunctions<
      string,
      "first" | "second"
    >(8),
    key = {},
    source = functions.parameter(key, "input"),
    opaqueKey = {},
    opaque = functions.opaque("first", 8, opaqueKey);
  expect(functions.opaque("second", 8, opaqueKey)).toBe(opaque);
  expect(functions.opaque("first", 1, opaqueKey)).not.toBe(opaque);
  expect(functions.opaque("first", 8, {})).not.toBe(opaque);
  const root = functions.f.xor(source[0]!, opaque[0]!),
    result = functions.sensitivity(root, key);
  expect([
    result.sensitive_mask,
    result.insensitive_mask,
    result.unknown_mask,
  ]).toEqual([0, 0, 255]);
  expect(result.reasons).toEqual(["first", "second"]);
  const eliminated = functions.f.and(root, 0);
  expect(functions.unknownReasons(eliminated)).toEqual([]);
  expect(functions.sensitivity(eliminated, key).insensitive_mask).toBe(255);
});

function digitPairs(source: Arithmetic) {
  const width = source.width_bits,
    shift = width - 4,
    lowerLeft = width === 8 ? 9 : 0x999,
    lowerRight = width === 8 ? 7 : 0x777;
  for (let a = 0; a < 16; a++)
    for (let b = 0; b < 16; b++)
      assertOracle(source, (a << shift) | lowerLeft, (b << shift) | lowerRight);
}

it.each([8, 16] as const)(
  "matches the original arithmetic owner's %s-bit C/Z/N/V over all top A-F digits",
  (width) => {
    for (const decimal of [false, true])
      for (const subtract of [false, true])
        for (const carry of [false, true]) {
          const source = arithmetic(width, { decimal, subtract, carry });
          digitPairs(source);
        }
  },
);

it("keeps binary NES D=true flags and full word carry/borrow/sign boundaries distinct from SFC decimal", () => {
  for (const subtract of [false, true])
    for (const carry of [false, true]) {
      const nes = arithmetic(8, {
        model: "nes-2a03",
        decimal: true,
        subtract,
        carry,
      });
      for (const [left, right] of [
        [0, 0],
        [0x09, 1],
        [0x7f, 1],
        [0x80, 1],
        [255, 255],
      ])
        assertOracle(nes, left!, right!);
      for (const decimal of [false, true]) {
        const word = arithmetic(16, { decimal, subtract, carry });
        for (const [left, right] of [
          [0, 1],
          [0xffff, 1],
          [0x7fff, 1],
          [0x8000, 1],
          [0x9999, 1],
          [0xafaf, 0x1f9f],
        ])
          assertOracle(word, left!, right!);
      }
    }
});

function memory(mnemonic: "ROL" | "ROR" | "TSB" | "TRB"): GameplayEffect {
  return {
    point: {
      id: "pure-memory",
      kind: "instruction",
      address: 0x808000,
      mnemonic,
      file_offsets: [0],
      analysis_ref: "/pure/memory",
      context_ref: "/pure/memory/context",
      instruction_ref: "/pure/memory",
    },
    operation:
      mnemonic === "TSB"
        ? "bit-set"
        : mnemonic === "TRB"
          ? "bit-clear"
          : "rotate",
    width_bits: 8,
    writes: [],
    read_refs: [],
    register_inputs: [],
    operand_reads: null,
    write_facts: [],
    source_refs: ["/pure/memory"],
  };
}
it("compiles original physical-memory math without fake register nodes or native incoming carry", () => {
  const functions = new GameplaySensitivityFunctions<string>(16),
    key = {},
    inputs = functions.parameter(key, "old operand"),
    operands = { inputs, register_inputs: [] },
    rol = memory("ROL"),
    carry = functions.memoryFlag(rol, operands, "c"),
    sign = functions.memoryFlag(rol, operands, "n"),
    zero = functions.memoryFlag(rol, operands, "z");
  expect(functions.sensitivity(carry, key).sensitive_mask).toBe(128);
  expect(functions.sensitivity(sign, key).sensitive_mask).toBe(64);
  expect(functions.sensitivity(zero, key).unknown_mask).toBe(255);
  expect(functions.memory(rol, operands)).toEqual(
    functions.memory(rol, operands),
  );
  const bitOperands = { inputs: literal(0, 8), register_inputs: inputs },
    tsb = memory("TSB");
  expect(functions.memory(tsb, bitOperands)).toEqual(inputs);
  expect(
    functions.f.evaluate(
      functions.memoryFlag(tsb, bitOperands, "z"),
      new Map(),
    ),
  ).toBe(true);
  expect(
    functions.sensitivity(functions.memoryFlag(tsb, bitOperands, "n"), key)
      .unknown_mask,
  ).toBe(255);
  expect(functions.assumptions).toEqual([]);
});

it("retains unknown original C/D and propagates resource refusal without changing parameter identity", () => {
  let refuse = false;
  const failure = new Error("sensitivity result refused"),
    functions = new GameplaySensitivityFunctions<string>(16, {
      reserve(_bytes, phase) {
        if (refuse && phase === "sensitivity-witness") throw failure;
      },
    }),
    key = {},
    otherKey = {},
    source = functions.parameter(key, "first"),
    other = functions.parameter(otherKey, "second"),
    missingCarry = arithmetic(8, { carry: null }),
    missingMode = arithmetic(8, { decimal: null }),
    operands = { left: source, right: literal(1, 8), inputs: [] };
  expect(
    functions.sensitivity(
      functions.operationFlag(missingCarry, operands, "v"),
      key,
    ).reasons,
  ).toContain("unknown-carry");
  expect(
    functions.sensitivity(
      functions.operationFlag(missingMode, operands, "c"),
      key,
    ).reasons,
  ).toContain("unknown-decimal-mode");
  expect(missingCarry.carry_in).toBeNull();
  expect(missingMode.decimal_mode).toBeNull();
  const root = functions.f.and(source[0]!, other[0]!);
  refuse = true;
  expect(() => functions.sensitivity(root, key)).toThrow(failure);
  refuse = false;
  expect(functions.parameter(key, "replacement metadata")).toBe(source);
  expect(functions.sensitivity(root, key).sensitive_mask).toBe(1);
  expect(() => new GameplaySensitivityFunctions(0)).toThrow(RangeError);
  expect(() => functions.opaque("invalid-byte", 17)).toThrow(RangeError);
  expect(() => functions.parameter(null!, "invalid identity")).toThrow(
    TypeError,
  );
});
