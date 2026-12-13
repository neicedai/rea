import { z } from "zod";
import {
  gameplayMemoryFlagsSchema,
  gameplayMemoryResultSchema,
  gameplayWriteFactSchema,
  gameplayOperandReadSchema,
} from "./gameplayMemoryFlags.js";
import { gameplayRegionCallContextSchema } from "./gameplayCallContext.js";
import { gameplayPredicateSchema } from "./gameplayPredicate.js";
import { gameplayMemoryFlowSchema } from "./gameplayMemoryFlow.js";
export { gameplayMemoryFlowSchema } from "./gameplayMemoryFlow.js";
export type { GameplayMemoryFlow } from "./gameplayMemoryFlow.js";
import { gameplayValueProvenanceSchema } from "./gameplayValueProvenance.js";
import { gameplayStoreBeforeReadSchema } from "./gameplayStoreBefore.js";
import { gameplayHardwareUseSchema } from "./gameplayHardwareUses.js";
import { gameplayGuardContinuationSchema } from "./gameplayGuardContinuation.js";
import { gameplayEffectControlSchema } from "./gameplayEffectControl.js";
import { gameplayComparisonMemorySourcesSchema } from "./gameplayComparisonMemorySource.js";
import { gameplayComparisonStoredResultsSchema } from "./gameplayComparisonStoredResult.js";
import { gameplayComparisonStoredDependenciesSchema } from "./gameplayComparisonStoredDependency.js";
import { gameplayControlTargetFrontierSchema } from "./gameplayControlTarget.js";
import { gameplayInputBitLinkSchema } from "./gameplayInputBits.js";
export type { GameplayInputBitLink } from "./gameplayInputBits.js";
import { gameplayInputPairLinkSchema } from "./gameplayInputPairs.js";
export type { GameplayInputPairLink } from "./gameplayInputPairs.js";
import {
  gameplayDraftSchema,
  gameplayMechanicGraphSchema,
} from "./gameplayExplanation.js";

const index = z.number().int().nonnegative();
const address = z.number().int().min(0).max(0xffffff);
const reference = z.string().startsWith("/");

/** Every point names one actual analysis/state, never a joined CPU envelope. */
export const gameplayPointSchema = z.strictObject({
  id: z.string().min(1),
  kind: z.enum(["instruction", "transfer", "boundary"]),
  address,
  mnemonic: z.string().min(1).nullable(),
  file_offsets: z.array(index.nullable()),
  analysis_ref: reference,
  context_ref: reference,
  instruction_ref: reference.nullable(),
});
export type GameplayPoint = z.infer<typeof gameplayPointSchema>;

export const gameplayAccessSchema = z.strictObject({
  id: z.string().min(1),
  point_id: z.string().min(1),
  kind: z.enum(["read", "write"]),
  space: z.enum(["nes-ram", "snes-wram", "io", "other"]),
  address: address.nullable(),
  cpu_address: address.nullable(),
  value: z
    .number()
    .int()
    .min(0)
    .max(65535)
    .nullable()
    .describe(
      "Original source scalar; null stays unknown even when partial bits are retained.",
    ),
  bits: z
    .strictObject({
      known_mask: z.number().int().min(0).max(65535),
      value: z.number().int().min(0).max(65535),
    })
    .nullable(),
  purpose: z.enum(["data", "stack", "transfer"]),
  source_ref: reference,
});
export type GameplayAccess = z.infer<typeof gameplayAccessSchema>;

/** One D0 sample in a qualified derived trace, never a universal static-site mapping. */
export const gameplayInputBindingSchema = z.strictObject({
  access_ref: reference,
  model: z.literal("standard-controllers"),
  port: z.union([z.literal(1), z.literal(2)]),
  button: z.enum(["A", "B", "Select", "Start", "Up", "Down", "Left", "Right"]),
  mask: z.literal(1),
  qualification: z.literal("conditional-trace-sample"),
  source_refs: z.array(reference).min(1),
});
export type GameplayInputBinding = z.infer<typeof gameplayInputBindingSchema>;

/** A conditional hardware layout, never proof of the attached device or sample. */
export const gameplayInputLayoutHypothesisSchema = z.strictObject({
  access_ref: reference,
  layout: z.literal("snes-standard-controller-auto"),
  qualification: z.literal("standard-layout-hypothesis"),
  channel: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  byte: z.enum(["low", "high"]),
  connector: z.union([z.literal(1), z.literal(2)]),
  data_line: z.union([z.literal(0), z.literal(1)]),
  buttons: z
    .array(
      z.strictObject({
        button: z.enum([
          "A",
          "B",
          "X",
          "Y",
          "L",
          "R",
          "Select",
          "Start",
          "Up",
          "Down",
          "Left",
          "Right",
        ]),
        mask: z.union([
          z.literal(1),
          z.literal(2),
          z.literal(4),
          z.literal(8),
          z.literal(16),
          z.literal(32),
          z.literal(64),
          z.literal(128),
        ]),
      }),
    )
    .min(1)
    .max(8),
  prerequisites: z.tuple([
    z.literal("standard-controller-data-format"),
    z.literal("completed-automatic-read"),
    z.literal("valid-serial-protocol"),
  ]),
  source_refs: z.array(reference).min(1),
});
export type GameplayInputLayoutHypothesis = z.infer<
  typeof gameplayInputLayoutHypothesisSchema
>;
export type GameplayInputLayoutDescriptor = Omit<
  GameplayInputLayoutHypothesis,
  "access_ref" | "source_refs"
>;

const inputStateFields = {
  input_ref: reference,
  input_point_id: z.string().min(1),
  write_ref: reference,
  write_point_id: z.string().min(1),
  space: z.enum(["nes-ram", "snes-wram"]),
  address,
  source_refs: z.array(reference).min(1),
};
/** One source byte copied into an actual data write, without implying its game action. */
export const gameplayInputStateLinkSchema = z.union([
  z.strictObject({
    ...inputStateFields,
    relation: z.literal("local-copy"),
    mask: z.null(),
  }),
  z.strictObject({
    ...inputStateFields,
    relation: z.literal("local-masked-copy"),
    mask: z.number().int().min(1).max(255),
  }),
]);
export type GameplayInputStateLink = z.infer<
  typeof gameplayInputStateLinkSchema
>;

/** A same-bit equation for one definite update result, not a copied RAM store. */
export const gameplayInputResultLinkSchema = z.strictObject({
  input_ref: reference,
  input_point_id: z.string().min(1),
  operand_read_ref: reference,
  write_ref: reference,
  write_point_id: z.string().min(1),
  byte_position: z.union([z.literal(0), z.literal(1)]),
  mask: z.number().int().min(1).max(255),
  relation: z.enum(["local-bit-copy", "local-bit-inversion"]),
  source_refs: z.array(reference).min(1),
});
export type GameplayInputResultLink = z.infer<
  typeof gameplayInputResultLinkSchema
>;

const subjectFields = {
  mask: z.number().int().min(0).max(65535).nullable(),
  role: z.enum(["lhs", "rhs", "result", "bit-input", "bit-operand"]),
  byte_position: z.union([z.literal(0), z.literal(1)]),
  at_point_id: z.string().min(1),
  source_refs: z.array(reference),
};
export const gameplayConditionSubjectSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...subjectFields,
    kind: z.literal("input-read"),
    access_ref: reference,
    relation: z.enum(["actual-read", "local-dataflow"]),
  }),
  z.strictObject({
    ...subjectFields,
    kind: z.literal("state-variable"),
    space: z.enum(["nes-ram", "snes-wram"]),
    address,
    access_ref: reference.nullable(),
    relation: z.enum(["actual-read", "value-equivalent"]),
  }),
]);
export type GameplayConditionSubject = z.infer<
  typeof gameplayConditionSubjectSchema
>;

export const gameplayConditionSchema = z.strictObject({
  flag: z.enum(["c", "z", "n", "v"]),
  value: z.boolean(),
  summary: z.string().min(1),
  predicate: gameplayPredicateSchema.nullable(),
  outcome_basis: z.enum(["source-condition", "caller-branch-choice"]),
  producer_refs: z.array(reference),
  predicate_refs: z.array(reference),
  subjects: z.array(gameplayConditionSubjectSchema),
  memory_result: gameplayMemoryResultSchema.optional(),
});
export type GameplayCondition = z.infer<typeof gameplayConditionSchema>;

export const gameplayTransferSchema = z.strictObject({
  id: z.string().min(1),
  from: z.string().min(1),
  to: z.string().min(1).nullable(),
  target_address: address.nullable(),
  kind: z.enum([
    "sequential",
    "branch-taken",
    "branch-not-taken",
    "jump",
    "call",
    "return",
    "other",
  ]),
  indirect: z.boolean(),
  admission: z.enum(["followed", "excluded", "unresolved"]),
  condition: gameplayConditionSchema.nullable(),
  source_ref: reference,
  unresolved_reason: z.string().min(1).nullable(),
});
export type GameplayTransfer = z.infer<typeof gameplayTransferSchema>;

/** A proved original input byte used by one logical accumulator operand byte. */
export const gameplayRegisterInputSchema = z.strictObject({
  input_ref: reference,
  input_point_id: z.string().min(1),
  register: z.literal("a"),
  byte_position: z.union([z.literal(0), z.literal(1)]),
  mask: z.number().int().min(1).max(255).nullable(),
  relation: z.literal("local-register-input"),
  source_refs: z.array(reference).min(1),
});
export type GameplayRegisterInput = z.infer<typeof gameplayRegisterInputSchema>;

/** Roles belong to the original producing instruction, not a later cell lookup. */
export const gameplayStateChangeFactSchema = z.strictObject({
  point_id: z.string().min(1),
  flags_after: gameplayMemoryFlagsSchema.optional(),
  register_inputs: z.array(gameplayRegisterInputSchema).max(2).optional(),
  operand_reads: z.array(gameplayOperandReadSchema).min(1).max(2).nullable(),
  writes: z.array(gameplayWriteFactSchema).min(1),
  source_refs: z.array(reference).min(1),
});
export type GameplayStateChangeFact = z.infer<
  typeof gameplayStateChangeFactSchema
>;

export const gameplayEffectSchema = z.strictObject({
  flags_after: gameplayMemoryFlagsSchema.optional(),
  point: gameplayPointSchema,
  operation: z.enum([
    "increment",
    "decrement",
    "store",
    "bit-set",
    "bit-clear",
    "shift",
    "rotate",
    "other-write",
  ]),
  width_bits: z.union([z.literal(8), z.literal(16)]).nullable(),
  writes: z.array(gameplayAccessSchema).min(1),
  read_refs: z.array(reference),
  register_inputs: z.array(gameplayRegisterInputSchema).max(2),
  operand_reads: z.array(gameplayOperandReadSchema).min(1).max(2).nullable(),
  write_facts: z.array(gameplayWriteFactSchema).min(1),
  source_refs: z.array(reference).min(1),
});
export type GameplayEffect = z.infer<typeof gameplayEffectSchema>;

export interface GameplayNode {
  readonly point: GameplayPoint;
  readonly accesses: readonly GameplayAccess[];
  readonly width_bits: 8 | 16 | null;
  readonly input_candidates: readonly string[];
}
export type { GameplaySource } from "./gameplaySource.js";

const gameplaySourceIdentitySchema = z
  .strictObject({
    evidence_id: z.string().regex(/^ev_[a-f0-9]{64}$/u),
    operation: z.enum([
      "discover_nes_code",
      "discover_snes_code",
      "trace_nes_code",
    ]),
    platform: z.enum(["nes", "snes"]),
    artifact: z.strictObject({
      path: z.string().min(1),
      sha256: z.string().regex(/^[a-f0-9]{64}$/u),
    }),
  })
  .superRefine((source, context) => {
    const expected = source.operation === "discover_snes_code" ? "snes" : "nes";
    if (source.platform !== expected)
      context.addIssue({
        code: "custom",
        path: ["platform"],
        message: "Gameplay source operation and cartridge platform must agree.",
      });
  })
  .meta({
    allOf: [
      {
        oneOf: [
          {
            properties: {
              operation: { const: "discover_snes_code" },
              platform: { const: "snes" },
            },
          },
          {
            properties: {
              operation: { enum: ["discover_nes_code", "trace_nes_code"] },
              platform: { const: "nes" },
            },
          },
        ],
      },
    ],
  });

export const cartridgeGameplayReportSchema = z.strictObject({
  source: gameplaySourceIdentitySchema,
  coverage: z.strictObject({
    source_status: z.enum(["derived", "unavailable"]),
    source_termination: z.string().nullable(),
    examined_instruction_points: index,
    memory_accesses: index,
    frontier_refs: z.array(reference),
    pending_refs: z.array(reference),
    whole_game_rules_complete: z.literal(false),
  }),
  entry_points: z.array(
    z.strictObject({
      address: address.nullable(),
      point_id: z.string().nullable(),
      source_ref: reference,
    }),
  ),
  points: z.array(gameplayPointSchema),
  memory_accesses: z.array(gameplayAccessSchema),
  state_changes: z.array(gameplayEffectSchema),
  memory_flows: z.array(gameplayMemoryFlowSchema),
  hardware_uses: z.array(gameplayHardwareUseSchema).exactOptional(),
  store_before_reads: z.array(gameplayStoreBeforeReadSchema).exactOptional(),
  value_provenance: gameplayValueProvenanceSchema.optional(),
  comparison_memory_sources:
    gameplayComparisonMemorySourcesSchema.exactOptional(),
  comparison_stored_results:
    gameplayComparisonStoredResultsSchema.exactOptional(),
  comparison_stored_dependencies:
    gameplayComparisonStoredDependenciesSchema.exactOptional(),
  input_state_links: z.array(gameplayInputStateLinkSchema),
  input_result_links: z.array(gameplayInputResultLinkSchema),
  input_bit_links: z.array(gameplayInputBitLinkSchema),
  input_pair_links: z.array(gameplayInputPairLinkSchema),
  input_candidates: z.array(
    z.strictObject({
      point_id: z.string().min(1),
      access_ref: reference,
      cpu_address: address.nullable(),
      interpretation: z.literal("controller-register-read-candidate"),
      button_mapping: gameplayInputBindingSchema.nullable(),
      layout_hypotheses: z.array(gameplayInputLayoutHypothesisSchema).max(1),
    }),
  ),
  state_variables: z.array(
    z.strictObject({
      space: z.enum(["nes-ram", "snes-wram"]),
      address,
      name: z.string().min(1),
      semantic_role: z.null(),
      read_refs: z.array(reference),
      write_refs: z.array(reference),
      condition_refs: z.array(reference),
    }),
  ),
  conditional_rules: z.array(
    z.strictObject({
      branch: gameplayPointSchema,
      edge_ref: reference,
      outcome: z.enum(["branch-taken", "branch-not-taken"]),
      admission: z.enum(["followed", "excluded", "unresolved"]),
      unresolved_reason: z.string().min(1).nullable(),
      condition: gameplayConditionSchema,
      effects: z.array(gameplayEffectSchema),
      region: z.strictObject({
        point_ids: z.array(z.string().min(1)),
        call_contexts: z
          .array(gameplayRegionCallContextSchema)
          .min(1)
          .exactOptional(),
        stop_reason: z.enum([
          "excluded",
          "unresolved",
          "join",
          "branch",
          "control-transfer",
          "cycle",
          "end",
        ]),
      }),
      interpretation: z.literal("conditional-machine-state-candidate"),
    }),
  ),
  guard_continuations: z
    .array(gameplayGuardContinuationSchema)
    .min(1)
    .exactOptional(),
  guard_effect_controls: z
    .array(gameplayEffectControlSchema)
    .min(1)
    .exactOptional()
    .describe(
      "Positive local ROM instruction reachability certificates only. Omission is not evidence that a condition cannot enable an update; each proof ends before its shared code frontier.",
    ),
  control_target_frontiers: z
    .array(gameplayControlTargetFrontierSchema)
    .min(1)
    .exactOptional(),
  dispatch_candidates: z.array(
    z.strictObject({
      point_id: z.string().min(1),
      kind: z.enum(["call", "jump"]),
      target_address: address.nullable(),
      admission: z.enum(["followed", "excluded", "unresolved"]),
      unresolved_reason: z.string().min(1).nullable(),
      source_ref: reference,
    }),
  ),
  mechanic_graph: gameplayMechanicGraphSchema,
  game_drafts: z.array(gameplayDraftSchema),
  unresolved_questions: z.array(
    z.strictObject({
      topic: z.enum([
        "game-inventory",
        "controls",
        "state-meaning",
        "objective",
        "progression",
        "win-loss",
        "coverage",
      ]),
      question: z.string().min(1),
      source_refs: z.array(reference),
    }),
  ),
  limitations: z.array(z.string().min(1)),
});
export type CartridgeGameplayReport = z.infer<
  typeof cartridgeGameplayReportSchema
>;
