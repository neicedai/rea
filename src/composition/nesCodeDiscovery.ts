import { NesCodeDiscoveryService } from "../application/binaryDiagnostics/NesCodeDiscoveryService.js";
import { NesCartridgeProvider } from "../native/nes/NesCartridgeProvider.js";
import type { ArtifactResourceScope } from "../artifacts/ArtifactResourceScope.js";

/** Create a fresh NES service with the caller-selected file resource owner. */
export const createNesCodeDiscoveryService = (
  resources?: ArtifactResourceScope,
): NesCodeDiscoveryService =>
  new NesCodeDiscoveryService(new NesCartridgeProvider(resources));
