import { z } from "zod";
import { gameplayNativeFlagSchema as nativeFlagFact } from "./gameplayMemoryFlags.js";
import { gameplayMemoryFlowSchema } from "./gameplayMemoryFlow.js";
import { gameplayValueMemoryTestSchema } from "./gameplayValueMemoryTest.js";
import {
  gameplayValueByteSchema,
  type GameplayValueByte,
} from "./gameplayValueByte.js";
export {
  gameplayValueByteSchema,
  type GameplayValueByte,
} from "./gameplayValueByte.js";
export {
  gameplayValueMemoryTestSchema,
  type GameplayValueMemoryTest,
} from "./gameplayValueMemoryTest.js";

const reference = z.string().startsWith("/");
const byte = z.number().int().min(0).max(255);
export const gameplayValueByteFactSchema = z.strictObject({
  value: byte.nullable(),
  bits: z.strictObject({ known_mask: byte, value: byte }).nullable(),
});
export type GameplayValueByteFact = z.infer<typeof gameplayValueByteFactSchema>;
const common = {
  id: z.string().min(1),
  point_id: z.string().min(1),
  source_refs: z.array(reference).min(1),
};
const leaf = { ...common, width_bits: z.literal(8) };
const byteInputs = {
  width_bits: z.literal(8),
  left: z.tuple([gameplayValueByteSchema]).meta({ minItems: 1, maxItems: 1 }),
  right: z.tuple([gameplayValueByteSchema]).meta({ minItems: 1, maxItems: 1 }),
  before: z
    .tuple([gameplayValueByteFactSchema])
    .meta({ minItems: 1, maxItems: 1 }),
  operand: z
    .tuple([gameplayValueByteFactSchema])
    .meta({ minItems: 1, maxItems: 1 }),
};
const byteOperands = { ...byteInputs, result: byteInputs.before };
const wordInputs = {
  width_bits: z.literal(16),
  left: z
    .tuple([gameplayValueByteSchema, gameplayValueByteSchema])
    .meta({ minItems: 2, maxItems: 2 }),
  right: z
    .tuple([gameplayValueByteSchema, gameplayValueByteSchema])
    .meta({ minItems: 2, maxItems: 2 }),
  before: z
    .tuple([gameplayValueByteFactSchema, gameplayValueByteFactSchema])
    .meta({ minItems: 2, maxItems: 2 }),
  operand: z
    .tuple([gameplayValueByteFactSchema, gameplayValueByteFactSchema])
    .meta({ minItems: 2, maxItems: 2 }),
};
const wordOperands = { ...wordInputs, result: wordInputs.before };
const arithmetic = {
  ...common,
  kind: z.literal("arithmetic"),
  operator: z.enum(["ADC", "SBC"]),
  carry_in: z.boolean().nullable(),
  decimal_mode: z.boolean().nullable(),
  model: z.enum(["nes-2a03", "snes-65c816"]),
  flags_after: z
    .strictObject({
      c: nativeFlagFact,
      z: nativeFlagFact,
      n: nativeFlagFact,
      v: nativeFlagFact,
    })
    .optional(),
};
const logical = {
  ...common,
  kind: z.literal("logical"),
  operator: z.enum(["AND", "ORA", "EOR"]),
  flags_after: z
    .strictObject({ z: nativeFlagFact, n: nativeFlagFact })
    .optional(),
};
const unary = {
  ...common,
  kind: z.literal("unary"),
  operator: z.enum([
    "ASL",
    "LSR",
    "ROL",
    "ROR",
    "INC",
    "DEC",
    "INX",
    "DEX",
    "INY",
    "DEY",
  ]),
  register: z.enum(["a", "x", "y"]),
  model: z.enum(["nes-2a03", "snes-65c816"]),
  // ROL/ROR consume the native incoming C; other operators retain null.
  carry_in: z.boolean().nullable(),
  flags_after: z
    .union([
      z.strictObject({ z: nativeFlagFact, n: nativeFlagFact }),
      z.strictObject({
        c: nativeFlagFact,
        z: nativeFlagFact,
        n: nativeFlagFact,
      }),
    ])
    .optional(),
};
/** A flat original-event DAG describes value dependencies, never Boolean influence. */
export const gameplayValueNodeSchema = z.discriminatedUnion("kind", [
  z.strictObject({ ...leaf, kind: z.literal("read"), read_ref: reference }),
  z.strictObject({ ...leaf, kind: z.literal("constant"), value: byte }),
  z.strictObject({
    ...leaf,
    kind: z.literal("unknown"),
    value: gameplayValueByteFactSchema,
  }),
  z.strictObject({
    ...leaf,
    kind: z.literal("transport"),
    source: gameplayValueByteSchema,
  }),
  z.discriminatedUnion("width_bits", [
    z.strictObject({ ...arithmetic, ...byteOperands }),
    z.strictObject({ ...arithmetic, ...wordOperands }),
  ]),
  z.discriminatedUnion("width_bits", [
    z.strictObject({ ...logical, ...byteOperands }),
    z.strictObject({ ...logical, ...wordOperands }),
  ]),
  z.discriminatedUnion("width_bits", [
    z.strictObject({
      ...unary,
      width_bits: z.literal(8),
      sources: z
        .tuple([gameplayValueByteSchema])
        .meta({ minItems: 1, maxItems: 1 }),
      before: byteOperands.before,
      result: byteOperands.result,
    }),
    z.strictObject({
      ...unary,
      width_bits: z.literal(16),
      sources: z
        .tuple([gameplayValueByteSchema, gameplayValueByteSchema])
        .meta({ minItems: 2, maxItems: 2 }),
      before: wordOperands.before,
      result: wordOperands.result,
    }),
  ]),
]);
export type GameplayValueNode = z.infer<typeof gameplayValueNodeSchema>;
export type GameplayValueFlagOperation = Extract<
  GameplayValueNode,
  { kind: "arithmetic" | "logical" | "unary" }
>;

export function gameplayValueOperationFlag(
  node: GameplayValueFlagOperation,
  flag: "c" | "z" | "n" | "v",
) {
  const flags = node.flags_after;
  if (flags === undefined) return undefined;
  if (flag === "c") return "c" in flags ? flags.c : undefined;
  if (flag === "v") return "v" in flags ? flags.v : undefined;
  return flags[flag];
}
const storeWrites = z
  .array(
    z.strictObject({
      write_ref: reference,
      byte_position: z.union([z.literal(0), z.literal(1)]),
      source: gameplayValueByteSchema,
    }),
  )
  .min(1)
  .max(2);
export const gameplayValueStoreSchema = z.union([
  z.strictObject({
    point_id: z.string().min(1),
    register: z.enum(["a", "x", "y"]),
    writes: storeWrites,
    source_refs: z.array(reference).min(1),
  }),
  z.strictObject({
    point_id: z.string().min(1),
    source_kind: z.literal("literal-zero"),
    writes: storeWrites,
    source_refs: z.array(reference).min(1),
  }),
]);
export type GameplayValueStore = z.infer<typeof gameplayValueStoreSchema>;
/** The typed store origin owns its ISA identity; literals never name a register. */
export function gameplayValueStoreMnemonic(
  store: GameplayValueStore,
): "STA" | "STX" | "STY" | "STZ" {
  return "source_kind" in store
    ? "STZ"
    : store.register === "a"
      ? "STA"
      : store.register === "x"
        ? "STX"
        : "STY";
}
const comparison = {
  ...common,
  operator: z.enum(["CMP", "CPX", "CPY"]),
  register: z.enum(["a", "x", "y"]),
  model: z.enum(["nes-2a03", "snes-65c816"]),
  flags_after: z.strictObject({
    c: nativeFlagFact,
    z: nativeFlagFact,
    n: nativeFlagFact,
  }),
};
/** A comparison consumes values but never produces a register-result byte. */
export const gameplayValueComparisonSchema = z.discriminatedUnion(
  "width_bits",
  [
    z.strictObject({ ...comparison, ...byteInputs }),
    z.strictObject({ ...comparison, ...wordInputs }),
  ],
);
export type GameplayValueComparison = z.infer<
  typeof gameplayValueComparisonSchema
>;

const registerResult = {
  ...common,
  operator: z.enum([
    "LDA",
    "LDX",
    "LDY",
    "TAX",
    "TAY",
    "TXA",
    "TYA",
    "TXY",
    "TYX",
    "XBA",
    "TSX",
  ]),
  register: z.enum(["a", "x", "y"]),
  model: z.enum(["nes-2a03", "snes-65c816"]),
  flags_after: z.strictObject({ z: nativeFlagFact, n: nativeFlagFact }),
};
/** A load or transfer owns native NZ flags without becoming an arithmetic node. */
export const gameplayValueRegisterResultSchema = z.discriminatedUnion(
  "width_bits",
  [
    z.strictObject({
      ...registerResult,
      width_bits: z.literal(8),
      sources: z
        .tuple([gameplayValueByteSchema.nullable()])
        .meta({ minItems: 1, maxItems: 1 }),
      result: byteOperands.result,
    }),
    z.strictObject({
      ...registerResult,
      width_bits: z.literal(16),
      sources: z
        .tuple([
          gameplayValueByteSchema.nullable(),
          gameplayValueByteSchema.nullable(),
        ])
        .meta({ minItems: 2, maxItems: 2 }),
      result: wordOperands.result,
    }),
  ],
);
export type GameplayValueRegisterResult = z.infer<
  typeof gameplayValueRegisterResultSchema
>;

/** N tests only the sign byte; Z tests the complete original result. */
export function* gameplayValueRegisterResultInputs(
  result: GameplayValueRegisterResult,
  flag: "z" | "n",
): Generator<GameplayValueByte> {
  const sources = flag === "n" ? [result.sources.at(-1)] : result.sources;
  for (const source of sources) if (source != null) yield source;
}

export const gameplayAddressSelectionQualificationSchema = z.enum([
  "conditional-trace-rom-indexed-read",
  "local-discovery-rom-indexed-read",
  "conditional-trace-rom-pointer-read",
  "local-discovery-rom-pointer-read",
]);
const selectedRomRead = z.strictObject({
  read_ref: reference,
  cpu_address: z.number().int().min(0).max(0xffffff),
  file_offset: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
});
const addressSelection = {
  ...common,
  model: z.enum(["nes-2a03", "snes-65c816"]),
  qualification: z.enum([
    "conditional-trace-rom-indexed-read",
    "local-discovery-rom-indexed-read",
  ]),
  addressing_mode: z.enum(["absolute-indexed", "long-indexed"]),
  index_register: z.enum(["x", "y"]),
  reads: z.union([
    z.tuple([selectedRomRead]).meta({ minItems: 1, maxItems: 1 }),
    z
      .tuple([selectedRomRead, selectedRomRead])
      .meta({ minItems: 2, maxItems: 2 }),
  ]),
};
/** One original indexed operand may read one or two bytes, independently of
 * index width. Null sources retain missing identities without inventing values. */
const indexedAddressSelectionSchema = z.discriminatedUnion("index_width_bits", [
  z.strictObject({
    ...addressSelection,
    index_width_bits: z.literal(8),
    sources: z
      .tuple([gameplayValueByteSchema.nullable()])
      .meta({ minItems: 1, maxItems: 1 }),
    before: z
      .tuple([gameplayValueByteFactSchema])
      .meta({ minItems: 1, maxItems: 1 }),
  }),
  z.strictObject({
    ...addressSelection,
    model: z.literal("snes-65c816"),
    qualification: z.literal("local-discovery-rom-indexed-read"),
    index_width_bits: z.literal(16),
    sources: z
      .tuple([
        gameplayValueByteSchema.nullable(),
        gameplayValueByteSchema.nullable(),
      ])
      .meta({ minItems: 2, maxItems: 2 }),
    before: z
      .tuple([gameplayValueByteFactSchema, gameplayValueByteFactSchema])
      .meta({ minItems: 2, maxItems: 2 }),
  }),
]);
export type GameplayIndexedAddressSelection = z.infer<
  typeof indexedAddressSelectionSchema
>;
const pointerRead = z.strictObject({
  read_ref: reference,
  cpu_address: z.number().int().min(0).max(0xffffff).nullable(),
  flow: gameplayMemoryFlowSchema.nullable(),
});
const wordPointer = z.strictObject({
  width_bits: z.literal(16),
  reads: z.tuple([pointerRead, pointerRead]).meta({ minItems: 2, maxItems: 2 }),
});
const longPointer = z.strictObject({
  width_bits: z.literal(24),
  reads: z
    .tuple([pointerRead, pointerRead, pointerRead])
    .meta({ minItems: 3, maxItems: 3 }),
});
const pointerIndex = {
  stage: z.enum(["pointer-address", "data-address"]),
  register: z.enum(["x", "y"]),
};
const bytePointerIndex = z.strictObject({
  ...pointerIndex,
  width_bits: z.literal(8),
  sources: z
    .tuple([gameplayValueByteSchema.nullable()])
    .meta({ minItems: 1, maxItems: 1 }),
  before: byteOperands.before,
});
const wordPointerIndex = z.strictObject({
  ...pointerIndex,
  width_bits: z.literal(16),
  sources: z
    .tuple([
      gameplayValueByteSchema.nullable(),
      gameplayValueByteSchema.nullable(),
    ])
    .meta({ minItems: 2, maxItems: 2 }),
  before: wordOperands.before,
});
export const gameplayAddressSelectionIndexSchema = z.discriminatedUnion(
  "width_bits",
  [bytePointerIndex, wordPointerIndex],
);
export type GameplayAddressSelectionIndex = z.infer<
  typeof gameplayAddressSelectionIndexSchema
>;
const indirectSelection = {
  ...common,
  addressing_mode: z.literal("indirect"),
  reads: addressSelection.reads,
};
/** Pointer reads own actual access identities and any independently proved writer.
 * They are neither register-value leaves nor operands of the fetched value. */
export const gameplayIndirectAddressSelectionSchema = z.discriminatedUnion(
  "model",
  [
    z.strictObject({
      ...indirectSelection,
      model: z.literal("nes-2a03"),
      qualification: z.literal("conditional-trace-rom-pointer-read"),
      pointer: wordPointer,
      index: bytePointerIndex,
      reads: z.tuple([selectedRomRead]).meta({ minItems: 1, maxItems: 1 }),
    }),
    z.strictObject({
      ...indirectSelection,
      model: z.literal("snes-65c816"),
      qualification: z.literal("local-discovery-rom-pointer-read"),
      pointer: z.discriminatedUnion("width_bits", [wordPointer, longPointer]),
      index: gameplayAddressSelectionIndexSchema.nullable(),
    }),
  ],
);
export type GameplayIndirectAddressSelection = z.infer<
  typeof gameplayIndirectAddressSelectionSchema
>;
export const gameplayAddressSelectionSchema = z.union([
  indexedAddressSelectionSchema,
  gameplayIndirectAddressSelectionSchema,
]);
export type GameplayAddressSelection = z.infer<
  typeof gameplayAddressSelectionSchema
>;
const condition = {
  point_id: z.string().min(1),
  source_refs: z.array(reference).min(1),
};
export const gameplayValueConditionSchema = z.union([
  z.strictObject({
    ...condition,
    flag: z.enum(["c", "z", "n", "v"]),
    operation_id: z.string().min(1),
  }),
  z.strictObject({
    ...condition,
    flag: z.enum(["c", "z", "n"]),
    comparison_id: z.string().min(1),
  }),
  z.strictObject({
    ...condition,
    flag: z.enum(["z", "n"]),
    register_result_id: z.string().min(1),
  }),
  z.strictObject({
    ...condition,
    flag: z.literal("z"),
    memory_test_id: z.string().min(1),
  }),
]);
export type GameplayValueCondition = z.infer<
  typeof gameplayValueConditionSchema
>;
const memoryRegisterOperand = { ...condition, register: z.literal("a") };
export const gameplayMemoryRegisterOperandSchema = z.discriminatedUnion(
  "width_bits",
  [
    z.strictObject({
      ...memoryRegisterOperand,
      width_bits: z.literal(8),
      sources: byteInputs.left,
    }),
    z.strictObject({
      ...memoryRegisterOperand,
      width_bits: z.literal(16),
      sources: wordInputs.left,
    }),
  ],
);
export type GameplayMemoryRegisterOperand = z.infer<
  typeof gameplayMemoryRegisterOperandSchema
>;
export const gameplayValueProvenanceSchema = z.strictObject({
  qualification: z.enum([
    "conditional-trace-register-value",
    "local-discovery-register-value",
  ]),
  nodes: z.array(gameplayValueNodeSchema),
  stores: z.array(gameplayValueStoreSchema),
  comparisons: z.array(gameplayValueComparisonSchema).optional(),
  register_results: z.array(gameplayValueRegisterResultSchema).optional(),
  conditions: z.array(gameplayValueConditionSchema).optional(),
  address_selections: z.array(gameplayAddressSelectionSchema).optional(),
  memory_register_operands: z
    .array(gameplayMemoryRegisterOperandSchema)
    .optional(),
  memory_tests: z.array(gameplayValueMemoryTestSchema).optional(),
});
export type GameplayValueProvenance = z.infer<
  typeof gameplayValueProvenanceSchema
>;

export function* gameplayValueNodeInputs(
  node: GameplayValueNode,
): Generator<GameplayValueByte> {
  if (node.kind === "transport") yield node.source;
  else if (node.kind === "unary") yield* node.sources;
  else if (node.kind === "arithmetic" || node.kind === "logical") {
    yield* node.left;
    yield* node.right;
  }
}
