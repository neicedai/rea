import { z } from "incur";
import { resolve } from "node:path";
import { CLI_COMMANDS } from "../cliCommandNames.js";
import { logCliCommand } from "../cliLogging.js";
import { projectAnalysisError } from "../domain/analysisErrorProjection.js";
import type { Logger } from "pino";
import type { CliInstance } from "./types.js";
import { withCommandCancellation } from "./commandCancellation.js";
import { inspectPeResourcesInputSchema } from "../domain/native/peResources.js";
import { registerNesCartridgeCommand } from "./nesCartridgeCommand.js";
import { registerSnesCommands } from "./snesCommands.js";
import { registerNesMapperTraceCommand } from "./nesMapperTraceCommand.js";
import { registerNesCodeTraceCommand } from "./nesCodeTraceCommand.js";
import { registerNesCodeDiscoveryCommand } from "./nesCodeDiscoveryCommand.js";
import { registerCartridgeGameplayCommand } from "./cartridgeGameplayCommand.js";
import { registerCartridgeGameplayComparisonCommand } from "./cartridgeGameplayComparisonCommand.js";

/** Inspect operator-selected files through the same shared workflow as MCP. */
export const registerBinaryDiagnosticsCommands = (
  cli: CliInstance,
  logger: Logger,
  environment: Readonly<NodeJS.ProcessEnv>,
): void => {
  registerNesCartridgeCommand(cli, logger);
  registerSnesCommands(cli, logger);
  registerNesMapperTraceCommand(cli, logger);
  registerNesCodeTraceCommand(cli, logger);
  registerNesCodeDiscoveryCommand(cli, logger);
  registerCartridgeGameplayCommand(cli, logger);
  registerCartridgeGameplayComparisonCommand(cli, logger);
  cli.command(CLI_COMMANDS.inspectPeResources, {
    description:
      "Inspect PE resource identities, payload ranges, hashes and icon-group relationships",
    args: z.object({ path: z.string().describe("Local PE32/PE32+ image") }),
    options: z.object({
      maxFileBytes: inspectPeResourcesInputSchema.shape.max_file_bytes,
      maxEntries: inspectPeResourcesInputSchema.shape.max_entries,
    }),
    run: ({ args, options }) =>
      withCommandCancellation((signal) =>
        logCliCommand(logger, CLI_COMMANDS.inspectPeResources, async () => {
          const { createPeResourcesService } =
            await import("../composition/binaryDiagnostics.js");
          const pe = createPeResourcesService();
          const result = await pe.inspect(
            {
              path: resolve(args.path),
              max_file_bytes: options.maxFileBytes,
              max_entries: options.maxEntries,
            },
            { signal },
          );
          return result.ok ? result.value : projectAnalysisError(result.error);
        }),
      ),
  });
  cli.command(CLI_COMMANDS.inspectBinaryLayout, {
    description:
      "Inspect binary file/linked layout without executing the selected object",
    args: z.object({
      path: z.string().describe("Local ELF binary or relocatable object"),
    }),
    run: ({ args }) =>
      withCommandCancellation((signal) =>
        logCliCommand(logger, CLI_COMMANDS.inspectBinaryLayout, async () => {
          const { createBinaryLayoutService } =
            await import("../composition/binaryDiagnostics.js");
          const service = createBinaryLayoutService(environment);
          const result = await service.inspect(
            { path: resolve(args.path) },
            { signal },
          );
          return result.ok ? result.value : projectAnalysisError(result.error);
        }),
      ),
  });
  cli.command(CLI_COMMANDS.inspectRecordedCrash, {
    description:
      "Inspect supplied core registers/signals and optional debugger mapping evidence",
    args: z.object({ path: z.string().describe("Local Linux amd64 ELF core") }),
    options: z.object({
      debuggerContext: z
        .boolean()
        .default(false)
        .describe("Add BYO core-only GDB/pwndbg mapping candidates"),
    }),
    run: ({ args, options }) =>
      withCommandCancellation((signal) =>
        logCliCommand(logger, CLI_COMMANDS.inspectRecordedCrash, async () => {
          const { createRecordedCrashService } =
            await import("../composition/binaryDiagnostics.js");
          const recorded = createRecordedCrashService(environment);
          const result = await recorded.inspect(
            {
              path: resolve(args.path),
              include_debugger_context: options.debuggerContext,
            },
            { signal },
          );
          return result.ok ? result.value : projectAnalysisError(result.error);
        }),
      ),
  });
};
