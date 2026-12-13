import type { z } from "zod";
import type { AnalysisInputIssue } from "../analysisErrorCore.js";
import type { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
type Report = z.infer<typeof nesCodeTraceReportSchema>;

/** Validate ordinal ownership only; this does not replay the CPU or certify path feasibility. */
export function validateNesTraceGameplaySource(
  report: Report,
): AnalysisInputIssue[] {
  const trace = report.code_trace;
  const issues: AnalysisInputIssue[] = [];
  if (trace.status !== "derived") return issues;
  for (const [position, instruction] of trace.instructions.entries())
    if (instruction.index !== position)
      issues.push({
        path: ["code_trace", "instructions", position, "index"],
        reason: "invalid_value",
        message:
          "A committed instruction index must match its actual array position.",
      });
  if ("interrupts" in trace) {
    let previous = 0;
    for (const [position, entry] of trace.interrupts.entries.entries()) {
      if (entry.index !== position)
        issues.push({
          path: ["code_trace", "interrupts", "entries", position, "index"],
          reason: "invalid_value",
          message:
            "A committed automatic interrupt index must match its actual array position.",
        });
      if (
        entry.before_instruction_index < previous ||
        entry.before_instruction_index > trace.instructions.length
      )
        issues.push({
          path: [
            "code_trace",
            "interrupts",
            "entries",
            position,
            "before_instruction_index",
          ],
          reason: "invalid_value",
          message:
            "A committed entry must precede an existing instruction or the final unexamined boundary, in retained order.",
        });
      previous = entry.before_instruction_index;
    }
  }
  return issues;
}
