import { z } from "zod";
import { SNES_MAX_FILE_BYTES } from "./snes.js";
import {
  SNES_ADDRESSING_MODES,
  SNES_FLOW_KINDS,
  advanceSnesProgramCounter,
  decodeSnesInstruction,
  initialSnesDecodeContext,
  type SnesCpuByteReader,
  type SnesCpuInitialContext,
} from "./snesCpu.js";

const address = z.number().int().min(0).max(0xffffff);
const flag = z.boolean().nullable();
const cpuContext = z.strictObject({
  e: flag,
  m: flag,
  x: flag,
  c: flag,
});
export const snesCpuDecodeContextSchema = cpuContext
  .superRefine((value, ctx) => {
    if (value.e === true && (value.m !== true || value.x !== true))
      ctx.addIssue({
        code: "custom",
        message: "Emulation decode context must retain known M=X=true.",
      });
    if (value.e !== false && (value.m === false || value.x === false))
      ctx.addIssue({
        code: "custom",
        message: "A word decode width must establish native E=false.",
      });
  })
  .meta({
    allOf: [
      {
        if: { properties: { e: { const: true } }, required: ["e"] },
        then: { properties: { m: { const: true }, x: { const: true } } },
      },
      {
        if: {
          anyOf: [
            { properties: { m: { const: false } }, required: ["m"] },
            { properties: { x: { const: false } }, required: ["x"] },
          ],
        },
        then: { properties: { e: { const: false } } },
      },
    ],
  });
export const snesCpuInitialContextSchema = cpuContext
  .partial()
  .superRefine((value, ctx) => {
    if (value.e === true)
      for (const field of ["m", "x"] as const)
        if (value[field] === false)
          ctx.addIssue({
            code: "custom",
            path: [field],
            message: "Emulation mode requires M and X to be true.",
          });
  })
  .meta({
    allOf: [
      {
        if: { properties: { e: { const: true } }, required: ["e"] },
        then: {
          properties: { m: { enum: [true, null] }, x: { enum: [true, null] } },
        },
      },
    ],
  });

export const disassembleSnesCodeInputSchema = z.strictObject({
  path: z.string().min(1),
  max_file_bytes: z.number().int().min(32768).default(SNES_MAX_FILE_BYTES),
  start_address: address
    .optional()
    .describe(
      "A caller-selected 24-bit CPU address; omission selects the observed reset vector.",
    ),
  instruction_count: z
    .number()
    .int()
    .min(1)
    .max(65536)
    .default(64)
    .describe(
      "Maximum sequential instructions; one program bank has only 65536 PC coordinates.",
    ),
  initial_cpu: snesCpuInitialContextSchema
    .optional()
    .describe(
      "Caller decode assumptions. Omitted fields are unknown when this object is supplied. Without the object, only a reset-vector entry defaults E/M/X to true.",
    ),
});
export const snesCpuSourceByteSchema = z.strictObject({
  cpu_address: address,
  file_offset: z.number().int().min(0),
  value: z.number().int().min(0).max(255),
});
/** Keep encoding/PC invariants shared while each consumer selects its admitted byte sources. */
export const snesInstructionSchemaFor = <
  Byte extends z.ZodType<{ cpu_address: number; value: number }>,
>(
  sourceByte: Byte,
) =>
  z
    .strictObject({
      address,
      opcode: z.number().int().min(0).max(255),
      mnemonic: z.string().min(1),
      addressing_mode: z.enum(SNES_ADDRESSING_MODES),
      operand_text: z.string(),
      length: z.number().int().min(1).max(4),
      source_bytes: z.array(sourceByte).min(1).max(4),
      context_before: snesCpuDecodeContextSchema,
      context_after: snesCpuDecodeContextSchema,
      flow: z.strictObject({
        kind: z.enum(SNES_FLOW_KINDS),
        targets: z.array(address).max(2),
        indirect: z.boolean(),
      }),
      next_address: address,
    })
    .superRefine((instruction, ctx) => {
      if (instruction.source_bytes.length !== instruction.length)
        ctx.addIssue({
          code: "custom",
          path: ["source_bytes"],
          message: "Instruction length must match all retained source bytes.",
        });
      if (instruction.source_bytes[0]?.value !== instruction.opcode)
        ctx.addIssue({
          code: "custom",
          path: ["opcode"],
          message: "Opcode must match the first original source byte.",
        });
      for (const [index, byte] of instruction.source_bytes.entries())
        if (
          byte.cpu_address !==
          advanceSnesProgramCounter(instruction.address, index)
        )
          ctx.addIssue({
            code: "custom",
            path: ["source_bytes", index, "cpu_address"],
            message:
              "Instruction bytes must follow 16-bit PC order in the original program bank.",
          });
      if (
        instruction.next_address !==
        advanceSnesProgramCounter(instruction.address, instruction.length)
      )
        ctx.addIssue({
          code: "custom",
          path: ["next_address"],
          message: "Sequential successor must retain the program bank.",
        });
    });

export const snesInstructionSchema = snesInstructionSchemaFor(
  snesCpuSourceByteSchema,
);

export const SNES_DISASSEMBLY_LIMITATIONS = [
  "Instructions are sequential static 65C816 decodings from immutable ROM bytes, not observed execution or reachable-code proof. The decoder stops at control-flow boundaries and does not follow targets, read indirect pointers, emulate data, or reconstruct functions.",
  "Only E, M, X and carry facts needed for decode widths are propagated. Emulation forces byte M/X, and either known word width establishes native E. Caller parameters remain assumptions with their original omissions/nulls; derived contexts apply these constraints before decode. Unknown immediate widths retain a frontier instead of selecting an instruction length. Stack-restored status and data-dependent carry writes become unknown.",
  "Instruction fetches and relative targets wrap the 16-bit program counter within the current 24-bit program bank. Data-bank/direct-page/indexed effective addresses, cycles, Ricoh 5A22 device behavior and hardware interrupt delivery are not derived.",
  "Opcode encodings and status effects use WDC W65C816S documentation. No Ghidra, Hopper or IDA 65816 decompiler support is established by this built-in decoder.",
] as const;

export const snesDisassemblySchema = z.strictObject({
  start_address: address,
  entry_source: z.enum(["reset-vector", "caller"]),
  initial_cpu: snesCpuDecodeContextSchema,
  final_cpu: snesCpuDecodeContextSchema,
  instructions: z.array(snesInstructionSchema).max(65536),
  termination: z.enum([
    "instruction-limit",
    "control-flow-boundary",
    "unknown-width",
    "unmapped-source",
    "bank-cycle",
  ]),
  frontier: z.strictObject({
    address,
    reason: z.enum([
      "instruction-limit",
      "control-flow-boundary",
      "unknown-width",
      "unmapped-source",
      "bank-cycle",
    ]),
    message: z.string().min(1),
    required_flag: z.enum(["m", "x"]).nullable(),
    source_bytes: z.array(snesCpuSourceByteSchema).max(4),
  }),
  limitations: z.array(z.string()),
});
export type SnesDisassembly = z.infer<typeof snesDisassemblySchema>;

/** Derive one sequential prefix; no target bytes or CPU state are mutated. */
export const disassembleSnesCode = (
  read: SnesCpuByteReader,
  options: {
    readonly startAddress: number;
    readonly entrySource: "reset-vector" | "caller";
    readonly initialCpu?: SnesCpuInitialContext;
    readonly instructionCount: number;
  },
): SnesDisassembly => {
  const initial = initialSnesDecodeContext(
    options.entrySource,
    options.initialCpu,
  );
  let context = initial,
    current = options.startAddress;
  const instructions: z.infer<typeof snesInstructionSchema>[] = [];
  const visited = new Set<number>();
  const finish = (frontier: SnesDisassembly["frontier"]): SnesDisassembly => ({
    start_address: options.startAddress,
    entry_source: options.entrySource,
    initial_cpu: initial,
    final_cpu: context,
    instructions,
    termination: frontier.reason,
    frontier,
    limitations: [...SNES_DISASSEMBLY_LIMITATIONS],
  });
  for (let index = 0; index < options.instructionCount; index += 1) {
    if (visited.has(current))
      return finish({
        address: current,
        reason: "bank-cycle",
        message:
          "The sequential PC has reached an already decoded coordinate in this program bank.",
        required_flag: null,
        source_bytes: [],
      });
    visited.add(current);
    const decoded = decodeSnesInstruction(read, current, context);
    if (!decoded.ok)
      return finish({
        ...decoded.error,
        source_bytes: [...decoded.error.source_bytes],
      });
    const instruction = decoded.value;
    instructions.push({
      ...instruction,
      source_bytes: [...instruction.source_bytes],
      flow: { ...instruction.flow, targets: [...instruction.flow.targets] },
    });
    context = instruction.context_after;
    if (instruction.flow.kind !== "fallthrough")
      return finish({
        address: current,
        reason: "control-flow-boundary",
        message: `Sequential decoding stops at ${instruction.mnemonic} (${instruction.flow.kind}); targets are retained without following them.`,
        required_flag: null,
        source_bytes: [...instruction.source_bytes],
      });
    current = instruction.next_address;
  }
  return finish({
    address: current,
    reason: "instruction-limit",
    message: "The caller-selected sequential instruction count was reached.",
    required_flag: null,
    source_bytes: [],
  });
};
