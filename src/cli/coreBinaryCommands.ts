import { z } from "incur";
import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { openRegularFile } from "../filesystem/RegularFile.js";
import { hasNesSignature } from "../domain/nes.js";

import { resolveCliAnalysisSelector } from "./analysisSelector.js";
import type { DirectAnalysis } from "../composition/directAnalysis.js";
import { CLI_COMMANDS } from "../cliCommandNames.js";
import { logCliCommand } from "../cliLogging.js";
import type { Logger } from "pino";
import {
  directAnalysisOptions,
  withCliNesPrgViews,
  type CliDirectAnalysis,
  snapshotAnalysisOptions,
} from "./options.js";
import type { CliInstance } from "./types.js";
import { runCliJavaScriptApplicationAnalysis } from "./javascriptApplicationAnalysis.js";
import { withCommandCancellation } from "./commandCancellation.js";
import { javascriptApplicationOptions } from "../cliObservationOptions.js";

/** Register provider-neutral binary overview and procedure CLI commands. */
export const registerCoreBinaryCommands = (
  cli: CliInstance,
  logger: Logger,
  providerAnalysis: DirectAnalysis["runDirectAnalysis"],
): void => {
  const runDirectAnalysis = withCliNesPrgViews(providerAnalysis);
  registerOverviewCommands(cli, logger, runDirectAnalysis);
  registerProcedureCommands(cli, logger, runDirectAnalysis);
  registerSearchCommand(cli, logger, runDirectAnalysis);
  registerXrefsCommand(cli, logger, runDirectAnalysis);
  registerTraceCommand(cli, logger, runDirectAnalysis);
};

const registerOverviewCommands = (
  cli: CliInstance,
  logger: Logger,
  runDirectAnalysis: CliDirectAnalysis,
): void => {
  cli.command(CLI_COMMANDS.analyze, {
    description: "Get an overview of an app",
    args: z.object({
      path: z.string().describe("App, program, or analysis database path"),
    }),
    options: snapshotAnalysisOptions.extend({
      integrityPolicy: javascriptApplicationOptions.shape.integrityPolicy,
    }),
    run: async ({ args, options }) => {
      // Route JavaScript targets exactly like analyze-javascript-application,
      // including typed cancellation; cancellation wraps logging so its exit
      // code is not replaced by the logged failure status.
      if (await routesToJavaScriptAnalysis(args.path, options))
        return withCommandCancellation((signal) =>
          logCliCommand(logger, "analyze", () =>
            runCliJavaScriptApplicationAnalysis(
              {
                input_path: resolve(args.path),
                integrity_policy: options.integrityPolicy,
              },
              signal,
            ),
          ),
        );
      return logCliCommand(logger, "analyze", () =>
        runDirectAnalysis(
          args.path,
          "binary_overview",
          {},
          directAnalysisOptions(logger, options),
        ),
      );
    },
  });
  cli.command(CLI_COMMANDS.inspect, {
    description: "Inspect an app overview with evidence",
    args: z.object({
      path: z.string().describe("App, program, or analysis database path"),
    }),
    options: snapshotAnalysisOptions,
    run: ({ args, options }) =>
      logCliCommand(logger, "inspect", () =>
        runDirectAnalysis(
          args.path,
          "binary_overview",
          {},
          directAnalysisOptions(logger, options),
        ),
      ),
  });
};

const registerProcedureCommands = (
  cli: CliInstance,
  logger: Logger,
  runDirectAnalysis: CliDirectAnalysis,
): void => {
  for (const [command, operation, description] of [
    [
      CLI_COMMANDS.decompile,
      "procedure_pseudo_code",
      "Read one part of an app as code",
    ],
    [
      CLI_COMMANDS.function,
      "analyze_function",
      "Analyze one complete function with evidence",
    ],
    [
      CLI_COMMANDS.instructions,
      "read_function_instructions",
      "Read every raw instruction without decompiling",
    ],
  ] as const) {
    cli.command(command, {
      description,
      args: z.object({
        path: z.string().describe("App or program path"),
        address: z
          .string()
          .min(1)
          .optional()
          .describe("Procedure name or address"),
      }),
      options: z.object({
        procedure: z
          .string()
          .min(1)
          .optional()
          .describe(
            "Procedure name or address; use --procedure=<value> for leading dashes",
          ),
        ...snapshotAnalysisOptions.shape,
      }),
      run: ({ args, options }) =>
        logCliCommand(logger, command, () =>
          runDirectAnalysis(
            args.path,
            operation,
            {
              procedure: resolveCliAnalysisSelector(
                args.address,
                options.procedure,
                "procedure",
                operation,
              ),
            },
            directAnalysisOptions(logger, options),
          ),
        ),
    });
  }
};

/** Select static JavaScript analysis only when no binary-analysis option applies. */
const routesToJavaScriptAnalysis = async (
  path: string,
  options: {
    readonly snapshot?: string | undefined;
    readonly "target-format"?: "dos-com" | undefined;
    readonly "nes-prg-views"?: string | undefined;
    readonly provider?: string | undefined;
  },
): Promise<boolean> =>
  options.provider === undefined &&
  options.snapshot === undefined &&
  options["target-format"] === undefined &&
  options["nes-prg-views"] === undefined &&
  (await isJavaScriptApplicationPath(path));

const isJavaScriptApplicationPath = async (path: string): Promise<boolean> => {
  const lower = path.toLowerCase();
  if (lower.endsWith(".asar")) {
    // A filename is a routing hint, not authority to reinterpret a cartridge.
    const handle = await openRegularFile(path, { symlinks: "follow" }).catch(
      (cause: unknown) => {
        // Let target admission report expected filesystem failures as typed errors.
        if (
          cause instanceof Error &&
          "code" in cause &&
          [
            "ENOENT",
            "ENOTDIR",
            "EACCES",
            "EPERM",
            "EISDIR",
            "ENOTFILE",
          ].includes(String(cause.code))
        )
          return undefined;
        throw cause;
      },
    );
    if (handle === undefined) return false;
    try {
      const prefix = Buffer.alloc(4);
      const observed = await handle.read(prefix, 0, prefix.length, 0);
      return !hasNesSignature(prefix.subarray(0, observed.bytesRead));
    } finally {
      await handle.close();
    }
  }
  if (lower.endsWith(".app")) return false;
  try {
    return (await stat(path)).isDirectory();
  } catch (cause: unknown) {
    // A missing or unreadable path is not a JavaScript application directory;
    // the caller falls through to direct binary analysis instead.
    void cause;
    return false;
  }
};

const registerXrefsCommand = (
  cli: CliInstance,
  logger: Logger,
  runDirectAnalysis: CliDirectAnalysis,
): void => {
  cli.command(CLI_COMMANDS.xrefs, {
    description: "List bounded references to an analyzed address",
    args: z.object({
      path: z.string().describe("App or program path"),
      address: z.string().min(1).optional().describe("Address or symbol name"),
    }),
    options: z.object({
      address: z
        .string()
        .min(1)
        .optional()
        .describe(
          "Address or symbol name; use --address=<value> for leading dashes",
        ),
      ...snapshotAnalysisOptions.shape,
    }),
    run: ({ args, options }) =>
      logCliCommand(logger, "xrefs", () =>
        runDirectAnalysis(
          args.path,
          "xrefs",
          {
            address: resolveCliAnalysisSelector(
              args.address,
              options.address,
              "address",
              "xrefs",
            ),
          },
          directAnalysisOptions(logger, options),
        ),
      ),
  });
};

const registerTraceCommand = (
  cli: CliInstance,
  logger: Logger,
  runDirectAnalysis: CliDirectAnalysis,
): void => {
  cli.command(CLI_COMMANDS.trace, {
    description: "Trace a literal feature through analyzed references",
    args: z.object({
      path: z.string().describe("App or program path"),
      query: z.string().min(1).optional().describe("Literal feature query"),
    }),
    options: z.object({
      query: z
        .string()
        .min(1)
        .optional()
        .describe(
          "Complete literal feature query; use --query=<value> for leading dashes",
        ),
      caseSensitive: z
        .boolean()
        .default(false)
        .describe("Match the query with exact letter case"),
      ...snapshotAnalysisOptions.shape,
    }),
    run: ({ args, options }) =>
      logCliCommand(logger, "trace", () =>
        runDirectAnalysis(
          args.path,
          "trace_feature",
          {
            query: resolveCliAnalysisSelector(
              args.query,
              options.query,
              "query",
              "trace_feature",
            ),
            case_sensitive: options.caseSensitive,
          },
          directAnalysisOptions(logger, options),
        ),
      ),
  });
};

const registerSearchCommand = (
  cli: CliInstance,
  logger: Logger,
  runDirectAnalysis: CliDirectAnalysis,
): void => {
  cli.command(CLI_COMMANDS.search, {
    description: "Search every analyzed string or procedure name",
    args: z.object({
      path: z.string().describe("App or program path"),
      pattern: z
        .string()
        .min(1)
        .optional()
        .describe("Literal text or regex pattern"),
    }),
    options: z.object({
      pattern: z
        .string()
        .min(1)
        .optional()
        .describe(
          "Complete literal text or regex pattern; use --pattern=<value> for leading dashes",
        ),
      kind: z
        .enum(["strings", "procedures"])
        .default("strings")
        .describe("Analyzed item kind to search"),
      mode: z
        .enum(["literal", "regex"])
        .default("literal")
        .describe("Interpret the pattern as literal text or a regex"),
      caseSensitive: z
        .boolean()
        .default(false)
        .describe("Match the pattern with exact letter case"),
      ...snapshotAnalysisOptions.shape,
    }),
    run: ({ args, options }) =>
      logCliCommand(logger, "search", () =>
        runDirectAnalysis(
          args.path,
          options.kind === "strings" ? "search_strings" : "search_procedures",
          {
            pattern: resolveCliAnalysisSelector(
              args.pattern,
              options.pattern,
              "pattern",
              options.kind === "strings"
                ? "search_strings"
                : "search_procedures",
            ),
            mode: options.mode,
            case_sensitive: options.caseSensitive,
          },
          directAnalysisOptions(logger, options),
        ),
      ),
  });
};
