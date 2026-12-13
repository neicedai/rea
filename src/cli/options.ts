import { executableFormatHintSchema } from "../domain/dosCom.js";
import { analysisProviderSelectorSchema } from "../contracts/providerSelection.js";
import type { Logger } from "pino";
import { z } from "incur";
import type { DirectAnalysis } from "../composition/directAnalysis.js";
import { parseCliJsonInput } from "../cliJsonInput.js";
import { nesPrgViewsSchema } from "../domain/nesPrgViews.js";
import { projectAnalysisError } from "../domain/analysisErrorProjection.js";
import { analysisInputErrorFromIssues } from "../domain/inputIssueProjection.js";

const nesPrgViewsSelectionOption = z
  .string()
  .min(1)
  .optional()
  .describe(
    "Inline JSON or a JSON file containing complete Mapper 1/2/4/7/9/10/11/34/66/71 PRG states for independent static views",
  );

type DirectAnalysisOptions = NonNullable<
  Parameters<DirectAnalysis["runDirectAnalysis"]>[3]
>;
type CliAnalysisOptions = DirectAnalysisOptions & {
  readonly nesPrgViewsInput?: string;
};
export type CliDirectAnalysis = (
  path: Parameters<DirectAnalysis["runDirectAnalysis"]>[0],
  tool: Parameters<DirectAnalysis["runDirectAnalysis"]>[1],
  arguments_: Parameters<DirectAnalysis["runDirectAnalysis"]>[2],
  options?: CliAnalysisOptions,
) => ReturnType<DirectAnalysis["runDirectAnalysis"]>;

/** Resolve CLI JSON at the adapter boundary; application options remain typed. */
export const withCliNesPrgViews =
  (runDirectAnalysis: DirectAnalysis["runDirectAnalysis"]): CliDirectAnalysis =>
  async (path, tool, arguments_, options = {}) => {
    const { nesPrgViewsInput, ...selected } = options;
    if (nesPrgViewsInput === undefined)
      return runDirectAnalysis(path, tool, arguments_, selected);
    const input = await parseCliJsonInput(nesPrgViewsInput, tool);
    if (!input.ok) return input.error;
    const parsed = nesPrgViewsSchema.safeParse(input.value);
    if (!parsed.success)
      return {
        error: "Analysis failed",
        ...projectAnalysisError(
          analysisInputErrorFromIssues(
            tool,
            parsed.error.issues.map((issue) => ({
              ...issue,
              path: ["nes_prg_views", ...issue.path],
            })),
            { nes_prg_views: input.value },
          ),
        ),
      };
    return runDirectAnalysis(path, tool, arguments_, {
      ...selected,
      nesPrgViews: parsed.data,
    });
  };

const providerSelectionOption = analysisProviderSelectorSchema
  .optional()
  .describe(
    "Bind deep analysis to a provider ID or use deterministic auto selection",
  );

/** Explicit interpretation for headerless native executable formats. */
const formatSelectionOption = executableFormatHintSchema
  .optional()
  .describe("Explicit headerless DOS COM interpretation");

/** The same caller-selected interpretation is admitted by every direct CLI command. */
export const directAnalysisSelectionOptions = z.object({
  "target-format": formatSelectionOption,
  "nes-prg-views": nesPrgViewsSelectionOption,
  provider: providerSelectionOption,
});

export const snapshotAnalysisOptions = z.object({
  snapshot: z
    .string()
    .min(1)
    .optional()
    .describe("Load and update a local analysis snapshot"),
  ...directAnalysisSelectionOptions.shape,
});

export const directAnalysisOptions = (
  logger: Logger,
  options: z.infer<typeof snapshotAnalysisOptions>,
) => {
  const {
    snapshot: snapshotPath,
    provider: providerId,
    "target-format": formatHint,
    "nes-prg-views": nesPrgViewsInput,
  } = options;
  return {
    logger,
    snapshotPath,
    ...(formatHint === undefined ? {} : { formatHint }),
    ...(providerId === undefined ? {} : { providerId }),
    ...(nesPrgViewsInput === undefined ? {} : { nesPrgViewsInput }),
  };
};
