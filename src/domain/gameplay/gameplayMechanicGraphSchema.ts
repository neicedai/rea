import { z } from "zod";
import { gameplayEffectControlIdentitySchema } from "./gameplayEffectControl.js";
import {
  gameplayValueGraphLinkSchema,
  gameplayValueConditionGraphLinkSchema,
  gameplayComparisonOperandGraphLinkSchema,
  gameplayReadIndexGraphLinkSchema,
  gameplayReadPointerGraphLinkSchema,
  gameplaySelectedReadGraphLinkSchema,
  gameplayRegisterResultSourceGraphLinkSchema,
  gameplayMemoryRegisterOperandGraphLinkSchema,
  gameplayMemoryTestRegisterGraphLinkSchema,
  gameplayMemoryTestOperandGraphLinkSchema,
  gameplayMemoryTestLiteralGraphLinkSchema,
} from "./gameplayValueGraphSchema.js";
import { gameplayInputPairTruthTableSchema } from "./gameplayInputPairs.js";
import { gameplayGuardPathIdentitySchema } from "./gameplayGuardContinuation.js";
import { gameplayMemoryResultSchema } from "./gameplayMemoryFlags.js";

const id = z.string().min(1);
const reference = z.string().startsWith("/");
const address = z.number().int().min(0).max(0xffffff);
const space = z.enum(["nes-ram", "snes-wram"]);

const graphLinkFields = {
  from: id,
  to: id,
  at_point_id: id,
  role: z.enum(["lhs", "rhs", "result", "bit-input", "bit-operand"]).nullable(),
  byte_position: z.union([z.literal(0), z.literal(1)]).nullable(),
  mask: z.number().int().min(0).max(65535).nullable(),
  source_refs: z.array(reference),
};
const bitMapping = z.strictObject({
  source_bit: z.number().int().min(0).max(7),
  target_bit: z.number().int().min(0).max(7),
});

export const gameplayMechanicGraphSchema = z.strictObject({
  nodes: z.array(
    z.strictObject({
      id,
      kind: z.enum([
        "input",
        "state-variable",
        "condition",
        "effect",
        "memory-read",
        "memory-write",
        "value",
        "comparison",
        "address-selection",
        "register-result",
        "memory-test",
      ]),
      point_id: id.nullable(),
      space: space.nullable(),
      address: address.nullable(),
      source_refs: z.array(reference),
    }),
  ),
  links: z.array(
    z.union([
      gameplayValueGraphLinkSchema.extend(graphLinkFields),
      z.strictObject({
        ...graphLinkFields,
        ...gameplayComparisonOperandGraphLinkSchema.shape,
      }),
      z.strictObject({
        ...graphLinkFields,
        ...gameplayValueConditionGraphLinkSchema.shape,
      }),
      z.strictObject({
        ...graphLinkFields,
        ...gameplayReadIndexGraphLinkSchema.shape,
      }),
      z.strictObject({
        ...graphLinkFields,
        ...gameplayReadPointerGraphLinkSchema.shape,
      }),
      z.strictObject({
        ...graphLinkFields,
        ...gameplaySelectedReadGraphLinkSchema.shape,
      }),
      z.strictObject({
        ...graphLinkFields,
        ...gameplayRegisterResultSourceGraphLinkSchema.shape,
      }),
      z.strictObject({
        ...graphLinkFields,
        ...gameplayMemoryRegisterOperandGraphLinkSchema.shape,
      }),
      z.strictObject({
        ...graphLinkFields,
        ...gameplayMemoryTestRegisterGraphLinkSchema.shape,
      }),
      z.strictObject({
        ...graphLinkFields,
        ...gameplayMemoryTestOperandGraphLinkSchema.shape,
      }),
      z.strictObject({
        ...graphLinkFields,
        ...gameplayMemoryTestLiteralGraphLinkSchema.shape,
      }),
      z.strictObject({
        ...graphLinkFields,
        kind: z.literal("effect-control"),
        relation: gameplayEffectControlIdentitySchema.shape.qualification,
        role: z.null(),
        byte_position: z.null(),
        mask: z.null(),
        effect_control: gameplayEffectControlIdentitySchema,
      }),
      z.strictObject({
        ...graphLinkFields,
        kind: z.literal("memory-result-condition"),
        relation: gameplayMemoryResultSchema.shape.qualification,
        flag: z.enum(["c", "z", "n"]),
        role: z.null(),
        byte_position: z.null(),
        mask: z.null(),
      }),
      z
        .strictObject({
          ...graphLinkFields,
          kind: z.literal("guard-continuation"),
          relation: gameplayGuardPathIdentitySchema.shape.qualification,
          role: z.null(),
          byte_position: z.null(),
          mask: z.null(),
          source_refs: z.array(reference).min(2),
          guard_path: gameplayGuardPathIdentitySchema,
        })
        .refine((link) => link.relation === link.guard_path.qualification, {
          path: ["guard_path"],
          message: "Guard links must preserve their path-order qualification.",
        }),
      z.strictObject({
        ...graphLinkFields,
        kind: z.enum([
          "condition-input",
          "condition-state",
          "conditional-effect",
          "effect-write",
          "reaching-write",
          "effect-memory-write",
          "operand-effect",
          "input-effect",
          "input-result-write",
          "read-condition",
          "input-state-write",
          "state-write",
          "value-read",
        ]),
        relation: z.enum([
          "actual-read",
          "local-dataflow",
          "value-equivalent",
          "conditional-region",
          "physical-write",
          "possible-write",
          "unknown-write",
          "actual-operand",
          "conditional-trace-last-writer",
          "local-path-last-writer",
          "local-join-last-writer",
          "local-copy",
          "local-masked-copy",
          "local-register-input",
          "local-bit-copy",
          "local-bit-inversion",
        ]),
      }),
      z.strictObject({
        ...graphLinkFields,
        kind: z.literal("input-bit-write"),
        relation: z.literal("conditional-trace-bit-copy"),
        role: z.literal("bit-input"),
        byte_position: z.literal(0),
        bit_mapping: bitMapping,
      }),
      z.strictObject({
        ...graphLinkFields,
        kind: z.literal("input-bit-write"),
        relation: z.enum(["local-path-bit-copy", "local-path-bit-inversion"]),
        role: z.literal("bit-input"),
        byte_position: z.union([z.literal(0), z.literal(1)]),
        bit_mapping: bitMapping,
      }),
      z.strictObject({
        ...graphLinkFields,
        kind: z.literal("input-pair-write"),
        relation: z.literal("conditional-trace-bit-function"),
        role: z.literal("bit-input"),
        byte_position: z.literal(0),
        bit_mapping: bitMapping,
        input_pair: z.strictObject({
          operand: z.enum(["earlier", "later"]),
          truth_table: gameplayInputPairTruthTableSchema,
        }),
      }),
      z.strictObject({
        ...graphLinkFields,
        kind: z.literal("input-pair-write"),
        relation: z.literal("local-path-bit-function"),
        role: z.literal("bit-input"),
        byte_position: z.union([z.literal(0), z.literal(1)]),
        bit_mapping: bitMapping,
        input_pair: z.strictObject({
          operand: z.enum(["earlier", "later"]),
          truth_table: gameplayInputPairTruthTableSchema,
        }),
      }),
    ]),
  ),
  limitations: z.array(z.string().min(1)),
});
export type GameplayMechanicGraph = z.infer<typeof gameplayMechanicGraphSchema>;
