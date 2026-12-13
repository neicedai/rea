import { SnesCodeDiscoveryService } from "../application/binaryDiagnostics/SnesCodeDiscoveryService.js";
import { SnesCartridgeProvider } from "../native/snes/SnesCartridgeProvider.js";
import type { ArtifactResourceScope } from "../artifacts/ArtifactResourceScope.js";

/** Create a fresh SNES service with the caller-selected file resource owner. */
export const createSnesCodeDiscoveryService = (
  resources?: ArtifactResourceScope,
): SnesCodeDiscoveryService =>
  new SnesCodeDiscoveryService(new SnesCartridgeProvider(resources));
