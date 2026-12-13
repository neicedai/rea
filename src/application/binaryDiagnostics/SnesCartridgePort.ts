import type {
  ExecutionOptions,
  ProviderIdentity,
} from "../AnalysisProvider.js";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type {
  InspectSnesCartridgeInput,
  SnesCartridge,
} from "../../domain/snesCartridge.js";
import type { Result } from "../../domain/result.js";

/** Stable original-file bytes; copier prefixes remain part of source coordinates. */
export interface SnesRomSnapshot {
  readonly cartridge: SnesCartridge;
  readonly bytes: Uint8Array;
}

/** Portable, immutable cartridge inspection and source acquisition. */
export interface SnesCartridgePort {
  readonly identity: ProviderIdentity;
  close(): Promise<void>;
  inspect(
    input: InspectSnesCartridgeInput,
    options?: ExecutionOptions,
  ): Promise<Result<SnesCartridge, AnalysisError>>;
  captureRom(
    input: InspectSnesCartridgeInput,
    options?: ExecutionOptions,
  ): Promise<Result<SnesRomSnapshot, AnalysisError>>;
}
