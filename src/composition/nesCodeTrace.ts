import { NesCodeTraceService } from "../application/binaryDiagnostics/NesCodeTraceService.js";
import { NesCartridgeProvider } from "../native/nes/NesCartridgeProvider.js";
import type { ArtifactResourceScope } from "../artifacts/ArtifactResourceScope.js";

/** Create a fresh NES service with the caller-selected file resource owner. */
export const createNesCodeTraceService = (
  resources?: ArtifactResourceScope,
): NesCodeTraceService =>
  new NesCodeTraceService(new NesCartridgeProvider(resources));
