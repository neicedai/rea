import { NesMapperTraceService } from "../application/binaryDiagnostics/NesMapperTraceService.js";
import { NesCartridgeProvider } from "../native/nes/NesCartridgeProvider.js";
import type { ArtifactResourceScope } from "../artifacts/ArtifactResourceScope.js";

/** Create a fresh NES service with the caller-selected file resource owner. */
export const createNesMapperTraceService = (
  resources?: ArtifactResourceScope,
): NesMapperTraceService =>
  new NesMapperTraceService(new NesCartridgeProvider(resources));
