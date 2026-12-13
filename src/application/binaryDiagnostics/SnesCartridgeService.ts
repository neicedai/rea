import { isAbsolute } from "node:path";
import type { ExecutionOptions } from "../AnalysisProvider.js";
import type { SnesCartridgePort } from "./SnesCartridgePort.js";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import {
  AnalysisCancelledError,
  AnalysisInputError,
  AnalysisOutputError,
} from "../../domain/analysisErrorCore.js";
import { createEvidence, type Evidence } from "../../domain/evidence.js";
import {
  inspectSnesCartridgeInputSchema,
  snesCartridgeSchema,
  type InspectSnesCartridgeInput,
  type SnesCartridge,
} from "../../domain/snesCartridge.js";
import { analysisInputErrorFromIssues } from "../../domain/inputIssueProjection.js";
import { err, ok, type Result } from "../../domain/result.js";
import { jsonObjectSchema } from "../../domain/jsonValue.js";

const OPERATION = "inspect_snes_cartridge";

/** Shared offline SNES inspection with caller-selected source coordinates. */
export class SnesCartridgeService {
  constructor(readonly provider: SnesCartridgePort) {}
  close(): Promise<void> {
    return this.provider.close();
  }

  async inspect(
    rawInput: unknown,
    options?: ExecutionOptions,
  ): Promise<Result<Evidence, AnalysisError>> {
    if (options?.signal?.aborted)
      return err(new AnalysisCancelledError(OPERATION));
    const input = inspectSnesCartridgeInputSchema.safeParse(rawInput);
    if (!input.success)
      return err(
        analysisInputErrorFromIssues(OPERATION, input.error.issues, rawInput),
      );
    const parameters = jsonObjectSchema.safeParse(input.data);
    if (!parameters.success)
      return err(
        analysisInputErrorFromIssues(
          OPERATION,
          parameters.error.issues,
          rawInput,
        ),
      );
    if (!isAbsolute(input.data.path))
      return err(
        new AnalysisInputError(OPERATION, undefined, [
          {
            path: ["path"],
            reason: "invalid_format",
            message: "Expected an absolute filesystem path on this host.",
          },
        ]),
      );
    const result = await this.provider.inspect(input.data, options);
    if (!result.ok) return result;
    if (options?.signal?.aborted)
      return err(new AnalysisCancelledError(OPERATION));
    const parsed = snesCartridgeSchema.safeParse(result.value);
    if (
      !parsed.success ||
      !matchesSnesCartridgeRequest(parsed.data, input.data)
    )
      return err(
        new AnalysisOutputError(
          OPERATION,
          "SNES inspection returned inconsistent source identity, ranges or caller-selected address evidence.",
        ),
      );
    const value = parsed.data;
    return ok(
      createEvidence(
        {
          path: value.artifact.path,
          format: "snes",
          architecture: "65816",
          sha256: value.artifact.sha256,
        },
        this.provider.identity,
        {
          operation: OPERATION,
          parameters: parameters.data,
          result: value,
          confidence: "derived",
          limitations: value.limitations,
          locations: [{ kind: "artifact-path", path: value.artifact.path }],
        },
      ),
    );
  }
}

/** Bind an already-admitted cartridge report to the caller's exact query and acquisition budget. */
export const matchesSnesCartridgeRequest = (
  report: SnesCartridge,
  input: InspectSnesCartridgeInput,
): boolean => {
  return (
    report.artifact.path === input.path &&
    report.artifact.bytes <= input.max_file_bytes &&
    (input.cpu_address === undefined
      ? report.address_lookup === null
      : report.address_lookup?.address === input.cpu_address) &&
    (input.file_offset === undefined
      ? report.offset_lookup === null
      : report.offset_lookup?.file_offset === input.file_offset)
  );
};
