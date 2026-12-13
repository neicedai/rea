import type { ExecutionOptions } from "../AnalysisProvider.js";
import { scheduler } from "node:timers/promises";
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
  discoverSnesCodeInputSchema,
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscoveryReport,
} from "../../domain/snesCodeDiscovery.js";
import {
  discoverSnesCode,
  type SnesDiscoveryRoot,
} from "../../domain/snesCodeDiscoveryDerivation.js";
import { initialSnesDecodeContext } from "../../domain/snesCpu.js";
import { jsonObjectSchema } from "../../domain/jsonValue.js";
import { err, ok, type Result } from "../../domain/result.js";

const OPERATION = "discover_snes_code";

/** Rooted source graph with context-qualified edges and explicitly unexamined work. */
export class SnesCodeDiscoveryService {
  constructor(readonly provider: SnesCartridgePort) {}
  close(): Promise<void> {
    return this.provider.close();
  }

  async discover(
    rawInput: unknown,
    options?: ExecutionOptions,
  ): Promise<Result<Evidence, AnalysisError>> {
    if (options?.signal?.aborted)
      return err(new AnalysisCancelledError(OPERATION));
    const input = discoverSnesCodeInputSchema.safeParse(rawInput);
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
    const { cartridge, read } = source.value;
    const metadata = cartridge.header;
    const selected =
      metadata.selectedHeaderIndex === null
        ? undefined
        : metadata.headerCandidates[metadata.selectedHeaderIndex];
    let discovery: SnesCodeDiscoveryReport["discovery"];
    if (metadata.mapping.status !== "modeled")
      discovery = { status: "unavailable", reason: metadata.mapping.reason };
    else if (
      selected === undefined &&
      input.data.roots.some((root) => root.address === "reset")
    )
      discovery = {
        status: "unavailable",
        reason:
          "No unique original header supplies a reset vector for the requested root.",
      };
    else {
      const roots: SnesDiscoveryRoot[] = input.data.roots.map((root) => {
        const entry = root.address === "reset" ? "reset-vector" : "caller";
        return {
          address:
            root.address === "reset" ? selected!.resetAddress : root.address,
          entry_source: entry,
          stack_pointer: root.initial_stack_pointer,
          hdma_enable: root.initial_hdma_enable,
          hdma_events: root.hdma_events,
          interrupt_events: root.interrupt_events,
          condition_flags: root.initial_condition_flags,
          decimal_mode:
            root.initial_decimal_mode === undefined &&
            entry === "reset-vector" &&
            root.initial_cpu === undefined
              ? false
              : root.initial_decimal_mode,
          interrupt_disable:
            root.initial_interrupt_disable === undefined &&
            entry === "reset-vector" &&
            root.initial_cpu === undefined
              ? true
              : root.initial_interrupt_disable,
          direct_page:
            root.initial_direct_page === undefined &&
            entry === "reset-vector" &&
            root.initial_cpu === undefined
              ? 0
              : root.initial_direct_page,
          data_bank:
            root.initial_data_bank === undefined &&
            entry === "reset-vector" &&
            root.initial_cpu === undefined
              ? 0
              : root.initial_data_bank,
          context: initialSnesDecodeContext(
            entry,
            root.initial_cpu === undefined
              ? undefined
              : {
                  e: root.initial_cpu.e ?? null,
                  m: root.initial_cpu.m ?? null,
                  x: root.initial_cpu.x ?? null,
                  c: root.initial_cpu.c ?? null,
                },
          ),
        };
      });
      try {
        discovery = {
          status: "derived",
          ...(await discoverSnesCode(read, roots, {
            maxWorkItems: input.data.max_work_items,
            signal: options?.signal,
          })),
        };
      } catch (cause) {
        if (options?.signal?.aborted)
          return err(new AnalysisCancelledError(OPERATION, { cause }));
        throw cause;
      }
    }
    if (options?.signal?.aborted)
      return err(new AnalysisCancelledError(OPERATION));
    const report = snesCodeDiscoveryReportSchema.safeParse({
      cartridge,
      discovery,
    });
    if (!report.success)
      return err(
        new AnalysisOutputError(
          OPERATION,
          "SNES discovery returned inconsistent graph or instruction evidence.",
          { cause: report.error },
        ),
      );
    if (options?.signal?.aborted)
      return err(new AnalysisCancelledError(OPERATION));
    const evidence = createEvidence(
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
        result: report.data,
        confidence: "derived",
        limitations: [
          ...cartridge.limitations,
          ...(discovery.status === "derived"
            ? discovery.limitations
            : [discovery.reason]),
        ],
        locations: [{ kind: "artifact-path", path: cartridge.artifact.path }],
      },
    );
    // Output validation and Evidence hashing can outlast a pending cancellation timer.
    await scheduler.yield();
    if (options?.signal?.aborted)
      return err(new AnalysisCancelledError(OPERATION));
    return ok(evidence);
  }
}
