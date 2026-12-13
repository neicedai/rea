import { SnesCodeService } from "../application/binaryDiagnostics/SnesCodeService.js";
import { SnesCartridgeProvider } from "../native/snes/SnesCartridgeProvider.js";
import type { ArtifactResourceScope } from "../artifacts/ArtifactResourceScope.js";

/** Create a fresh SNES service with the caller-selected file resource owner. */
export const createSnesCodeService = (
  resources?: ArtifactResourceScope,
): SnesCodeService => new SnesCodeService(new SnesCartridgeProvider(resources));
