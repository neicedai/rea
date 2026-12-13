import { nesCodeTraceLimitations } from "../../domain/nesCodeTraceLimitations.js";

import type { ExecutionOptions } from "../AnalysisProvider.js";
import type { NesRomSnapshotPort } from "./NesRomSnapshotPort.js";
import { captureNesRomSnapshot } from "./captureNesRomSnapshot.js";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisCancelledError } from "../../domain/analysisErrorCore.js";
import { analysisInputErrorFromIssues } from "../../domain/inputIssueProjection.js";
import { createEvidence, type Evidence } from "../../domain/evidence.js";
import { err, ok, type Result } from "../../domain/result.js";
import { traceNesCodeInputSchema } from "../../domain/nesCodeTrace.js";
import { deriveNesCode } from "../../domain/nesCodeDerivation.js";

import { exploreNesCodeInputSchema } from "../../domain/nesCodeExploration.js";
import { exploreNesCode } from "../../domain/nesCodeExplorationDerivation.js";
/** Analyze immutable source bytes with explicit CPU/mapper assumptions, never run the game. */
export class NesCodeTraceService {
  constructor(readonly provider: NesRomSnapshotPort) {}
  close(): Promise<void> {
    return this.provider.close();
  }
  trace(
    rawInput: unknown,
    options?: ExecutionOptions,
  ): Promise<Result<Evidence, AnalysisError>> {
    return this.analyze(rawInput, "trace_nes_code", options);
  }
  explore(
    rawInput: unknown,
    options?: ExecutionOptions,
  ): Promise<Result<Evidence, AnalysisError>> {
    return this.analyze(rawInput, "explore_nes_code", options);
  }
  private async analyze(
    rawInput: unknown,
    operation: "trace_nes_code" | "explore_nes_code",
    options?: ExecutionOptions,
  ): Promise<Result<Evidence, AnalysisError>> {
    if (options?.signal?.aborted)
      return err(new AnalysisCancelledError(operation));
    const parsed = (
      operation === "explore_nes_code"
        ? exploreNesCodeInputSchema.transform((input) => ({
            mode: "explore" as const,
            input,
          }))
        : traceNesCodeInputSchema.transform((input) => ({
            mode: "trace" as const,
            input,
          }))
    ).safeParse(rawInput);
    if (!parsed.success)
      return err(
        analysisInputErrorFromIssues(operation, parsed.error.issues, rawInput),
      );
    const request = parsed.data;
    const input = request.input;
    const captured = await captureNesRomSnapshot(
      this.provider,
      { ...input, includeChr: input.initial_ppu !== null },
      operation,
      options,
    );
    if (!captured.ok) return captured;
    const { cartridge, source } = captured.value;
    try {
      options?.signal?.throwIfAborted();
      const derived =
        request.mode === "explore"
          ? {
              code_exploration:
                source.status === "unsupported"
                  ? source
                  : await exploreNesCode(
                      cartridge.header,
                      source.prg,
                      request.input,
                      { signal: options?.signal, chr: source.chr },
                    ),
            }
          : {
              code_trace:
                source.status === "unsupported"
                  ? source
                  : await deriveNesCode(
                      cartridge.header,
                      source.prg,
                      request.input,
                      { signal: options?.signal, chr: source.chr },
                    ),
            };
      const limitations = nesCodeTraceLimitations(cartridge.header, input);
      if (request.mode === "explore")
        limitations.push(
          "Exploration expands unknown conditional branches breadth-first into separately replayed paths. Added branch_choices are exploration assumptions, not observed outcomes or a proof of feasibility. Initial caller choices constrain the explored subtree. CPU, RAM and mapper state are never merged between paths.",
          "max_paths bounds all retained attempts, including branching prefixes; max_total_instructions counts repeated prefixes as well as new instructions. Each path also obeys max_instructions. pending_paths are not executed. queue-exhausted means only that no queued alternatives remain, not that stopped paths, unknown targets, loops or the entire ROM are covered. Inspect every path's stop reason.",
          "The union nes_prg_views contains complete contexts derived on individual conditional paths, not simultaneous runtime mappings. Preserve the corresponding path assumptions when opening these views in Ghidra.",
        );
      return ok(
        createEvidence(
          {
            path: cartridge.artifact.path,
            format: "nes",
            architecture: "6502",
            sha256: cartridge.artifact.sha256,
          },
          this.provider.identity,
          {
            operation: operation,
            parameters: input,
            result: {
              artifact: cartridge.artifact,
              header: cartridge.header,
              ...derived,
              limitations,
            },
            confidence: "derived",
            limitations,
            locations: [
              { kind: "artifact-path", path: cartridge.artifact.path },
            ],
          },
        ),
      );
    } catch (cause) {
      if (options?.signal?.aborted)
        return err(new AnalysisCancelledError(operation, { cause }));
      throw cause;
    }
  }
}
