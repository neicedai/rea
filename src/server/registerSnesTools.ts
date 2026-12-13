import type { EvidenceMcpServer } from "./EvidenceMcpServer.js";
import type { SnesCartridgeService } from "../application/binaryDiagnostics/SnesCartridgeService.js";
import type { SnesCodeService } from "../application/binaryDiagnostics/SnesCodeService.js";
import type { SnesCodeDiscoveryService } from "../application/binaryDiagnostics/SnesCodeDiscoveryService.js";
import type { EvidenceWriter } from "../application/investigation/InvestigationRecordPort.js";
import type { Logger } from "pino";
import { toolContract } from "../contracts/toolContracts.js";
import { createEvidenceToolHandler } from "./contractToolHandler.js";
import type { WithAdmittedAnalysis } from "./analysisAdmission.js";
import { toolRegistrationOptions } from "./toolRegistrationOptions.js";

/** Register each operation by its named contract and retain complete Evidence. */
export const registerSnesTools = (
  server: EvidenceMcpServer,
  cartridge: SnesCartridgeService,
  code: SnesCodeService,
  discovery: SnesCodeDiscoveryService,
  logger: Logger,
  recordEvidence?: EvidenceWriter["recordEvidence"],
  withAdmittedAnalysis?: WithAdmittedAnalysis,
): void => {
  const inspect = toolContract("inspect_snes_cartridge");
  const inspectHandler = createEvidenceToolHandler(
    server,
    (input, options) => cartridge.inspect(input, options),
    logger,
    recordEvidence,
    withAdmittedAnalysis,
  );
  server.registerTool(
    inspect.name,
    toolRegistrationOptions(inspect),
    inspectHandler(inspect),
  );
  const disassemble = toolContract("disassemble_snes_code");
  const codeHandler = createEvidenceToolHandler(
    server,
    (input, options) => code.disassemble(input, options),
    logger,
    recordEvidence,
    withAdmittedAnalysis,
  );
  server.registerTool(
    disassemble.name,
    toolRegistrationOptions(disassemble),
    codeHandler(disassemble),
  );
  const discover = toolContract("discover_snes_code");
  const discoveryHandler = createEvidenceToolHandler(
    server,
    (input, options) => discovery.discover(input, options),
    logger,
    recordEvidence,
    withAdmittedAnalysis,
  );
  server.registerTool(
    discover.name,
    toolRegistrationOptions(discover),
    discoveryHandler(discover),
  );
};
