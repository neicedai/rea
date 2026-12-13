import { SnesCartridgeService } from "../application/binaryDiagnostics/SnesCartridgeService.js";
import { SnesCartridgeProvider } from "../native/snes/SnesCartridgeProvider.js";
import type { ArtifactResourceScope } from "../artifacts/ArtifactResourceScope.js";

/** Create a fresh SNES service with the caller-selected file resource owner. */
export const createSnesCartridgeService = (
  resources?: ArtifactResourceScope,
): SnesCartridgeService =>
  new SnesCartridgeService(new SnesCartridgeProvider(resources));
