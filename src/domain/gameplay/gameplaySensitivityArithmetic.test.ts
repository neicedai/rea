import { expect, it } from "vitest";
import { snesAddBits } from "../snesByteBits.js";
import { GameplayBooleanFunctions } from "./gameplayBooleanFunctions.js";
import {
  gameplaySensitivityOperationFacts,
  type GameplaySensitivityAssumption,
} from "./gameplaySensitivityArithmetic.js";
import type { GameplayValueFlagOperation } from "./gameplayValueProvenance.js";
import type { GameplayValueComparison } from "./gameplayValueProvenance.js";
import type {
  GameplayEffect,
  CartridgeGameplayReport,
} from "./cartridgeGameplay.js";
import type { GameplayStoredComparisonBinding } from "./gameplayStoredComparisonBindings.js";
import type { GameplayStoredComparisonRecipe } from "./gameplayStoredComparisonRecipes.js";
import { gameplayStoredConditionSensitivity } from "./gameplayStoredConditionSensitivity.js";

type Arithmetic = Extract<GameplayValueFlagOperation, { kind: "arithmetic" }>;
const fact = () => ({ value: null, bits: null });
function operation(
  width: 8 | 16,
  subtract: boolean,
  carry: boolean,
): Arithmetic {
  const common = {
    id: "typed-operation",
    point_id: "typed-point",
    source_refs: ["/typed/operation"],
    kind: "arithmetic" as const,
    operator: subtract ? ("SBC" as const) : ("ADC" as const),
    model: "snes-65c816" as const,
    carry_in: carry,
    decimal_mode: true,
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
const bits = (value: number, width: number) =>
  Array.from({ length: width }, (_, bit) => (value >>> bit) & 1);
function scalar(
  source: Arithmetic,
  left: number,
  right: number,
  functions: GameplayBooleanFunctions,
) {
  const assumptions: GameplaySensitivityAssumption[] = [],
    result = gameplaySensitivityOperationFacts(
      source,
      {
        left: bits(left, source.width_bits),
        right: bits(right, source.width_bits),
        inputs: [],
      },
      {
        functions,
        allocation: undefined,
        assumptions,
        opaque() {
          throw new Error("Unexpected opaque singleton");
        },
      },
    ).result;
  let value = 0;
  for (const [bit, term] of result.entries()) {
    const result = functions.evaluate(term, new Map());
    if (result === null)
      throw new Error("Singleton arithmetic became nonconstant");
    if (result) value += 2 ** bit;
  }
  return { value, assumptions };
}

it("matches the existing WDC owner over every low A-F digit pair and incoming carry for ADC and SBC", () => {
  const functions = new GameplayBooleanFunctions();
  for (const subtract of [false, true])
    for (const carry of [false, true]) {
      const source = operation(8, subtract, carry);
      for (let a = 0; a < 16; a++)
        for (let b = 0; b < 16; b++) {
          const oracle = snesAddBits(
            { known_mask: 255, value: a },
            { known_mask: 255, value: b },
            carry,
            subtract,
            8,
            { decimal: true },
          );
          expect(oracle.bits.known_mask).toBe(255);
          expect(scalar(source, a, b, functions).value).toBe(oracle.bits.value);
        }
    }
});

it.each([8, 16] as const)(
  "retains full %s-bit decimal digit/carry propagation for ordinary and non-BCD values",
  (width) => {
    const functions = new GameplayBooleanFunctions(),
      full = 2 ** width - 1,
      values =
        width === 8
          ? [0, 1, 9, 10, 15, 0x19, 0x7f, 0x80, 0x99, 0xaf, 0xff]
          : [
              0, 1, 9, 0xf, 0x99, 0xff, 0x999, 0x7fff, 0x8000, 0x9999, 0xafaf,
              0xffff,
            ];
    for (const subtract of [false, true])
      for (const carry of [false, true]) {
        const source = operation(width, subtract, carry);
        for (const a of values)
          for (const b of values) {
            const oracle = snesAddBits(
              { known_mask: full, value: a },
              { known_mask: full, value: b },
              carry,
              subtract,
              width,
              { decimal: true },
            );
            expect(oracle.bits.known_mask).toBe(full);
            expect(scalar(source, a, b, functions).value).toBe(
              oracle.bits.value,
            );
          }
      }
  },
);

it("uses binary arithmetic for the NES model while freezing known original C and SFC D as separate parameters", () => {
  const functions = new GameplayBooleanFunctions(),
    decimal = operation(8, false, false),
    nes = { ...decimal, model: "nes-2a03" as const },
    binary = { ...decimal, decimal_mode: false },
    corrected = scalar(decimal, 9, 1, functions),
    uncorrected = scalar(nes, 9, 1, functions);
  expect(corrected.value).toBe(0x10);
  expect(uncorrected.value).toBe(0x0a);
  expect(scalar(binary, 9, 1, functions).value).toBe(0x0a);
  expect(
    corrected.assumptions.map(({ parameter, value }) => [parameter, value]),
  ).toEqual([
    ["model", "snes-65c816"],
    ["carry_in", false],
    ["decimal_mode", true],
  ]);
  expect(
    uncorrected.assumptions.some((entry) => entry.parameter === "decimal_mode"),
  ).toBe(false);
  expect(
    scalar(
      { ...operation(8, true, false), decimal_mode: false },
      0,
      0,
      functions,
    ).value,
  ).toBe(255);
  expect(
    scalar(
      { ...operation(8, true, true), decimal_mode: false },
      0,
      0,
      functions,
    ).value,
  ).toBe(0);
});

const wordPoint = (id: string, mnemonic: string) => ({
  id,
  mnemonic,
  kind: "instruction" as const,
  address: 0x808000,
  file_offsets: [0],
  analysis_ref: `/${id}`,
  context_ref: `/${id}/context`,
  instruction_ref: `/${id}/instruction`,
});
const wordWrite = (position: 0 | 1) => ({
  id: `write${position}`,
  point_id: "store",
  kind: "write" as const,
  space: "snes-wram" as const,
  address: 0x900 + position,
  cpu_address: 0x900 + position,
  value: 0,
  bits: null,
  purpose: "data" as const,
  source_ref: `/store/write/${position}`,
});

/** A pure typed word-domain contract fixture, without a native execution claim. */
function wordRecipe(): GameplayStoredComparisonRecipe {
  const shared = (byte_position: 0 | 1) => ({
      node_id: "saved-word",
      byte_position,
    }),
    writes = [wordWrite(0), wordWrite(1)],
    effect: GameplayEffect = {
      point: wordPoint("store", "STA"),
      operation: "store",
      width_bits: 16,
      writes,
      read_refs: [],
      register_inputs: [],
      operand_reads: null,
      write_facts: writes.map((entry, index) => ({
        write_ref: entry.source_ref,
        byte_position: index === 0 ? 0 : 1,
        phase: "store",
        certainty: "definite",
      })),
      source_refs: ["/store"],
    },
    comparison: GameplayValueComparison = {
      id: "comparison",
      point_id: "compare",
      operator: "CMP",
      register: "a",
      model: "snes-65c816",
      width_bits: 16,
      left: [shared(0), shared(1)],
      right: [
        { node_id: "read-low", byte_position: 0 },
        { node_id: "read-high", byte_position: 0 },
      ],
      before: [fact(), fact()],
      operand: [fact(), fact()],
      source_refs: ["/compare"],
      flags_after: {
        c: { value: null, source_ref: "/compare/c" },
        z: { value: null, source_ref: "/compare/z" },
        n: { value: null, source_ref: "/compare/n" },
      },
    },
    rule: CartridgeGameplayReport["conditional_rules"][number] = {
      branch: wordPoint("branch", "BEQ"),
      edge_ref: "/branch/taken",
      outcome: "branch-taken",
      admission: "followed",
      unresolved_reason: null,
      interpretation: "conditional-machine-state-candidate",
      effects: [],
      region: { point_ids: [], stop_reason: "end" },
      condition: {
        flag: "z",
        value: true,
        summary: "typed equality",
        predicate: {
          kind: "comparison",
          operator: "eq",
          width_bits: 16,
          operand: null,
        },
        outcome_basis: "caller-branch-choice",
        producer_refs: ["/compare"],
        predicate_refs: ["/compare/z"],
        subjects: [],
      },
    },
    condition = {
      point_id: "branch",
      flag: "z" as const,
      comparison_id: comparison.id,
      source_refs: ["/compare/z"],
    },
    bindings: GameplayStoredComparisonBinding[] = ([0, 1] as const).map(
      (position) => ({
        kind: "identity",
        rule,
        condition,
        comparison,
        effect,
        write: writes[position]!,
        packet: {
          comparison_id: comparison.id,
          comparison_point_id: comparison.point_id,
          role: "lhs",
          operand_byte_position: position,
          operand_source: shared(position),
          effect_point_id: effect.point.id,
          write_ref: writes[position]!.source_ref,
          write_byte_position: position,
          stored_source: shared(position),
          shared_source: shared(position),
          operand_path: [shared(position)],
          store_path: [shared(position)],
          history: {
            point_ids: ["store", "compare"],
            transfer_refs: ["/store/to-compare"],
          },
          qualification: "local-discovery-register-value",
          order_qualification: "local-discovery-path-order",
          source_refs: [writes[position]!.source_ref, "/store/to-compare"],
        },
      }),
    ),
    reads = ([0, 1] as const).map((position) => ({
      kind: "read" as const,
      width_bits: 8 as const,
      source: {
        kind: "read" as const,
        id: position === 0 ? "read-low" : "read-high",
        point_id: "read",
        width_bits: 8 as const,
        read_ref: `/read/${position}`,
        source_refs: [`/read/${position}`],
      },
      access: {
        ...wordWrite(position),
        id: `read${position}`,
        point_id: "read",
        kind: "read" as const,
        source_ref: `/read/${position}`,
      },
    }));
  return {
    binding: bindings[0]!,
    bindings,
    nodes: [
      { kind: "stored", width_bits: 8, bindings: [bindings[0]!] },
      { kind: "stored", width_bits: 8, bindings: [bindings[1]!] },
      ...reads,
    ],
    left: [
      { node: 0, byte_position: 0 },
      { node: 1, byte_position: 0 },
    ],
    right: [
      { node: 2, byte_position: 0 },
      { node: 3, byte_position: 0 },
    ],
    source_refs: ["/store", "/read", "/compare"],
  };
}

it("interleaves a whole stored word with another dynamic word instead of building exponential byte blocks", () => {
  const recipe = wordRecipe();
  let nodes = 0;
  const result = gameplayStoredConditionSensitivity(recipe, {
    reserve(_bytes, phase) {
      if (phase === "boolean-function-node") nodes++;
    },
  });
  expect(result.bytes).toHaveLength(2);
  for (const byte of result.bytes) {
    expect([
      byte.sensitive_mask,
      byte.insensitive_mask,
      byte.unknown_mask,
    ]).toEqual([255, 0, 0]);
    expect(byte.witnesses).toHaveLength(8);
    expect(
      byte.witnesses.every(
        (witness) =>
          witness.zero.truth !== witness.one.truth &&
          (witness.zero.value ^ witness.one.value) === 1 << witness.bit,
      ),
    ).toBe(true);
  }
  // Sixteen equality bits and their two cofactors stay within a quadratic node envelope.
  expect(nodes).toBeLessThan(16 * 16 * 16);
  expect(
    recipe.nodes
      .filter((node) => node.kind === "read")
      .every((node) => node.access?.value === 0),
  ).toBe(true);
});

it("keeps the same exact stored atoms shared on both sides of a pure typed self comparison", () => {
  const original = wordRecipe(),
    comparison = original.binding.comparison;
  if (comparison.width_bits !== 16) throw new Error("Expected word fixture");
  comparison.right = comparison.left;
  const recipe: GameplayStoredComparisonRecipe = {
      ...original,
      nodes: original.nodes.slice(0, 2),
      right: original.left,
    },
    result = gameplayStoredConditionSensitivity(recipe);
  // This formal equality is always true; it is not a native execution claim.
  expect(comparison.right).toBe(comparison.left);
  expect(recipe.right).toBe(recipe.left);
  expect(result.recipe).toBe(recipe);
  expect(result.bytes).toHaveLength(2);
  for (const byte of result.bytes) {
    expect([
      byte.sensitive_mask,
      byte.insensitive_mask,
      byte.unknown_mask,
    ]).toEqual([0, 255, 0]);
    expect(byte.witnesses).toEqual([]);
    expect(byte.reasons).toEqual([]);
  }
  expect(comparison.flags_after.z.value).toBeNull();
});

it("cancels exact shared atoms in a pure typed EOR-self expression before comparison with zero", () => {
  const original = wordRecipe(),
    comparison = original.binding.comparison;
  if (comparison.width_bits !== 16) throw new Error("Expected word fixture");
  const source: Extract<GameplayValueFlagOperation, { kind: "logical" }> = {
    id: "typed-eor-self",
    point_id: "self-xor",
    source_refs: ["/self-xor"],
    kind: "logical",
    operator: "EOR",
    width_bits: 16,
    left: comparison.left,
    right: comparison.left,
    before: [fact(), fact()],
    operand: [fact(), fact()],
    result: [fact(), fact()],
  };
  comparison.left = [
    { node_id: source.id, byte_position: 0 },
    { node_id: source.id, byte_position: 1 },
  ];
  comparison.right = [
    { node_id: "literal-zero", byte_position: 0 },
    { node_id: "literal-zero", byte_position: 0 },
  ];
  const bindings: GameplayStoredComparisonBinding[] = original.bindings.map(
      (binding, position) => ({
        ...binding,
        kind: "dependency",
        packet: {
          ...binding.packet,
          operand_source: comparison.left[position]!,
          operand_path: [
            comparison.left[position]!,
            binding.packet.shared_source,
          ],
          transformation_path_indices: [0],
          history: {
            point_ids: ["store", "self-xor", "compare"],
            transfer_refs: ["/store/to-self-xor", "/self-xor/to-compare"],
          },
        },
      }),
    ),
    recipe: GameplayStoredComparisonRecipe = {
      ...original,
      binding: bindings[0]!,
      bindings,
      nodes: [
        ...bindings.map((binding) => ({
          kind: "stored" as const,
          width_bits: 8 as const,
          bindings: [binding],
        })),
        {
          kind: "operation",
          width_bits: 16,
          source,
          left: original.left,
          right: original.left,
          inputs: [],
        },
        { kind: "constant", width_bits: 8, value: 0 },
      ],
      left: [
        { node: 2, byte_position: 0 },
        { node: 2, byte_position: 1 },
      ],
      right: [
        { node: 3, byte_position: 0 },
        { node: 3, byte_position: 0 },
      ],
      source_refs: [...original.source_refs, ...source.source_refs],
    },
    result = gameplayStoredConditionSensitivity(recipe);
  // Exact x XOR x == 0 is always true over the formal domain, without sampling x.
  expect(source.right).toBe(source.left);
  expect(recipe.nodes.filter((node) => node.kind === "read")).toEqual([]);
  expect(result.bytes).toHaveLength(2);
  for (const byte of result.bytes) {
    expect([
      byte.sensitive_mask,
      byte.insensitive_mask,
      byte.unknown_mask,
    ]).toEqual([0, 255, 0]);
    expect(byte.witnesses).toEqual([]);
    expect(byte.reasons).toEqual([]);
  }
  expect(comparison.flags_after.z.value).toBeNull();
});
