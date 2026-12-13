import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import {
  snesCallFrameSchema,
  snesFlowFactsSchema,
  snesIndirectPointerSchema,
  snesStackByteSchema,
  snesDiscoverySourceByteSchema,
  snesFlowInstructionSchema,
} from "./snesControlFlow.js";
import { validateSnesDiscoveryFlow } from "./snesDiscoveryValidation.js";
import {
  snesCpuBusWriteSchema,
  snesDmaRegisterWriteSchema,
  snesDmaVersionSchema,
  snesDmaTriggerSchema,
  snesDmaCursorSchema,
  snesDmaTransferSchema,
  snesOtherBusWriteSchema,
} from "./snesDma.js";
import { mapSnesCpuAddress } from "./snesMapper.js";
import { snesOtherWriteAdmission } from "./snesMemory.js";
import { SnesRomByteValidation } from "./snesRomByteValidation.js";
import { snesInitialConditionFlagsSchema } from "./snesConditionFlags.js";
import { advanceSnesProgramCounter } from "./snesCpu.js";
import {
  snesHdmaEventSchema,
  snesHdmaScheduleSchema,
  snesHdmaVersionSchema,
  snesHdmaCursorSchema,
  snesHdmaStepSchema,
} from "./snesHdma.js";
import {
  snesInterruptEventSchema,
  snesInterruptScheduleSchema,
  snesSoftwareInterruptSchema,
  snesInterruptOutcomeSchema,
  SNES_INTERRUPT_I_EDGES,
} from "./snesInterrupt.js";
import {
  snesDataByteSchema,
  snesDataPointerSchema,
  snesRamInvalidationSchema,
  snesRamVersionSchema,
  snesRamWriteSchema,
  snesWramPortWriteSchema,
} from "./snesRam.js";
import {
  inspectSnesCartridgeInputSchema,
  snesCartridgeSchema,
} from "./snesCartridge.js";
import {
  snesCpuDecodeContextSchema,
  snesCpuInitialContextSchema,
} from "./snesDisassembly.js";
import {
  SNES_MODE_EDGES,
  snesModeCauseSchema,
  snesModeFlagSchema,
} from "./snesModeCondition.js";
import {
  snesStackBusCursorSchema,
  snesStackBusActionSchema,
  snesStackBusResultSchema,
  snesStackBusHardwareStart,
  snesStackFetchFailureSchema,
} from "./snesStackExecution.js";
import { snesInstructionPrefetchSchema } from "./snesInstructionPrefetch.js";
import { SNES_INDEX_VALUE_EDGES } from "./snesIndexCondition.js";

const address = z.number().int().min(0).max(0xffffff);
const index = z.number().int().nonnegative();

const rootSchema = z
  .strictObject({
    address: z.union([z.literal("reset"), address]),
    initial_cpu: snesCpuInitialContextSchema.optional(),
    initial_direct_page: z
      .number()
      .int()
      .min(0)
      .max(65535)
      .nullable()
      .optional()
      .describe(
        "Caller-assumed D register for direct data addresses; omission defaults to zero only for reset with omitted initial_cpu, otherwise unknown. Explicit null preserves unknown.",
      ),
    initial_data_bank: z
      .number()
      .int()
      .min(0)
      .max(255)
      .nullable()
      .optional()
      .describe(
        "Caller-assumed DBR for absolute data addresses; omission defaults to zero only for reset with omitted initial_cpu, otherwise unknown. Explicit null preserves unknown.",
      ),
    initial_stack_pointer: z
      .number()
      .int()
      .min(0)
      .max(65535)
      .optional()
      .describe(
        "Caller-assumed stack pointer. Native stack proofs can also use instruction-derived partial SP domains when every possible accessed byte stays in bank-zero WRAM; emulation qualifies opaque native-style movement when every access stays on page 01. Emulation requires page 01; a position outside page 01 establishes E=false when E is otherwise unknown.",
      ),
    initial_decimal_mode: z
      .boolean()
      .nullable()
      .optional()
      .describe(
        "Caller-assumed decimal (P.D) flag for ADC/SBC. Omission defaults to false only for reset with omitted initial_cpu; otherwise unknown. Explicit null preserves unknown. This is separate from the direct-page register.",
      ),
    initial_condition_flags: snesInitialConditionFlagsSchema
      .optional()
      .describe(
        "Caller-assumed N/Z/V flags. Omitted or null fields stay unknown, including at reset. Branches refine only their own path.",
      ),
    initial_interrupt_disable: z
      .boolean()
      .nullable()
      .optional()
      .describe(
        "Caller-assumed I flag. Omission defaults to true only for reset with omitted initial_cpu; otherwise unknown. Explicit null preserves unknown. A qualified IRQ with unknown I follows both mask conditions.",
      ),
    initial_hdma_enable: z
      .number()
      .int()
      .min(0)
      .max(255)
      .nullable()
      .optional()
      .describe(
        "Caller-assumed HDMAEN ($420C) mask. Omission and explicit null stay unknown, including at reset. Zero establishes disabled HDMA until a later write; a nonzero mask does not supply channel configuration, frame progress or event timing. HDMA scheduling remains separately qualified by hdma_events.",
      ),
    interrupt_events: z
      .array(snesInterruptEventSchema)
      .optional()
      .describe(
        "Complete caller-assumed sequence of NMI edges and IRQ assertions at CPU boundaries outside MDMA/HDMA, after device gating and before I masking. Events run in list order before the matching CPU address, after all qualified HDMA there; entry suspends that CPU fetch until RTI. Omission leaves delivery unqualified; [] assumes none. Does not infer cycles, NMITIMEN, timers or persistent IRQ levels. WAI can resume only when the next event matches its next PC.",
      ),
    hdma_events: z
      .array(snesHdmaEventSchema)
      .optional()
      .describe(
        "Complete caller-assumed HDMA event sequence for this root, at CPU instruction boundaries outside MDMA, excluding unlisted events including preemption inside MDMA. Events are applied in list order before the matching examined CPU address. Consecutive events at the same address all precede its instruction fetch, assuming no additional intervening CPU effects. Omission leaves scheduling unqualified; an explicit empty list assumes no HDMA events. Does not infer scanline timing or interrupts.",
      ),
  })
  .superRefine((root, ctx) => {
    const emulation =
      root.initial_cpu?.e === true ||
      (root.address === "reset" && root.initial_cpu === undefined);
    if (
      emulation &&
      root.initial_stack_pointer !== undefined &&
      (root.initial_stack_pointer < 256 || root.initial_stack_pointer > 511)
    )
      ctx.addIssue({
        code: "custom",
        path: ["initial_stack_pointer"],
        message: "Emulation stack pointer must be in page 01.",
      });
  })
  .meta({
    allOf: [
      {
        if: {
          anyOf: [
            {
              properties: {
                initial_cpu: {
                  properties: { e: { const: true } },
                  required: ["e"],
                },
              },
              required: ["initial_cpu"],
            },
            {
              properties: { address: { const: "reset" } },
              required: ["address"],
              not: { required: ["initial_cpu"] },
            },
          ],
        },
        then: {
          properties: { initial_stack_pointer: { minimum: 256, maximum: 511 } },
        },
      },
    ],
  });

/** Each explicit root owns its decode and stack assumptions; reset alone supplies mode defaults. */
export const discoverSnesCodeInputSchema = z.strictObject({
  path: inspectSnesCartridgeInputSchema.shape.path,
  max_file_bytes: inspectSnesCartridgeInputSchema.shape.max_file_bytes,
  roots: z
    .array(rootSchema)
    .min(1)
    .default([{ address: "reset" }]),
  max_work_items: z
    .number()
    .int()
    .positive()
    .max(Number.MAX_SAFE_INTEGER)
    .default(4096)
    .describe(
      "Maximum examined CPU-address/context/stack/register/RAM-version states, including failed decodes, CPU boundary reads before MDMA, stack admission/read/push/late-fetch/control phases, MVN/MVP and MDMA bytes, HDMA control/table/data steps, interrupt mask checks/entries, and unresolved transfer spans. Pending successors retain their exact cursors when this budget is reached.",
    ),
});
const stateFields = {
  index,
  address,
  context: snesCpuDecodeContextSchema,
  facts: snesFlowFactsSchema,
};
const frontierFields = {
  reason: z.enum([
    "unmapped-source",
    "prefetch-source",
    "instruction-write-alias",
    "stack-source",
    "indirect-target",
    "call-return-context",
    "return-target",
    "interrupt-target",
    "wait-resume",
    "dma-context",
    "hdma-context",
  ]),
  message: z.string().min(1),
  source_bytes: z
    .array(snesDiscoverySourceByteSchema)
    .max(4)
    .describe(
      "Fetched ROM bytes or current-path WRAM write/live-stack witnesses causing this boundary, including the exact partial prefix of a failed decode; these are not speculative target bytes.",
    ),
};
const effectFields = {
  facts_after: snesFlowFactsSchema,
  effects: z.array(z.string().min(1)),
  data_reads: z
    .array(snesDataByteSchema)
    .max(4)
    .describe(
      "Ordered operand or addressed CPU stack reads; native RTI reads P, PC low/high and PBR. Stack reads retain ROM/RAM, located live-stack, WRAM-port or DMA-register witnesses and effects. Unlocated opaque emulation and qualified native pulls retain logical stack_reads without inventing addresses.",
    ),
  data_pointer: snesDataPointerSchema.nullable(),
  ram_writes: z.array(index).max(4),
  io_writes: z.array(snesWramPortWriteSchema).max(4),
  other_writes: z.array(snesOtherBusWriteSchema).max(4),
  ram_invalidations: z
    .array(snesRamInvalidationSchema)
    .max(2 * 2)
    .describe(
      "Invalidations retain bus order; write_position counts preceding entries in this state's ram_writes. Apply each at that position before the next write, retaining invalidation order at equal positions. Up to four stack bus bytes, or two scalar bytes with at most two WRAM ranges each; sparse patterns, correlated port domains, clipped page-01 domains and unqualified full clobbers remain single records.",
    ),
  dma_register_writes: z.array(index).max(32),
  dma_invalidation: z.string().min(1).nullable(),
  dma_triggers: z.array(index).max(1),
  hdma_writes: z.array(snesCpuBusWriteSchema).max(1),
};
const stateSchema = z.discriminatedUnion("status", [
  z.strictObject({ ...stateFields, status: z.literal("pending") }),
  z.strictObject({
    ...stateFields,
    ...effectFields,
    status: z.literal("stack-step"),
    stack_action: snesStackBusActionSchema,
    source_bytes: z.array(snesDiscoverySourceByteSchema).max(3),
    stack_instruction: snesFlowInstructionSchema.nullable(),
    stack_result: snesStackBusResultSchema.nullable(),
    stack_fetch_failure: snesStackFetchFailureSchema.nullable(),
    data_reads: z.array(snesDataByteSchema).max(2),
    ram_writes: z.array(index).max(1),
    io_writes: z.array(snesWramPortWriteSchema).max(1),
    other_writes: z.array(snesOtherBusWriteSchema).max(1),
    dma_register_writes: z.array(index).max(1),
    ram_invalidations: z.array(snesRamInvalidationSchema).max(2),
  }),
  z.strictObject({
    ...stateFields,
    ...effectFields,
    status: z.literal("index-value-condition"),
    register: z.literal("x"),
    bit_index: z.number().int().min(0).max(15),
    source_bytes: z.array(snesDiscoverySourceByteSchema).length(1),
    effects: z.array(z.string().min(1)).length(0),
    data_reads: z.array(snesDataByteSchema).length(0),
    data_pointer: z.null(),
    ram_writes: z.array(index).length(0),
    io_writes: z.array(snesWramPortWriteSchema).length(0),
    other_writes: z.array(snesOtherBusWriteSchema).length(0),
    ram_invalidations: z.array(snesRamInvalidationSchema).length(0),
    dma_register_writes: z.array(index).length(0),
    dma_invalidation: z.null(),
    dma_triggers: z.array(index).length(0),
    hdma_writes: z.array(snesCpuBusWriteSchema).length(0),
  }),
  z.strictObject({
    ...stateFields,
    ...effectFields,
    status: z.literal("mode-condition"),
    flag: snesModeFlagSchema,
    cause: snesModeCauseSchema,
    source_bytes: z.array(snesDiscoverySourceByteSchema).max(4),
    data_reads: z.array(snesDataByteSchema).length(0),
    data_pointer: z.null(),
  }),
  z.strictObject({
    ...stateFields,
    ...effectFields,
    status: z.literal("interrupt-entry"),
    data_reads: z.array(snesDataByteSchema).max(3),
    interrupt_kind: z.enum(["nmi", "irq"]),
    interrupt_outcome: snesInterruptOutcomeSchema,
    vector_address: address.nullable(),
    handler_address: address.nullable(),
    interrupt_frame: index.nullable(),
    message: z.string().min(1).nullable(),
    data_pointer: z.null(),
  }),
  z.strictObject({
    ...stateFields,
    status: z.literal("decoded"),
    instruction: snesFlowInstructionSchema,
    software_interrupt: snesSoftwareInterruptSchema
      .nullable()
      .describe(
        "Derived BRK/COP vector, handler and RTI frame; null for other opcodes. Signature bytes remain in instruction.source_bytes. Software entry consumes no hardware event.",
      ),
    ...effectFields,
    dma_register_writes: z.array(index).max(3),
  }),
  z.strictObject({
    ...stateFields,
    ...effectFields,
    status: z.literal("dma-prefetch"),
    trigger_index: index,
    data_reads: z.array(snesDataByteSchema).length(1),
    data_pointer: z.null(),
    ram_writes: z.array(index).length(0),
    io_writes: z.array(snesWramPortWriteSchema).length(0),
    other_writes: z.array(snesOtherBusWriteSchema).length(0),
    ram_invalidations: z.array(snesRamInvalidationSchema).length(0),
    dma_register_writes: z.array(index).length(0),
    dma_triggers: z.array(index).length(0),
    hdma_writes: z.array(snesCpuBusWriteSchema).length(0),
  }),
  z.strictObject({
    ...stateFields,
    ...effectFields,
    status: z.literal("dma-transfer"),
    transfer: snesDmaTransferSchema,
    data_pointer: z.null(),
    data_reads: z.array(snesDataByteSchema).length(1),
    dma_register_writes: z.array(index).max(4),
    dma_triggers: z.array(index).max(0),
    hdma_writes: z.array(snesCpuBusWriteSchema).max(0),
  }),
  z.strictObject({
    ...stateFields,
    ...effectFields,
    status: z.literal("dma-unresolved"),
    message: z.string().min(1),
    missing_registers: z.array(z.number().int().min(0).max(127)).max(7),
    data_pointer: z.null(),
    data_reads: z.array(snesDataByteSchema).max(0),
    dma_triggers: z.array(index).max(0),
    hdma_writes: z.array(snesCpuBusWriteSchema).max(0),
  }),
  z.strictObject({
    ...stateFields,
    ...effectFields,
    status: z.literal("hdma-step"),
    hdma_step: snesHdmaStepSchema,
    hdma_outcome: z.enum(["continue", "complete", "unresolved"]),
    message: z.string().min(1).nullable(),
    missing_registers: z.array(z.number().int().min(0).max(127)).max(7),
    data_pointer: z.null(),
    data_reads: z.array(snesDataByteSchema).max(1),
    dma_register_writes: z.array(index).max(4),
    dma_triggers: z.array(index).max(0),
    hdma_writes: z.array(snesCpuBusWriteSchema).max(0),
  }),
  z.strictObject({
    ...stateFields,
    status: z.literal("frontier"),
    ...frontierFields,
  }),
]);

export const SNES_CODE_DISCOVERY_LIMITATIONS = [
  "Optional current_value_domains retains entailed unary or byte-pair register value sets independently of P, through actual copies and owned register saves. Canonical finite bit-pair DAGs preserve nonproduct constraints across sequential comparisons and unrelated flag writes. Comparison input_domain snapshots retain original input bounds across authenticated saved-P restoration without granting byte, RAM or return-frame identity. Lost coordinates are existential, true writes retire their old factors, and unknown flags union all admitted cases. The current register_aliases partition is the sole equality owner. INC/DEC and INX/DEX/INY/DEY map actual qualified register tuples to result value domains and fresh N/Z, preserving old C/V, modulo-byte/word wrap, hidden A.high and actual surviving old-byte copies. A finite paired carry transducer derives images without whole-operand products. Partial input bit cubes can produce nonproduct results. Accumulator ASL/LSR/ROL/ROR map the same admitted physical tuples to exact result sets and joint C/N/Z while preserving V, byte A.high and actual old copies. ROL/ROR use the existing incoming-C qualification before effects. Each map visits at most the architectural 65536 scalar words, without independent operand products. Byte-local independent pair constraints survive when neighboring carry/shift bits are proved; dependencies on an unrepresented third class remain conservative. Accumulator AND/ORA/EOR retain finite result sets, viable original inputs and actual old-copy pairs for all admitted partial operand bit choices and proved current input/operand byte classes. A paired-bit traversal expands no independent word products; byte A.high stays physical while N/Z use the active width. The same qualified old P rows preserve C/V. External pair transforms require independent, same-source or constant cross-byte RHS dependencies; unrepresented third-class dependencies remain conservative. CMP/CPX/CPY derive joint C/N/Z from each admitted current register domain and actual partial operand, preserving that qualified old-P row's V. Their internal subtraction carry is set independently of incoming C or decimal mode. Producer-owned condition_support survives losing every compared-value carrier and original owned P restoration through NMI/IRQ and RTI, without granting lost value or frame identity. ADC/SBC consume admitted current input domains in binary and WDC decimal byte/word arithmetic with partial operands and proved endpoint classes. Each qualified old-P row supplies incoming C; common result bits and fresh C/N/Z/V share the same admitted paths. Paired word cursors and local decimal RHS summaries avoid full unknown word products. Original owned P retains this support after all result carriers are replaced. Arithmetic output nonproduct domains remain unrepresented and no value or frame identity is added. BIT/TSB/TRB derive original A-and-operand zero from each admitted current A domain and qualified old-P row. Memory BIT guards N/V with the same actual operand assignments; immediate BIT and TSB/TRB preserve old N/V, and all preserve C. The producer support survives original owned P restoration after every tested carrier is replaced. Captured operand reads and TSB/TRB memory writeback keep their existing provenance and precision; these flag proofs add no value or frame identity. Byte tests retain physical A.high in the current input partition when an actual captured RAM copy proves it equal to the active operand, including the original WRAM-port selection before its cursor advances. An unread operand high byte stays independent. A byte BIT/TSB/TRB whose actual operand shares physical A.high retains its zero expression in original AL/AH word coordinates. condition_value.width=false names those coordinates while operation_width:8 records the actual byte instruction. The same bit producer emits the physical joint expression while results, N/V and RMW writes remain byte sized. Actual copied/saved original bytes preserve the expression through split or exchanged views and owned P/RTI restoration. Branches intersect it with surviving current value domains; missing original bytes remain existential at immutable known-bit snapshot bounds, never replacement carriers. Replacing Z retires the metadata; independent N stays separate. This pair abstraction does not retain arbitrary higher-order register relations, persistent RAM-only value sets or other ALU output domains; those results keep the existing conservative bit/flag facts.",
  "Optional condition_support retains current-P C/Z/N/V compatibility independently of all current value carriers. allowed_mask uses bit index C+2*Z+4*N+8*V across sixteen rows. The last actual producer or flag-transform instruction supplies origin_state; different surviving flags can have different earlier producers. Ordinary results and actual pulls seed N/Z support. Binary and decimal arithmetic collect joint flags in their bounded bit/nibble transitions; comparisons use wrapped subtraction C/Z/N and preserve V. Independent writes project only their written flags, preserving relationships among untouched flags. A producer-owned transition joins old and fresh flag rows before applying the complete write set once. Actual logical/shift input bits, current C and proved historical N/Z tests retain sign inversion, sign-to-carry, compound zero constraints and identical retests. Tests keep their historical widths and byte layouts; lost bytes remain independent historical contributions and unknown BIT operand bits remain optional. Explicit transfers, identity logical operations and original owned register pulls use actual byte identities; matching origins, snapshots or unknown masks do not connect unrelated current bytes. Actual current equal-byte input classes share corresponding bit variables for word logical operations, shifts and BIT independently of old N/Z ownership. Binary/decimal arithmetic, comparisons and register steps qualify their actual left input with proved historical N/Z and masked BIT tests before joining result bits and joint flags. Historical tested-zero prefixes remain separate from produced zero; ADC/SBC consume supported old C while comparisons and steps use their internal carry. Only admitted old rows contribute result bits or fresh outcomes. Missing historical bytes, optional BIT terms and replaced current bytes retain their own roles. Arithmetic, logical and bit-test producers project authenticated current register/RAM byte equalities into one ordered left-low/left-high/right-low/right-high partition. Logical result bits, guaranteed byte copies and joint flags share the same admitted input assignments. Same-value EOR and TRB prove zero; AND/ORA preserve A, while TSB preserves its actual selected RAM copy through a new physical write. BIT/TSB/TRB test original A and memory before writeback; TSB/TRB replace only Z, independently of their modified RAM value. A bit-joint zero expression preserves cross-byte original AND terms when a unary mask is insufficient, including memory BIT N/V guards. Eight finite original low/high bit-pair tables qualify later branches and binary/decimal arithmetic through surviving real carriers and owned P restoration across NMI/IRQ and RTI. Replacing N/V unions its original guard alternatives; replacing Z retires the expression. Lost original bytes remain historical rather than replacement carriers. Tables grant no current RAM, saved-P or frame identity. A logical A result proved to copy selected RAM operand bytes joins their current value classes before fresh N/Z binding. The copy uses this instruction's captured reads, including the original WRAM-port selection before its cursor advances. Partial copies bind only their proved bytes; byte operations retain A's hidden high byte. These current-value copies grant no saved-P or return-frame identity. Actual stores, selected RAM loads and definite copies preserve current values through physical WRAM mirrors, independently of known-bit writer witnesses and saved P/frame ownership. Physical overwrites and possible-overlap invalidations retire affected memberships even when known masks or writer witnesses are reused. RAM-only copies can survive loss of every register carrier and reconnect through a later real load. Per-read value selection preserves logical byte positions and WRAM-port access order. Actual selected data reads meet incoming current-class register knowledge without rewriting raw byte or writer evidence; loads and data/control pointers consume that qualified value. PEI propagates its actual high/low read copies outside protected stack identities, including overlapping physical pushes. Staged reads retain their captured numeric knowledge; they do not infer a later value by address or writer index. Original physical stack/P/frame matching still uses its separate witness view. Caller roots cannot inject instruction-derived register equality. Instruction fetches use the same actual-read qualification and require a complete byte plus a current RAM write or live located-stack witness. Their numeric source values may be derived while historical writer and raw bus-read values remain unchanged. Ordinary opcode/operand reads and staged late operands use their own current phase; an opcode captured before MDMA freezes its fully qualified value at that original read and never borrows later facts. Replay proves each fetch from its original path and keeps incomplete values unresolved. This does not add persistent RAM-only bit bounds or protected frame identity. All active class bounds are met after old-row input qualification; cross-byte classes use bounded paired carry lanes and unknown D joins both modes. MVN/MVP internal updates retain their existing behavior. Memory left operands and derived expressions never borrow a register class. Historical aliases, equal masks and replaced bytes grant no current proof; unproved operand bytes stay independent and memory shifts cannot borrow A identity. Current equality does not restore saved status, protected stack slots, interrupt frames or nominal returns. Bit-level propagation uses bounded flag states without expanding complete unknown byte/word products or granting frame credit. N and Z can both be true after separate writes or BIT effects; no global ordinary-result assumption applies. Scalar closure propagates C/N/Z/V and omits support exactly when scalar facts suffice. PLP and RTI restore saved support from their actual first pulled original owned PHP/interrupt P without requiring register continuity, including another owned resave after carrier loss. P ownership is independent of the later PC/PBR pulls: redirected or unresolved RTI targets can retain the original P support while complete frame and nominal continuation proofs remain separate. Unowned data status, overwritten P and arbitrary caller initial flags grant only actual known bits. A constructed RTI can recover only its actual owned P source, never original frame identity from equal values. The witness grants no register/RAM value, mode or protected-frame identity. Operand products and retained support bound the derivation; unrepresented cross-producer dependencies remain unknown. Existing byte ownership governs original returns and earlier bus evidence remains unchanged.",
  "Stack entry qualifies writable movement separately from protected ownership. Each concrete push retires its first actually overwritten old byte and older tail before appending new saved bytes; equal values do not restore the retired identities. A fresh call or interrupt can own a complete new frame even when its writes damage an older caller. Frame parent/caller fields describe the retained prefix. Opaque ordinary saves keep the shared SP correlation and retire ring collisions without enumerating or inventing physical addresses. Emulation SP remains in page 01, but its retained physical bytes may lie outside that page after native-style writes or a mode transition. More than 256 distinct proven saved positions therefore need no blanket failure. Unproved WRAM backing still prevents ownership. Current RAM writers, late operands and partial pending bus phases keep their existing provenance. Original continuations require their actual intact bytes and raw target; unresolved or abandoned callers remain explicit. Recursive overwrites preserve the most recent compatible frames and the original work limit retains pending alternatives instead of merging them into an empty stack.",
  "An unknown SP need not hide a still-owned opaque byte from d,S or (d,S),Y. source=stack-relative retains its stack_index, encoded displacement plus byte position, value/partial-status producer and null cpu_address/ram_offset. Word-relative address arithmetic must agree with the byte's native/emulation position for every admitted SP; possible emulation page crossings retain unknowns. Offset zero can select the oldest byte of a complete emulation ring; a native word high byte can use displacement 256. No SP or physical RAM writer is fabricated. Data/ALU reads and each mandatory indirect-pointer byte share this proof. A partial pointer can retain only its known high byte and bounded write footprint; a fully known pointer can yield a concrete indexed operand while its base_address stays null. Copies can discover RAM code and preserve NMI/IRQ/RTI and call ancestry without transferring frame identity. Aliases, overflow and retired segments cannot supply old bytes. Unknown indexes, banks or unproved positions retain their independent boundaries.",
  "When a later instruction proves SP concrete, still-owned opaque bytes can supply source=stack reads with their stack_index, canonical ram_offset and actual access route (ram or wram-port). Their original physical_address and frame SP fields remain null; no past RAM writer is fabricated. The path's bounded top segment and current native/emulation position must prove the selected byte. Ordinary data/pointer reads, status/RTS/RTL/RTI pulls, block moves, MDMA/HDMA table/data reads, instruction fetch and side-effect-free WRAM queries share these facts. Partial status bits retain their saved producer. Copies create ordinary physical RAM writes without transferring frame identity. Pending staged pushes have not joined the owned segment: its positions and aliases use the operation-start SP until completion. Prefetched opcodes keep their authenticated earlier read across later aliases; subsequent fetches use current ownership and RAM writes. Unknown positions, retired bytes, sibling paths, same-value aliases and incompatible page wrapping grant no missing identity or value.",
  "When E is true, partial SP bits can qualify native-style PHD/PEA/PER/PEI/JSL/indexed-JSR pushes and PLB/PLD/RTL pulls if every bus access stays on physical page 01. For n pushes the lowest compatible SP low byte must be at least n-1; for n pulls the highest must be at most 255-n. Final page adjustment alone proves no read or identity. Qualified movements preserve the existing opaque-emulation byte chain and complete frames without selecting SP or physical positions; possible page crossings and lost provenance retain their boundaries; unknown E needs the separately proved common movement. With E=false, partial word-SP domains qualify opaque-native pushes, pulls, calls and NMI/IRQ/BRK/COP frames only when every accessed byte is bank-zero WRAM. Native word wrapping is applied before physical lifting. Saved bytes and frames retain null physical positions and SP values. Exact translated-domain intersections retire the first possibly overwritten byte and every older identity, preserving the intact top segment. CPU/WRAM-port/MDMA/HDMA writes share this alias rule. Each selected width must still prove WRAM backing; possible I/O/ROM or unqualified wrapping remain boundaries. Late call operands still require disjoint prefix footprints and indirect tables use the RAM version after pushes. Resetting SP or recreating equal values cannot revive an earlier frame. Each blocked state owns exactly one frontier record with matching address, reason, message and source bytes.",
  "An ordinary final enable write sets dma_pending_trigger. A dma-prefetch step reads the next CPU boundary byte once before the active MDMA cursor; MVN/MVP internal idle steps absorb this delay without an opcode prefetch. prefetches retain the original bus witness and facts.prefetch_index carries it across transfers, HDMA and logical E/M/X/I alternatives. Only the opcode uses this earlier ROM/WRAM byte; later operands and indirect/return reads use their actual current RAM versions. Changed RAM cannot replace the retained opcode. An earlier unknown or unsupported byte retains prefetch-source even if a later transfer writes known code. Each executed opcode or software entry consumes the retained read. A qualified hardware entry uses it as its dummy without a second bus read or port increment; masked IRQ and mode checks preserve it. Pending budgets retain the queued trigger, held byte, active cursor and partial effects. These are conditional static bus phases, not observed hardware or clock timing.",
  "Known native stack writes that can enable MDMA and concrete WRAM call-prefix aliases use stack-step admission, dummy/pointer reads, one push per state, late-fetch and control phases. stack_bus_cursors retain operation/parent identity, push position, captured pointer and at most four historical source bytes separately from protected frames. Hardware input advances exactly once at admission; BRK/COP authenticate opcode and signature first. A trigger queues the ordinary DMA engine until the next CPU bus/idle step completes; known-zero enable proceeds normally. Each push advances SP once. JSL's idle after PBR can absorb the pending step before its bank fetch; otherwise the next push, indexed high fetch, vector-low read or successor-opcode read can precede MDMA; PEI reads its pointer before pushes. Each read uses its phase RAM/port facts while already fetched bytes keep prior witnesses. Stack successor reads share the prefetches owner with ordinary MDMA; their earlier opcode can execute with later operands even when RAM changes. Unknown transfers invalidate affected proofs and an unavailable late fetch retains stack-source with no guessed call. I/O-backed pushes remain unframed. A complete qualified physical WRAM call derives its new saved bytes/frame from actual ordered unowned-stack events; call_state identifies completed control and saved origins identify earlier push states. Pending prefixes allocate no saved bytes or frame. Intact outer calls/interrupts survive when untouched. Native-style emulation pushes keep full physical SP until the final page-01 adjustment; an equal numeric constructed return cannot replace actual frame identity. Budgets and cancellation apply to every phase/transfer; pending work retains exact cursors and partial effects. No cycle timing or interrupt hijacking is inferred.",
  "register_byte_facts also retains d_low, d_high and dbr. A partial D word may retain one fully known byte; complete D/DBR values use d_value/dbr_value without duplicate masks. TCD/TDC, PHD/PLD and PHB/PLB preserve actual source bits and witnesses. PLD/PLB bind fixed word/byte N/Z relationships with no M/X association, as enforced by the advertised register-discriminated output schema. TCD keeps its existing A-based flag relationship; copies do not imply dynamic value aliases. Unknown writes to D/DBR retire their earlier bits. MVN/MVP preserves D and installs its literal destination bank as DBR, clearing prior DBR masks. RTI retains handler D/DBR effects while restoring status and retiring current-value flag relationships. Partial D/DBR constrain conservative WRAM write envelopes and possible port reads, including page alternatives and eight-bit bank carry/wrap. Missing bits select no CPU address or operand witness. Full qualification can promote a numeric register; producer annotations remain separate from convergence identity.",
  "Ordinary unresolved STA/STX/STY/STZ and memory-RMW destinations use conservative interval envelopes from current index bits, partial SP, direct-page E rules and original indirect pointer bytes. Only envelopes wholly inside physical WRAM or its low-bank mirrors retain bounded ram_invalidations; bank carry, page wrap and the 7F-to-80 WRAM mirror transition retain disjoint physical ranges. No register/address alternatives are enumerated or selected, and no physical write witness is fabricated. Each of at most two operand bytes owns at most two ranges, including an optional unknown-width high byte; word RMW retains high-first order. Disjoint code, pointer bytes, port/DMA facts and complete stack frames survive; possible aliases retire the first affected saved byte and every older identity. Sparse address holes may be included in the envelope. Missing bank/direct-page facts, possible unmodeled destinations and unqualified device writes retain full invalidation. Possible pointer-read port effects precede the write footprint and remain independent.",
  "Every decoded JSR/JSL owns its actual stack-push admission, one callee outcome and, until an intact frame returns to the original CPU address, one unresolved nominal call continuation with a matching frontier. Native, long and indexed calls can retain known targets without qualified frames, or qualified frames without known pointer targets; these facts remain independent. Validation derives ownership from the examined instruction and stack plan, so complete saved frames/writes cannot be erased, pointer witnesses cannot be detached and noncall or pending instructions cannot acquire call uncertainty.",
  "Protected stack ownership is the bounded ordered segment identified by stack_index and stack_height. A known RAM alias or qualified partial destination retires the first possibly overwritten byte and every older byte while retaining the intact segment above it. Historical stack_bytes parent links remain provenance beyond that bound and cannot grant ownership. Only complete frames inside the segment survive, including nested RTI and handler calls above a retired outer return. Pulls stop claiming stack_reads at the segment boundary, and the next parent frame must still fit after a pop. Equal bytes or a restored SP cannot recreate a retired frame. Proved disjoint unowned bus reads consume no saved identity; historical parents beyond the current bound remain unavailable. Intact opaque emulation bytes use the current SP candidate domain and their depth above SP, with eight-bit wrap, to exclude disjoint write footprints without selecting physical positions. Fully unknown SP candidates admit the entire page; unqualified device writes remain conservative. CPU, WRAM-port, MDMA and HDMA writes share this ownership rule.",
  "Addressed indirect control transfers retain every two/three-byte pointer read in hardware order, even after an earlier unknown value. Actual WRAM-port reads retain their source and committed address increment. The first unknown-byte reason remains explicit and the target stays null. Unknown X selects no entry and records no speculative reads; possible port accesses remain conservative. Every examined indirect transfer owns one pointer record, validated by actual decode and ordered bus-read replay. Unlocated ordinary data and data-pointer reads use DBR, direct-page wrapping, index bit/N/Z constraints, the complete canonical SP candidate domain and pointer-byte bounds to exclude impossible WMDATA accesses without selecting an address or operand value. Each continuous pointer or operand span classifies no read, a possible zero/one increment, or a definite single increment; pointer and operand phases remain separate. Stack-relative data/pointer reads and native pulls prove a definite increment only when every SP candidate hits WMDATA in a mandatory byte position. Optional high bytes cannot establish that proof. The cursor advances without selecting any missing operand, pointer or return byte; a definite side effect is not a byte witness. Native fixed/unknown-width pulls also query the complete SP domain against the inverse bounded read span; translated correlations and word wrap can exclude WMDATA even when common bits admit it. A disjoint span preserves the WRAM cursor for subsequent CPU/MDMA/HDMA RAM copies without selecting any missing stack or pointer bytes. Possible reads still retain zero/one increments. Pointer precision cannot restore retired frames. Partial pointer intervals are conservative envelopes, not an enumeration or proof of a concrete pointer.",
  "Unknown-width PHA/PHX/PHY and PLA/PLX/PLY retain a mode-condition checkpoint with cause stack-width and their exact M/X flag before any stack, register or bus effect. The checkpoint authenticates its complete one-byte opcode and preserves incoming facts, byte/frame identity, RAM versions and event progress. width-byte and width-word children re-fetch the same address under their qualified width; word width establishes native E, and byte X retains only compatible index high-byte zeros. Each child performs its own one/two-byte push or pull with exact SP movement, saved-byte identity and RAM/device witnesses. Stable M/X remains correlated across repeated operations instead of independently joining each count. Balanced saves can preserve native/opaque call and interrupt frames; consumed or overwritten bytes still retire original identity. Known-width fixed-count pushes, pulls, calls and returns qualify unknown E before effects when complete common bus movement cannot be proved. JSL/indexed-JSR qualify from their authentic three/two-byte early prefix before the late operand or pushes. Shared physical/opaque-common movements keep their existing proof without a redundant E checkpoint. Unqualified positions, source bytes or memory effects remain explicit on the affected path. Work limits retain pending alternatives without applying child effects.",
  "sp_bits retains additional partial 16-bit SP masks with their producing instruction or interrupt-entry witness; full values use sp_value, and implicit emulation high bits are not duplicated. PHP/PLP qualify unknown E through stack-mode before status effects; TCS/TXS do so before replacement unless a full zero-offset SP copy or equal fully known source/SP proves unchanged physical SP. Byte-only copies and independent equal partial masks do not prove it. Native/emulation children retain correlated status widths, actual destinations and compatible caller/interrupt frames. TCS/TXS project source bits across possible E modes, TSC/TSX copy SP bits, and known-count pushes/pulls/interrupt entry advance them in binary. sp_domain preserves additional canonical modular candidate correlations through known-mode translations and contiguous count spreads; width=8 denotes physical page 01 and width=16 denotes bank-zero word SP. Common bits remain in sp_bits and singleton values in sp_value. Candidate geometry participates in state identity separately from origin_state; pointer witnesses never grant saved-byte/frame identity. Repeated balanced calls and RAM interrupt prologues can therefore retain returns without choosing a physical SP. TCS/TXS rebuild pointer candidates from register bits unless an examined zero-offset stack_pointer_copies relation proves the physical pointer unchanged, preserving exact geometry and current ownership; unrepresentable mode/count unions conservatively widen. A narrower later pointer cannot revive previously invalidated RAM writers. XCE can recover a concrete page-01 position from known low bits. These facts do not grant byte/frame identity. Partial-SP and unknown-width pushes retain bounded range/mask/translated-domain invalidations only when all possible writes stay in WRAM; disjoint code, pointers and port/DMA/HDMA configuration survive. Known common prefix writes precede uncertain suffixes. No physical byte or native frame is fabricated. Possible I/O/native underflow keeps full invalidation; ordinary emulation pushes retain exact eight-bit page-01 wrap footprints. Contiguous sets use one/two ranges; sparse wrapping sets use page_01_domain with an eight-bit periodic mask/offset and span up to 255 including retained count spread and bus positions, clipped to physical 0100..01FF. Simple product/nonwrapping sets keep existing forms. Holes and identical low-byte patterns in other pages survive; fully unknown low bits still cover page 01. No compatible SP addresses are enumerated. Disjoint partial-SP prefix footprints also preserve late RAM call operands. Stack aliases follow owned physical byte coordinates across E changes, including wrapped noncontiguous frames; same-value aliases still retire identity. Same concrete SP and a compatible complete physical byte chain can survive TCS/TXS. Dynamic SP copies and concrete pointer pairs can also prove forward movement within the current owned segment. TCS/TXS discard exactly that live prefix and retain only complete remaining ancestors, without reading skipped bytes or reviving retired frames. Independent equal masks grant no movement proof. Independent TCS/TXS replacement preserves the located saved prefix, anchoring exact old opaque coordinates when needed, while still-unlocated saves gain no guessed position. Fresh opaque callees keep their own current-SP correlation above older absolute anchors for nested pushes and d,S reads. Repeated pivots retain separately examined flat older_positions source spans, each with its own SP/E/head/gap/prefix; expired new spans retire by their opaque_tail_index so balanced returns restore the earlier source. Source positions grant no physical writer or revived ownership. XCE follows its compatible saved-slot rules. Returns require every actual pulled byte to match exactly the original frame, including its count; a matching prefix followed by an extra native RTI byte cannot complete an emulation frame even when its target is identical. Unknown widths/counts retain explicit boundaries.",
  "All derived CPU contexts enforce E/M/X constraints: E=true forces byte widths, and either known word width establishes native E. Before REP clears M/X with unknown E, a status-mask checkpoint authenticates its complete two-byte encoding and qualifies E before any status or register effects. Its native and emulation children keep the actual correlated widths, preventing impossible mixed PHX/PLA counts, RAM instructions and constructed returns. Known E, SEP and masks leaving M/X unchanged skip this check. Repeated REP retains its selected E, and RTI restores saved P independently of handler REP/SEP changes. Held MDMA opcodes retain their earlier writers while the mask operand uses current RAM. Pending work applies no child effects; linear disassembly keeps its conservative common context. Caller input objects remain unchanged. Saved status does not restore source E. At current unknown E, a saved width one proves byte mode, while a zero remains unknown because emulation may force it to one. Saved P joins native/emulation encodings; status_emulation_break can retain a conditional emulation B while source E remains unknown.",
  "At unknown E, shared protected stack movement requires pointwise agreement between native and emulation accesses and final SP; otherwise rooted discovery qualifies native/emulation modes before stack effects or late call operands. Concrete plans retain their exact addresses. Unlocated plans qualify opaque-common byte chains and JSR/JSL frames only with every access WRAM-backed and both initial/final native SP domains wholly page 01; those bounds exclude mode wrapping rather than treating null addresses as equal. Disjoint CPU/port/MDMA/HDMA writes preserve the resulting candidate-position proofs. Frame model describes its entry proof, not current E. Common read prefixes can establish register/status facts even when later wrap results or the final SP differ. Qualified RTS/RTL paths retain their actual reads, final SP and constructed targets with null frame_index when no complete saved frame matches. Equal numeric targets do not credit an original continuation on an incompatible sibling. Unknown E before RTI or hardware/software entry produces a mode-condition checkpoint with mode-native and mode-emulation alternatives at the same CPU address. The checkpoint preserves facts, frame identities and RAM versions and consumes no event, bus read, stack byte or CPU/device effect. Children qualify E without executing XCE; emulation forces M/X byte modes and page-01 SP constraints, while native retains existing widths. Each child then performs its own selected vector or three/four-byte RTI reads. Raw PBR aliases and path-local RAM versions remain distinct. CPU checkpoints authenticate the complete opcode/signature before any entry effect. mode_states counts these checks separately; work limits retain pending children. Partial reads cannot complete an original frame.",
  "When an indexed addressing mode has unknown X and an unproven physical index whose high byte is not already known zero, discovery first retains mode-condition with flag x, cause index-width and exactly its authenticated opcode, before operands or late indexed-JSR stack pushes. Byte X can establish an address from a known low byte or bound an unknown-low write footprint; word X retains unproven high bits. The shared opcode/address-mode ISA classification covers X/Y data addressing and PBR-local indexed JMP/JSR. Known full index values and already-zero high bytes keep their existing unknown X without a redundant checkpoint. Held MDMA opcode ownership survives this check. Sequential disassembly does not require index values. An immediate opcode requiring unknown M or X retains mode-condition with that flag, cause instruction-width and exactly one authenticated opcode byte. width-byte and width-word edges qualify the same CPU address without executing REP/SEP, consuming events, changing stack/frame identity or reading operands. Word width establishes native E; byte X supplies both index high-byte zeros only where compatible with existing facts. Each child fetches its own two/three-byte instruction from the same ROM/RAM version. Missing operands retain their actual partial prefix and no instruction effects. Equal resulting facts can share a continuation; differing flags, values, frames and memory remain separate. Fixed-length scalar memory instructions qualify their access width separately before pointer/data effects. The one-byte accumulator ASL/LSR/ROL/ROR/INC/DEC instead use cause accumulator-width with exactly their authenticated opcode, before register/flag/SP-copy effects. Each child keeps its actual high byte, carry, N/Z and translation. This can recover RAM child calls and matched interrupt returns; a handler width choice never qualifies an older saved P. Held MDMA opcode ownership survives until the child consumes it. TXA/TYA qualify M; TAX/TAY/TXY/TYX/TSX, INX/DEX/INY/DEY and MVN/MVP qualify X with cause register-width before destination, N/Z, SP-copy or copy-bus effects. Register checkpoints retain one opcode, while block moves retain their complete three-byte encoding and qualify once before the first byte. Their byte/word paths keep distinct copy addresses and RAM code. XBA/TCD/TDC/TSC remain fixed-width; TCS/TXS keep their stack mode semantics. mode_states counts E/M/X/D checks together. Discovery no longer emits an unknown-width frontier or its required_flag; sequential disassembly retains that separate boundary.",
  "This graph is rooted static 65C816 decoding from authenticated ROM and current-path WRAM code, conditional on root E/M/X/carry and N/Z/V, stack, direct-page and data-bank assumptions. RAM instruction/data values are derived from examined writes, not observed execution. It is not whole-ROM coverage, a function boundary proof or decompilation. CPU aliases and different control/data contexts remain distinct even when physical bytes coincide.",
  "Direct control flow and ROM or proven WRAM indirect tables are followed. JMP/JSR (abs,X) require proven X and read their table in PBR; JMP (abs) and JML [abs] use bank zero. Pointer/data bytes distinguish original ROM offsets from path-local RAM write witnesses. Constants, loads/stores, register transfers and immediate or memory AND/ORA/EOR track A bytes, X/Y, D and DBR. Accumulator and memory ASL/LSR/ROL/ROR/INC/DEC and memory TSB/TRB derive byte results; CMP/CPX/CPY and shifts derive carry when operands qualify it. Word RMW reads low then high and writes high then low with source kind read-modify-write and data_reads indices. Unknown bytes preserve partial facts without selecting a missing value; relevant width and incoming carry are qualified before effects. data_pointer retains data-indirection bytes before writes, including PEI's pushed pointer word. ADC/SBC derive binary or WDC decimal-adjusted byte results and carry from operand witnesses and decimal_mode, qualifying M/D/incoming C into separate paths before execution and preserving the remaining unknown operand bits on each path. Invalid BCD nibbles retain hardware adjustment semantics. N/Z/V follow active-width register/ALU destinations, BIT and saved status. Decimal overflow is derived before final BCD correction while N/Z reflect the adjusted result. Automatic hardware scheduling remains unmodeled.",
  "RTS/RTL/RTI targets derive from actual retained stack bytes, including PEA/PER/PEI and ordinary pushes. Return edges retain stack_reads even when a pulled PC/PBR byte is unknown. Only a complete compatible match of the current saved frame yields a non-null return frame_index. Saved-frame identity proves a nominal continuation only when the actual target equals its full raw CPU return_address; redirected RTS/emulation-RTI paths keep frame identity and retain the unresolved original continuation. Constructed targets retain null without claiming a caller continuation; untouched underlying frames survive trampolines. Ordinary and return pulls retire any protected frame byte they consume, keeping untouched ancestors and remaining bytes. Qualified pulls at concrete positions disjoint from every live saved byte consume no old identity, so raw ROM or unowned WRAM returns can preserve older callers and interrupt frames. Actual owned bytes consumed after an unowned prefix still retire their frames. Per-byte nullable internal pull slots preserve bus order for register-copy restoration; compact public stack_reads omits unowned positions and never qualifies a partial frame. A new source-owned stack_anchor can keep older opaque positions independent of SP movement through a disjoint read gap, including unknown raw values, without creating a physical RAM writer. RTS retains current PBR, RTL pulls PBR, and both increment only the word PC. New protected pushes/frames need writable bank-zero WRAM. An unqualified new save allocates no bytes or frame, while ignored ROM writes preserve intact older ownership and real WRAM overlaps or unmodeled effects retire it. stack_height counts owned identities independently of CPU movement across ignored-write gaps. Nullable stack_anchor retains the examined concrete SP, E and live head/bound of earlier opaque saves before that gap, supplying old coordinates without inventing physical RAM writers or reviving retired bytes. TCS/TXS can restore a currently live saved position and discard its actual owned prefix; a preserved caller or older NMI/IRQ frame can then match RTS/RTL/RTI without crediting the unqualified newer entry. Addressed pulls use the current CPU bus after known SP/mode/width qualification, including TXS/TCS pivots and alias writes, retaining ordered data_reads with RAM writers, ROM offsets or modeled port/register values and effects. Ordinary emulation pulls, native-style emulation movements proven page-01, and native movements proven wholly bank-zero WRAM may use intact opaque identities without invented addresses. Unknown bytes retain partial register/target facts. A lost original frame is never reconstructed from equal values. Width-qualified pushes/pulls and PHP/PLP are tracked. Saved P retains a concrete byte only when every bit is known; otherwise partial status metadata remains available. Native bytes encode N/V/M/X/D/I/Z/C. Emulation saves bit 5 set and B in bit 4: PHP and BRK/COP set B, NMI/IRQ clear it without changing the CPU X flag. Encoding precedes interrupt entry I/D changes. status_emulation_break retains saved B separately from the source forced X mode; native status and data without saved-status provenance retain null. Current RAM and WRAM-port byte witnesses preserve partial saved status through exact direct-copy ancestry, including MVN/MVP and port source/destination copies. Actual read witnesses qualify each transfer; blocked DMA bytes do not inherit source status. Null-valued sibling bytes retain distinct origins, and unknown overwrites/port addresses cannot revive old flags. This recovers stored M/X bits after pivots/E changes without restoring source E or fabricating protected frames; register_byte_facts retains known A/X/Y/D/DBR bits with their producing state/byte. Optional a_high/x_high/y_high/d_high SP-copy slices retain independent high-byte relations through word pulls, transfers and examined resaves. Their constraints intersect jointly without granting low-copy or frame identity. Examined word arithmetic and MVN/MVP steps preserve high slices only when actual incoming low bits prove one high carry or borrow. Their high offset changes by whole pages rather than by the raw full-word difference; ambiguous low carries and unproved decimal differences create no high witness. Byte A operations preserve their unwritten high source. Later SP qualification can resolve RAM pointers and original RAM interrupt returns; actual register replacement or index-width truncation retires the affected high witness. RAM writes and ordinary partial stack bytes retain byte_facts; genuine saved status retains its original CPU metadata. AND/ORA/EOR, shifts/rotates, INC/DEC, TSB/TRB, BIT, binary ADC/SBC, comparisons and index increments/decrements propagate known masks and derive flags without enumerating unknown-byte products. Binary arithmetic retains bounded carry/produced-zero prefixes per bit, with a separate historical tested-zero prefix for qualified inputs, so Z can prove nonzero without a stable result-one bit. INC/DEC and index steps preserve C/V; comparisons preserve V. The stronger Z follows saved status and RTI but cannot be recovered from a reloaded result mask alone. Fully known results become concrete data/code bytes. Equal bit patterns can share a continuation; producer annotations remain retained and shared-state witnesses must match an admitted incoming path. These witnesses do not establish dynamic value identity or protected frame identity. Consuming interrupt status and pushing a copy or modification cannot recreate that frame. Hidden A bytes survive byte operations; restored X discards index high bytes and later width changes retain their actual zero values. Partial WDC decimal ADC/SBC propagate known bits through two or four nibble stages, including invalid digits A-F. Bounded carry/produced-zero prefixes cross a digit, with a separate historical tested-zero prefix for qualified inputs; V precedes the highest-digit correction, while N/Z follow adjusted results. Arithmetic width, D and incoming C are qualified before effects; each path retains its actual results and remaining unknown input bits. Arithmetic flags can be more precise than the joined result mask, without inventing zero-valued unknown bits. Unknown-bit and input/carry correlations remain conservative. Concrete bytes feed PLA, RAM reads, indirect pointers and code fetch with their actual stack/write witnesses. Unmodeled writes and incompatible positions invalidate protected stack proof. stack_pointer_copies retains examined A/X/Y/D byte-source expressions separately from bit masks and protected ownership. Main byte/word copies and high slices select their actual source byte from SP + offset; byte_swapped records exchanged order. XBA exchanges fragments, while actual writes and width truncation retire only written destinations. Transfers, owned push/pull bytes and proved arithmetic contributions preserve surviving sources. Only compatible source order and offsets reconstruct a complete word. Source-high restoration checks one actual word-coordinate difference at ordinary/native page wraps; source-low restoration uses their shared low difference. Complete and partial exchanged values qualify SP and RAM pointers without granting affine TCS/TXS movement or reviving consumed frames. TSC/TSX and pure register transfers establish copies. INC/DEC, index steps, block-move counter/index changes, qualified binary ADC/SBC retain proved constant offsets. ALU results supply independent value and high-byte differences; AND/ORA/EOR prove each byte difference from admitted per-bit input and operand choices, including unchanged high bytes with replaced lows, already clear/set bits and modulo-byte top-bit toggles. Unknown operand bits stay independent, and constants or equal masks establish no source. One common carry over all admitted low inputs can compose the byte differences into a complete numeric word difference. Byte operations use zero for the unwritten high without replacing its source. An existing complete ordinary SP expression can then prove TCS/TXS discarding actual owned locals; exchanged values and movements outside the live prefix grant no original return credit. Byte accumulator operations keep hidden A.high; a known internal carry can prove their full word difference without changing architectural INC/DEC carry. Decimal operations retain a difference only when the modeled input/output bytes prove it. Unknown width/decimal alternatives keep only a common byte or word translation. Unknown carry is qualified before arithmetic; partial nonconstant operands and other unproved register writes retire affected copies; equal partial masks never recreate identity. Known stack movements translate offsets. Exact target SP values take precedence over candidate geometry; narrowing creates no physical RAM writer for an earlier opaque push, so addressed returns may still lack their physical witness. Emulation movement may narrow word relations to low bytes. DMA/HDMA preserve CPU copies. TCS/TXS derive physical movement from dynamic copies or concrete old/target pointers. Low-byte copies outside emulation need matching target high bytes; unknown E needs common endpoint movement. Proven forward movement within stack_height discards only currently owned top bytes and retires each consumed frame, preserving complete remaining ancestors. It performs no stack bus reads and restores no status. Nonzero movements can therefore remove local saves or abandon nested calls/interrupts without crediting their unresolved continuations. Unknown movement, gaps and aliases cannot revive historical ownership; actual retained RAM may still establish a constructed return. Independent equal masks grant no dynamic movement proof. XCE can also preserve a compatible top segment: opaque native-to-emulation bytes need old word positions wholly page 01, while emulation-to-native bytes need the new word positions there. Known physical bytes can survive a changed SP projection when their actual target positions agree. Earlier opaque saves that acquire exact SP through later qualification, or retain stack_anchor coordinates, use those old source-owned positions during XCE without fabricating physical RAM writes. Compatible opaque ancestors below physical interrupt frames and RAM children survive; an incompatible page/ring tail still retires and no partial RTI frame completes an original continuation. An incompatible older tail and incomplete frames retire. Unknown E additionally needs shared SP geometry so lost E/SP correlations cannot revive bytes. Return compatibility still requires exactly the actual consumed frame bytes. A mismatched frame cannot complete its original continuation, but actual retained bytes may still establish a constructed target. Calls with no proven return retain unresolved continuations. NMI/IRQ and BRK/COP frames can prove RTI resumption; unqualified WAI remains a boundary.",
  "condition_value retains non-comparison current A/X/Y/D/DBR relationships to N/Z. The primary source owns Z and optionally N; negative_source retains an independent current N carrier across immediate BIT, TSB/TRB or saved-status recovery; its actual producer can be shared with Z. Each producer has its own origin and fixed width selected before execution; a later M/X change does not change historical flag width. Nullable producer widths and live M/X links are removed. Zero/sign branches qualify loaded or computed values; an inverse zero test can resolve one remaining unknown bit. Tagged bit-test expressions represent (A & effective_mask) == 0 before any memory modification. The producer normalizes this mask from actual operand bounds and proved current input equality without changing the original operand reads. Same-value A & A retains the equivalent A-zero test, so its zero branch qualifies A before later comparisons. Z clears A at definite tested ones, while non-Z requires an A one at a possible tested one and resolves a bit only with one remaining candidate. Multi-bit and unknown operands cannot invent a selected value or rewrite earlier read/write witnesses. These constraints also qualify SP copies, addressed saved-byte reads and RAM calls through interrupts without locating historical opaque pushes. Width checkpoints establish current M/X before effects: word M/X establishes native E; byte X supplies both architectural index high-byte zeros, and known current index high-one bits can establish word X independently. Fixed-width TCD/TDC/TSC/XBA flags do not infer M. Register and flag changes retire affected value relationships. Acquired bits survive later flag replacement, RAM/port stores and ordinary push/pull; a push can own its derived partial bits. Caller and PLP/RTI flags cannot bind an unrelated current register or change a historical producer width. Handler value effects survive RTI separately from restored status; previously established mode bits can be saved and restored normally. Conditional facts can supply RAM code and indexed targets without rewriting read witnesses, granting frame/value identity or preventing fixed-point convergence. Arbitrary historical register snapshots, optional bus-effect replay, memory operand aliases, RAM writeback and ADC/SBC carry or overflow back-propagation are not inferred.",
  "condition_compare owns one CMP/CPX/CPY operand snapshot and its current copied A/X/Y/D/DBR value view, producer width, origin and active C/N/Z flags. Carry tests unsigned no-borrow, N tests the wrapped subtraction sign and Z tests equality using one common operand and producer width. Partial operands cannot satisfy different flags with incompatible choices. A bounded binary-bit solver qualifies current bits and flags without selecting unobserved operand values. Each comparison has the fixed width selected before its immediate operand fetch or memory access; it has no nullable width or live M/X link. Comparison and surviving value sources have unique flag owners. CLC/SEC, REP/SEP C, XCE and carry-producing ALU retire old C; other flag/register writes retire only affected owners. Immediate BIT can retain comparison N/C while replacing Z. The actual first original owned P pulled by PLP or RTI can recover saved flag relations through identical current carriers independently of later PC/PBR ownership; handler acquired bits survive separately from restored flags. Original frame and nominal continuation credit still require their complete compatible saved-byte match and exact raw target. These constraints feed RAM code, indexed footprints and indirect checks, SP copies and block counters. Only common acquired bits survive flag replacement; arbitrary historical ranges, memory operand aliases, read/write changes and dynamic frame identity are not inferred.",
  "Optional byte_swap on N/Z and comparison sources maps current register bytes to original logical positions without changing origin_state, producer width or original operand snapshots.  When no complete register view survives, register null and byte_sources retain the original word low/high bytes in separate real physical carriers. A joint nine-byte constraint closure preserves comparison carry/borrow, original widths and operand snapshots. Complete rejoining removes the split view; reloads and lost P/frame ownership grant no identity.The byte_swap marker is omitted for ordered views and otherwise is literal true. Byte-width values may reside in current high bytes; N-only and independent word N use a real original sign byte in DBR. Ordinary Z, BIT Z and comparisons can retain one real original tested byte in DBR while the other logical position remains unknown. Their original widths and operands remain unchanged; comparison input snapshots bound the original input without supplying current identity. Exact register copies/permutations retain unaffected live flag owners, including comparison C across XBA, before the instruction replaces N/Z. Saved P recovery matches original byte identities at the selected current positions, and repeated saves compose layouts instead of changing history. Equal masks, lost bytes and constructed P grant no projected source. The fixed register set has only ten ordered/exchanged views; no source-history arrays or memory writer changes are introduced.",
  "Optional root interrupt_events is a complete caller-assumed sequence of NMI edges and IRQ assertions after device gating, before I masking, at CPU boundaries outside MDMA/HDMA. Qualified HDMA at the same address completes first. No NMITIMEN, timer, persistent IRQ level, priority arbitration or pipeline timing is inferred. Omission leaves delivery unqualified; [] assumes none. CLI/SEI, REP/SEP bit 2, PHP/PLP and RTI track interrupt_disable. Unknown I on a qualified IRQ produces a conditional checkpoint with interrupt-i-clear and interrupt-i-set successors. The checkpoint preserves all facts and consumes no event, bus read or stack byte; its children qualify only I and recheck the same input. Known I then enters or masks it exactly once. Unknown E follows a mode-condition before entry; unavailable vector bytes still retain interrupt-target on the affected path. interrupt-entry retains the suspended-PC dummy read, both bank-zero vector bytes, saved stack and event position. Native entry saves PBR, PC and P; emulation saves PC and P. Entry sets I and clears decimal_mode after saving its prior value. Unknown P bits retain partial status metadata and a null byte value. call_frames kind rti shares nested calls/interrupts and byte ownership. RTI restores M/X/C/I/decimal_mode/N/Z/V from actual pulled raw or partial status and exact PC without increment, pulling PBR only in native mode; emulation retains current PBR. Only a fully matched intact frame identifies a completed interrupt return; a constructed RTI target retains null frame_index. Original owned PHP or interrupt P bytes pulled by PLP, and intact original RTI frames, can restore saved comparison and N/Z sources whose original register bytes remain continuous before the pull, even after flag-only comparisons or REP/SEP replace all current flag owners. Fixed-size register_continuity captures original per-byte value identities from owned register/P saves. Original register pulls and explicit transfers can recover them; register_parent_index retires the bounded saved-value resources. Registers sharing a save index remain distinct by register_byte. Finite register_aliases keeps explicit current byte equalities before any save and after the last value resource retires. Copies share the first captured class identity; original saved bytes retain register_source and captured register_identity. RTI/PLP preserves actual origin, operand and width. Ordinary N/Z produced together remain joint on their complete or partial Z carrier. While that original Z survives, N may constrain its missing logical sign: Z=true implies N=false and N=true implies Z=false. Original bounds plus joint branches can qualify surviving bytes or exclude contradictory RAM paths. N-only, independent N and BIT N still require a real original sign byte. No missing sign maps to another or replacement byte; retiring joint Z retires N if its sign has no real carrier. Independent sources never join by equal origin or snapshot alone. Ordinary Z and BIT Z can retain a surviving original tested byte at the original width, leaving missing logical bytes unknown. Z=true constrains real survivors; Z=false cannot select them when missing tested bits could supply nonzero. BIT uses known operand ones for Z and possible ones for non-Z; an empty mask has no retained tested-value owner. Comparison relations preserve subtraction borrow dependencies at their original width with lost current positions unknown and immutable original input snapshots. Optional operand_partition retains the actual producer's canonical original [AL, AH, BL, BH] byte-value classes. Byte producers prune inactive high endpoints; independent classes are omitted. One bounded grouped binary subtraction solver meets original input and operand bounds, preserves cross-byte carry/borrow, filters still-active C/N/Z and projects original input bits. CMP/CPX/CPY use internal carry set independently of old C or D. The historical expression survives explicit carrier transfers and actual owned P restoration through NMI/IRQ and RTI. Later RAM writes do not reinterpret it, lost original bytes never bind replacements, and it grants no current RAM, saved-P or return-frame identity. Losing all original carriers retires the corresponding relation. Optional immutable value_snapshot preserves known bits of the actual value tested by each N/Z producer in its historical width and byte order. Ordinary producers capture their result, BIT/TSB/TRB capture tested A, and stack pulls capture their actual output. Independent N has its own snapshot. The solver uses only the owner's relevant logical bits: original bounds may qualify a surviving byte after the other is lost, without constraining an unrelated current replacement or supplying dynamic identity. Snapshots and later branch knowledge never rewrite earlier read/write witnesses. Low-byte, word and exchanged-byte knowledge closes over this finite relation without history arrays or new frame ownership. Equal unknown masks after a reload grant no identity. Repeated fully unknown register saves reuse a RAM value witness only when their identities match, while every physical write and protected byte remains distinct. PLP consumes its status identity and retires an affected interrupt frame without completing that interrupt continuation. Handler-only relations, overwritten status, replaced registers and lost source ownership gain no borrowed condition proof. E is not restored. X/Y high bytes clear when restored X is set; A, D, DBR and other handler effects persist unless explicitly saved/restored. CPU/DMA/HDMA writes feed resumed WRAM instruction/pointer fetch; protected stack aliases, mode changes and unmatched returns invalidate proof. Unproven interrupt continuations remain explicit, including pending work. WAI resumes only if the next qualified input matches its next PC; masked IRQ can wake it without a frame. These are conditional static paths, not observed interrupts or whole-game coverage.",
  "Atomic decoded BRK/COP require their original opcode and signature byte before any entry effect. software_interrupt records vector_address, handler_address, interrupt_frame and message; other opcodes retain null. They ignore I masking, set I on qualified entry and share saved-P/stack ownership with NMI/IRQ. Native BRK/COP use bank-zero FFE6/FFE4; emulation uses FFFE/FFF4. They save instruction.next_address (PC+2 with bank-local wrap), then data_reads retain both vector bytes after pushes. Already fetched RAM signatures retain their pre-push witnesses even if overwritten; resumed code refetches the resulting RAM version. Matching RTI follows the same native/emulation bank and status rules as hardware frames. Unknown E follows a mode-condition before software entry; unproven native stack backing or vector bytes preserve explicit entry/return boundaries; an unavailable signature stays a partial-fetch frontier before pushes. Software entry consumes no interrupt_events. Atomic software entry counts as decoded_states; staged software entry and bus phases count as stack_states. interrupt_states counts hardware entry/checkpoint admissions. Host service meaning, cycle timing and interrupt hijacking during entry remain unmodeled.",
  "Only reset-vector roots with omitted initial_cpu default E/M/X to emulation, direct-page D/DBR to zero and decimal_mode to false; explicit initial_direct_page/initial_data_bank choices override those defaults, including null for unknown. Other omitted facts remain unknown; a stack pointer outside page 01 establishes native mode. Carry refines BCC/BCS and condition_flags refine BEQ/BNE, BMI/BPL and BVS/BVC. Unknown predicates qualify both edges and refine only their own child facts; unknown immediate widths retain byte/word mode-condition alternatives before any operand fetch. States include register and RAM-version facts. Persistent stack/frame records and RAM version deltas preserve branch isolation without copying whole stacks or 128 KiB snapshots into every state. Budgets retain all admitted unexamined successors.",
  "WRAM starts unknown and uses canonical physical offsets for banks 7E/7F and the low 8 KiB mirrors in 00-3F/80-BF. STA/STX/STY/STZ and known stack positions record byte writes; an unknown store width makes the second byte a possible unknown write. Unlocated and unmodeled device writes and unresolved DMA spans invalidate prior RAM proofs; opaque pushes invalidate their possible qualified bank-zero WRAM positions. A known same-value store reaffirms its earlier value witness while every examined write event is retained. Instruction fetch requires known current-path bytes with RAM write or live located-stack witnesses, never invented ROM offsets. Changed code is refetched under its RAM version. JSL reads its bank after one prefix push and indexed JSR reads its high operand after two. A pure prefix-footprint query shares canonical return-byte values, known device/DMA-register admissions and the WRAM-port owner. Concrete or partial mask/translation/spread WMDATA footprints and earlier port-address writes can prove the unread operand disjoint. Zero MDMAEN, zero/qualified HDMAEN and ignored ROM writes preserve that value without granting frame identity. The query allocates no RAM witness, emits no bus event and changes no incoming facts; actual pushes and port increments execute once. Disjoint prefixes retain the incoming RAM operand witness. Later pushes can change already fetched code or indirect tables; actual table reads and resumed code use the resulting version. Concrete all-WRAM prefix aliases use ordered stack-step pushes, a late fetch and completed control with original early-byte witnesses and current late-byte/table witnesses. Qualified complete physical calls derive their protected frame from actual push events without duplicating writes. Possible unlocated aliases and unqualified device effects retain instruction-write-alias before the late operand; unknown SP alone does not block a proven disjoint operand. Stack aliases invalidate return/status proofs. Initial RAM injection, SRAM and special coprocessors are not modeled.",
  "MVN/MVP transfer one byte per examined state, retain data_reads and RAM writes with data read_index provenance, update the full 16-bit A counter independently of M, adjust X/Y at their selected width and set DBR to the destination bank. block-repeat edges refetch the opcode and operands from the resulting RAM version; the final transfer falls through. Counter-qualified successors establish full physical A=FFFF on completion and exclude zero input on repetition. Prior fixed-width N/Z relations may exclude completion or refine flags while the decrement leaves CPU flags unchanged. Unknown counters can retain both outcomes; missing source/destination/index facts remain unknown. Unknown X adds a possible WMDATA read only when its bank, index bits and N/Z relation admit it, without inventing an address or read witness. Unknown Y in 7E/7F, or a low-bank domain wholly inside its WRAM mirror, invalidates only matching physical offsets. ram_invalidations uses half-open start/end ranges or sparse 17-bit known_mask/value patterns; contiguous patterns use ranges. Disjoint RAM, port/channel facts and protected frames survive; possible saved-byte overlap retires original frame ownership. Other unlocated destinations retain full invalidation. Each byte uses its current indices, without enumerating unknown address combinations. At most sixteen symbolic first-set-bit cases qualify the counter without enumerating unknown values. The resulting facts survive DMA/HDMA and interrupt work; actual handler register effects still apply. Overlap reads each preceding transfer's writes. Interrupt checkpoints use the same CPU work boundaries; automatic delivery and hardware timing are unobserved.",
  "WRAM data/address ports 2180-2183 are modeled only in CPU I/O windows. Three nullable byte facts start unknown; additional wram_address_domain retains canonical known_mask/offset/span for (base+offset+delta)&1FFFF, base&known_mask=0 and 0<=delta<=span. Partial source bits qualify register writes. Definite/possible accesses preserve correlated increments, carries and wrap; explicit register replacement keeps other common bits but may lose correlations. Unlocated WMDATA writes retain bounded range, sparse mask or translated/spread domain invalidations without a selected physical write witness. Disjoint RAM, DMA facts and complete frames survive; possible saved-byte overlap retires original ownership. CPU, MDMA, HDMA and replay share the same owner. io_writes preserve original bus values and nullable physical RAM indices; reads retain actual witnesses or explicit unknowns. RMW reads precede high-first word writes. Membership, projection and range queries use bounded 17-bit arithmetic, and invalidation visits retained RAM witnesses without address enumeration. Partial SP and indexed-table facts can exclude possible reads without selecting values or restoring retired identity. Unqualified writes and DMA spans still invalidate affected proofs. Device timing and unqualified scheduling remain unmodeled.",
  "Other bus writes retain original addresses, nullable values and writer provenance. Low-bank PPU writes 2100-213F, APU communication writes 2140-217F and CPU control writes 4200-420A/420D retain ppu-register/apu-register/cpu-register admission with empty direct WRAM footprints, preserving RAM code, port/stack proofs and DMA configuration. APU readback does not echo CPU writes; SPC700 execution and response timing remain unknown. NMITIMEN, WRIO, multiply/divide operands, IRQ timers and MEMSEL do not establish device readback, arithmetic timing, generated interrupts or rendering. MDMAEN/HDMAEN remain separately owned; DMA A-bus exclusions still apply. Physical 7E/7F addresses remain WRAM; other banks follow cartridge mapping, and unmodeled destinations invalidate prior proof.",
  "ADC/SBC with unknown current P.D retain a mode-condition with cause decimal-mode, flag d and complete authenticated encoding after width/address qualification and before operand/ALU effects. mode-binary/mode-decimal edges keep the same CPU address and qualify only facts.decimal_mode, executing no CLD/SED or bus operation. Repeated arithmetic retains the selected D until an examined status change. Known D and comparisons skip the checkpoint. Each path keeps actual results, C/N/Z/V, partial bits, hidden A.high and valid SP-copy translations. Generated RAM code and pointers can recover child/RTI/outer returns; RTI restores original saved D/M/X separately from handler mode. Saved P, event/frame identity and held MDMA opcode writers remain unchanged at qualification; operands use their actual current RAM version. Incoming C is qualified separately; remaining input bits stay conservative inside each mode. Pending work limits apply no child effects.",
  "ADC/SBC and ROL/ROR with unknown incoming C retain mode-condition, cause carry-input, flag c and full authenticated encoding after width/address/decimal qualification and before operand or ALU effects. carry-clear/carry-set edges keep the same address without CLC/SEC, port increments, RAM writes or saved-status changes. Existing comparison predicates may refine compatible register/SP inputs or exclude an impossible alternative. The operation context carries input C; instruction.context_after carries its produced C, which later operations consume. Missing operands remain unknown. Qualified byte/word arithmetic and RMW writes can supply RAM code, pointers, SP translations and DMA/HDMA enables. NMI/IRQ handler choices never rewrite prior saved P; RTI restores original saved C/D/M/X independently. Held MDMA opcodes keep their original writers through the checkpoint, fresh operands use current RAM and pending budget states apply no child effects.",
  "Before XCE with unknown original E or C, a mode-condition with cause xce and authenticated opcode FB qualifies E before C using same-address mode-native/mode-emulation and carry-clear/carry-set alternatives. Qualification performs no exchange, bus access, width/high-byte change, SP projection, event consumption or saved-P update. The actual instruction swaps its selected C/E; emulation forces M/X byte widths, clears X/Y high bytes and projects SP to page 01 while retaining A.high and N/Z/V. Round trips restore E without reviving SP/index high bytes lost on an emulation detour. Each path retains its actual RAM/table selectors and compatible frame/return identities; incompatible or overwritten original bytes remain retired. Copied NMI/IRQ handlers may recover child, RTI and outer returns; RTI restores saved status independently and never restores E. Known inputs skip the checkpoint. Held MDMA opcode writers survive qualification and execute once; work-limit children remain pending without their effects. Linear disassembly retains its conservative common context.",
  "After address-index and operand width, an E-dependent direct-page scalar read/write qualifies E with cause direct-page and its complete authenticated encoding before any pointer, data or port effects. Retained D/index byte bounds admit aligned-page wrapping or the nonaligned (dp,X) high-pointer wrap; a bounded carry query tests possible crossings without address enumeration. Common addresses, known E, native-style long pointers and PEI skip the check. Partial registers remain unknown with conservative footprints. Qualified WMDATA, MDMAEN and HDMAEN effects can modify RAM code and calls only on the selected bus path. Held MDMA opcode identity survives qualification. RAM NMI/IRQ handlers can follow child/RTI/outer returns only with current E matching saved frame geometry; RTI restores saved P separately, and emulation RTI retains current PBR.",
  "MDMA channel registers 4300-437F, MDMAEN and HDMAEN are tracked from examined CPU writes with separate path-local dma_versions and byte witnesses. A root may assume initial_hdma_enable (0-255 or null); omission and null keep HDMAEN unknown, including at reset. This supplies no channel configuration, frame progress or timing. With HDMA established disabled by software or initial_hdma_enable=0, or a complete caller-qualified schedule excluding unlisted events inside MDMA, and a known channel mask/configuration, one dma-transfer state moves one byte while CPU fetch is suspended. All B-bus patterns, channel order, fixed/decrementing source offsets, bank-local wrap, zero-count 65536-byte transfers, invalid A-bus accesses and WRAM bus collisions retain their effects. DMA writes through 2180 can supply RAM code and calls; reverse writes distinguish ignored ROM from unmodeled destinations. Unknown configuration or HDMA scheduling retains dma-unresolved and conservatively clears RAM/stack/port and possible source/count facts before resuming. An ordinary scalar store/RMW can complete one later CPU write after a nonzero/unknown enable. dma_triggers.grace_write retains this actual byte, address and provenance while its HDMA/channel/port/WRAM effects reach the normal owner before transfer planning. This consumes the pending CPU step, so the active cursor starts without an opcode prefetch and CPU resumes with fresh RAM. Zero enable or no later write retains null. After any index-width check, a scalar memory operation with still-unknown operand M/X uses mode-condition cause operand-width before pointer/operand reads and writes, retaining byte/word paths and up to four complete instruction bytes. Index loads/stores/comparisons use X; other scalar memory accesses use M. Each child records its actual span, definite stores and high-first word RMW writes in separate RAM versions. The checkpoint has no operand or bus effects and preserves held opcode and interrupt/HDMA event identity. A handler width choice cannot retroactively qualify saved interrupted status; RTI restores that original status separately from handler RAM/register changes. Unresolved pointer/address values select no destination. Unknown mask/configuration or unqualified HDMA remains unresolved after the actual later write. These are conditional static transfer proofs, not observed DMA or cycle timing.",
  "Optional root hdma_events is a complete caller-assumed frame-start/scanline checkpoint sequence outside MDMA; omission leaves timing unqualified, while an explicit empty list assumes no events. Consecutive events at one CPU address run before its instruction fetch with no additional CPU effects assumed. hdma-step states retain separate frame/channel setup, descriptor and indirect-pointer reads, data bytes, raw line-counter updates and dummy table reads. All channels transfer before any advances/reloads. Direct A2A and indirect DAS pointers increment within their bank regardless of DMAP fixed/decrement bits. HDMA shares DMA registers, WRAM ports, bus exclusions and RAM/stack write provenance. hdma_versions retain initialized/completed/transfer flags and hdma_cursors retain pending byte/control work; new RAM versions feed code fetch, indirect targets and intact returns. Unknown masks, registers, descriptors or uninitialized mid-frame channels retain hdma-context and invalidate affected RAM/stack/port/configuration proof before CPU resumption. A partially latched indirect low byte remains unknown until its second read; a terminating final channel can leave it unknown. These are conditional static effects, not measured PPU scheduling, automatic interrupt delivery, HDMA preemption inside MDMA or whole-game execution.",
] as const;

/** Pending, decoded and blocked states share one stable identity for every edge. */
const snesCodeDiscoveryStructureSchema = z.strictObject({
  termination: z.enum(["queue-exhausted", "work-limit"]),
  roots: z
    .array(
      z.strictObject({
        input_index: index,
        entry_source: z.enum(["reset-vector", "caller"]),
        state_index: index,
      }),
    )
    .min(1),
  states: z.array(stateSchema).min(1),
  edges: z.array(
    z.strictObject({
      index,
      from_state: index,
      to_state: index.nullable(),
      target_address: address.nullable(),
      kind: z.enum([
        "fallthrough",
        "block-repeat",
        "branch-taken",
        "branch-not-taken",
        "jump",
        "call",
        "call-continuation",
        "return",
        "interrupt",
        "interrupt-resume",
        ...SNES_INTERRUPT_I_EDGES,
        ...SNES_MODE_EDGES,
        ...SNES_INDEX_VALUE_EDGES,
        "interrupt-continuation",
        "wait",
        "dma-start",
        "stack-step",
        "stack-unresolved",
        "dma-step",
        "dma-resume",
        "dma-unresolved",
        "hdma-step",
        "hdma-resume",
        "hdma-unresolved",
      ]),
      admission: z.enum(["followed", "excluded", "unresolved"]),
      reason: z.string().min(1).nullable(),
      frame_index: index
        .nullable()
        .describe(
          "For return edges, the fully matched saved call/interrupt frame; null for a target derived from other retained stack bytes. Saved-frame identity is retained even when RTS or emulation RTI keeps a different program bank. The nominal continuation is proven only when target_address equals that frame's full raw return_address; a frame-free target cannot prove it even at the same numeric address.",
        ),
      pointer_index: index.nullable(),
      stack_reads: z
        .array(index)
        .max(4)
        .describe(
          "Protected byte identities in actual RTS/RTL/RTI pull order. Disjoint unowned reads are omitted while data_reads retains their actual bus positions and values. A partial sequence, including owned bytes after an unowned prefix, cannot prove a complete saved frame; raw ROM/RAM/device targets can have an empty list.",
        ),
    }),
  ),
  stack_bytes: z.array(snesStackByteSchema),
  call_frames: z.array(snesCallFrameSchema),
  indirect_pointers: z.array(snesIndirectPointerSchema),
  ram_writes: z.array(snesRamWriteSchema),
  ram_versions: z.array(snesRamVersionSchema),
  dma_register_writes: z.array(snesDmaRegisterWriteSchema),
  dma_versions: z.array(snesDmaVersionSchema),
  dma_triggers: z.array(snesDmaTriggerSchema),
  dma_cursors: z.array(snesDmaCursorSchema),
  prefetches: z
    .array(snesInstructionPrefetchSchema)
    .describe(
      "Compact examined CPU boundary reads in producer order. The retained bus byte may become an opcode or a qualified hardware-entry dummy; it is not refetched after RAM changes.",
    ),
  stack_bus_cursors: z.array(snesStackBusCursorSchema),
  hdma_schedules: z.array(snesHdmaScheduleSchema),
  hdma_versions: z.array(snesHdmaVersionSchema),
  hdma_cursors: z.array(snesHdmaCursorSchema),
  interrupt_schedules: z.array(snesInterruptScheduleSchema),
  frontiers: z.array(
    z.strictObject({
      state_index: index,
      address,
      ...frontierFields,
    }),
  ),
  coverage: z.strictObject({
    examined_states: index,
    decoded_states: index,
    dma_states: index,
    prefetch_states: index.describe(
      "Examined CPU boundary reads before ordinary-instruction MDMA; stack-phase reads count in stack_states.",
    ),
    stack_states: index.describe(
      "Examined staged stack bus work and CPU admissions; hardware admissions count in interrupt_states instead.",
    ),
    hdma_states: index,
    interrupt_states: index.describe(
      "Examined NMI/IRQ input states, including conditional I checks, entered, masked and unresolved inputs; decoded BRK/COP instructions count in decoded_states.",
    ),
    mode_states: index.describe(
      "Examined logical E/M/X/D checks before mode-dependent entry, returns, addressing, width or arithmetic; these checks perform no CPU/device effects.",
    ),
    index_states: z
      .number()
      .int()
      .positive()
      .exactOptional()
      .describe(
        "Examined numeric X-bit checkpoints for indexed indirect JMP/JSR, before operand or stack effects. Omitted when none; pending successors retain caller-selected work limits.",
      ),
    pending_states: index,
    frontier_states: index,
    unresolved_edges: index,
    excluded_edges: index,
  }),
  limitations: z.array(z.string().min(1)),
});
export type SnesCodeDiscovery = z.infer<
  typeof snesCodeDiscoveryStructureSchema
>;
export type SnesExaminedState = Exclude<
  SnesCodeDiscovery["states"][number],
  { status: "pending" | "frontier" }
>;
export const snesCodeDiscoverySchema =
  snesCodeDiscoveryStructureSchema.superRefine((graph, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: "custom", path, message });
    for (const [position, state] of graph.states.entries()) {
      if (state.index !== position)
        issue(
          ["states", position, "index"],
          "State indices must identify their retained position.",
        );
      if (
        state.status === "decoded" &&
        (state.instruction.address !== state.address ||
          Object.keys(state.context).some(
            (key) =>
              state.context[key as keyof typeof state.context] !==
              state.instruction.context_before[
                key as keyof typeof state.context
              ],
          ))
      )
        issue(
          ["states", position],
          "Decoded bytes must belong to the state's address and context.",
        );
    }
    for (const [position, edge] of graph.edges.entries()) {
      if (
        edge.index !== position ||
        graph.states[edge.from_state] === undefined ||
        graph.states[edge.from_state]?.status === "pending" ||
        graph.states[edge.from_state]?.status === "frontier"
      )
        issue(
          ["edges", position],
          "Edges must identify their position and an examined CPU/DMA source state.",
        );
      if (edge.admission === "followed") {
        if (
          edge.to_state === null ||
          graph.states[edge.to_state]?.address !== edge.target_address
        )
          issue(
            ["edges", position, "to_state"],
            "Followed edges must identify the retained target state.",
          );
      } else if (edge.to_state !== null || edge.reason === null)
        issue(
          ["edges", position],
          "Excluded and unresolved edges need a reason and no followed target.",
        );
    }
    for (const [position, root] of graph.roots.entries())
      if (
        root.input_index !== position ||
        graph.states[root.state_index] === undefined
      )
        issue(
          ["roots", position],
          "Roots must preserve input order and identify a retained state.",
        );
    const blockedFrontiers = new Map<number, number>();
    for (const [position, frontier] of graph.frontiers.entries()) {
      const source = graph.states[frontier.state_index];
      if (source === undefined)
        issue(
          ["frontiers", position, "state_index"],
          "A frontier must identify its retained source state.",
        );
      else if (source.status === "frontier") {
        blockedFrontiers.set(
          source.index,
          (blockedFrontiers.get(source.index) ?? 0) + 1,
        );
        if (
          frontier.address !== source.address ||
          frontier.reason !== source.reason ||
          frontier.message !== source.message ||
          !isDeepStrictEqual(frontier.source_bytes, source.source_bytes)
        )
          issue(
            ["frontiers", position],
            "A blocked-state boundary must preserve its owner's address, reason, message and exact source bytes.",
          );
      }
    }
    for (const state of graph.states)
      if (
        state.status === "frontier" &&
        blockedFrontiers.get(state.index) !== 1
      )
        issue(
          ["states", state.index],
          "Every examined blocked state must own exactly one matching frontier record.",
        );
    const decoded = graph.states.filter(
      (state) => state.status === "decoded",
    ).length;
    const blocked = graph.states.filter(
      (state) => state.status === "frontier",
    ).length;
    const dma = graph.states.filter(
      (state) =>
        state.status === "dma-transfer" || state.status === "dma-unresolved",
    ).length;
    const hdma = graph.states.filter(
      (state) => state.status === "hdma-step",
    ).length;
    const interrupts = graph.states.filter(
      (state) =>
        state.status === "interrupt-entry" ||
        (state.status === "stack-step" &&
          snesStackBusHardwareStart(state.stack_action)),
    ).length;
    const stacks = graph.states.filter(
      (state) =>
        state.status === "stack-step" &&
        !snesStackBusHardwareStart(state.stack_action),
    ).length;
    const prefetches = graph.states.filter(
      (state) => state.status === "dma-prefetch",
    ).length;
    const modes = graph.states.filter(
      (state) => state.status === "mode-condition",
    ).length;
    const indexes = graph.states.filter(
      (state) => state.status === "index-value-condition",
    ).length;
    const pending =
      graph.states.length -
      decoded -
      blocked -
      dma -
      hdma -
      interrupts -
      modes -
      indexes -
      stacks -
      prefetches;
    if (
      graph.coverage.decoded_states !== decoded ||
      graph.coverage.dma_states !== dma ||
      graph.coverage.prefetch_states !== prefetches ||
      graph.coverage.stack_states !== stacks ||
      graph.coverage.hdma_states !== hdma ||
      graph.coverage.interrupt_states !== interrupts ||
      graph.coverage.mode_states !== modes ||
      (graph.coverage.index_states ?? 0) !== indexes ||
      graph.coverage.frontier_states !== blocked ||
      graph.coverage.pending_states !== pending ||
      graph.coverage.examined_states !==
        decoded +
          blocked +
          dma +
          hdma +
          interrupts +
          modes +
          indexes +
          stacks +
          prefetches ||
      graph.coverage.unresolved_edges !==
        graph.edges.filter((edge) => edge.admission === "unresolved").length ||
      graph.coverage.excluded_edges !==
        graph.edges.filter((edge) => edge.admission === "excluded").length
    )
      issue(
        ["coverage"],
        "Coverage must count the actual retained and examined states and edges.",
      );
    if ((graph.termination === "queue-exhausted") !== (pending === 0))
      issue(["termination"], "Queue exhaustion requires no unexamined states.");
    validateSnesDiscoveryFlow(graph, issue);
  });

export const snesCodeDiscoveryReportSchema = z
  .strictObject({
    cartridge: snesCartridgeSchema,
    discovery: z.discriminatedUnion("status", [
      snesCodeDiscoverySchema.safeExtend({ status: z.literal("derived") }),
      z.strictObject({
        status: z.literal("unavailable"),
        reason: z.string().min(1),
      }),
    ]),
  })
  .superRefine((report, ctx) => {
    if (report.discovery.status !== "derived") return;
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: "custom", path, message });
    if (report.cartridge.header.mapping.status !== "modeled")
      issue(
        ["discovery"],
        "Derived discovery requires an admitted conventional ROM mapping.",
      );
    const bytes = new SnesRomByteValidation(report.cartridge.header, issue);
    for (const state of report.discovery.states) {
      const path: (string | number)[] = ["discovery", "states", state.index];
      if (state.status === "decoded")
        state.instruction.source_bytes.forEach((byte, index) =>
          bytes.byte(byte, [...path, "instruction", "source_bytes", index]),
        );
      if (state.status === "stack-step") {
        state.source_bytes.forEach((byte, index) =>
          bytes.byte(byte, [...path, "source_bytes", index]),
        );
        state.stack_instruction?.source_bytes.forEach((byte, index) =>
          bytes.byte(byte, [
            ...path,
            "stack_instruction",
            "source_bytes",
            index,
          ]),
        );
        if (state.stack_fetch_failure !== null)
          bytes.unavailable(state.stack_fetch_failure.address, path);
      }
      if (
        state.status === "frontier" ||
        state.status === "mode-condition" ||
        state.status === "index-value-condition"
      ) {
        state.source_bytes.forEach((byte, index) =>
          bytes.byte(byte, [...path, "source_bytes", index]),
        );
        if (state.status === "frontier" && state.reason === "unmapped-source")
          bytes.unavailable(
            advanceSnesProgramCounter(state.address, state.source_bytes.length),
            path,
          );
      }
      if (state.status === "pending" || state.status === "frontier") continue;
      state.data_reads.forEach((byte, index) =>
        bytes.byte(byte, [...path, "data_reads", index]),
      );
      state.data_pointer?.source_bytes.forEach((byte, index) =>
        bytes.byte(byte, [...path, "data_pointer", "source_bytes", index]),
      );
      for (const [position, write] of state.other_writes.entries()) {
        const mapped = mapSnesCpuAddress(
          report.cartridge.header,
          write.cpu_address,
        );
        const admission = snesOtherWriteAdmission(
          write.cpu_address,
          mapped.status === "rom",
        );
        if (admission !== write.admission)
          ctx.addIssue({
            code: "custom",
            path: [
              "discovery",
              "states",
              state.index,
              "other_writes",
              position,
            ],
            message:
              "Other bus write admission must follow the admitted cartridge mapping.",
          });
      }
    }
    report.discovery.indirect_pointers.forEach((pointer, index) =>
      pointer.source_bytes.forEach((byte, position) =>
        bytes.byte(byte, [
          "discovery",
          "indirect_pointers",
          index,
          "source_bytes",
          position,
        ]),
      ),
    );
    report.discovery.frontiers.forEach((frontier, index) =>
      frontier.source_bytes.forEach((byte, position) =>
        bytes.byte(byte, [
          "discovery",
          "frontiers",
          index,
          "source_bytes",
          position,
        ]),
      ),
    );
  });
export type SnesCodeDiscoveryReport = z.infer<
  typeof snesCodeDiscoveryReportSchema
>;
