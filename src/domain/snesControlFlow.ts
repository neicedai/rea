import { z } from "zod";
import {
  snesStackPointerCopiesSchema,
  snesStackPointerCopiesKey,
} from "./snesStackPointerCopy.js";
import { snesWramAddressDomainSchema } from "./snesWramAddress.js";
import {
  snesCpuDecodeContextSchema,
  snesInstructionSchemaFor,
  snesCpuSourceByteSchema,
} from "./snesDisassembly.js";
import {
  snesDataByteSchema,
  snesRamInstructionByteSchema,
  snesStackInstructionByteSchema,
} from "./snesRam.js";
import { snesByteFactsSchema } from "./snesByteBits.js";
import {
  snesComparePredicateSchema,
  snesComparePredicateKey,
} from "./snesComparePredicate.js";
import {
  snesValuePredicateSchema,
  snesValuePredicateKey,
} from "./snesValuePredicate.js";
import {
  SNES_CONDITION_FIELDS,
  snesConditionFlagsSchema,
  initialSnesConditions,
} from "./snesConditionFlags.js";
import { snesRegisterByteFactsSchema } from "./snesRegisterBits.js";
import { SNES_REGISTER_BYTES } from "./snesRegisterByte.js";
import {
  snesRegisterAliasesSchema,
  snesRegisterAliasesKey,
  snesRegisterRamAliasesSchema,
  snesRegisterRamAliasesKey,
} from "./snesRegisterAliases.js";
import {
  snesRegisterContinuitySchema,
  snesRegisterIdentitySchema,
  snesRegisterContinuityKey,
} from "./snesRegisterContinuity.js";
import {
  snesStackPointerBitsSchema,
  snesStackPointerBitsKey,
  snesStackPointerDomainKey,
} from "./snesStackPointer.js";
import { snesStackPointerDomainSchema } from "./snesStackPointerDomain.js";
import {
  snesConditionSupportSchema,
  snesConditionSupportKey,
} from "./snesConditionSupport.js";
import {
  snesCurrentValueDomainsSchema,
  snesCurrentValueDomainsKey,
} from "./snesCurrentValueDomains.js";

const index = z.number().int().nonnegative();
const word = z.number().int().min(0).max(65535);
const address = z.number().int().min(0).max(0xffffff);
const snesStackAnchorSourceSchema = z.strictObject({
  sp_value: word,
  e: z.boolean(),
  stack_index: index,
  stack_height: z.number().int().min(1).max(65536),
  origin_state: index,
  created_state: index
    .exactOptional()
    .describe(
      "Examined push phase that first created this source when it differs from origin_state. The origin retains the operation-start input coordinates; creation retains the actual staged birth. Omitted for creation at the origin.",
    ),
  head_gap: z.number().int().min(1).max(65535).exactOptional(),
  opaque_tail_index: index
    .exactOptional()
    .describe(
      "Lowest opaque byte index in this source span. A descending live head below it cannot own any opaque byte of the span. This is a source-pool bound, not a value, address or ownership grant.",
    ),
});
export type SnesStackAnchorSource = z.infer<typeof snesStackAnchorSourceSchema>;
const snesStackAnchorSchema = snesStackAnchorSourceSchema
  .extend({
    older_positions: z
      .array(snesStackAnchorSourceSchema)
      .min(1)
      .max(65535)
      .exactOptional()
      .describe(
        "Older nonoverlapping source spans in descending head-index order. Entries are flat source records, never recursive anchors. Each retained span contains a currently owned opaque byte when a new anchor is created.",
      ),
  })
  .superRefine((anchor, ctx) => {
    let previous = Infinity;
    for (const [position, source] of [
      anchor,
      ...(anchor.older_positions ?? []),
    ].entries()) {
      if (
        source.stack_index >= previous ||
        (source.opaque_tail_index !== undefined &&
          source.opaque_tail_index > source.stack_index)
      )
        ctx.addIssue({
          code: "custom",
          path: position === 0 ? [] : ["older_positions", position - 1],
          message:
            "Anchor source heads must descend, with every opaque tail at or below its head.",
        });
      previous = source.stack_index;
    }
  });

/** Sparse persistent stack facts are shared by index, never copied per call depth. */
export const snesFlowFactsSchema = z.strictObject({
  x_value: word.nullable(),
  y_value: word.nullable(),
  a_low: z.number().int().min(0).max(255).nullable(),
  a_high: z.number().int().min(0).max(255).nullable(),
  register_byte_facts: snesRegisterByteFactsSchema,
  register_aliases: snesRegisterAliasesSchema.exactOptional(),
  register_ram_aliases: snesRegisterRamAliasesSchema.exactOptional(),
  current_value_domains: snesCurrentValueDomainsSchema.exactOptional(),
  d_value: word.nullable(),
  dbr_value: z.number().int().min(0).max(255).nullable(),
  ram_version: index.nullable(),
  dma_version: index.nullable(),
  dma_cursor: index.nullable(),
  dma_pending_trigger: index
    .nullable()
    .describe(
      "Examined MDMA enable waiting for the next CPU bus/idle step; distinct from an active transfer cursor.",
    ),
  prefetch_index: index
    .nullable()
    .describe(
      "Earlier CPU boundary read retained across DMA/HDMA and logical mode/IRQ checks; consumed once as an opcode or hardware-entry dummy on each qualified path.",
    ),
  stack_bus_cursor: index
    .nullable()
    .describe(
      "Pending stack bus phase, distinct from protected stack-byte/frame ownership; MDMA work preserves this continuation.",
    ),
  hdma_enable: z.number().int().min(0).max(255).nullable(),
  hdma_schedule: index.nullable(),
  hdma_event_index: index,
  hdma_version: index.nullable(),
  hdma_cursor: index.nullable(),
  interrupt_schedule: index.nullable(),
  interrupt_event_index: index,
  interrupt_disable: z.boolean().nullable(),
  decimal_mode: z.boolean().nullable(),
  condition_flags: snesConditionFlagsSchema,
  condition_support: snesConditionSupportSchema.exactOptional(),
  condition_value: snesValuePredicateSchema,
  condition_compare: snesComparePredicateSchema,
  wram_address_low: z.number().int().min(0).max(255).nullable(),
  wram_address_mid: z.number().int().min(0).max(255).nullable(),
  wram_address_high: z.number().int().min(0).max(1).nullable(),
  wram_address_domain: snesWramAddressDomainSchema
    .nullable()
    .describe(
      "Additional correlated 17-bit cursor facts after partial register writes or uncertain increments; null when the three nullable whole-byte fields describe the complete domain.",
    ),
  sp_value: word.nullable(),
  sp_bits: snesStackPointerBitsSchema,
  sp_domain: snesStackPointerDomainSchema,
  stack_pointer_copies: snesStackPointerCopiesSchema,
  register_continuity: snesRegisterContinuitySchema.exactOptional(),
  frame_index: index.nullable(),
  stack_index: index
    .nullable()
    .describe(
      "Top byte of the currently owned ordered stack segment; stack_height counts saved identities, independently of gaps in CPU SP movement. Historical parents beyond that bound grant no ownership. An active staged call tracks new pending physical pushes in its cursor until complete call ownership is derived.",
    ),
  stack_gap: z
    .number()
    .int()
    .min(1)
    .max(65535)
    .exactOptional()
    .describe(
      "Unowned positions before the head in the relative saved-chain coordinates. Omission adds no leading relative gap. Selected physical bytes and bounded absolute anchors retain their own positions when CPU mode or SP projection changes. A gap carries no byte value or identity; actual reads and writes still use the CPU bus.",
    ),
  stack_anchor: snesStackAnchorSchema
    .nullable()
    .describe(
      "Position of already owned saves before CPU movement, TCS/TXS replacement or XCE projection separated their identities from current SP. Each source's examined origin proves its concrete SP, mode, head, gap and bounded prefix. A staged source separately records its actual push birth in created_state. Repeated pivots can retain older_positions as flat nonoverlapping source spans with their own coordinates. A new span records its lowest opaque byte index so consumed spans can retire and the previous source can resume without growing return history. Later physical or correlated opaque saves may precede these spans; only currently owned opaque bytes within each original bound use its position. No source creates a physical RAM writer or revives consumed or overwritten bytes.",
    ),
  stack_height: z
    .number()
    .int()
    .min(0)
    .max(65536)
    .describe(
      "Number of owned bytes from stack_index. A partial segment may stop before its historical parent chain ends.",
    ),
});
export const snesStackByteSchema = z.strictObject({
  index,
  parent_index: index.nullable(),
  register_source: z
    .enum(SNES_REGISTER_BYTES)
    .exactOptional()
    .describe(
      "Original register byte saved by PHA/PHX/PHY/PHD/PHB at this exact producer. Raw operands, status and copied memory values have no register source. This tag grants value continuity only through an actual still-owned saved byte, never protected call/interrupt identity.",
    ),
  register_identity: snesRegisterIdentitySchema
    .exactOptional()
    .describe(
      "Value identity captured by this original register save after any preceding byte of the same push. It can name an older P/register capture or this byte itself. The register_source still names the physical register byte actually pushed. This value proof grants no stack/frame ownership.",
    ),
  register_parent_index: index
    .exactOptional()
    .describe(
      "Previous currently owned original register or P save at this push, if any. A sparse projection of the bounded saved-byte chain retires value resources without depth-sized state arrays. Historical links and retained register value identities do not restore consumed or overwritten stack/frame ownership.",
    ),
  parent_gap: z
    .number()
    .int()
    .min(1)
    .max(65535)
    .exactOptional()
    .describe(
      "Unowned stack positions separating this push from its retained parent. Omission means adjacent logical slots; selected physical positions and older anchor coordinates remain authoritative. This field creates no saved bytes in the gap.",
    ),
  origin_state: index.describe(
    "Examined push producer. Ordinary physical WRAM pushes link to the retained caller after actual overwrites retire any affected older tail; opaque pushes retain a byte identity without a selected address. A complete staged call derives its saved byte from the exact earlier unowned-stack push event at this producer/address. Same-value RAM reads may reuse an earlier value witness. Protected ownership also requires membership in the current stack segment; pending staged prefixes allocate no saved byte.",
  ),
  value: z.number().int().min(0).max(255).nullable(),
  byte_facts: snesByteFactsSchema.nullable(),
  status_context: snesCpuDecodeContextSchema
    .nullable()
    .describe(
      "Original CPU status saved by PHP or interrupt entry. Ordinary copied/modified partial values use byte_facts without granting protected frame identity.",
    ),
  status_interrupt_disable: z.boolean().nullable(),
  status_decimal_mode: z.boolean().nullable(),
  status_emulation_break: z
    .boolean()
    .nullable()
    .describe(
      "Saved emulation bit 4 (B) for PHP/BRK/COP or NMI/IRQ, also retained conditionally when source E is unknown; null for native status and ordinary data. The native alternative uses X. This is separate from the source CPU's forced X flag.",
    ),
  status_condition_flags: snesConditionFlagsSchema.nullable(),
  frame_index: index.nullable(),
  role: z.enum([
    "data",
    "status",
    "interrupt-status",
    "return-low",
    "return-high",
    "return-bank",
  ]),
  physical_address: word.nullable(),
});
export const snesCallFrameSchema = z.strictObject({
  index,
  call_state: index.describe(
    "Complete decoded call/interrupt entry or completed staged-call control producer. Staged saved bytes retain their earlier individual push origins; partial pending calls create no frame.",
  ),
  parent_frame: index
    .nullable()
    .describe(
      "Complete current caller retained after this entry's actual stack writes; an overwritten older frame is not revived by equal saved values.",
    ),
  caller_stack_index: index.nullable(),
  caller_stack_height: z
    .number()
    .int()
    .min(0)
    .max(65536)
    .describe(
      "Owned caller prefix after overlapping entry writes retire their first affected byte and older tail, before the new frame's saved bytes are appended.",
    ),
  sp_before: word.nullable(),
  sp_after: word.nullable(),
  return_address: address.describe(
    "Original raw 24-bit CPU continuation address. Consuming its saved bytes proves this continuation only when the actual return target equals this address; physical ROM aliases do not merge CPU identities.",
  ),
  kind: z.enum(["rts", "rtl", "rti"]),
  model: z
    .enum([
      "physical-wram",
      "opaque-emulation",
      "opaque-native",
      "opaque-common",
    ])
    .describe(
      "Physical WRAM frames retain known positions. Opaque frames require writable bank-zero WRAM and retain logical saved-byte identity with null SP/byte coordinates. opaque-common additionally proves native/emulation share page-01 accesses and the final SP domain without selecting E.",
    ),
  stack_indices: z.array(index).min(2).max(4),
});
export const snesIndirectPointerSchema = z.strictObject({
  index,
  state_index: index,
  mode: z.enum([
    "absolute-indirect",
    "absolute-indexed-indirect",
    "absolute-indirect-long",
  ]),
  base_address: address.nullable(),
  x_value: word.nullable(),
  source_bytes: z
    .array(snesDataByteSchema)
    .max(3)
    .describe(
      "All addressed pointer bytes in hardware read order (two or three), even after an unknown value. Raw byte values retain their original witnesses; ordered replay can derive a target from the selected read's current register/RAM equality and known bits without changing those witnesses. Unknown X retains an empty list because no table entry is selected.",
    ),
  ram_version: index.nullable(),
  target_address: address.nullable(),
  reason: z.string().min(1).nullable(),
});

export type SnesFlowFacts = z.infer<typeof snesFlowFactsSchema>;
export type SnesStackByte = z.infer<typeof snesStackByteSchema>;
export type SnesStackValue = Pick<
  SnesStackByte,
  | "value"
  | "byte_facts"
  | "status_context"
  | "status_interrupt_disable"
  | "status_decimal_mode"
  | "status_emulation_break"
  | "status_condition_flags"
>;
export type SnesCallFrame = z.infer<typeof snesCallFrameSchema>;
export type SnesIndirectPointer = z.infer<typeof snesIndirectPointerSchema>;
export const snesDiscoverySourceByteSchema = z.union([
  snesCpuSourceByteSchema,
  snesRamInstructionByteSchema,
  snesStackInstructionByteSchema,
]);
export const snesFlowInstructionSchema = snesInstructionSchemaFor(
  snesDiscoverySourceByteSchema,
);
export type SnesFlowInstruction = z.infer<typeof snesFlowInstructionSchema>;
export const initialSnesFlowFacts = (
  sp: number | null = null,
  data: {
    direct_page?: number | null | undefined;
    data_bank?: number | null | undefined;
  } = {},
): SnesFlowFacts => ({
  x_value: null,
  y_value: null,
  a_low: null,
  a_high: null,
  register_byte_facts: null,
  d_value: data.direct_page ?? null,
  dbr_value: data.data_bank ?? null,
  ram_version: null,
  dma_version: null,
  dma_cursor: null,
  dma_pending_trigger: null,
  prefetch_index: null,
  stack_bus_cursor: null,
  hdma_enable: null,
  hdma_schedule: null,
  hdma_event_index: 0,
  hdma_version: null,
  hdma_cursor: null,
  interrupt_schedule: null,
  interrupt_event_index: 0,
  interrupt_disable: null,
  decimal_mode: null,
  condition_flags: initialSnesConditions(),
  condition_value: null,
  condition_compare: null,
  wram_address_low: null,
  wram_address_mid: null,
  wram_address_high: null,
  wram_address_domain: null,
  sp_value: sp,
  sp_bits: null,
  sp_domain: null,
  stack_pointer_copies: null,
  frame_index: null,
  stack_index: null,
  stack_anchor: null,
  stack_height: 0,
});

const factFields = snesFlowFactsSchema.keyof().options;
const anchorSourceKey = (source: SnesStackAnchorSource) => [
  source.sp_value,
  source.e,
  source.stack_index,
  source.stack_height,
  source.head_gap ?? 0,
];
// Value and SP bit patterns define contexts; producer annotations remain retained witnesses.
export const snesFlowFactsKey = (facts: SnesFlowFacts): string =>
  JSON.stringify(
    factFields.map((field) =>
      field === "condition_flags"
        ? SNES_CONDITION_FIELDS.map((flag) => facts.condition_flags[flag])
        : field === "register_aliases"
          ? snesRegisterAliasesKey(facts.register_aliases)
          : field === "current_value_domains"
            ? snesCurrentValueDomainsKey(facts.current_value_domains)
            : field === "register_ram_aliases"
              ? snesRegisterRamAliasesKey(facts.register_ram_aliases)
              : field === "register_continuity"
                ? snesRegisterContinuityKey(facts.register_continuity)
                : field === "condition_value"
                  ? snesValuePredicateKey(facts.condition_value)
                  : field === "condition_compare"
                    ? snesComparePredicateKey(facts.condition_compare)
                    : field === "condition_support"
                      ? snesConditionSupportKey(facts.condition_support)
                      : field === "register_byte_facts"
                        ? SNES_REGISTER_BYTES.map((byte) => {
                            const value = facts.register_byte_facts?.[byte];
                            return value == null
                              ? null
                              : [value.known_mask, value.value];
                          })
                        : field === "stack_anchor"
                          ? facts.stack_anchor === null
                            ? null
                            : facts.stack_anchor.older_positions === undefined
                              ? anchorSourceKey(facts.stack_anchor)
                              : [
                                  anchorSourceKey(facts.stack_anchor),
                                  ...facts.stack_anchor.older_positions.map(
                                    anchorSourceKey,
                                  ),
                                ]
                          : field === "sp_bits"
                            ? snesStackPointerBitsKey(facts)
                            : field === "sp_domain"
                              ? snesStackPointerDomainKey(facts)
                              : field === "stack_pointer_copies"
                                ? snesStackPointerCopiesKey(
                                    facts.stack_pointer_copies,
                                  )
                                : field === "wram_address_domain"
                                  ? facts.wram_address_domain === null
                                    ? null
                                    : [
                                        facts.wram_address_domain.known_mask,
                                        facts.wram_address_domain.offset,
                                        facts.wram_address_domain.span,
                                      ]
                                  : facts[field],
    ),
  );

export const clearSnesStackFacts = (facts: SnesFlowFacts): SnesFlowFacts => {
  const cleared = {
    ...facts,
    frame_index: null,
    stack_index: null,
    stack_anchor: null,
    stack_height: 0,
  };
  delete cleared.stack_gap;
  delete cleared.register_continuity;
  return cleared;
};

export const snesFlowValueProvenanceKey = (facts: SnesFlowFacts): string =>
  JSON.stringify([
    facts.stack_anchor,
    snesStackPointerCopiesKey(facts.stack_pointer_copies, true),
    snesValuePredicateKey(facts.condition_value, true),
    snesComparePredicateKey(facts.condition_compare, true),
    snesConditionSupportKey(facts.condition_support, true),
    facts.register_byte_facts === null
      ? null
      : SNES_REGISTER_BYTES.map((field) => {
          const byte = facts.register_byte_facts?.[field];
          return byte == null
            ? null
            : [
                byte.known_mask,
                byte.value,
                byte.origin_state,
                byte.origin_byte,
              ];
        }),
    snesStackPointerBitsKey(facts, true),
    snesStackPointerDomainKey(facts, true),
  ]);
