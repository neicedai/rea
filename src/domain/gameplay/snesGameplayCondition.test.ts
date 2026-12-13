import { expect, it } from "vitest";
import { gameplayConditionSchema } from "./cartridgeGameplay.js";
import {
  snesGameplayFixture,
  type SnesGameplayFixtureKind,
} from "./snesGameplay.fixture.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";

async function branchCase(kind: SnesGameplayFixtureKind) {
  const { report } = await snesGameplayFixture(kind),
    source = adaptSnesGameplaySource(report),
    conditions = source.transfers
      .filter(
        (edge) =>
          edge.kind === "branch-taken" || edge.kind === "branch-not-taken",
      )
      .map((edge) => gameplayConditionSchema.parse(edge.condition));
  expect(conditions.length).toBeGreaterThan(0);
  expect(
    conditions.every(
      (condition) => condition.outcome_basis === "source-condition",
    ),
  ).toBe(true);
  return { report, source, conditions };
}

it("retains 8/16-bit unsigned thresholds and complementary branch predicates", async () => {
  for (const [kind, width_bits] of [
    ["threshold", 8],
    ["word-step", 16],
  ] as const) {
    const { conditions } = await branchCase(kind);
    expect(conditions.map((condition) => condition.predicate)).toEqual(
      expect.arrayContaining([
        {
          kind: "comparison",
          width_bits,
          operator: "unsigned-lt",
          operand: {
            origin: "immediate",
            known_mask: width_bits === 8 ? 255 : 65535,
            value: 5,
          },
        },
        expect.objectContaining({ operator: "unsigned-ge", width_bits }),
      ]),
    );
  }
  const cpx = await branchCase("predicate-cpx"),
    cpy = await branchCase("predicate-cpy-word");
  expect(cpx.conditions.map((condition) => condition.predicate)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "comparison",
        width_bits: 8,
        operator: "eq",
        operand: { origin: "immediate", known_mask: 255, value: 128 },
      }),
      expect.objectContaining({ operator: "ne" }),
    ]),
  );
  expect(cpy.conditions.map((condition) => condition.predicate)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "comparison",
        width_bits: 16,
        operator: "ne",
        operand: { origin: "immediate", known_mask: 65535, value: 32768 },
      }),
    ]),
  );
});

it("keeps a partial evaluated comparison operand as a bit fact and a wholly unknown operand null", async () => {
  const partial = await branchCase("predicate-partial");
  expect(partial.conditions[0]!.predicate).toMatchObject({
    kind: "comparison",
    width_bits: 8,
    operand: { origin: "evaluated-operand", known_mask: 0xa0, value: 0xa0 },
  });
  const unknown = await branchCase("subject-operands");
  expect(unknown.conditions[0]!.predicate).toMatchObject({
    kind: "comparison",
    operand: null,
  });
});

it("expresses CMP N as a wrapped subtraction sign in both widths, never signed less-than", async () => {
  for (const [kind, width_bits, value] of [
    ["wrapped-sign", 8, 5],
    ["predicate-word-wrapped", 16, 32768],
  ] as const) {
    const { conditions } = await branchCase(kind);
    expect(conditions.map((condition) => condition.predicate)).toEqual(
      expect.arrayContaining([
        {
          kind: "wrapped-subtraction-sign",
          width_bits,
          operand: {
            origin: "immediate",
            known_mask: width_bits === 8 ? 255 : 65535,
            value,
          },
          is_set: true,
        },
        expect.objectContaining({
          kind: "wrapped-subtraction-sign",
          width_bits,
          is_set: false,
        }),
      ]),
    );
  }
});

it("refines a proved AND result zero mask and preserves original result sign without projecting an ADC result bit onto its RHS", async () => {
  const zero = await branchCase("input-mask");
  expect(zero.conditions[0]!.predicate).toEqual({
    kind: "zero-test",
    width_bits: 8,
    operation_width_bits: 8,
    expression: "masked-result",
    mask: 0x10,
    equals_zero: true,
  });
  const sign = await branchCase("predicate-word-sign");
  expect(sign.conditions[0]!.predicate).toEqual({
    kind: "bit-test",
    width_bits: 16,
    expression: "result",
    bit_index: 15,
    is_set: true,
  });
  const adc = await branchCase("subject-adc-input"),
    condition = adc.conditions.find((candidate) => candidate.value)!;
  expect(condition.predicate).toEqual({
    kind: "bit-test",
    width_bits: 8,
    expression: "result",
    bit_index: 7,
    is_set: true,
  });
  expect(condition.subjects).toMatchObject([
    { role: "rhs", mask: null, kind: "input-read" },
  ]);
});

it("uses an exact mask only for equivalent BIT/TSB/TRB zero expressions before any memory modification", async () => {
  for (const kind of [
    "predicate-bit-immediate",
    "predicate-tsb",
    "predicate-trb",
  ] as const) {
    const { conditions } = await branchCase(kind);
    expect(conditions.map((condition) => condition.predicate)).toEqual(
      expect.arrayContaining([
        {
          kind: "zero-test",
          width_bits: 8,
          operation_width_bits: 8,
          expression: "masked-value",
          mask: 0x10,
          equals_zero: true,
        },
        expect.objectContaining({
          expression: "masked-value",
          mask: 0x10,
          equals_zero: false,
        }),
      ]),
    );
    if (kind !== "predicate-bit-immediate")
      expect(conditions[0]!.subjects).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            role: "bit-operand",
            relation: "actual-read",
          }),
        ]),
      );
  }
});

it("preserves unknown BIT expressions and separates an actual byte operation from retained word coordinates", async () => {
  const partial = await branchCase("subject-bit");
  expect(partial.conditions[0]!.predicate).toEqual({
    kind: "zero-test",
    width_bits: 8,
    operation_width_bits: 8,
    expression: "retained-expression",
    mask: null,
    equals_zero: true,
  });
  const coordinates = await branchCase("predicate-bit-coordinates");
  expect(coordinates.conditions[0]!.predicate).toEqual({
    kind: "zero-test",
    width_bits: 16,
    operation_width_bits: 8,
    expression: "retained-expression",
    mask: null,
    equals_zero: true,
  });
  if (coordinates.report.discovery.status !== "derived")
    throw new Error("Missing actual discovery");
  const bit = coordinates.report.discovery.states.find(
    (state) =>
      state.status === "decoded" && state.instruction.mnemonic === "BIT",
  );
  expect(bit).toMatchObject({
    facts_after: {
      condition_value: {
        width: false,
        operation_width: 8,
        zero: { kind: "bit-joint" },
      },
    },
  });
});

it("retains the earlier N owner across immediate BIT and identifies memory BIT N/V operand bits", async () => {
  const immediate = await branchCase("predicate-bit-independent-n");
  expect(immediate.conditions[0]!.predicate).toEqual({
    kind: "bit-test",
    width_bits: 8,
    expression: "result",
    bit_index: 7,
    is_set: true,
  });
  expect(immediate.conditions[0]!.producer_refs).toContain(
    "/discovery/states/0/instruction",
  );
  expect(immediate.conditions[0]!.producer_refs).not.toContain(
    "/discovery/states/1/instruction",
  );
  for (const [kind, bit_index] of [
    ["predicate-memory-n", 7],
    ["predicate-memory-v", 6],
  ] as const) {
    const { conditions } = await branchCase(kind);
    expect(conditions.map((condition) => condition.predicate)).toEqual(
      expect.arrayContaining([
        {
          kind: "bit-test",
          width_bits: 8,
          expression: "operand",
          bit_index,
          is_set: true,
        },
        {
          kind: "bit-test",
          width_bits: 8,
          expression: "operand",
          bit_index,
          is_set: false,
        },
      ]),
    );
    for (const condition of conditions) {
      expect(condition.producer_refs).toContain(
        "/discovery/states/1/instruction",
      );
      expect(condition.subjects).toMatchObject([
        {
          role: "bit-operand",
          relation: "actual-read",
          address: 0x901,
          mask: 1 << bit_index,
        },
      ]);
    }
  }
});
