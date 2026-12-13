import {
  withCartridgeFile,
  type CartridgeFileSystem,
} from "../cartridgeFile.js";
import { createHash } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { lstat, open, type FileHandle } from "node:fs/promises";
import { ArtifactResourceScope } from "../../artifacts/ArtifactResourceScope.js";
import { ArtifactReaderFailure } from "../../artifacts/ArtifactReader.js";

import type { SnesCartridgePort } from "../../application/binaryDiagnostics/SnesCartridgePort.js";
import type { ExecutionOptions } from "../../application/AnalysisProvider.js";
import { SNES_CARTRIDGE_PROVIDER } from "../../application/InvestigationProviders.js";
import { AnalysisError } from "../../domain/analysisErrorBase.js";
import {
  AnalysisAccessDeniedError,
  AnalysisArtifactChangedError,
  AnalysisCancelledError,
  AnalysisInputError,
  AnalysisOutputError,
  AnalysisResourceConstraintError,
} from "../../domain/analysisErrorCore.js";
import { ProviderCleanupError } from "../../domain/providerCleanupError.js";
import { ArtifactOperationError } from "../../domain/artifactOperationError.js";
import { parseSnesRom, SNES_MAX_FILE_BYTES } from "../../domain/snes.js";
import {
  mapSnesCpuAddress,
  snesFileOffsetAliases,
} from "../../domain/snesMapper.js";
import {
  snesCartridgeSchema,
  type InspectSnesCartridgeInput,
  type SnesCartridge,
} from "../../domain/snesCartridge.js";
import { err, ok } from "../../domain/result.js";

const OPERATION = "inspect_snes_cartridge";

const FILE_SYSTEM: CartridgeFileSystem = {
  open,
  lstat: (path) => lstat(path, { bigint: true }),
};
const invalid = (message: string) =>
  new AnalysisInputError(OPERATION, undefined, [
    { path: ["path"], reason: "invalid_format", message },
  ]);
const sameFile = (left: BigIntStats, right: BigIntStats): boolean =>
  right.isFile() &&
  left.dev === right.dev &&
  left.ino === right.ino &&
  left.size === right.size &&
  left.mtimeNs === right.mtimeNs &&
  left.ctimeNs === right.ctimeNs;

/** A bounded original-byte snapshot owns both digest and subsequent instruction reads. */
export class SnesCartridgeProvider implements SnesCartridgePort {
  readonly identity = SNES_CARTRIDGE_PROVIDER;
  constructor(
    readonly resources = new ArtifactResourceScope(),
    readonly fileSystem: CartridgeFileSystem = FILE_SYSTEM,
  ) {}

  async close(): Promise<void> {
    try {
      await this.resources.close();
    } catch (cause) {
      if (cause instanceof ArtifactReaderFailure && cause.cleanup !== undefined)
        throw cleanupFailure(cause, cause.cleanup);
      throw cause;
    }
  }

  async inspect(input: InspectSnesCartridgeInput, options?: ExecutionOptions) {
    const result = await this.captureRom(input, options);
    return result.ok ? ok(result.value.cartridge) : result;
  }

  async captureRom(
    input: InspectSnesCartridgeInput,
    options?: ExecutionOptions,
  ) {
    try {
      return ok(
        await withCartridgeFile(
          {
            resources: this.resources,
            fileSystem: this.fileSystem,
            path: input.path,
            providerId: this.identity.id,
            operation: OPERATION,
            signal: options?.signal,
            classifyFailure: (cause) =>
              cartridgeFailure(cause, input, options?.signal),
          },
          (file, before) =>
            inspectHandle(file, {
              input,
              before,
              fileSystem: this.fileSystem,
              signal: options?.signal,
            }),
        ),
      );
    } catch (cause) {
      return err(cartridgeFailure(cause, input, options?.signal));
    }
  }
}

const inspectHandle = async (
  file: FileHandle,
  {
    input,
    before,
    fileSystem,
    signal,
  }: {
    readonly input: InspectSnesCartridgeInput;
    readonly before: BigIntStats;
    readonly fileSystem: CartridgeFileSystem;
    readonly signal: AbortSignal | undefined;
  },
): Promise<{ cartridge: SnesCartridge; bytes: Uint8Array }> => {
  signal?.throwIfAborted();
  const initial = await file.stat({ bigint: true });
  if (!sameFile(before, initial))
    throw new AnalysisArtifactChangedError(
      OPERATION,
      input.path,
      "Cartridge changed while opening",
    );
  if (initial.size > BigInt(input.max_file_bytes))
    throw new AnalysisResourceConstraintError(
      OPERATION,
      "file-size",
      "Cartridge exceeds the selected acquisition budget",
      { max_file_bytes: input.max_file_bytes },
    );
  if (initial.size > BigInt(SNES_MAX_FILE_BYTES))
    throw invalid(
      "SNES ROM source exceeds the eight MiB cartridge aperture plus optional 512-byte copier prefix",
    );
  const size = Number(initial.size);
  const bytes = Buffer.allocUnsafe(size);
  const hash = createHash("sha256");
  let position = 0;
  while (position < size) {
    signal?.throwIfAborted();
    const read = await file.read(
      bytes,
      position,
      Math.min(65536, size - position),
      position,
    );
    if (read.bytesRead === 0)
      throw new AnalysisArtifactChangedError(
        OPERATION,
        input.path,
        "Cartridge was truncated during inspection",
      );
    hash.update(bytes.subarray(position, position + read.bytesRead));
    position += read.bytesRead;
  }
  const extra = await file.read(Buffer.allocUnsafe(1), 0, 1, size);
  if (extra.bytesRead !== 0)
    throw new AnalysisArtifactChangedError(
      OPERATION,
      input.path,
      "Cartridge grew during inspection",
    );
  const [after, current] = await Promise.all([
    file.stat({ bigint: true }),
    fileSystem.lstat(input.path).catch((cause: unknown) => {
      throw new AnalysisArtifactChangedError(
        OPERATION,
        input.path,
        "Cartridge path became unavailable during inspection",
        { cause },
      );
    }),
  ]);
  signal?.throwIfAborted();
  if (!sameFile(initial, after) || !sameFile(initial, current))
    throw new AnalysisArtifactChangedError(
      OPERATION,
      input.path,
      "Cartridge identity or contents changed during inspection",
    );
  const parsed = parseSnesRom(bytes);
  if (!parsed.ok) throw invalid(parsed.error);
  const header = parsed.value;
  const report = snesCartridgeSchema.safeParse({
    artifact: { path: input.path, bytes: size, sha256: hash.digest("hex") },
    header,
    address_lookup:
      input.cpu_address === undefined
        ? null
        : mapSnesCpuAddress(header, input.cpu_address),
    offset_lookup:
      input.file_offset === undefined
        ? null
        : snesFileOffsetAliases(header, input.file_offset),
    limitations: [
      "Internal header fields and checksum pairs are declarations and observations. The mapping is derived from coherent source headers; it is not observed cartridge hardware state.",
      "The original file identity includes any 512-byte copier prefix. All file offsets refer to those unchanged original bytes.",
      "Only conventional LoROM, HiROM and ExHiROM ROM address decoding is modeled. Special chips, extended LoROM, interleaved/split dumps, custom boards and runtime cartridge configuration are not modeled.",
      "CPU aliases describe conventional ROM address-line mirrors. WRAM, SRAM, I/O contents, graphics usage, palettes, compressed assets and coprocessor programs remain unknown.",
      "A non-ASCII title is preserved in raw header bytes and displayed as null. A bad checksum does not establish corruption or invalidate otherwise coherent declarations.",
    ],
  });
  if (!report.success)
    throw new AnalysisOutputError(
      OPERATION,
      "Cartridge interpretation did not match the advertised report schema",
      { cause: report.error },
    );
  return { cartridge: report.data, bytes };
};

const cartridgeFailure = (
  cause: unknown,
  input: InspectSnesCartridgeInput,
  signal?: AbortSignal,
): AnalysisError => {
  if (cause instanceof AnalysisError) return cause;
  if (cause instanceof ArtifactReaderFailure && cause.cleanup !== undefined)
    return cleanupFailure(cause, cause.cleanup);
  if (signal?.aborted) return new AnalysisCancelledError(OPERATION, { cause });
  if (cause instanceof Error && "code" in cause) {
    if (cause.code === "EACCES" || cause.code === "EPERM")
      return new AnalysisAccessDeniedError(OPERATION, input.path, cause.code, {
        cause,
      });
    if (["ENOENT", "ENOTDIR", "ELOOP"].includes(String(cause.code)))
      return invalid(
        `Cartridge must be a readable regular file without symlinks (${String(cause.code)})`,
      );
  }
  return new ArtifactOperationError(
    OPERATION,
    "io",
    undefined,
    cause instanceof Error ? cause.message : "Cartridge inspection failed",
    { cause },
  );
};

const cleanupFailure = (
  cause: ArtifactReaderFailure,
  cleanup: NonNullable<ArtifactReaderFailure["cleanup"]>,
): ProviderCleanupError =>
  new ProviderCleanupError(
    SNES_CARTRIDGE_PROVIDER.id,
    cleanup.resources,
    { reason: cleanup.reason },
    { cause, operation: OPERATION },
  );
