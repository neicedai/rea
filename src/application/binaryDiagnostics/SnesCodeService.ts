import type { ExecutionOptions } from "../AnalysisProvider.js";
import type { SnesCartridgePort } from "./SnesCartridgePort.js";
import { captureSnesCodeSource } from "./captureSnesCodeSource.js";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import {
  AnalysisCancelledError,
  AnalysisOutputError,
} from "../../domain/analysisErrorCore.js";
import { createEvidence, type Evidence } from "../../domain/evidence.js";
import { analysisInputErrorFromIssues } from "../../domain/inputIssueProjection.js";
import {
  disassembleSnesCode,
  disassembleSnesCodeInputSchema,
} from "../../domain/snesDisassembly.js";
import {
  snesCodeReportSchema,
  type SnesCodeReport,
} from "../../domain/snesCode.js";
import { err, ok, type Result } from "../../domain/result.js";
import { jsonObjectSchema } from "../../domain/jsonValue.js";

const OPERATION = "disassemble_snes_code";

/** Decode immutable ROM slices; CPU execution and dynamic targets remain unobserved. */
export class SnesCodeService {
  constructor(readonly provider: SnesCartridgePort) {}
  close(): Promise<void> {
    return this.provider.close();
  }

  async disassemble(
    rawInput: unknown,
    options?: ExecutionOptions,
  ): Promise<Result<Evidence, AnalysisError>> {
    if (options?.signal?.aborted)
      return err(new AnalysisCancelledError(OPERATION));
    const input = disassembleSnesCodeInputSchema.safeParse(rawInput);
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
    const source = await captureSnesCodeSource(
      this.provider,
      {
        path: input.data.path,
        max_file_bytes: input.data.max_file_bytes,
      },
      OPERATION,
      options,
    );
    if (!source.ok) return source;
    const cartridge = source.value.cartridge;
    const metadata = cartridge.header;
    const selected =
      metadata.selectedHeaderIndex === null
        ? undefined
        : metadata.headerCandidates[metadata.selectedHeaderIndex];
    let disassembly: SnesCodeReport["disassembly"];
    if (metadata.mapping.status !== "modeled") {
      disassembly = { status: "unavailable", reason: metadata.mapping.reason };
    } else if (
      input.data.start_address === undefined &&
      selected === undefined
    ) {
      disassembly = {
        status: "unavailable",
        reason:
          "No unique original header supplies the reset vector; provide an explicit start_address.",
      };
    } else {
      const startAddress = input.data.start_address ?? selected!.resetAddress;
      const derived = disassembleSnesCode(source.value.read, {
        startAddress,
        entrySource:
          input.data.start_address === undefined ? "reset-vector" : "caller",
        ...(input.data.initial_cpu === undefined
          ? {}
          : {
              initialCpu: {
                e: input.data.initial_cpu.e ?? null,
                m: input.data.initial_cpu.m ?? null,
                x: input.data.initial_cpu.x ?? null,
                c: input.data.initial_cpu.c ?? null,
              },
            }),
        instructionCount: input.data.instruction_count,
      });
      disassembly = { status: "derived", ...derived };
    }
    if (options?.signal?.aborted)
      return err(new AnalysisCancelledError(OPERATION));
    const decoded = snesCodeReportSchema.safeParse({ cartridge, disassembly });
    if (!decoded.success)
      return err(
        new AnalysisOutputError(
          OPERATION,
          "SNES disassembly returned inconsistent instruction evidence.",
        ),
      );
    const report = decoded.data;
    const limitations = [
      ...cartridge.limitations,
      ...(report.disassembly.status === "derived"
        ? report.disassembly.limitations
        : [report.disassembly.reason]),
    ];
    return ok(
      createEvidence(
        {
          path: cartridge.artifact.path,
          format: "snes",
          architecture: "65816",
          sha256: cartridge.artifact.sha256,
        },
        this.provider.identity,
        {
          operation: OPERATION,
          parameters: parameters.data,
          result: report,
          confidence: "derived",
          limitations,
          locations: [{ kind: "artifact-path", path: cartridge.artifact.path }],
        },
      ),
    );
  }
}
