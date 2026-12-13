import { z } from "incur";
import type { Logger } from "pino";
import { CLI_COMMANDS } from "../cliCommandNames.js";
import { parseCliJsonInput, resolveCliJsonPaths } from "../cliJsonInput.js";
import { projectAnalysisError } from "../domain/analysisErrorProjection.js";
import { logCliCommand } from "../cliLogging.js";
import { withCommandCancellation } from "./commandCancellation.js";
import type { CliInstance } from "./types.js";

/** Explicit-file SNES tools share their application and Evidence paths with MCP. */
export const registerSnesCommands = (
  cli: CliInstance,
  logger: Logger,
): void => {
  cli.command(CLI_COMMANDS.inspectSnesCartridge, {
    description:
      "Inspect SFC/SNES ROM headers, vectors and conventional CPU/file mappings",
    args: z.object({
      inputJson: z
        .string()
        .describe("Inline inspection request JSON or a JSON file"),
    }),
    run: ({ args }) =>
      withCommandCancellation((signal) =>
        logCliCommand(logger, CLI_COMMANDS.inspectSnesCartridge, async () => {
          const input = await parseCliJsonInput(
            args.inputJson,
            "inspect_snes_cartridge",
          );
          if (!input.ok) return input.error;
          const { createSnesCartridgeService } =
            await import("../composition/snesCartridge.js");
          const service = createSnesCartridgeService();
          try {
            const result = await service.inspect(
              resolveCliJsonPaths(input.value, [["path"]]),
              { signal },
            );
            return result.ok
              ? result.value
              : projectAnalysisError(result.error);
          } finally {
            await service.close();
          }
        }),
      ),
  });
  cli.command(CLI_COMMANDS.disassembleSnesCode, {
    description:
      "Disassemble a context-qualified 65C816 ROM slice with original byte locations",
    args: z.object({
      inputJson: z
        .string()
        .describe("Inline disassembly request JSON or a JSON file"),
    }),
    run: ({ args }) =>
      withCommandCancellation((signal) =>
        logCliCommand(logger, CLI_COMMANDS.disassembleSnesCode, async () => {
          const input = await parseCliJsonInput(
            args.inputJson,
            "disassemble_snes_code",
          );
          if (!input.ok) return input.error;
          const { createSnesCodeService } =
            await import("../composition/snesCode.js");
          const service = createSnesCodeService();
          try {
            const result = await service.disassemble(
              resolveCliJsonPaths(input.value, [["path"]]),
              { signal },
            );
            return result.ok
              ? result.value
              : projectAnalysisError(result.error);
          } finally {
            await service.close();
          }
        }),
      ),
  });
  cli.command(CLI_COMMANDS.discoverSnesCode, {
    description:
      "Discover 65C816 control flow, calls/returns and ROM/WRAM indirect targets",
    args: z.object({
      inputJson: z
        .string()
        .describe("Inline discovery request JSON or a JSON file"),
    }),
    run: ({ args }) =>
      withCommandCancellation((signal) =>
        logCliCommand(logger, CLI_COMMANDS.discoverSnesCode, async () => {
          const input = await parseCliJsonInput(
            args.inputJson,
            "discover_snes_code",
          );
          if (!input.ok) return input.error;
          const { createSnesCodeDiscoveryService } =
            await import("../composition/snesCodeDiscovery.js");
          const service = createSnesCodeDiscoveryService();
          try {
            const result = await service.discover(
              resolveCliJsonPaths(input.value, [["path"]]),
              { signal },
            );
            return result.ok
              ? result.value
              : projectAnalysisError(result.error);
          } finally {
            await service.close();
          }
        }),
      ),
  });
};
