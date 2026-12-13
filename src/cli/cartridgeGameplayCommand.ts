import { z } from "incur";
import type { Logger } from "pino";

import { CLI_COMMANDS } from "../cliCommandNames.js";
import { parseCliJsonInput } from "../cliJsonInput.js";
import { createGameplayAllocation } from "../application/binaryDiagnostics/GameplayAllocation.js";
import { reserveGameplayJson } from "../application/binaryDiagnostics/GameplayJsonAllocation.js";
import { logCliCommand } from "../cliLogging.js";
import { analyzeCartridgeGameplayInputSchema } from "../contracts/cartridgeGameplayToolContracts.js";
import { projectAnalysisError } from "../domain/analysisErrorProjection.js";
import { AnalysisResourceConstraintError } from "../domain/analysisErrorCore.js";
import { analysisInputErrorFromIssues } from "../domain/inputIssueProjection.js";
import type { CliInstance } from "./types.js";

/** Share the Evidence-only gameplay workflow with MCP without loading a ROM provider. */
export const registerCartridgeGameplayCommand = (
  cli: CliInstance,
  logger: Logger,
): void => {
  cli.command(CLI_COMMANDS.analyzeCartridgeGameplay, {
    description:
      "Create source-linked gameplay clues and Chinese rule drafts from NES/SFC discovery or a conditional NES trace and optional caller descriptions",
    args: z.object({
      inputJson: z
        .string()
        .describe("Inline workflow JSON or a JSON file path"),
    }),
    run: ({ args }) =>
      logCliCommand(logger, CLI_COMMANDS.analyzeCartridgeGameplay, async () => {
        const rawInput = await parseCliJsonInput(
          args.inputJson,
          "analyze_cartridge_gameplay",
        );
        if (!rawInput.ok) return rawInput.error;
        const allocation = createGameplayAllocation();
        try {
          reserveGameplayJson(
            rawInput.value,
            allocation,
            "gameplay-input-schema",
          );
          const input = analyzeCartridgeGameplayInputSchema.safeParse(
            rawInput.value,
          );
          if (!input.success)
            return projectAnalysisError(
              analysisInputErrorFromIssues(
                "analyze_cartridge_gameplay",
                input.error.issues,
                rawInput.value,
              ),
            );
          const { analyzeCartridgeGameplayValidated } =
            await import("../application/binaryDiagnostics/CartridgeGameplayService.js");
          const result = analyzeCartridgeGameplayValidated(
            input.data,
            undefined,
            allocation,
          );
          return result.ok ? result.value : projectAnalysisError(result.error);
        } catch (cause: unknown) {
          if (cause instanceof AnalysisResourceConstraintError)
            return projectAnalysisError(cause);
          throw cause;
        }
      }),
  });
};
