import { z } from "incur";
import type { Logger } from "pino";

import { CLI_COMMANDS } from "../cliCommandNames.js";
import { parseCliJsonInput } from "../cliJsonInput.js";
import { createGameplayAllocation } from "../application/binaryDiagnostics/GameplayAllocation.js";
import { reserveGameplayJson } from "../application/binaryDiagnostics/GameplayJsonAllocation.js";
import { logCliCommand } from "../cliLogging.js";
import { compareCartridgeGameplayInputSchema } from "../contracts/cartridgeGameplayToolContracts.js";
import { projectAnalysisError } from "../domain/analysisErrorProjection.js";
import { AnalysisResourceConstraintError } from "../domain/analysisErrorCore.js";
import { analysisInputErrorFromIssues } from "../domain/inputIssueProjection.js";
import { withCommandCancellation } from "./commandCancellation.js";
import type { CliInstance } from "./types.js";

const OPERATION = "compare_cartridge_gameplay";

/** Compare caller-selected complete Evidence JSON through the shared application service. */
export function registerCartridgeGameplayComparisonCommand(
  cli: CliInstance,
  logger: Logger,
): void {
  cli.command(CLI_COMMANDS.compareCartridgeGameplay, {
    description:
      "Compare completed conditional NES traces for one ROM without executing a game",
    args: z.object({
      inputJson: z
        .string()
        .describe("Inline paired-Evidence JSON or a JSON file path"),
    }),
    run: ({ args }) =>
      withCommandCancellation((signal) =>
        logCliCommand(
          logger,
          CLI_COMMANDS.compareCartridgeGameplay,
          async () => {
            const rawInput = await parseCliJsonInput(args.inputJson, OPERATION);
            if (!rawInput.ok) return rawInput.error;
            const allocation = createGameplayAllocation(undefined, OPERATION);
            try {
              reserveGameplayJson(
                rawInput.value,
                allocation,
                "gameplay-comparison-input-schema",
                { operation: OPERATION },
              );
              const input = compareCartridgeGameplayInputSchema.safeParse(
                rawInput.value,
              );
              if (!input.success)
                return projectAnalysisError(
                  analysisInputErrorFromIssues(
                    OPERATION,
                    input.error.issues,
                    rawInput.value,
                  ),
                );
              const { compareCartridgeGameplayValidated } =
                await import("../application/binaryDiagnostics/CartridgeGameplayComparisonService.js");
              const result = compareCartridgeGameplayValidated(
                input.data,
                undefined,
                allocation,
                signal,
              );
              return result.ok
                ? result.value
                : projectAnalysisError(result.error);
            } catch (cause: unknown) {
              if (cause instanceof AnalysisResourceConstraintError)
                return projectAnalysisError(cause);
              throw cause;
            }
          },
        ),
      ),
  });
}
