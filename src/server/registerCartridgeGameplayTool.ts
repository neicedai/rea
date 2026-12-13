import type { Logger } from "pino";

import { analyzeCartridgeGameplayValidated } from "../application/binaryDiagnostics/CartridgeGameplayService.js";
import { compareCartridgeGameplayValidated } from "../application/binaryDiagnostics/CartridgeGameplayComparisonService.js";
import { createGameplayAllocation } from "../application/binaryDiagnostics/GameplayAllocation.js";
import { reserveGameplayJson } from "../application/binaryDiagnostics/GameplayJsonAllocation.js";
import {
  resolveEvidenceInput,
  resolvePairedEvidenceRequest,
  type EvidenceLookup,
} from "../application/EvidenceInputResolver.js";
import type { EvidenceWriter } from "../application/investigation/InvestigationRecordPort.js";
import {
  analyzeCartridgeGameplayInputSchema,
  compareCartridgeGameplayInputSchema,
} from "../contracts/cartridgeGameplayToolContracts.js";
import { toolContract } from "../contracts/toolContracts.js";
import { analysisInputErrorFromIssues } from "../domain/inputIssueProjection.js";
import {
  AnalysisCancelledError,
  AnalysisResourceConstraintError,
} from "../domain/analysisErrorCore.js";
import { err } from "../domain/result.js";
import type { WithAdmittedAnalysis } from "./analysisAdmission.js";
import { createEvidenceToolHandler } from "./contractToolHandler.js";
import type { EvidenceMcpServer } from "./EvidenceMcpServer.js";
import { recordSessionEvidenceSources } from "./sessionEvidence.js";
import { toolRegistrationOptions } from "./toolRegistrationOptions.js";
import { runAdmittedToolOperation } from "./admittedToolOperation.js";
import { logToolExecution } from "./toolLogging.js";

type GameplayToolRegistration = {
  readonly evidenceById?: EvidenceLookup | undefined;
  readonly recordEvidence?: EvidenceWriter["recordEvidence"] | undefined;
  readonly withAdmittedAnalysis?: WithAdmittedAnalysis | undefined;
};

/** Retain the authenticated cartridge source before publishing the linked gameplay report. */
export const registerCartridgeGameplayTool = (
  server: EvidenceMcpServer,
  logger: Logger,
  {
    evidenceById,
    recordEvidence,
    withAdmittedAnalysis,
  }: GameplayToolRegistration = {},
): void => {
  const contract = toolContract("analyze_cartridge_gameplay");
  const handler = createEvidenceToolHandler(
    server,
    (rawInput) => {
      const allocation = createGameplayAllocation();
      try {
        reserveGameplayJson(rawInput, allocation, "gameplay-input-schema");
        const input = analyzeCartridgeGameplayInputSchema.safeParse(rawInput);
        if (!input.success)
          return Promise.resolve(
            err(
              analysisInputErrorFromIssues(
                contract.name,
                input.error.issues,
                rawInput,
              ),
            ),
          );
        const source = resolveEvidenceInput(input.data.source, evidenceById);
        if (!source.ok) return Promise.resolve(source);
        const result = analyzeCartridgeGameplayValidated(
          {
            ...input.data,
            source: source.value,
          },
          undefined,
          allocation,
        );
        if (!result.ok) return Promise.resolve(result);
        const recorded = recordSessionEvidenceSources(recordEvidence, [
          source.value,
        ]);
        return Promise.resolve(recorded.ok ? result : recorded);
      } catch (cause: unknown) {
        if (cause instanceof AnalysisResourceConstraintError)
          return Promise.resolve(err(cause));
        throw cause;
      }
    },
    logger,
    recordEvidence,
    withAdmittedAnalysis,
  );
  server.registerTool(
    contract.name,
    toolRegistrationOptions(contract),
    handler(contract),
  );
  registerGameplayComparisonTool(server, logger, {
    evidenceById,
    recordEvidence,
    withAdmittedAnalysis,
  });
};

/** The paired operation retains its actual selected parents before publishing its child. */
function registerGameplayComparisonTool(
  server: EvidenceMcpServer,
  logger: Logger,
  {
    evidenceById,
    recordEvidence,
    withAdmittedAnalysis,
  }: GameplayToolRegistration,
): void {
  const contract = toolContract("compare_cartridge_gameplay");
  server.registerTool(
    contract.name,
    toolRegistrationOptions(contract),
    async (rawInput, context) =>
      runAdmittedToolOperation(
        server,
        withAdmittedAnalysis,
        contract.name,
        context.mcpReq.signal,
        async () => {
          const signal = context.mcpReq.signal;
          const allocation = createGameplayAllocation(undefined, contract.name);
          try {
            reserveGameplayJson(
              rawInput,
              allocation,
              "gameplay-comparison-input-schema",
              { operation: contract.name },
            );
            const input =
              compareCartridgeGameplayInputSchema.safeParse(rawInput);
            if (!input.success)
              return server.delivery.toCallToolResult(
                err(
                  analysisInputErrorFromIssues(
                    contract.name,
                    input.error.issues,
                    rawInput,
                  ),
                ),
                contract,
              );
            const resolved = resolvePairedEvidenceRequest(
              input.data,
              evidenceById,
            );
            if (!resolved.ok)
              return server.delivery.toCallToolResult(resolved, contract);
            const result = await logToolExecution(logger, contract.name, () =>
              Promise.resolve(
                compareCartridgeGameplayValidated(
                  resolved.value,
                  undefined,
                  allocation,
                  signal,
                ),
              ),
            );
            if (!result.ok)
              return server.delivery.toCallToolResult(result, contract);
            if (signal.aborted)
              return server.delivery.toCallToolResult(
                err(new AnalysisCancelledError(contract.name)),
                contract,
              );
            const recordedParents = recordSessionEvidenceSources(
              recordEvidence,
              [resolved.value.left, resolved.value.right],
            );
            if (!recordedParents.ok)
              return server.delivery.toCallToolResult(
                recordedParents,
                contract,
              );
            if (signal.aborted)
              return server.delivery.toCallToolResult(
                err(new AnalysisCancelledError(contract.name)),
                contract,
              );
            const recorded = recordEvidence?.(result.value);
            return server.delivery.toEvidenceToolResult(
              result.value,
              contract,
              recorded,
            );
          } catch (cause: unknown) {
            if (cause instanceof AnalysisResourceConstraintError)
              return server.delivery.toCallToolResult(err(cause), contract);
            throw cause;
          }
        },
      ),
  );
}
