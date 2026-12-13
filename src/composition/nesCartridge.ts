import { NesCartridgeService } from "../application/binaryDiagnostics/NesCartridgeService.js";
import { NesCartridgeProvider } from "../native/nes/NesCartridgeProvider.js";
import type { ArtifactResourceScope } from "../artifacts/ArtifactResourceScope.js";

/** Create a fresh NES service with the caller-selected file resource owner. */
export const createNesCartridgeService = (
  resources?: ArtifactResourceScope,
): NesCartridgeService =>
  new NesCartridgeService(new NesCartridgeProvider(resources));
