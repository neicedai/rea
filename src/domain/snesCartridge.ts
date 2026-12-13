import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import type { SnesRomMetadata } from "./snes.js";
import {
  SNES_MAX_FILE_BYTES,
  SNES_MAX_ROM_BYTES,
  validateSnesRomMetadata,
} from "./snes.js";
import type {
  SnesCpuAddressResolution,
  SnesFileOffsetResolution,
} from "./snesMapper.js";
import { mapSnesCpuAddress, snesFileOffsetAliases } from "./snesMapper.js";

const integer = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const byte = integer.max(255);
const word = integer.max(65535);
const address = integer.max(0xffffff);
const region = z.strictObject({ offset: integer, size: integer });
const reason = z.string().min(1);

export const snesRomMetadataSchema = z
  .strictObject({
    copierHeader: region.nullable(),
    rom: z.strictObject({
      offset: z.union([z.literal(0), z.literal(512)]),
      size: integer.min(32768).max(SNES_MAX_ROM_BYTES).multipleOf(32768),
    }),
    computedChecksum: word,
    checksumAlgorithm: z.literal("snes-address-line-mirror-sum16"),
    headerCandidates: z
      .array(
        z.strictObject({
          location: z.enum(["lorom", "hirom", "exlorom", "exhirom"]),
          fileOffset: integer,
          bytes: z.array(byte).length(64),
          title: z.string().nullable(),
          mapMode: byte,
          cartridgeType: byte,
          romSizeCode: byte,
          ramSizeCode: byte,
          declaredRomBytes: integer.nullable(),
          declaredRamBytes: integer.nullable(),
          destinationCode: byte,
          developerCode: byte,
          revision: byte,
          checksum: word,
          checksumComplement: word,
          checksumPairValid: z.boolean(),
          checksumMatches: z.boolean(),
          resetAddress: word,
          vectors: z
            .array(
              z.strictObject({
                mode: z.enum(["native", "emulation"]),
                name: z.enum([
                  "cop",
                  "brk",
                  "abort",
                  "nmi",
                  "irq",
                  "reset",
                  "irq-brk",
                ]),
                fileOffset: integer,
                address: word,
              }),
            )
            .length(10),
          plausible: z.boolean(),
          admissionIssues: z.array(reason),
        }),
      )
      .min(1)
      .max(4),
    selectedHeaderIndex: integer.max(3).nullable(),
    mapping: z.discriminatedUnion("status", [
      z.strictObject({
        status: z.literal("modeled"),
        kind: z.enum(["lorom", "hirom", "exhirom"]),
      }),
      z.strictObject({ status: z.literal("unmodeled"), reason }),
      z.strictObject({ status: z.literal("ambiguous"), reason }),
    ]),
  })
  .superRefine((metadata, context) => {
    const result = validateSnesRomMetadata(metadata);
    if (!result.ok) context.addIssue({ code: "custom", message: result.error });
  }) satisfies z.ZodType<SnesRomMetadata>;

export const snesCpuAddressResolutionSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("rom"),
    address,
    file_offset: integer,
    rom_offset: integer,
    mirrored: z.boolean(),
  }),
  z.strictObject({
    status: z.literal("unmapped"),
    address,
    region: z.enum(["wram", "io", "sram", "open-bus"]),
    reason,
  }),
  z.strictObject({ status: z.literal("unmodeled"), address, reason }),
]) satisfies z.ZodType<SnesCpuAddressResolution>;

export const snesFileOffsetResolutionSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("rom"),
    file_offset: integer,
    rom_offset: integer,
    cpu_addresses: z.array(address).max(512),
  }),
  z.strictObject({
    status: z.literal("copier-header"),
    file_offset: integer,
    reason,
  }),
  z.strictObject({
    status: z.literal("outside-file"),
    file_offset: integer,
    reason,
  }),
  z.strictObject({
    status: z.literal("unmodeled"),
    file_offset: integer,
    reason,
  }),
]) satisfies z.ZodType<SnesFileOffsetResolution>;

export const inspectSnesCartridgeInputSchema = z.strictObject({
  path: z
    .string()
    .min(1)
    .describe(
      "Absolute path to a conventional SNES/SFC cartridge dump; filenames do not establish the format",
    ),
  max_file_bytes: integer
    .min(32768)
    .default(SNES_MAX_FILE_BYTES)
    .describe(
      "Caller-selected acquisition budget; the conventional 24-bit cartridge aperture admits at most 8 MiB of ROM plus an optional 512-byte copier prefix",
    ),
  cpu_address: address
    .optional()
    .describe(
      "Optional 24-bit CPU address to resolve against the derived conventional cartridge mapping",
    ),
  file_offset: integer
    .optional()
    .describe(
      "Optional byte offset in the complete original file, including any copier prefix, for CPU alias lookup",
    ),
});

export const snesCartridgeSchema = z
  .strictObject({
    artifact: z.strictObject({
      path: z.string().min(1),
      bytes: integer.min(32768).max(SNES_MAX_FILE_BYTES),
      sha256: z.string().regex(/^[a-f0-9]{64}$/u),
    }),
    header: snesRomMetadataSchema,
    address_lookup: snesCpuAddressResolutionSchema.nullable(),
    offset_lookup: snesFileOffsetResolutionSchema.nullable(),
    limitations: z.array(reason),
  })
  .superRefine((report, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: "custom", path, message });
    if (
      report.artifact.bytes !==
      report.header.rom.offset + report.header.rom.size
    )
      issue(
        ["artifact", "bytes"],
        "Original file length must equal the admitted ROM extent including its copier prefix.",
      );
    if (
      report.address_lookup !== null &&
      !isDeepStrictEqual(
        report.address_lookup,
        mapSnesCpuAddress(report.header, report.address_lookup.address),
      )
    )
      issue(
        ["address_lookup"],
        "CPU lookup must derive from the same admitted cartridge mapping.",
      );
    if (
      report.offset_lookup !== null &&
      !isDeepStrictEqual(
        report.offset_lookup,
        snesFileOffsetAliases(report.header, report.offset_lookup.file_offset),
      )
    )
      issue(
        ["offset_lookup"],
        "File-offset aliases must derive from the same admitted cartridge mapping.",
      );
  });

export type InspectSnesCartridgeInput = z.infer<
  typeof inspectSnesCartridgeInputSchema
>;
export type SnesCartridge = z.infer<typeof snesCartridgeSchema>;
