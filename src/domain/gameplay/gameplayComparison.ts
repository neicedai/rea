import { z } from "zod";
import { digestSchema, prefixedDigestSchema } from "../digests.js";
import { providerSchema, type Evidence } from "../evidence.js";
import { jsonValueSchema } from "../jsonValue.js";
import type { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { nesPrgViewSchema } from "../nesPrgViews.js";
import { nesControllerUpdatesTraceSchema } from "../nesControllerUpdates.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import {
  gameplayComparisonGameDraftSchema,
  refineGameplayComparisonGameDrafts,
  type GameplayComparisonGameInput,
} from "./gameplayComparisonGames.js";
import {
  gameplayAccessSchema,
  gameplayEffectSchema,
  gameplayInputBindingSchema,
  gameplayTransferSchema,
  type GameplaySource,
} from "./cartridgeGameplay.js";

const index = z.number().int().nonnegative();
const reference = z.string().startsWith("/");
const presence = z.discriminatedUnion("present", [
  z.strictObject({ present: z.literal(true), value: jsonValueSchema }),
  z.strictObject({ present: z.literal(false) }),
]);
const assumptions = z.strictObject({
  basis: z.enum([
    "same-assumptions",
    "controller-buttons-only",
    "mixed-assumptions",
    "unknown",
  ]),
  model_identity: z.enum(["same", "different", "unknown"]),
  parameters_complete: z.strictObject({
    left: z.boolean(),
    right: z.boolean(),
  }),
  differences: z.array(
    z.strictObject({
      path: z.string().regex(/^(?:\/(?:[^~/]|~[01])*)*$/u),
      left: presence,
      right: presence,
    }),
  ),
  boundaries: z.array(z.string().min(1)),
});
const scenario = z.strictObject({
  evidence_id: prefixedDigestSchema("ev"),
  provider: providerSchema,
  parameters: jsonValueSchema,
  trace_status: z.enum(["derived", "unavailable"]),
  instruction_count: index,
  termination: z.string().min(1).nullable(),
  stop_ref: reference.nullable(),
  branch_choices_used: index.nullable(),
  controller_updates: nesControllerUpdatesTraceSchema.exactOptional(),
});
const accessPair = z.strictObject({
  left: gameplayAccessSchema.nullable(),
  right: gameplayAccessSchema.nullable(),
  relation: z.enum([
    "same-target",
    "different-target",
    "target-unknown",
    "left-only",
    "right-only",
  ]),
  common_known_mask: z.number().int().min(0).max(65535).nullable(),
  differing_known_mask: z.number().int().min(0).max(65535).nullable(),
  left_binding: gameplayInputBindingSchema.nullable(),
  right_binding: gameplayInputBindingSchema.nullable(),
  left_write_fact: gameplayEffectSchema.shape.write_facts.element.nullable(),
  right_write_fact: gameplayEffectSchema.shape.write_facts.element.nullable(),
});
const pairedEvent = z.strictObject({
  ordinal: index,
  address: z.number().int().min(0).max(65535),
  bytes_hex: z.string().regex(/^(?:[0-9a-f]{2}){1,3}$/u),
  file_offsets: z.array(index),
  left_ref: reference,
  right_ref: reference,
  accesses: z.array(accessPair),
  branch: z
    .strictObject({
      left: gameplayTransferSchema.nullable(),
      right: gameplayTransferSchema.nullable(),
      outcome_comparison: z.enum([
        "same-selected-branch",
        "different-selected-branch",
        "unpaired",
      ]),
    })
    .nullable(),
});
const boundaryInstruction = z.strictObject({
  address: z.number().int().min(0).max(65535),
  bytes_hex: z.string().regex(/^(?:[0-9a-f]{2}){1,3}$/u),
  file_offsets: z.array(index.nullable()),
  prg_view: nesPrgViewSchema.nullable(),
  next_address: z.number().int().min(0).max(65535),
});
const suffix = z.strictObject({
  point_ids: z.array(z.string().min(1)),
  effects: z.array(gameplayEffectSchema),
  inputs: z.array(
    z.strictObject({
      access: gameplayAccessSchema,
      binding: gameplayInputBindingSchema.nullable(),
    }),
  ),
  branches: z.array(gameplayTransferSchema),
  frontier_refs: z.array(reference),
});

/** Two original conditional scenarios retain separate references and no gameplay authority. */
export const cartridgeGameplayComparisonReportSchema = z
  .strictObject({
    platform: z.literal("nes"),
    artifact: z.strictObject({
      sha256: digestSchema,
      left_path: z.string(),
      right_path: z.string(),
    }),
    scenarios: z.strictObject({ left: scenario, right: scenario }),
    assumptions,
    alignment: z.strictObject({
      paired_instruction_count: index,
      boundary: z.strictObject({
        reason: z.enum([
          "both-ended",
          "left-ended",
          "right-ended",
          "instruction-identity",
          "continuation-divergence",
          "unsupported-code-source",
          "interrupt-boundary",
          "dma-boundary",
          "source-unavailable",
        ]),
        left_index: index.nullable(),
        right_index: index.nullable(),
        left_ref: reference.nullable(),
        right_ref: reference.nullable(),
        left_instruction: boundaryInstruction.nullable(),
        right_instruction: boundaryInstruction.nullable(),
      }),
    }),
    paired_events: z.array(pairedEvent),
    suffixes: z.strictObject({ left: suffix, right: suffix }),
    game_drafts: z.array(gameplayComparisonGameDraftSchema).optional(),
    summary_text: z.string().min(1),
    limitations: z.array(z.string().min(1)),
    whole_game_rules_complete: z.literal(false),
    physical_gameplay_observed: z.literal(false),
  })
  .superRefine(refineGameplayComparisonGameDrafts);
export type CartridgeGameplayComparisonReport = z.infer<
  typeof cartridgeGameplayComparisonReportSchema
>;
export type GameplayComparisonAssumptions = z.infer<typeof assumptions>;
export type GameplayComparisonAccessPair = z.infer<typeof accessPair>;
export type GameplayComparisonPairedEvent = z.infer<typeof pairedEvent>;

export type GameplayComparisonScenario = {
  parent: Evidence;
  report: z.infer<typeof nesCodeTraceReportSchema>;
  source: GameplaySource;
};
export type GameplayComparisonQuery = {
  left: GameplayComparisonScenario;
  right: GameplayComparisonScenario;
  games?: readonly GameplayComparisonGameInput[] | undefined;
  allocation?: GameplayAllocation | undefined;
  checkCancelled?: (() => void) | undefined;
};
