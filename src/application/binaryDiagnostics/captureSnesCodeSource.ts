import { isAbsolute } from "node:path";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { ExecutionOptions } from "../AnalysisProvider.js";
import type { SnesCartridgePort } from "./SnesCartridgePort.js";
import { matchesSnesCartridgeRequest } from "./SnesCartridgeService.js";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import {
  AnalysisCancelledError,
  AnalysisInputError,
  AnalysisOutputError,
} from "../../domain/analysisErrorCore.js";
import {
  inspectSnesCartridgeInputSchema,
  snesCartridgeSchema,
  type SnesCartridge,
} from "../../domain/snesCartridge.js";
import { parseSnesRom } from "../../domain/snes.js";
import { mapSnesCpuAddress } from "../../domain/snesMapper.js";
import type { SnesCpuByteReader } from "../../domain/snesCpu.js";
import { err, ok, type Result } from "../../domain/result.js";

/** One source-admission owner for sequential decoding and rooted discovery. */
export const captureSnesCodeSource = async (
  provider: SnesCartridgePort,
  input: { readonly path: string; readonly max_file_bytes: number },
  operation: string,
  options?: ExecutionOptions,
): Promise<
  Result<
    { readonly cartridge: SnesCartridge; readonly read: SnesCpuByteReader },
    AnalysisError
  >
> => {
  if (options?.signal?.aborted)
    return err(new AnalysisCancelledError(operation));
  if (!isAbsolute(input.path))
    return err(
      new AnalysisInputError(operation, undefined, [
        {
          path: ["path"],
          reason: "invalid_format",
          message: "Expected an absolute filesystem path on this host.",
        },
      ]),
    );
  const acquisition = inspectSnesCartridgeInputSchema.parse(input);
  const captured = await provider.captureRom(acquisition, options);
  if (!captured.ok) return captured;
  if (options?.signal?.aborted)
    return err(new AnalysisCancelledError(operation));
  const parsed = snesCartridgeSchema.safeParse(captured.value.cartridge);
  if (
    !parsed.success ||
    !matchesSnesCartridgeRequest(parsed.data, acquisition) ||
    captured.value.bytes.length !== parsed.data.artifact.bytes
  )
    return err(
      new AnalysisOutputError(
        operation,
        "SNES source snapshot does not match its admitted artifact identity and ranges.",
      ),
    );
  // Bound the owned copy by the admitted original-file extent before allocating it.
  // readonly bytes does not make a provider's Uint8Array storage immutable across yields.
  const bytes = Uint8Array.from(captured.value.bytes);
  const source = parseSnesRom(bytes);
  if (
    createHash("sha256").update(bytes).digest("hex") !==
      parsed.data.artifact.sha256 ||
    !source.ok ||
    !isDeepStrictEqual(source.value, parsed.data.header)
  )
    return err(
      new AnalysisOutputError(
        operation,
        "SNES source snapshot does not match its complete digest and header evidence.",
      ),
    );
  const metadata = parsed.data.header;
  return ok({
    cartridge: parsed.data,
    read: (address) => {
      const mapped = mapSnesCpuAddress(metadata, address);
      if (mapped.status !== "rom") return err(mapped.reason);
      const value = bytes[mapped.file_offset];
      return value === undefined
        ? err("Mapped source byte is outside the captured original file")
        : ok({ file_offset: mapped.file_offset, value });
    },
  });
};
